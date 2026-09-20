import { describe, expect, it } from 'vitest';
import {
  CLOSE_CODE,
  REALTIME_BUDGET,
  needsNewToken,
  parseRoomId,
  presenceColorFor,
  roomId,
  shouldReconnect,
  signRealtimeToken,
  verifyRealtimeToken,
} from '../src/realtime/index.js';

const SECRET = 'test-secret-value-at-least-16-chars-long';

const claims = {
  sub: 'usr_aaaaaaaaaaaaaaaaaaaaaaaa',
  room: 'playground:pgd_bbbbbbbbbbbbbbbbbbbbbbbb',
  kind: 'playground' as const,
  pid: 'pgd_bbbbbbbbbbbbbbbbbbbbbbbb',
  wid: 'wsp_cccccccccccccccccccccccc',
  oid: 'org_dddddddddddddddddddddddd',
  role: 'PARTICIPANT' as const,
  wrole: 'MEMBER' as const,
  name: 'Rahul',
  avatar: null,
  color: '#3d7fbf',
};

describe('room ids', () => {
  it('round-trips a valid room id', () => {
    const id = roomId('document', 'doc_aaaaaaaaaaaaaaaaaaaaaaaa');
    expect(parseRoomId(id)).toEqual({ kind: 'document', entityId: 'doc_aaaaaaaaaaaaaaaaaaaaaaaa' });
  });

  it('rejects an unknown room kind', () => {
    expect(parseRoomId('admin:pgd_aaaaaaaaaaaaaaaaaaaaaaaa')).toBeNull();
  });

  it('rejects a malformed entity id before it can reach a query', () => {
    expect(parseRoomId('playground:../../etc/passwd')).toBeNull();
    expect(parseRoomId("playground:1' OR '1'='1")).toBeNull();
    expect(parseRoomId('playground:')).toBeNull();
    expect(parseRoomId('playground')).toBeNull();
    expect(parseRoomId(':pgd_aaaaaaaaaaaaaaaaaaaaaaaa')).toBeNull();
  });
});

describe('realtime tokens', () => {
  it('signs and verifies a token', async () => {
    const token = await signRealtimeToken(claims, SECRET, 120);
    const result = await verifyRealtimeToken(token, SECRET);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims.sub).toBe(claims.sub);
      expect(result.claims.room).toBe(claims.room);
      expect(result.claims.exp - result.claims.iat).toBe(120);
      expect(result.claims.jti.length).toBeGreaterThan(0);
    }
  });

  it('rejects a token signed with a different secret', async () => {
    const token = await signRealtimeToken(claims, SECRET, 120);
    const result = await verifyRealtimeToken(token, 'a-completely-different-secret-value');
    expect(result).toEqual({ ok: false, reason: 'bad-signature' });
  });

  it('rejects a tampered payload', async () => {
    const token = await signRealtimeToken(claims, SECRET, 120);
    const [header, payload, signature] = token.split('.') as [string, string, string];
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    decoded.role = 'HOST';
    const forged = Buffer.from(JSON.stringify(decoded)).toString('base64url');
    const result = await verifyRealtimeToken(`${header}.${forged}.${signature}`, SECRET);
    expect(result).toEqual({ ok: false, reason: 'bad-signature' });
  });

  it('rejects an expired token', async () => {
    const token = await signRealtimeToken(claims, SECRET, 15);
    // Minimum TTL is clamped to 15s; simulate expiry by moving the clock.
    const realNow = Date.now;
    Date.now = () => realNow() + 60_000;
    try {
      const result = await verifyRealtimeToken(token, SECRET);
      expect(result).toEqual({ ok: false, reason: 'expired' });
    } finally {
      Date.now = realNow;
    }
  });

  it('rejects a structurally malformed token', async () => {
    expect(await verifyRealtimeToken('not-a-token', SECRET)).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyRealtimeToken('a.b', SECRET)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('rejects an alg=none downgrade attempt', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ ...claims, iat: 0, exp: 9e9, jti: 'x' })).toString(
      'base64url',
    );
    const result = await verifyRealtimeToken(`${header}.${payload}.`, SECRET);
    expect(result.ok).toBe(false);
  });

  it('refuses to sign with a weak secret', async () => {
    await expect(signRealtimeToken(claims, 'short', 120)).rejects.toThrow(/at least 16 characters/);
  });
});

describe('presence colours', () => {
  it('is deterministic for a given user', () => {
    expect(presenceColorFor('usr_abc')).toBe(presenceColorFor('usr_abc'));
  });

  it('returns a valid hex colour', () => {
    expect(presenceColorFor('usr_xyz')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('spreads users across the palette', () => {
    const colors = new Set(
      Array.from({ length: 60 }, (_, i) => presenceColorFor(`usr_user_number_${i}`)),
    );
    expect(colors.size).toBeGreaterThan(5);
  });
});

describe('close-code policy', () => {
  it('does not reconnect after eviction or access loss', () => {
    expect(shouldReconnect(CLOSE_CODE.EVICTED)).toBe(false);
    expect(shouldReconnect(CLOSE_CODE.FORBIDDEN)).toBe(false);
    expect(shouldReconnect(CLOSE_CODE.BAD_ORIGIN)).toBe(false);
  });

  it('reconnects after transient failures', () => {
    expect(shouldReconnect(CLOSE_CODE.STALE)).toBe(true);
    expect(shouldReconnect(CLOSE_CODE.GOING_AWAY)).toBe(true);
    expect(shouldReconnect(CLOSE_CODE.RATE_LIMITED)).toBe(true);
  });

  it('fetches a fresh token only when the old one is the problem', () => {
    expect(needsNewToken(CLOSE_CODE.UNAUTHENTICATED)).toBe(true);
    expect(needsNewToken(CLOSE_CODE.STALE)).toBe(true);
    expect(needsNewToken(CLOSE_CODE.GOING_AWAY)).toBe(false);
  });
});

describe('realtime budget', () => {
  it('caps presence publishing well below display refresh rate', () => {
    // §11/§44: cursor traffic must not scale with frame rate.
    expect(REALTIME_BUDGET.presenceHz).toBeLessThanOrEqual(30);
    expect(REALTIME_BUDGET.broadcastTickMs).toBeGreaterThanOrEqual(16);
  });

  it('expires presence faster than the idle timeout so ghosts disappear', () => {
    expect(REALTIME_BUDGET.presenceTtlMs).toBeLessThanOrEqual(REALTIME_BUDGET.idleTimeoutMs);
    expect(REALTIME_BUDGET.pingIntervalMs).toBeLessThan(REALTIME_BUDGET.idleTimeoutMs);
  });
});
