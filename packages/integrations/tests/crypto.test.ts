import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertEncryptionConfigured,
  isSealedToken,
  openToken,
  resetEncryptionKeyCache,
  safeEqual,
  sealToken,
} from '../src/crypto.js';

describe('token encryption', () => {
  beforeEach(() => {
    process.env.INTEGRATION_ENCRYPTION_KEY = 'test-key-for-encryption-0123456789';
    resetEncryptionKeyCache();
  });

  afterEach(() => {
    delete process.env.INTEGRATION_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
  });

  it('round-trips a token', () => {
    const secret = 'ya29.a0AfH6SMB-example-refresh-token';
    expect(openToken(sealToken(secret))).toBe(secret);
  });

  it('produces a different ciphertext each time', () => {
    const a = sealToken('same-input');
    const b = sealToken('same-input');
    // A fresh IV per call is what keeps identical tokens from being
    // distinguishable in the database.
    expect(a).not.toBe(b);
    expect(openToken(a)).toBe(openToken(b));
  });

  it('marks its own output so a plaintext column is detectable', () => {
    expect(isSealedToken(sealToken('x'))).toBe(true);
    expect(isSealedToken('plain-token-value')).toBe(false);
    expect(isSealedToken(null)).toBe(false);
  });

  it('refuses to open a tampered ciphertext', () => {
    const sealed = sealToken('sensitive');
    const parts = sealed.split('.');
    // Flip a byte in the ciphertext.
    const body = Buffer.from(parts[3]!, 'base64url');
    body[0] = body[0]! ^ 0xff;
    const tampered = [parts[0], parts[1], parts[2], body.toString('base64url')].join('.');

    expect(() => openToken(tampered)).toThrow();
  });

  it('refuses to open a value it did not produce', () => {
    expect(() => openToken('not.sealed.at.all')).toThrow(/sealed format/i);
  });

  it('throws a clear error when no key is configured', () => {
    delete process.env.INTEGRATION_ENCRYPTION_KEY;
    delete process.env.AUTH_SECRET;
    resetEncryptionKeyCache();

    expect(() => assertEncryptionConfigured()).toThrow(/INTEGRATION_ENCRYPTION_KEY/);
  });

  it('falls back to AUTH_SECRET so a deployment cannot silently run unencrypted', () => {
    delete process.env.INTEGRATION_ENCRYPTION_KEY;
    process.env.AUTH_SECRET = 'fallback-secret';
    resetEncryptionKeyCache();

    expect(() => assertEncryptionConfigured()).not.toThrow();
    expect(openToken(sealToken('v'))).toBe('v');
  });
});

describe('safeEqual', () => {
  it('compares equal strings', () => {
    expect(safeEqual('abc123', 'abc123')).toBe(true);
  });

  it('rejects different strings of the same length', () => {
    expect(safeEqual('abc123', 'abc124')).toBe(false);
  });

  it('rejects different lengths without throwing', () => {
    expect(safeEqual('short', 'a-much-longer-value')).toBe(false);
  });
});
