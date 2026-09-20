'use client';

import { useActionState, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { resendVerificationAction, verifyEmailAction } from '@/lib/actions/auth';
import { Spinner } from '@/components/ui/primitives';
import { CheckIcon, AlertIcon } from '@/components/ui/icons';
import { AuthFooterLink, FieldError, FormBanner, SubmitButton } from '../form-parts';

type State =
  | { phase: 'idle' }
  | { phase: 'verifying' }
  | { phase: 'verified'; inviteToken?: string }
  | { phase: 'failed'; message: string };

export function VerifyEmailForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get('token');
  const pending = searchParams.get('pending') === '1';

  const [state, setState] = useState<State>({ phase: token ? 'verifying' : 'idle' });
  const [resendResult, resendAction] = useActionState(resendVerificationAction, null);

  useEffect(() => {
    if (!token) return;

    let cancelled = false;

    void verifyEmailAction(token).then((result) => {
      if (cancelled) return;

      if (result.ok) {
        setState({ phase: 'verified', inviteToken: result.data.inviteToken });
        // Give the confirmation a beat to register before moving on.
        window.setTimeout(() => {
          router.replace(
            result.data.inviteToken ? `/invite/${result.data.inviteToken}` : '/sign-in?verified=1',
          );
        }, 1600);
      } else {
        setState({ phase: 'failed', message: result.error });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [token, router]);

  if (state.phase === 'verifying') {
    return (
      <div className="flex flex-col items-center py-8 text-center">
        <Spinner size={26} className="text-[var(--color-accent)]" />
        <p className="mt-4 text-sm text-[var(--color-ink-soft)]">Confirming your email address…</p>
      </div>
    );
  }

  if (state.phase === 'verified') {
    return (
      <div className="flex flex-col items-center py-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-success-soft)] text-[var(--color-success)]">
          <CheckIcon size={24} />
        </span>
        <h1 className="mt-5 text-xl font-semibold text-[var(--color-ink)]">Email confirmed</h1>
        <p className="mt-2 text-sm text-[var(--color-ink-soft)]">Taking you to the next step…</p>
      </div>
    );
  }

  if (state.phase === 'failed') {
    return (
      <>
        <div className="flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
            <AlertIcon size={22} />
          </span>
          <h1 className="mt-5 text-xl font-semibold text-[var(--color-ink)]">That link did not work</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-soft)]">{state.message}</p>
        </div>

        <ResendForm action={resendAction} result={resendResult} />
        <AuthFooterLink prompt="Remembered your details?" href="/sign-in" label="Sign in" />
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
        {pending ? 'Confirm your email first' : 'Confirm your email'}
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-soft)]">
        {pending
          ? 'Your account exists but the address has not been confirmed yet. Open the link we emailed you, or send a new one below.'
          : 'Open the confirmation link we emailed you. If it has expired, request a new one below.'}
      </p>

      <ResendForm action={resendAction} result={resendResult} />

      <p className="mt-6 rounded-[var(--radius-control)] border border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-4 py-3 text-[13px] leading-relaxed text-[var(--color-ink-soft)]">
        Running locally? Emails are delivered to Mailpit at{' '}
        <a href="http://localhost:8025" target="_blank" rel="noreferrer" className="font-medium underline">
          localhost:8025
        </a>
        .
      </p>

      <AuthFooterLink prompt="Wrong address?" href="/sign-up" label="Create a new account" />
    </>
  );
}

function ResendForm({
  action,
  result,
}: {
  action: (formData: FormData) => void;
  result: Awaited<ReturnType<typeof resendVerificationAction>> | null;
}) {
  if (result?.ok) {
    return (
      <div className="mt-6 rounded-[var(--radius-control)] border border-[rgb(74_139_92/0.3)] bg-[var(--color-success-soft)] px-3.5 py-2.5 text-sm text-[#2f5c3b]">
        If that address needs confirming, a new link is on its way.
      </div>
    );
  }

  return (
    <form action={action} className="mt-6 space-y-4">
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
          placeholder="you@school.edu"
          className="field"
        />
        <FieldError errors={result?.ok === false ? result.fieldErrors?.email : undefined} />
      </div>
      <SubmitButton label="Send a new link" pendingLabel="Sending…" />
    </form>
  );
}
