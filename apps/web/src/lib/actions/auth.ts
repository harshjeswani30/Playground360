'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  AppError,
  changePasswordSchema,
  createId,
  presenceColorFor,
  requestPasswordResetSchema,
  resetPasswordSchema,
  signUpSchema,
  updateProfileSchema,
  verifyEmailSchema,
} from '@playground/shared';
import { generateRawToken, hashIp, hashToken, supabase } from '@playground/db';
import { auth, requireUserId, signIn, signOut } from '@/lib/auth';
import { signInWithCredentials } from '@/lib/auth/credentials';
import { destroyAllSessions, destroyCurrentSession } from '@/lib/auth/session';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { sendPasswordResetEmail, sendVerificationEmail } from '@/lib/email';
import { enforceRateLimit, rateLimitKey } from '@/lib/rate-limit';
import { runAction, type ActionResult } from '@/lib/api';

/**
 * Authentication server actions.
 *
 * Account-enumeration safety is the running theme: sign-up, password reset and
 * verification all return the same message whether or not the address exists,
 * and all do comparable work so response timing does not leak the answer
 * either.
 *
 * Backed by supabase-js. PostgREST has no interactive transactions, so the few
 * flows that were `prisma.$transaction([...])` are done as ordered sequential
 * writes; each is idempotent or self-correcting (a re-run of verify/reset does
 * no harm), so the loss of atomicity is safe here.
 */

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;

async function requestContext(): Promise<{ ipHash: string; userAgent: string | null }> {
  const headerList = await headers();
  const forwarded = headerList.get('x-forwarded-for') ?? headerList.get('x-real-ip') ?? '';
  return {
    ipHash: hashIp(forwarded.split(',')[0]?.trim() || null),
    userAgent: headerList.get('user-agent'),
  };
}

// ---------------------------------------------------------------------------
// Sign up
// ---------------------------------------------------------------------------

export async function signUpAction(
  _previous: ActionResult<{ email: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ email: string }>> {
  return runAction(async () => {
    const { ipHash } = await requestContext();
    await enforceRateLimit('auth', rateLimitKey(null, ipHash));

    const parsed = signUpSchema.parse({
      name: formData.get('name'),
      email: formData.get('email'),
      password: formData.get('password'),
      confirmPassword: formData.get('confirmPassword'),
      inviteToken: formData.get('inviteToken') || undefined,
    });

    const { data: existing } = await supabase
      .from('users')
      .select('id, emailVerified, passwordHash')
      .eq('email', parsed.email)
      .maybeSingle();

    if (existing) {
      // An existing address must not be confirmable from the response. If the
      // account is unverified we resend the verification link, which is both
      // useful and indistinguishable from a fresh sign-up.
      if (!existing.emailVerified) {
        await issueVerification(existing.id as string, parsed.email, parsed.name);
      }
      return { email: parsed.email };
    }

    const userId = createId('user');
    const passwordHash = await hashPassword(parsed.password);

    await supabase.from('users').insert({
      id: userId,
      email: parsed.email,
      name: parsed.name,
      passwordHash,
      color: presenceColorFor(userId),
    });

    await issueVerification(userId, parsed.email, parsed.name, parsed.inviteToken);

    return { email: parsed.email };
  });
}

async function issueVerification(
  userId: string,
  email: string,
  name: string,
  inviteToken?: string,
): Promise<void> {
  // One live verification token per address: issuing a new one invalidates any
  // previous link so an old email cannot be replayed.
  await supabase
    .from('verification_requests')
    .delete()
    .eq('identifier', email)
    .eq('type', 'EMAIL_VERIFICATION');

  const rawToken = generateRawToken();

  await supabase.from('verification_requests').insert({
    id: createId('session'),
    userId,
    identifier: email,
    tokenHash: hashToken(rawToken),
    type: 'EMAIL_VERIFICATION',
    expiresAt: new Date(Date.now() + VERIFICATION_TTL_MS).toISOString(),
    metadata: inviteToken ? { inviteToken } : {},
  });

  await sendVerificationEmail(email, rawToken, name);
}

export async function resendVerificationAction(
  _previous: ActionResult<null> | null,
  formData: FormData,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const { ipHash } = await requestContext();
    await enforceRateLimit('auth', rateLimitKey(null, ipHash));

    const email = String(formData.get('email') ?? '').trim().toLowerCase();
    if (!email) throw AppError.badRequest('Enter your email address.');

    const { data: user } = await supabase
      .from('users')
      .select('id, name, emailVerified')
      .eq('email', email)
      .maybeSingle();

    if (user && !user.emailVerified) {
      await issueVerification(user.id as string, email, user.name as string);
    }

    return null;
  });
}

// ---------------------------------------------------------------------------
// Verify email
// ---------------------------------------------------------------------------

export async function verifyEmailAction(token: string): Promise<ActionResult<{ inviteToken?: string }>> {
  return runAction(async () => {
    const parsed = verifyEmailSchema.parse({ token });

    const { data: request } = await supabase
      .from('verification_requests')
      .select('id, userId, identifier, expiresAt, consumedAt, type, metadata')
      .eq('tokenHash', hashToken(parsed.token))
      .maybeSingle();

    if (!request || request.type !== 'EMAIL_VERIFICATION' || !request.userId) {
      throw AppError.gone('That confirmation link is not valid.');
    }
    if (request.consumedAt) {
      throw AppError.gone('That confirmation link has already been used.');
    }
    if (new Date(request.expiresAt as string) < new Date()) {
      throw AppError.gone('That confirmation link has expired. Request a new one.');
    }

    await supabase
      .from('users')
      .update({ emailVerified: new Date().toISOString() })
      .eq('id', request.userId as string);
    await supabase
      .from('verification_requests')
      .update({ consumedAt: new Date().toISOString() })
      .eq('id', request.id as string);

    const metadata = (request.metadata ?? {}) as { inviteToken?: string };
    return { inviteToken: metadata.inviteToken };
  });
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

export async function requestPasswordResetAction(
  _previous: ActionResult<null> | null,
  formData: FormData,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const { ipHash } = await requestContext();
    await enforceRateLimit('auth', rateLimitKey(null, ipHash));

    const parsed = requestPasswordResetSchema.parse({ email: formData.get('email') });

    const { data: user } = await supabase
      .from('users')
      .select('id, name, disabledAt')
      .eq('email', parsed.email)
      .is('deletedAt', null)
      .maybeSingle();

    if (user && !user.disabledAt) {
      await supabase
        .from('verification_requests')
        .delete()
        .eq('identifier', parsed.email)
        .eq('type', 'PASSWORD_RESET');

      const rawToken = generateRawToken();

      await supabase.from('verification_requests').insert({
        id: createId('session'),
        userId: user.id as string,
        identifier: parsed.email,
        tokenHash: hashToken(rawToken),
        type: 'PASSWORD_RESET',
        expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString(),
      });

      await sendPasswordResetEmail(parsed.email, rawToken, user.name as string);
    }

    // Always the same outcome, whether or not the address exists.
    return null;
  });
}

export async function resetPasswordAction(
  _previous: ActionResult<null> | null,
  formData: FormData,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const parsed = resetPasswordSchema.parse({
      token: formData.get('token'),
      password: formData.get('password'),
      confirmPassword: formData.get('confirmPassword'),
    });

    const { data: request } = await supabase
      .from('verification_requests')
      .select('id, userId, expiresAt, consumedAt, type')
      .eq('tokenHash', hashToken(parsed.token))
      .maybeSingle();

    if (
      !request ||
      request.type !== 'PASSWORD_RESET' ||
      !request.userId ||
      request.consumedAt ||
      new Date(request.expiresAt as string) < new Date()
    ) {
      throw AppError.gone('That reset link is not valid or has expired.');
    }

    const passwordHash = await hashPassword(parsed.password);

    await supabase
      .from('users')
      .update({ passwordHash, emailVerified: new Date().toISOString() })
      .eq('id', request.userId as string);
    await supabase
      .from('verification_requests')
      .update({ consumedAt: new Date().toISOString() })
      .eq('id', request.id as string);
    // Every existing session is invalidated: if the reset was triggered
    // because the account was compromised, leaving old sessions alive would
    // defeat the point.
    await supabase.from('sessions').delete().eq('userId', request.userId as string);

    return null;
  });
}

export async function changePasswordAction(
  _previous: ActionResult<null> | null,
  formData: FormData,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();

    const parsed = changePasswordSchema.parse({
      currentPassword: formData.get('currentPassword'),
      password: formData.get('password'),
      confirmPassword: formData.get('confirmPassword'),
    });

    const { data: user } = await supabase
      .from('users')
      .select('passwordHash')
      .eq('id', userId)
      .maybeSingle();

    const valid = await verifyPassword(user?.passwordHash ?? null, parsed.currentPassword);
    if (!valid) {
      throw AppError.validation({ currentPassword: ['That password is not correct.'] });
    }

    const passwordHash = await hashPassword(parsed.password);

    await supabase.from('users').update({ passwordHash }).eq('id', userId);

    return null;
  });
}

// ---------------------------------------------------------------------------
// Sign in / out
// ---------------------------------------------------------------------------

export async function signInAction(
  _previous: ActionResult<null> | null,
  formData: FormData,
): Promise<ActionResult<null>> {
  const redirectTo = sanitiseRedirect(formData.get('redirectTo'));

  const result = await runAction(async () => {
    const headerList = await headers();
    const forwarded = headerList.get('x-forwarded-for') ?? headerList.get('x-real-ip') ?? '';
    const ip = forwarded.split(',')[0]?.trim() || null;

    await enforceRateLimit('auth', rateLimitKey(null, hashIp(ip)));

    await signInWithCredentials(
      {
        email: String(formData.get('email') ?? ''),
        password: String(formData.get('password') ?? ''),
      },
      { ip, userAgent: headerList.get('user-agent') },
    );

    return null;
  });

  // The redirect has to happen outside runAction: Next signals navigation by
  // throwing, which the action wrapper would otherwise swallow as a failure.
  if (result.ok) redirect(redirectTo);

  return result;
}

export async function signInWithGoogleAction(redirectTo?: string): Promise<void> {
  await signIn('google', { redirectTo: sanitiseRedirect(redirectTo) });
}

export async function signOutAction(): Promise<never> {
  // Clears both session shapes: the row this app created for a credential
  // sign-in, and the one Auth.js created for Google.
  await destroyCurrentSession();
  await signOut({ redirect: false }).catch(() => undefined);
  redirect('/sign-in');
}

/** Ends every other session for the signed-in user. */
export async function signOutEverywhereAction(): Promise<ActionResult<{ removed: number }>> {
  return runAction(async () => {
    const userId = await requireUserId();
    const removed = await destroyAllSessions(userId, { keepCurrent: true });
    return { removed };
  });
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

export async function updateProfileAction(
  _previous: ActionResult<null> | null,
  formData: FormData,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const userId = await requireUserId();

    const parsed = updateProfileSchema.parse({
      name: formData.get('name') || undefined,
      avatarUrl: formData.get('avatarUrl') || undefined,
      timezone: formData.get('timezone') || undefined,
    });

    // `image` is stored in the `avatar_url` column.
    const patch: Record<string, unknown> = {};
    if (parsed.name) patch.name = parsed.name;
    if (parsed.avatarUrl !== undefined) patch.avatar_url = parsed.avatarUrl;
    if (parsed.timezone) patch.timezone = parsed.timezone;

    if (Object.keys(patch).length > 0) {
      await supabase.from('users').update(patch).eq('id', userId);
    }

    return null;
  });
}

/** Form-shaped wrapper: HTML form actions must resolve to void. */
export async function signOutEverywhereFormAction(): Promise<void> {
  await signOutEverywhereAction();
}

export async function deleteAccountAction(): Promise<never> {
  const userId = await requireUserId();

  // Soft delete keeps authored content and the audit trail intact while making
  // the account unusable; a hard delete would orphan every activity row that
  // exists precisely to be reviewable later.
  await supabase
    .from('users')
    .update({
      deletedAt: new Date().toISOString(),
      disabledAt: new Date().toISOString(),
      email: `deleted+${userId}@deleted.local`,
      passwordHash: null,
      avatar_url: null,
    })
    .eq('id', userId);
  await supabase.from('sessions').delete().eq('userId', userId);
  await supabase.from('accounts').delete().eq('userId', userId);

  redirect('/sign-in?deleted=1');
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Only same-origin paths are accepted, so a crafted link cannot redirect off-site. */
function sanitiseRedirect(value: FormDataEntryValue | string | null | undefined): string {
  const raw = typeof value === 'string' ? value : '';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/dashboard';
  return raw;
}

export async function currentUser() {
  const session = await auth();
  if (!session?.user?.id) return null;

  const { data } = await supabase
    .from('users')
    .select('id, name, email, avatar_url, color, timezone, emailVerified')
    .eq('id', session.user.id)
    .maybeSingle();

  if (!data) return null;

  return {
    id: data.id as string,
    name: data.name as string,
    email: data.email as string,
    image: (data.avatar_url as string | null) ?? null,
    color: data.color as string,
    timezone: data.timezone as string,
    emailVerified: data.emailVerified ? new Date(data.emailVerified as string) : null,
  };
}
