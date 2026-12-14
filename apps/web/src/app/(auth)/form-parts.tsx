'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { EyeIcon, EyeOffIcon, cx } from '@/components/ui/icons';
import { Spinner } from '@/components/ui/primitives';
import type { ActionResult } from '@/lib/api';

/**
 * Shared form pieces for the auth pages.
 *
 * `useActionState` is used rather than client-side fetch so validation happens
 * once, on the server, against the same Zod schemas the API uses — there is no
 * second copy of the password policy in the browser to drift out of sync.
 */

export function FieldError({ errors }: { errors?: string[] }) {
  if (!errors || errors.length === 0) return null;
  return <p className="error-text">{errors[0]}</p>;
}

export function FormBanner({ result }: { result: ActionResult<unknown> | null }) {
  if (!result || result.ok) return null;
  // Field-level problems are rendered next to their input instead.
  if (result.fieldErrors && Object.keys(result.fieldErrors).length > 0 && !result.fieldErrors._) return null;

  return (
    <div
      role="alert"
      className="mb-4 rounded-[var(--radius-control)] border border-[rgb(192_74_62/0.3)] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-sm text-[#822f26]"
    >
      {result.fieldErrors?._?.[0] ?? result.error}
    </div>
  );
}

export function PasswordField({
  name,
  label,
  autoComplete,
  errors,
  hint,
  defaultValue,
  onBlur,
  onInput,
}: {
  name: string;
  label: string;
  autoComplete: string;
  errors?: string[];
  hint?: string;
  defaultValue?: string;
  /** Called with the field's value when focus leaves it. */
  onBlur?: (value: string) => void;
  /** Called on every keystroke, e.g. to clear a stale error. */
  onInput?: () => void;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <div className="relative">
        <input
          id={name}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          required
          defaultValue={defaultValue}
          onBlur={onBlur ? (event) => onBlur(event.currentTarget.value) : undefined}
          onInput={onInput}
          aria-invalid={errors && errors.length > 0 ? 'true' : undefined}
          className="field pr-10"
        />
        <button
          type="button"
          onClick={() => setVisible((value) => !value)}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1.5 text-[var(--color-ink-faint)] transition-colors hover:text-[var(--color-ink-soft)]"
          aria-label={visible ? 'Hide password' : 'Show password'}
          tabIndex={-1}
        >
          {visible ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
        </button>
      </div>
      {hint && !errors?.length ? <p className="hint">{hint}</p> : null}
      <FieldError errors={errors} />
    </div>
  );
}

/**
 * A submit button.
 *
 * `form` exists because a dialog's footer renders as a *sibling* of the dialog
 * body, not a descendant of it. A `<button type="submit">` outside its form
 * does nothing at all when clicked — no submission, no error, no feedback —
 * which is exactly the kind of silent failure a person reads as "the app is
 * broken". The HTML `form` attribute associates the button with a form by id
 * across that DOM boundary.
 *
 * When `form` is used, `useFormStatus` cannot report the pending state (it
 * walks ancestors), so the caller passes `pending` from `useActionState`
 * instead.
 */
export function SubmitButton({
  label,
  pendingLabel,
  form,
  pending,
  fullWidth = true,
}: {
  label: string;
  pendingLabel: string;
  /** id of a form elsewhere in the DOM that this button submits. */
  form?: string;
  /** Explicit pending state, required when `form` is used. */
  pending?: boolean;
  fullWidth?: boolean;
}) {
  return (
    <button
      type="submit"
      form={form}
      disabled={pending}
      className={cx('btn btn-primary btn-lg', fullWidth && 'w-full')}
    >
      {form ? (
        pending ? (
          <>
            <Spinner size={15} />
            {pendingLabel}
          </>
        ) : (
          label
        )
      ) : (
        <PendingLabel label={label} pendingLabel={pendingLabel} />
      )}
    </button>
  );
}

/**
 * Split into its own component because `useFormStatus` only reports the status
 * of a form that is an *ancestor* of the calling component.
 */
function PendingLabel({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus();

  return pending ? (
    <>
      <Spinner size={15} />
      {pendingLabel}
    </>
  ) : (
    <>{label}</>
  );
}

export function GoogleButton({ redirectTo }: { redirectTo?: string }) {
  const [pending, setPending] = useState(false);

  return (
    <button
      type="button"
      className="btn btn-secondary btn-lg w-full"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const { signInWithGoogleAction } = await import('@/lib/actions/auth');
        await signInWithGoogleAction(redirectTo);
      }}
    >
      {pending ? (
        <Spinner size={15} />
      ) : (
        <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62z"
          />
          <path
            fill="#34A853"
            d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.34A9 9 0 0 0 9 18z"
          />
          <path fill="#FBBC05" d="M3.97 10.71a5.4 5.4 0 0 1 0-3.42V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.34z" />
          <path
            fill="#EA4335"
            d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59A9 9 0 0 0 .96 4.95l3.01 2.34C4.68 5.16 6.66 3.58 9 3.58z"
          />
        </svg>
      )}
      Continue with Google
    </button>
  );
}

export function Divider({ label }: { label: string }) {
  return (
    <div className="my-6 flex items-center gap-3">
      <span className="h-px flex-1 bg-[var(--color-paper-edge)]" />
      <span className="text-xs font-medium tracking-wide text-[var(--color-ink-faint)] uppercase">{label}</span>
      <span className="h-px flex-1 bg-[var(--color-paper-edge)]" />
    </div>
  );
}

export function AuthFooterLink({
  prompt,
  href,
  label,
}: {
  prompt: string;
  href: string;
  label: string;
}) {
  return (
    <p className="mt-6 text-center text-sm text-[var(--color-ink-soft)]">
      {prompt}{' '}
      <Link href={href} className="font-medium text-[var(--color-accent)] hover:underline">
        {label}
      </Link>
    </p>
  );
}

export { useActionState };
