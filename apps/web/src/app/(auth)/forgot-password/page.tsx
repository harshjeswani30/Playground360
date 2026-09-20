'use client';

import { useActionState } from 'react';
import { requestPasswordResetAction } from '@/lib/actions/auth';
import { AuthFooterLink, FieldError, FormBanner, SubmitButton } from '../form-parts';

export default function ForgotPasswordPage() {
  const [result, formAction] = useActionState(requestPasswordResetAction, null);

  if (result?.ok) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Check your email</h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--color-ink-soft)]">
          If that address belongs to an account, a password reset link is on its way. It expires in one hour.
        </p>
        <AuthFooterLink prompt="Remembered it?" href="/sign-in" label="Back to sign in" />
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Reset your password</h1>
      <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
        Enter the email you signed up with and we will send you a reset link.
      </p>

      <form action={formAction} className="mt-7 space-y-4">
        <FormBanner result={result} />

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
            className="field"
          />
          <FieldError errors={result?.ok === false ? result.fieldErrors?.email : undefined} />
        </div>

        <SubmitButton label="Send reset link" pendingLabel="Sending…" />
      </form>

      <AuthFooterLink prompt="Remembered it?" href="/sign-in" label="Back to sign in" />
    </>
  );
}
