'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createWorkspaceAction } from '@/lib/actions/tenancy';
import { FieldError, FormBanner, SubmitButton } from '@/app/(auth)/form-parts';

/**
 * First-run onboarding: name a workspace and land inside it.
 *
 * Separate from the dashboard's "new workspace" path only in copy — the action
 * is the same, and it auto-creates the personal organization behind it.
 */
export default function OnboardingPage() {
  const router = useRouter();
  const [result, formAction] = useActionState(createWorkspaceAction, null);

  useEffect(() => {
    if (result?.ok) router.push(`/w/${result.data.workspaceId}`);
  }, [result, router]);

  return (
    <div className="paper-texture flex min-h-screen flex-col items-center justify-center px-6">
      <div className="panel w-full max-w-md p-8">
        <h1 className="text-xl font-semibold tracking-tight text-[var(--color-ink)]">
          Set up your workspace
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-soft)]">
          A workspace holds your playgrounds — classrooms, team rooms, project spaces. You can rename
          it or add more later.
        </p>

        <form action={formAction} className="mt-7 space-y-4">
          <FormBanner result={result} />

          <div>
            <label htmlFor="name" className="label">
              Workspace name
            </label>
            <input
              id="name"
              name="name"
              type="text"
              required
              autoFocus
              maxLength={120}
              placeholder="CSE 8th Semester, Product Team, Weekend workshop…"
              aria-invalid={result?.ok === false && result.fieldErrors?.name ? 'true' : undefined}
              className="field"
            />
            <FieldError errors={result?.ok === false ? result.fieldErrors?.name : undefined} />
          </div>

          <div>
            <label htmlFor="description" className="label">
              What is it for? <span className="font-normal text-[var(--color-ink-faint)]">(optional)</span>
            </label>
            <input
              id="description"
              name="description"
              type="text"
              maxLength={500}
              placeholder="Final semester coursework and labs"
              className="field"
            />
          </div>

          <SubmitButton label="Create workspace" pendingLabel="Creating…" />
        </form>
      </div>
    </div>
  );
}
