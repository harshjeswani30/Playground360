'use client';

import { useActionState } from 'react';
import {
  changePasswordAction,
  signOutEverywhereFormAction,
  updateProfileAction,
} from '@/lib/actions/auth';
import { FieldError, FormBanner, PasswordField, SubmitButton } from '@/app/(auth)/form-parts';
import { useToast } from '@/components/ui/primitives';

export function ProfileForm({
  name,
  email,
  image,
  color,
  timezone,
  emailVerified,
}: {
  name: string;
  email: string;
  image: string | null;
  color: string;
  timezone: string;
  emailVerified: boolean;
}) {
  const toast = useToast();
  const [result, formAction] = useActionState(updateProfileAction, null);

  return (
    <form action={formAction} className="mt-4 space-y-4">
      <FormBanner result={result} />

      <div className="flex items-center gap-4">
        <span
          className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full text-lg font-semibold text-white"
          style={{ backgroundColor: color }}
        >
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="" className="h-full w-full object-cover" />
          ) : (
            name
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => part[0])
              .join('')
              .toUpperCase()
          )}
        </span>
        <div className="min-w-0 text-sm">
          <p className="truncate font-medium text-[var(--color-ink)]">{email}</p>
          <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
            {emailVerified ? 'Email confirmed' : 'Email not confirmed yet'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="profile-name" className="label">
            Display name
          </label>
          <input id="profile-name" name="name" type="text" defaultValue={name} maxLength={80} className="field" />
          <FieldError errors={result?.ok === false ? result.fieldErrors?.name : undefined} />
        </div>
        <div>
          <label htmlFor="profile-timezone" className="label">
            Time zone
          </label>
          <input
            id="profile-timezone"
            name="timezone"
            type="text"
            defaultValue={timezone}
            placeholder="Asia/Kolkata"
            className="field"
          />
          <p className="hint">Used to show activity times in your local clock.</p>
        </div>
      </div>

      <div className="pt-1">
        <SubmitButton label="Save profile" pendingLabel="Saving…" />
      </div>
    </form>
  );
}

export function PasswordForm() {
  const [result, formAction] = useActionState(changePasswordAction, null);

  return (
    <form action={formAction} className="mt-4 space-y-4">
      <FormBanner result={result} />
      <PasswordField
        name="currentPassword"
        label="Current password"
        autoComplete="current-password"
        errors={result?.ok === false ? result.fieldErrors?.currentPassword : undefined}
      />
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
      <SubmitButton label="Change password" pendingLabel="Changing…" />
    </form>
  );
}

export function SignOutButton({ sessionCount }: { sessionCount: number }) {
  return (
    <form action={signOutEverywhereFormAction} className="mt-4">
      <button type="submit" className="btn btn-secondary btn-sm" disabled={sessionCount === 0}>
        Sign out everywhere else
      </button>
    </form>
  );
}
