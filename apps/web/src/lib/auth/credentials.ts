import { AppError, createId, presenceColorFor, signInSchema } from '@playground/shared';
import { hashIp, supabase } from '@playground/db';
import { hashPassword, needsRehash, verifyPassword } from './password';
import { createUserSession } from './session';

/**
 * Credential sign-in.
 *
 * Implemented here rather than through an Auth.js provider because the product
 * needs database-backed sessions (see `session.ts` for why), which the
 * Credentials provider cannot issue.
 *
 * Two protections live in this file:
 *
 *   • Throttling, from the `login_attempts` table. Failures are counted per
 *     email and per hashed IP, so credential stuffing is slowed without an
 *     external service and without locking a victim out of their own account
 *     from their own device.
 *
 *   • Uniform failure. Every unsuccessful path returns the same message and
 *     does comparable work, so neither the response body nor its timing
 *     reveals whether an address exists.
 */

const MAX_ATTEMPTS_PER_EMAIL = 8;
const MAX_ATTEMPTS_PER_IP = 20;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

const GENERIC_FAILURE = 'That email and password do not match an account.';

export async function isThrottled(email: string, ipHash: string): Promise<boolean> {
  const since = new Date(Date.now() - ATTEMPT_WINDOW_MS);

  const sinceIso = since.toISOString();
  const [byEmail, byIp] = await Promise.all([
    supabase
      .from('login_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('email', email)
      .eq('successful', false)
      .gte('createdAt', sinceIso),
    supabase
      .from('login_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('ipHash', ipHash)
      .eq('successful', false)
      .gte('createdAt', sinceIso),
  ]);

  return (byEmail.count ?? 0) >= MAX_ATTEMPTS_PER_EMAIL || (byIp.count ?? 0) >= MAX_ATTEMPTS_PER_IP;
}

async function recordAttempt(
  email: string,
  ipHash: string,
  successful: boolean,
  reason?: string,
  userId?: string,
): Promise<void> {
  await supabase
    .from('login_attempts')
    .insert({ id: createId('session'), email, ipHash, successful, reason: reason ?? null, userId: userId ?? null })
    .then(undefined, () => undefined);
}

export interface SignInContext {
  ip?: string | null;
  userAgent?: string | null;
}

export interface SignInOutcome {
  userId: string;
  name: string;
  email: string;
}

/**
 * Verifies credentials and establishes a session.
 *
 * Throws an AppError on failure; the caller turns that into a form error.
 */
export async function signInWithCredentials(
  input: { email: string; password: string },
  context: SignInContext = {},
): Promise<SignInOutcome> {
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) throw AppError.unauthenticated(GENERIC_FAILURE);

  const { email, password } = parsed.data;
  const ipHash = hashIp(context.ip ?? null);

  if (await isThrottled(email, ipHash)) {
    await recordAttempt(email, ipHash, false, 'throttled');
    throw AppError.rateLimited(15 * 60);
  }

  const { data: user } = await supabase
    .from('users')
    .select('id, email, name, color, passwordHash, emailVerified, disabledAt')
    .eq('email', email)
    .is('deletedAt', null)
    .maybeSingle();

  // `verifyPassword` burns comparable time when the hash is missing, so a
  // non-existent account is not distinguishable by response timing.
  const valid = await verifyPassword(user?.passwordHash ?? null, password);

  if (!user || !valid) {
    await recordAttempt(email, ipHash, false, user ? 'bad-password' : 'no-account', user?.id);
    throw AppError.unauthenticated(GENERIC_FAILURE);
  }

  if (user.disabledAt) {
    await recordAttempt(email, ipHash, false, 'disabled', user.id);
    throw AppError.unauthenticated(GENERIC_FAILURE);
  }

  if (!user.emailVerified) {
    await recordAttempt(email, ipHash, false, 'unverified', user.id);
    // This one is specific on purpose: the address is already proven to be the
    // caller's (they know the password), and a generic error would leave them
    // with no way to understand why sign-in fails.
    throw AppError.forbidden('Confirm your email address before signing in.', { reason: 'unverified' });
  }

  // Opportunistic upgrade from the scrypt fallback to Argon2id.
  if (needsRehash(user.passwordHash)) {
    const upgraded = await hashPassword(password).catch(() => null);
    if (upgraded) {
      await supabase
        .from('users')
        .update({ passwordHash: upgraded })
        .eq('id', user.id)
        .then(undefined, () => undefined);
    }
  }

  if (!user.color || user.color === '#3d7fbf') {
    await supabase
      .from('users')
      .update({ color: presenceColorFor(user.id) })
      .eq('id', user.id)
      .then(undefined, () => undefined);
  }

  await createUserSession(user.id, { ip: context.ip, userAgent: context.userAgent });
  await recordAttempt(email, ipHash, true, undefined, user.id);
  await supabase
    .from('users')
    .update({ lastSeenAt: new Date().toISOString() })
    .eq('id', user.id)
    .then(undefined, () => undefined);

  return { userId: user.id, name: user.name, email: user.email };
}
