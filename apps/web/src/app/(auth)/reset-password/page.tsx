import { Suspense } from 'react';
import { ResetPasswordForm } from './reset-password-form';

/**
 * Reset password.
 *
 * The form reads its token from the query string, which makes it a client
 * component that calls `useSearchParams`. Next.js requires that call to sit
 * behind a Suspense boundary, or the route is forced dynamic at build time and
 * the production build fails. The boundary lives here so the form itself stays
 * a plain component.
 */
export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-paper-edge)] border-t-[var(--color-accent)]" />
          <p className="text-sm text-[var(--color-ink-soft)]">Loading your reset link…</p>
        </div>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
