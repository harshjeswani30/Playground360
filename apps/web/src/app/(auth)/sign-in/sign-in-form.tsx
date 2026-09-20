'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { signInAction } from '@/lib/actions/auth';
import {
  AuthFooterLink,
  Divider,
  FieldError,
  FormBanner,
  GoogleButton,
  PasswordField,
  SubmitButton,
} from '../form-parts';

export function SignInForm() {
  const searchParams = useSearchParams();
  const redirectTo = searchParams.get('redirectTo') ?? '/dashboard';
  const [result, formAction] = useActionState(signInAction, null);

  const justVerified = searchParams.get('verified') === '1';
  const justReset = searchParams.get('reset') === '1';
  const wasDeleted = searchParams.get('deleted') === '1';

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Welcome back</h1>
      <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
        Sign in to your playgrounds, classrooms and team rooms.
      </p>

      {justVerified ? (
        <div className="mt-5 rounded-[var(--radius-control)] border border-[rgb(74_139_92/0.3)] bg-[var(--color-success-soft)] px-3.5 py-2.5 text-sm text-[#2f5c3b]">
          Your email is confirmed. Sign in to continue.
        </div>
      ) : null}

      {justReset ? (
        <div className="mt-5 rounded-[var(--radius-control)] border border-[rgb(74_139_92/0.3)] bg-[var(--color-success-soft)] px-3.5 py-2.5 text-sm text-[#2f5c3b]">
          Your password has been changed. Sign in with your new password.
        </div>
      ) : null}

      {wasDeleted ? (
        <div className="mt-5 rounded-[var(--radius-control)] border border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-3.5 py-2.5 text-sm text-[var(--color-ink-soft)]">
          Your account has been closed.
        </div>
      ) : null}

      <div className="mt-7">
        <GoogleButton redirectTo={redirectTo} />
        <Divider label="or" />

        <form action={formAction} className="space-y-4">
          <FormBanner result={result} />
          <input type="hidden" name="redirectTo" value={redirectTo} />

          <div>
            <label htmlFor="email" className="label">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              autoFocus
              placeholder="you@school.edu"
              aria-invalid={result?.ok === false && result.fieldErrors?.email ? 'true' : undefined}
              className="field"
            />
            <FieldError errors={result?.ok === false ? result.fieldErrors?.email : undefined} />
          </div>

          <div>
            <PasswordField
              name="password"
              label="Password"
              autoComplete="current-password"
              errors={result?.ok === false ? result.fieldErrors?.password : undefined}
            />
            <div className="mt-2 text-right">
              <Link
                href="/forgot-password"
                className="text-[13px] text-[var(--color-ink-soft)] hover:text-[var(--color-accent)] hover:underline"
              >
                Forgot your password?
              </Link>
            </div>
          </div>

          <SubmitButton label="Sign in" pendingLabel="Signing in…" />
        </form>
      </div>

      <AuthFooterLink prompt="New to Playground?" href="/sign-up" label="Create an account" />
    </>
  );
}
