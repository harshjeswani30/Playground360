import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadRootEnv } from '@playground/shared/env';

loadRootEnv();

/**
 * Authentication integration tests.
 *
 * These exercise the real credential path against a real database: password
 * hashing, throttling, verification gating and session creation. `next/headers`
 * is the only thing mocked, because `cookies()` needs a request context that
 * does not exist outside a route handler — the cookie *values* are still
 * asserted, so the test verifies what would actually be set.
 *
 * Backed by supabase-js (the app moved off Prisma): timestamps come back from
 * PostgREST as ISO strings, so any column compared as a Date is wrapped in
 * `new Date(...)` at the read.
 */

const cookieJar = new Map<string, { value: string; options: Record<string, unknown> }>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const entry = cookieJar.get(name);
      return entry ? { name, value: entry.value } : undefined;
    },
    set: (name: string, value: string, options: Record<string, unknown> = {}) => {
      cookieJar.set(name, { value, options });
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
    has: (name: string) => cookieJar.has(name),
  }),
  headers: async () => new Headers(),
}));

const { supabase } = await import('@playground/db');
const { createId, presenceColorFor } = await import('@playground/shared');
type AppError = import('@playground/shared').AppError;
const { hashPassword, verifyPassword, needsRehash } = await import('../src/lib/auth/password');
const { signInWithCredentials, isThrottled } = await import('../src/lib/auth/credentials');
const { createUserSession, destroyAllSessions, destroyCurrentSession, sessionCookieName } =
  await import('../src/lib/auth/session');

const databaseAvailable = await (async () => {
  try {
    const { error } = await supabase.from('users').select('id', { head: true, count: 'exact' });
    if (error) throw error;
    return true;
  } catch {
    // eslint-disable-next-line no-console
    console.warn('\n  Skipping auth integration tests: no database reachable (check SUPABASE_URL/SUPABASE_SECRET_KEY).\n');
    return false;
  }
})();

const maybe = () => (databaseAvailable ? it : it.skip);

const PASSWORD = 'correct-horse-battery-staple';
const suffix = Date.now();

const users = {
  verified: { id: createId('user'), email: `auth-verified-${suffix}@test.local` },
  unverified: { id: createId('user'), email: `auth-unverified-${suffix}@test.local` },
  disabled: { id: createId('user'), email: `auth-disabled-${suffix}@test.local` },
  throttled: { id: createId('user'), email: `auth-throttled-${suffix}@test.local` },
  legacy: { id: createId('user'), email: `auth-legacy-${suffix}@test.local` },
};

/** Counts session rows for a user (PostgREST head count). */
async function countSessions(userId: string): Promise<number> {
  const { count } = await supabase
    .from('sessions')
    .select('*', { count: 'exact', head: true })
    .eq('userId', userId);
  return count ?? 0;
}

async function deleteSessions(userId: string): Promise<void> {
  await supabase.from('sessions').delete().eq('userId', userId);
}

beforeAll(async () => {
  if (!databaseAvailable) return;

  const passwordHash = await hashPassword(PASSWORD);

  const { error } = await supabase.from('users').insert([
    {
      id: users.verified.id,
      email: users.verified.email,
      name: 'Verified User',
      passwordHash,
      emailVerified: new Date().toISOString(),
      color: presenceColorFor(users.verified.id),
    },
    {
      id: users.unverified.id,
      email: users.unverified.email,
      name: 'Unverified User',
      passwordHash,
      emailVerified: null,
      color: presenceColorFor(users.unverified.id),
    },
    {
      id: users.disabled.id,
      email: users.disabled.email,
      name: 'Disabled User',
      passwordHash,
      emailVerified: new Date().toISOString(),
      disabledAt: new Date().toISOString(),
      color: presenceColorFor(users.disabled.id),
    },
    {
      id: users.throttled.id,
      email: users.throttled.email,
      name: 'Throttled User',
      passwordHash,
      emailVerified: new Date().toISOString(),
      color: presenceColorFor(users.throttled.id),
    },
    {
      id: users.legacy.id,
      email: users.legacy.email,
      name: 'Legacy Hash User',
      // Deliberately a scrypt hash, to exercise the upgrade path.
      passwordHash: await makeScryptHash(PASSWORD),
      emailVerified: new Date().toISOString(),
      color: presenceColorFor(users.legacy.id),
    },
  ]);
  if (error) throw error;
}, 60_000);

afterAll(async () => {
  if (!databaseAvailable) return;
  const ids = Object.values(users).map((user) => user.id);
  await supabase.from('login_attempts').delete().in('userId', ids);
  await supabase.from('login_attempts').delete().like('email', `%-${suffix}@test.local`);
  await supabase.from('users').delete().in('id', ids);
}, 30_000);

async function makeScryptHash(password: string): Promise<string> {
  const { randomBytes, scryptSync } = await import('node:crypto');
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${derived.toString('base64')}`;
}

// ---------------------------------------------------------------------------

describe('password hashing', () => {
  it('produces an Argon2id hash that verifies', async () => {
    const hash = await hashPassword('a-sufficiently-long-password');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'a-sufficiently-long-password')).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await hashPassword('the-right-password-here');
    expect(await verifyPassword(hash, 'the-wrong-password-here')).toBe(false);
  });

  it('produces a different hash for the same password each time', async () => {
    const a = await hashPassword('same-password-twice-over');
    const b = await hashPassword('same-password-twice-over');
    expect(a).not.toBe(b);
  });

  it('verifies a legacy scrypt hash', async () => {
    const hash = await makeScryptHash('legacy-password-value');
    expect(await verifyPassword(hash, 'legacy-password-value')).toBe(true);
    expect(await verifyPassword(hash, 'wrong-password-value')).toBe(false);
  });

  it('flags a scrypt hash for upgrade but not an Argon2id one', async () => {
    expect(needsRehash(await makeScryptHash('x'))).toBe(true);
    expect(needsRehash(await hashPassword('a-long-enough-password'))).toBe(false);
    expect(needsRehash(null)).toBe(false);
  });

  it('treats a missing or corrupt hash as a failed verification', async () => {
    expect(await verifyPassword(null, 'anything')).toBe(false);
    expect(await verifyPassword('not-a-real-hash', 'anything')).toBe(false);
    expect(await verifyPassword('$argon2id$garbage', 'anything')).toBe(false);
  });
});

describe('credential sign-in', () => {
  maybe()('signs in a verified user and creates a session row plus cookie', async () => {
    cookieJar.clear();

    const outcome = await signInWithCredentials(
      { email: users.verified.email, password: PASSWORD },
      { ip: '203.0.113.10', userAgent: 'vitest' },
    );

    expect(outcome.userId).toBe(users.verified.id);

    // A real, revocable session row — not a stateless token.
    const { data: sessions } = await supabase
      .from('sessions')
      .select('*')
      .eq('userId', users.verified.id);
    expect(sessions).toHaveLength(1);
    expect(new Date(sessions![0]!.expires).getTime()).toBeGreaterThan(Date.now());
    // The IP is stored only as a hash.
    expect(sessions![0]!.ipHash).not.toContain('203.0.113');
    expect(sessions![0]!.ipHash).toMatch(/^[a-f0-9]{32}$/);

    const cookie = cookieJar.get(sessionCookieName());
    expect(cookie?.value).toBe(sessions![0]!.sessionToken);
    expect(cookie?.options.httpOnly).toBe(true);
    expect(cookie?.options.sameSite).toBe('lax');

    await deleteSessions(users.verified.id);
  });

  maybe()('records a successful attempt', async () => {
    cookieJar.clear();
    await signInWithCredentials({ email: users.verified.email, password: PASSWORD });

    const { data: attempt } = await supabase
      .from('login_attempts')
      .select('*')
      .eq('email', users.verified.email)
      .eq('successful', true)
      .order('createdAt', { ascending: false })
      .limit(1)
      .maybeSingle();
    expect(attempt).not.toBeNull();
    expect(attempt?.userId).toBe(users.verified.id);

    await deleteSessions(users.verified.id);
  });

  maybe()('rejects a wrong password with a generic message', async () => {
    await expect(
      signInWithCredentials({ email: users.verified.email, password: 'definitely-not-it' }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    const { data: attempt } = await supabase
      .from('login_attempts')
      .select('*')
      .eq('email', users.verified.email)
      .eq('successful', false)
      .order('createdAt', { ascending: false })
      .limit(1)
      .maybeSingle();
    expect(attempt?.reason).toBe('bad-password');
  });

  maybe()('gives the same error for an unknown address as for a wrong password', async () => {
    let unknownMessage = '';
    let wrongMessage = '';

    try {
      await signInWithCredentials({ email: `nobody-${suffix}@test.local`, password: PASSWORD });
    } catch (error) {
      unknownMessage = (error as AppError).message;
    }

    try {
      await signInWithCredentials({ email: users.verified.email, password: 'wrong-password-here' });
    } catch (error) {
      wrongMessage = (error as AppError).message;
    }

    // Account enumeration must not be possible from the response.
    expect(unknownMessage).toBe(wrongMessage);
    expect(unknownMessage.length).toBeGreaterThan(0);
  });

  maybe()('refuses an unverified account and says why', async () => {
    await expect(
      signInWithCredentials({ email: users.unverified.email, password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    expect(await countSessions(users.unverified.id)).toBe(0);
  });

  maybe()('refuses a disabled account', async () => {
    await expect(
      signInWithCredentials({ email: users.disabled.email, password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    const { data: attempt } = await supabase
      .from('login_attempts')
      .select('*')
      .eq('email', users.disabled.email)
      .order('createdAt', { ascending: false })
      .limit(1)
      .maybeSingle();
    expect(attempt?.reason).toBe('disabled');
    expect(await countSessions(users.disabled.id)).toBe(0);
  });

  maybe()('upgrades a legacy scrypt hash to Argon2id on successful sign-in', async () => {
    cookieJar.clear();

    const { data: before } = await supabase
      .from('users')
      .select('passwordHash')
      .eq('id', users.legacy.id)
      .maybeSingle();
    expect(before?.passwordHash?.startsWith('scrypt$')).toBe(true);

    await signInWithCredentials({ email: users.legacy.email, password: PASSWORD });

    const { data: after } = await supabase
      .from('users')
      .select('passwordHash')
      .eq('id', users.legacy.id)
      .maybeSingle();
    expect(after?.passwordHash?.startsWith('$argon2id$')).toBe(true);

    // And the same password still works against the upgraded hash.
    await deleteSessions(users.legacy.id);
    cookieJar.clear();
    await expect(
      signInWithCredentials({ email: users.legacy.email, password: PASSWORD }),
    ).resolves.toMatchObject({ userId: users.legacy.id });

    await deleteSessions(users.legacy.id);
  });
});

describe('throttling', () => {
  maybe()('locks out after repeated failures for one email', async () => {
    const ip = '198.51.100.7';

    // Eight failures is the per-email threshold.
    for (let i = 0; i < 8; i += 1) {
      await signInWithCredentials(
        { email: users.throttled.email, password: `wrong-password-${i}` },
        { ip },
      ).catch(() => undefined);
    }

    // The next attempt is refused before the password is even checked, so even
    // the correct password does not get through.
    await expect(
      signInWithCredentials({ email: users.throttled.email, password: PASSWORD }, { ip }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });

    const { hashIp } = await import('@playground/db');
    expect(await isThrottled(users.throttled.email, hashIp(ip))).toBe(true);
  }, 30_000);

  maybe()('does not throttle an unrelated account from a different address', async () => {
    const { hashIp } = await import('@playground/db');
    expect(await isThrottled(`unrelated-${suffix}@test.local`, hashIp('192.0.2.55'))).toBe(false);
  });
});

describe('session lifecycle', () => {
  maybe()('destroys the current session and clears the cookie', async () => {
    cookieJar.clear();
    await createUserSession(users.verified.id, { ip: '203.0.113.20', userAgent: 'vitest' });

    expect(cookieJar.has(sessionCookieName())).toBe(true);
    expect(await countSessions(users.verified.id)).toBe(1);

    await destroyCurrentSession();

    expect(cookieJar.has(sessionCookieName())).toBe(false);
    expect(await countSessions(users.verified.id)).toBe(0);
  });

  maybe()('signs out everywhere while keeping the current device', async () => {
    cookieJar.clear();
    await deleteSessions(users.verified.id);

    // Two other devices, then the current one.
    const { error } = await supabase.from('sessions').insert([
      {
        id: createId('session'),
        sessionToken: `other-a-${suffix}`,
        userId: users.verified.id,
        expires: new Date(Date.now() + 86_400_000).toISOString(),
      },
      {
        id: createId('session'),
        sessionToken: `other-b-${suffix}`,
        userId: users.verified.id,
        expires: new Date(Date.now() + 86_400_000).toISOString(),
      },
    ]);
    if (error) throw error;
    const current = await createUserSession(users.verified.id);

    const removed = await destroyAllSessions(users.verified.id, { keepCurrent: true });
    expect(removed).toBe(2);

    const { data: remaining } = await supabase
      .from('sessions')
      .select('*')
      .eq('userId', users.verified.id);
    expect(remaining).toHaveLength(1);
    expect(remaining![0]!.sessionToken).toBe(current.token);

    await deleteSessions(users.verified.id);
  });

  maybe()('removes every session when the current one is not preserved', async () => {
    cookieJar.clear();
    await createUserSession(users.verified.id);
    await createUserSession(users.verified.id);

    const removed = await destroyAllSessions(users.verified.id);
    expect(removed).toBeGreaterThanOrEqual(2);
    expect(await countSessions(users.verified.id)).toBe(0);
  });
});
