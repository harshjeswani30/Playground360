'use client';

import { useActionState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { resetPasswordAction } from '@/lib/actions/auth';
import { AlertIcon } from '@/components/ui/icons';
import { AuthFooterLink, FormBanner, PasswordField, SubmitButton } from '../form-parts';

export function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get('token');
  const [result, formAction] = useActionState(resetPasswordAction, null);

  useEffect(() => {
    if (result?.ok) {
      router.replace('/sign-in?reset=1');
    }
  }, [result, router]);

  if (!token) {
    return (
      <>
        <div className="flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
            <AlertIcon size={22} />
          </span>
          <h1 className="mt-5 text-xl font-semibold text-[var(--color-ink)]">This link is incomplete</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-soft)]">
            Open the reset link directly from your email, or request a new one.
          </p>
        </div>
        <AuthFooterLink prompt="Need a new link?" href="/forgot-password" label="Request a reset" />
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Choose a new password</h1>
      <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-soft)]">
        Setting a new password signs you out of every device, so anyone with your old password loses access.
      </p>

      <form action={formAction} className="mt-7 space-y-4">
        <FormBanner result={result} />
        <input type="hidden" name="token" value={token} />

        <PasswordField
          name="password"
          label="New password"
          autoComplete="new-password"
          hint="At least 12 characters."
          errors={result?.ok === false ? result.fieldErrors?.password : undefined}
        />

        <PasswordField
          name="confirmPassword"
          label="Confirm new password"
          autoComplete="new-password"
          errors={result?.ok === false ? result.fieldErrors?.confirmPassword : undefined}
        />

        <SubmitButton label="Change password" pendingLabel="Changing password…" />
      </form>

      <AuthFooterLink prompt="Changed your mind?" href="/sign-in" label="Back to sign in" />
    </>
  );
}
