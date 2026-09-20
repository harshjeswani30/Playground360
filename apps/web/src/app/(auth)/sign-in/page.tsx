import { Suspense } from 'react';
import { SignInForm } from './sign-in-form';

/**
 * Wrapped in a Suspense boundary because the form reads query parameters
 * through useSearchParams, which Next.js requires to be inside one for the
 * route to be statically prerenderable.
 */
export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-paper-edge)] border-t-[var(--color-accent)]" />
          <p className="text-sm text-[var(--color-ink-soft)]">signing you in…</p>
        </div>
      }
    >
      <SignInForm />
    </Suspense>
  );
}
