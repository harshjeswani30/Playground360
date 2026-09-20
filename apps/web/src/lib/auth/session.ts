import { cookies } from 'next/headers';
import { createId, presenceColorFor } from '@playground/shared';
import { generateRawToken, hashIp, supabase } from '@playground/db';

/**
 * Credential sessions.
 *
 * Auth.js v5 cannot issue a *database* session for the Credentials provider:
 * `authorize()` returns a user, but the adapter's `createSession` is never
 * called, so the flow only works with stateless JWTs.
 *
 * Stateless tokens are the wrong trade-off for this product. Removing a
 * participant, suspending a member or disabling an account has to take effect
 * on the next request — with a JWT it would take effect whenever the token
 * happened to expire, which is exactly the window a host is trying to close
 * when they remove someone mid-session.
 *
 * So credential sign-in is handled here: the password is verified, a `Session`
 * row is written through the same table the adapter uses, and the same cookie
 * Auth.js reads is set. Google sign-in still goes through Auth.js normally, and
 * both paths end up with one session row and one cookie format — `auth()` reads
 * either without knowing the difference.
 */

const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Auth.js cookie naming: the `__Secure-` prefix is only valid on HTTPS, so the
 * name itself differs between development and production.
 */
export function sessionCookieName(): string {
  return process.env.NODE_ENV === 'production'
    ? '__Secure-authjs.session-token'
    : 'authjs.session-token';
}

export interface CreatedSession {
  token: string;
  expires: Date;
}

/** Writes a session row and sets the cookie. */
export async function createUserSession(
  userId: string,
  context: { userAgent?: string | null; ip?: string | null } = {},
): Promise<CreatedSession> {
  const token = generateRawToken(48);
  const expires = new Date(Date.now() + SESSION_MAX_AGE_MS);

  await supabase.from('sessions').insert({
    id: createId('session'),
    sessionToken: token,
    userId,
    expires: expires.toISOString(),
    userAgent: context.userAgent?.slice(0, 300) ?? null,
    ipHash: context.ip ? hashIp(context.ip) : null,
  });

  const store = await cookies();
  store.set(sessionCookieName(), token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires,
  });

  return { token, expires };
}

/** Deletes the current session row and clears the cookie. */
export async function destroyCurrentSession(): Promise<void> {
  const store = await cookies();
  const name = sessionCookieName();
  const token = store.get(name)?.value;

  if (token) {
    await supabase
      .from('sessions')
      .delete()
      .eq('sessionToken', token)
      .then(undefined, () => undefined);
  }

  store.delete(name);
}

/** Ends every session for a user except, optionally, the current one. */
export async function destroyAllSessions(
  userId: string,
  options: { keepCurrent?: boolean } = {},
): Promise<number> {
  const store = await cookies();
  const currentToken = options.keepCurrent ? store.get(sessionCookieName())?.value : undefined;

  let query = supabase.from('sessions').delete({ count: 'exact' }).eq('userId', userId);
  if (currentToken) query = query.neq('sessionToken', currentToken);

  const { count } = await query;
  return count ?? 0;
}

/**
 * Ensures a user has a presence colour.
 *
 * OAuth users are created by the adapter, which knows nothing about our own
 * columns, so the colour is assigned on first sight rather than at creation.
 */
export async function ensureUserDefaults(userId: string): Promise<void> {
  const { data: user } = await supabase
    .from('users')
    .select('color')
    .eq('id', userId)
    .maybeSingle();

  if (!user || (user.color && user.color !== '#3d7fbf')) return;

  await supabase
    .from('users')
    .update({ color: presenceColorFor(userId) })
    .eq('id', userId)
    .then(undefined, () => undefined);
}
