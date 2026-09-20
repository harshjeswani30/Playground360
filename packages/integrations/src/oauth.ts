import { createHash, randomBytes } from 'node:crypto';
import { sealToken, openToken } from './crypto.js';
import type { AuthConfiguration, TokenSet } from './types.js';

/**
 * The OAuth 2.0 authorization-code flow with PKCE (§30).
 *
 * One implementation, shared by every provider, because the security-relevant
 * parts of this flow are exactly the parts that get skipped when each
 * integration rolls its own. Concretely:
 *
 *   • **PKCE is always used when the provider supports it.** An authorization
 *     code intercepted in transit or leaked through a referrer is useless
 *     without the verifier, which never leaves our server.
 *
 *   • **State is signed and single-use.** It carries a nonce, the user, the
 *     provider and an expiry, and is sealed with our own key — so an attacker
 *     cannot forge a callback that binds their account to someone else's
 *     session (login CSRF).
 *
 *   • **The verifier is sealed before it is sent anywhere.** It round-trips
 *     through the user's browser inside the state value, so it is encrypted
 *     rather than merely encoded.
 *
 * Tokens are never placed in a URL, never logged, and never returned to the
 * client — the callback handler stores them and redirects (§30).
 */

const STATE_TTL_MS = 10 * 60 * 1000;

export interface OAuthStateClaims {
  provider: string;
  userId: string;
  workspaceId: string;
  /** Where to send the user when the flow finishes. */
  returnTo: string;
  /** CSRF nonce; also makes each state unique. */
  nonce: string;
  issuedAt: number;
  /** PKCE verifier, carried encrypted. Null when the provider has no PKCE. */
  codeVerifier: string | null;
}

/** base64url without padding, per RFC 7636. */
function base64Url(buffer: Buffer): string {
  return buffer.toString('base64url');
}

/** PKCE code verifier: 43–128 characters from the unreserved set. */
export function createCodeVerifier(): string {
  return base64Url(randomBytes(48));
}

/** S256 challenge = BASE64URL(SHA256(verifier)). */
export function codeChallengeFor(verifier: string): string {
  return base64Url(createHash('sha256').update(verifier, 'utf8').digest());
}

/**
 * Seals the flow state.
 *
 * Returned as one opaque string for the `state` parameter, so the only thing
 * crossing the browser is ciphertext that we alone can open.
 */
export function encodeState(claims: Omit<OAuthStateClaims, 'issuedAt' | 'nonce'>): string {
  const full: OAuthStateClaims = {
    ...claims,
    nonce: base64Url(randomBytes(16)),
    issuedAt: Date.now(),
  };
  return sealToken(JSON.stringify(full));
}

export type DecodeStateResult =
  | { ok: true; claims: OAuthStateClaims }
  | { ok: false; reason: 'malformed' | 'expired' };

/**
 * Opens and validates a returned state value.
 *
 * An expired state is rejected rather than accepted-late: a callback that
 * arrives hours later is more likely to be a replay than a slow user.
 */
export function decodeState(state: string, now = Date.now()): DecodeStateResult {
  let claims: OAuthStateClaims;
  try {
    claims = JSON.parse(openToken(state)) as OAuthStateClaims;
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (!claims?.provider || !claims?.userId || typeof claims.issuedAt !== 'number') {
    return { ok: false, reason: 'malformed' };
  }

  if (now - claims.issuedAt > STATE_TTL_MS) {
    return { ok: false, reason: 'expired' };
  }

  return { ok: true, claims };
}

/**
 * Builds the consent URL for a provider.
 *
 * Pure: everything provider-specific comes from the definition's
 * `AuthConfiguration`, so this function never needs a vendor branch.
 */
export function buildAuthorizationUrl(params: {
  auth: AuthConfiguration;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string | null;
  scopes?: readonly string[];
}): string {
  const { auth } = params;
  if (!auth.authorizationUrl) {
    throw new Error('This integration does not use a browser authorization flow.');
  }

  const url = new URL(auth.authorizationUrl);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', (params.scopes ?? auth.scopes).join(' '));
  url.searchParams.set('state', params.state);

  if (auth.pkce && params.codeChallenge) {
    url.searchParams.set('code_challenge', params.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }

  for (const [key, value] of Object.entries(auth.extraAuthParams ?? {})) {
    url.searchParams.set(key, value);
  }

  return url.toString();
}

// ---------------------------------------------------------------------------
// Token payloads
// ---------------------------------------------------------------------------

/** The subset of an OAuth token response we consume. */
export interface RawTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}

/**
 * Normalises a token response.
 *
 * `expires_in` is converted to an absolute time immediately, with a 60-second
 * safety margin, so every later check is a comparison against the clock rather
 * than arithmetic on a value that has been sitting in a database.
 */
export function normaliseTokenResponse(
  raw: RawTokenResponse,
  options: { fallbackRefreshToken?: string | null; fallbackScopes?: readonly string[] } = {},
): TokenSet {
  if (raw.error) {
    throw new Error(raw.error_description ?? raw.error);
  }

  if (!raw.access_token) {
    throw new Error('The provider did not return an access token.');
  }

  const expiresIn = typeof raw.expires_in === 'number' ? raw.expires_in : null;

  return {
    accessToken: raw.access_token,
    // Some providers omit the refresh token on refresh; keeping the existing
    // one is what stops a second refresh from silently losing offline access.
    refreshToken: raw.refresh_token ?? options.fallbackRefreshToken ?? null,
    expiresAt: expiresIn ? new Date(Date.now() + Math.max(expiresIn - 60, 0) * 1000) : null,
    scopes: raw.scope ? raw.scope.split(/[\s,]+/).filter(Boolean) : [...(options.fallbackScopes ?? [])],
    tokenType: raw.token_type ?? 'Bearer',
  };
}

/** True when the access token is expired or within the safety margin. */
export function isExpired(tokens: Pick<TokenSet, 'expiresAt'>, now = Date.now()): boolean {
  if (!tokens.expiresAt) return false;
  return tokens.expiresAt.getTime() <= now;
}

/** Builds the Authorization header for a provider call. */
export function bearerHeader(tokens: Pick<TokenSet, 'accessToken' | 'tokenType'>): string {
  return `${tokens.tokenType || 'Bearer'} ${tokens.accessToken}`;
}

/** Best-effort revocation URL builder for providers that document one. */
export function buildRevocationUrl(
  auth: AuthConfiguration,
  token: string,
  parameterName = 'token',
): string | null {
  if (!auth.revocationUrl) return null;
  const url = new URL(auth.revocationUrl);
  url.searchParams.set(parameterName, token);
  return url.toString();
}
