'use client';

import { useActionState, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { passwordSchema } from '@playground/shared/validation';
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

type PasswordErrors = { password?: string; confirmPassword?: string };

/**
 * Same rules the server's `signUpSchema` applies to the password, run in the
 * browser so a mistake shows up when the person leaves the field instead of
 * after a round trip. The server still validates everything on submit.
 */
function checkPassword(password: string, email: string): string | undefined {
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) return parsed.error.issues[0]?.message;

  const emailName = email.split('@')[0]?.trim().toLowerCase();
  if (emailName && password.toLowerCase().includes(emailName)) {
    return 'Password must not contain your email name';
  }
  return undefined;
}

function checkConfirm(password: string, confirmPassword: string): string | undefined {
  return confirmPassword !== '' && password !== confirmPassword ? 'Passwords do not match' : undefined;
}

export function SignUpForm() {
  const searchParams = useSearchParams();
  const inviteToken = searchParams.get('invite') ?? '';
  const [result, formAction] = useActionState(signUpAction, null);

  // Name and email are controlled so they survive React's automatic form reset
  // after a failed submit; only the (uncontrolled) password fields are cleared.
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [clientErrors, setClientErrors] = useState<PasswordErrors>({});
  const formRef = useRef<HTMLFormElement>(null);

  const fieldValue = (field: string) =>
    (formRef.current?.elements.namedItem(field) as HTMLInputElement | null)?.value ?? '';

  const clearError = (field: keyof PasswordErrors) =>
    setClientErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));

  const validatePassword = (password: string) => {
    if (password === '') return; // Leaving an empty field is not a mistake yet.
    setClientErrors((current) => ({
      ...current,
      password: checkPassword(password, email),
      confirmPassword: checkConfirm(password, fieldValue('confirmPassword')),
    }));
  };

  const validateConfirm = (confirmPassword: string) => {
    setClientErrors((current) => ({
      ...current,
      confirmPassword: checkConfirm(fieldValue('password'), confirmPassword),
    }));
  };

  // Catch password problems before the round trip, so a mistake the browser
  // can already see never costs the person their typed passwords.
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    const password = fieldValue('password');
    const errors: PasswordErrors = {
      password: checkPassword(password, email),
      confirmPassword:
        fieldValue('confirmPassword') === '' ? undefined : checkConfirm(password, fieldValue('confirmPassword')),
    };
    if (errors.password || errors.confirmPassword) {
      event.preventDefault();
      setClientErrors(errors);
    }
  };

  const serverErrors = result?.ok === false ? result.fieldErrors : undefined;
  const passwordErrors = clientErrors.password ? [clientErrors.password] : serverErrors?.password;
  const confirmErrors = clientErrors.confirmPassword ? [clientErrors.confirmPassword] : serverErrors?.confirmPassword;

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

        <form ref={formRef} action={formAction} onSubmit={handleSubmit} className="space-y-4">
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
              value={name}
              onChange={(event) => setName(event.target.value)}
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
              value={email}
              onChange={(event) => setEmail(event.target.value)}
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
            errors={passwordErrors}
            onBlur={validatePassword}
            onInput={() => clearError('password')}
          />

          <PasswordField
            name="confirmPassword"
            label="Confirm password"
            autoComplete="new-password"
            errors={confirmErrors}
            onBlur={validateConfirm}
            onInput={() => clearError('confirmPassword')}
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
