import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildAuthorizationUrl,
  codeChallengeFor,
  createCodeVerifier,
  decodeState,
  encodeState,
  isExpired,
  normaliseTokenResponse,
} from '../src/oauth.js';
import { resetEncryptionKeyCache } from '../src/crypto.js';
import type { AuthConfiguration } from '../src/types.js';

beforeEach(() => {
  process.env.INTEGRATION_ENCRYPTION_KEY = 'oauth-test-key';
  resetEncryptionKeyCache();
});

afterEach(() => {
  delete process.env.INTEGRATION_ENCRYPTION_KEY;
  resetEncryptionKeyCache();
});

describe('PKCE', () => {
  it('generates a verifier in the RFC 7636 length range', () => {
    const verifier = createCodeVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    // base64url: no padding, no + or /.
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('derives the S256 challenge exactly as the spec defines it', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expected = createHash('sha256').update(verifier).digest('base64url');
    expect(codeChallengeFor(verifier)).toBe(expected);
  });

  it('generates a fresh verifier every call', () => {
    expect(createCodeVerifier()).not.toBe(createCodeVerifier());
  });
});

describe('OAuth state', () => {
  it('round-trips its claims', () => {
    const state = encodeState({
      provider: 'google',
      userId: 'usr_1',
      workspaceId: 'wsp_1',
      returnTo: '/p/pgd_1',
      codeVerifier: 'verifier-value',
    });

    const decoded = decodeState(state);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    expect(decoded.claims.provider).toBe('google');
    expect(decoded.claims.userId).toBe('usr_1');
    expect(decoded.claims.codeVerifier).toBe('verifier-value');
  });

  it('does not expose the verifier as readable text', () => {
    const state = encodeState({
      provider: 'google',
      userId: 'usr_1',
      workspaceId: 'wsp_1',
      returnTo: '/',
      codeVerifier: 'super-secret-verifier',
    });

    // The verifier round-trips through the user's browser, so it must be
    // encrypted rather than merely base64-encoded.
    expect(state).not.toContain('super-secret-verifier');
  });

  it('rejects a forged state', () => {
    const decoded = decodeState('forged_value_that_we_did_not_sign');
    expect(decoded.ok).toBe(false);
  });

  it('rejects an expired state', () => {
    const state = encodeState({
      provider: 'google',
      userId: 'usr_1',
      workspaceId: 'wsp_1',
      returnTo: '/',
      codeVerifier: null,
    });

    const elevenMinutesLater = Date.now() + 11 * 60 * 1000;
    const decoded = decodeState(state, elevenMinutesLater);

    expect(decoded.ok).toBe(false);
    if (decoded.ok) return;
    expect(decoded.reason).toBe('expired');
  });

  it('gives every state a distinct nonce', () => {
    const base = {
      provider: 'google',
      userId: 'usr_1',
      workspaceId: 'wsp_1',
      returnTo: '/',
      codeVerifier: null,
    };
    // Two identical requests must not produce the same state, or a replayed
    // callback would be indistinguishable from a fresh one.
    expect(encodeState(base)).not.toBe(encodeState(base));
  });
});

describe('buildAuthorizationUrl', () => {
  const auth: AuthConfiguration = {
    kind: 'oauth2',
    authorizationUrl: 'https://example.com/authorize',
    tokenUrl: 'https://example.com/token',
    scopes: ['scope.one', 'scope.two'],
    pkce: true,
    extraAuthParams: { access_type: 'offline' },
  };

  it('includes every required parameter', () => {
    const url = new URL(
      buildAuthorizationUrl({
        auth,
        clientId: 'client-123',
        redirectUri: 'https://app.test/callback',
        state: 'state-value',
        codeChallenge: 'challenge-value',
      }),
    );

    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.test/callback');
    expect(url.searchParams.get('scope')).toBe('scope.one scope.two');
    expect(url.searchParams.get('state')).toBe('state-value');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-value');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('access_type')).toBe('offline');
  });

  it('omits PKCE parameters when there is no challenge', () => {
    const url = new URL(
      buildAuthorizationUrl({
        auth,
        clientId: 'c',
        redirectUri: 'https://app.test/cb',
        state: 's',
        codeChallenge: null,
      }),
    );

    expect(url.searchParams.has('code_challenge')).toBe(false);
  });

  it('honours a caller-supplied scope override', () => {
    const url = new URL(
      buildAuthorizationUrl({
        auth,
        clientId: 'c',
        redirectUri: 'https://app.test/cb',
        state: 's',
        codeChallenge: null,
        scopes: ['only.this'],
      }),
    );

    expect(url.searchParams.get('scope')).toBe('only.this');
  });
});

describe('normaliseTokenResponse', () => {
  it('converts expires_in into an absolute expiry with a safety margin', () => {
    const before = Date.now();
    const tokens = normaliseTokenResponse({ access_token: 'a', expires_in: 3600 });
    const after = Date.now();

    expect(tokens.expiresAt).not.toBeNull();

    // The expiry is computed as "now + 3600s - 60s margin", where "now" sits
    // between the two readings. Bracketing it that way is exact, and — unlike
    // comparing against a single `before` — cannot fail just because the call
    // happened to cross a millisecond boundary.
    const expected = 3540 * 1000;
    expect(tokens.expiresAt!.getTime()).toBeGreaterThanOrEqual(before + expected);
    expect(tokens.expiresAt!.getTime()).toBeLessThanOrEqual(after + expected);
  });

  it('keeps the previous refresh token when the provider omits a new one', () => {
    const tokens = normaliseTokenResponse(
      { access_token: 'new-access' },
      { fallbackRefreshToken: 'old-refresh' },
    );

    // Losing the refresh token here would silently drop offline access.
    expect(tokens.refreshToken).toBe('old-refresh');
  });

  it('prefers a newly issued refresh token', () => {
    const tokens = normaliseTokenResponse(
      { access_token: 'a', refresh_token: 'rotated' },
      { fallbackRefreshToken: 'old' },
    );

    expect(tokens.refreshToken).toBe('rotated');
  });

  it('splits a space-or-comma separated scope list', () => {
    expect(normaliseTokenResponse({ access_token: 'a', scope: 'x y,z' }).scopes).toEqual([
      'x',
      'y',
      'z',
    ]);
  });

  it('throws when the provider returns an error', () => {
    expect(() =>
      normaliseTokenResponse({ error: 'invalid_grant', error_description: 'Bad code' }),
    ).toThrow(/Bad code/);
  });

  it('throws when no access token is present', () => {
    expect(() => normaliseTokenResponse({})).toThrow(/access token/i);
  });
});

describe('isExpired', () => {
  it('treats a null expiry as not expired', () => {
    expect(isExpired({ expiresAt: null })).toBe(false);
  });

  it('detects a past expiry', () => {
    expect(isExpired({ expiresAt: new Date(Date.now() - 1000) })).toBe(true);
  });

  it('treats a future expiry as valid', () => {
    expect(isExpired({ expiresAt: new Date(Date.now() + 60_000) })).toBe(false);
  });
});
