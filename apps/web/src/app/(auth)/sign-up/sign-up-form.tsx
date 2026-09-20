'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { signUpAction } from '@/lib/actions/auth';
import {
  AuthFooterLink,
  Divider,
  FieldError,
  FormBanner,
  GoogleButton,
  PasswordField,
  SubmitButton,
} from '../form-parts';

export function SignUpForm() {
  const searchParams = useSearchParams();
  const inviteToken = searchParams.get('invite') ?? '';
  const [result, formAction] = useActionState(signUpAction, null);

  // Sign-up deliberately reports success without confirming whether the
  // address was new, so the page cannot be used to test for existing accounts.
  if (result?.ok) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Check your email</h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--color-ink-soft)]">
          We sent a confirmation link to <strong className="text-[var(--color-ink)]">{result.data.email}</strong>.
          Open it to finish setting up your account.
        </p>
        <div className="mt-6 rounded-[var(--radius-control)] border border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-4 py-3 text-[13px] leading-relaxed text-[var(--color-ink-soft)]">
          Running locally? Verification emails are delivered to Mailpit at{' '}
          <a href="http://localhost:8025" target="_blank" rel="noreferrer" className="font-medium underline">
            localhost:8025
          </a>
          .
        </div>
        <AuthFooterLink prompt="Already confirmed?" href="/sign-in" label="Sign in" />
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Create your account</h1>
      <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
        {inviteToken
          ? 'Create an account to accept your invitation.'
          : 'Start a classroom, a team room or a project workspace.'}
      </p>

      <div className="mt-7">
        <GoogleButton redirectTo={inviteToken ? `/invite/${inviteToken}` : '/dashboard'} />
        <Divider label="or" />

        <form action={formAction} className="space-y-4">
          <FormBanner result={result} />
          {inviteToken ? <input type="hidden" name="inviteToken" value={inviteToken} /> : null}

          <div>
            <label htmlFor="name" className="label">
              Full name
            </label>
            <input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              required
              autoFocus
              placeholder="Anita Sharma"
              aria-invalid={result?.ok === false && result.fieldErrors?.name ? 'true' : undefined}
              className="field"
            />
            <FieldError errors={result?.ok === false ? result.fieldErrors?.name : undefined} />
          </div>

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
              placeholder="you@school.edu"
              aria-invalid={result?.ok === false && result.fieldErrors?.email ? 'true' : undefined}
              className="field"
            />
            <FieldError errors={result?.ok === false ? result.fieldErrors?.email : undefined} />
          </div>

          <PasswordField
            name="password"
            label="Password"
            autoComplete="new-password"
            hint="At least 12 characters. Longer is stronger than complicated."
            errors={result?.ok === false ? result.fieldErrors?.password : undefined}
          />

          <PasswordField
            name="confirmPassword"
            label="Confirm password"
            autoComplete="new-password"
            errors={result?.ok === false ? result.fieldErrors?.confirmPassword : undefined}
          />

          <SubmitButton label="Create account" pendingLabel="Creating account…" />
        </form>
      </div>

      <p className="mt-5 text-center text-xs leading-relaxed text-[var(--color-ink-faint)]">
        By creating an account you agree that activity inside a playground may be recorded for its members
        and, where a host enables it, analysed by AI supervision.
      </p>

      <AuthFooterLink prompt="Already have an account?" href="/sign-in" label="Sign in" />
    </>
  );
}
