'use client';

import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createPlaygroundAction } from '@/lib/actions/tenancy';
import { Dialog, useToast } from '@/components/ui/primitives';
import { FieldError, FormBanner, SubmitButton } from '@/app/(auth)/form-parts';
import { DocumentIcon, SheetIcon, SlidesIcon, UsersIcon } from '@/components/ui/icons';
import { cx } from '@/components/ui/icons';

const KINDS = [
  {
    id: 'CLASSROOM',
    label: 'Classroom',
    description: 'Teach a class: students join, follow along and work in assigned frames.',
    icon: UsersIcon,
  },
  {
    id: 'OFFICE',
    label: 'Team room',
    description: 'A standing room for a team: code, documents and discussions in one place.',
    icon: DocumentIcon,
  },
  {
    id: 'WORKSHOP',
    label: 'Workshop',
    description: 'A guided session: presentations, hands-on work and submissions.',
    icon: SlidesIcon,
  },
  {
    id: 'GENERAL',
    label: 'Open playground',
    description: 'No particular format — a shared canvas anyone on the team can use.',
    icon: SheetIcon,
  },
] as const;

export function NewPlaygroundButton({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<(typeof KINDS)[number]['id']>('CLASSROOM');

  // The third element of `useActionState` is the pending flag. It is needed
  // because the submit button lives in the dialog footer — outside the <form> —
  // so it cannot read the status through `useFormStatus`.
  const [result, formAction, isPending] = useActionState(createPlaygroundAction, null);

  useEffect(() => {
    if (result?.ok) {
      setOpen(false);
      router.push(`/p/${result.data.playgroundId}`);
    } else if (result && !result.ok) {
      toast.error(result.error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        New playground
      </button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Create a playground"
        description="A playground is one shared room on an infinite canvas."
        size="lg"
        busy={isPending}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setOpen(false)}
              disabled={isPending}
            >
              Cancel
            </button>
            <SubmitButton
              label="Create playground"
              pendingLabel="Creating…"
              form="new-playground-form"
              pending={isPending}
              fullWidth={false}
            />
          </>
        }
      >
        {/*
          The id is what makes the footer's submit button work: it sits outside
          this element in the DOM, and a bare `type="submit"` outside its form
          silently does nothing.
        */}
        <form id="new-playground-form" action={formAction} className="space-y-5">
          <FormBanner result={result} />
          <input type="hidden" name="workspaceId" value={workspaceId} />
          <input type="hidden" name="kind" value={kind} />

          <div>
            <label htmlFor="pg-name" className="label">
              Name
            </label>
            <input
              id="pg-name"
              name="name"
              type="text"
              required
              maxLength={140}
              placeholder="Physics — Gravitation"
              className="field"
            />
            <FieldError errors={result?.ok === false ? result.fieldErrors?.name : undefined} />
          </div>

          <div>
            <span className="label">Type</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {KINDS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setKind(option.id)}
                  className={cx(
                    'rounded-[var(--radius-control)] border p-3.5 text-left transition-colors',
                    kind === option.id
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)]'
                      : 'border-[var(--color-paper-edge)] hover:bg-[var(--color-paper-sunken)]',
                  )}
                  data-active={kind === option.id}
                >
                  <span
                    className={cx(
                      'flex items-center gap-2 text-sm font-semibold',
                      kind === option.id ? 'text-[var(--color-accent-ink)]' : 'text-[var(--color-ink)]',
                    )}
                  >
                    <option.icon size={15} />
                    {option.label}
                  </span>
                  <span className="mt-1 block text-xs leading-relaxed text-[var(--color-ink-soft)]">
                    {option.description}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="pg-invites" className="label">
              Invite people <span className="font-normal text-[var(--color-ink-faint)]">(optional)</span>
            </label>
            <input
              id="pg-invites"
              name="inviteEmails"
              type="text"
              placeholder="a@student.edu, b@student.edu"
              className="field"
            />
            <p className="hint">
              Comma-separated email addresses. They will receive an invitation to join as participants.
            </p>
          </div>

          <label className="flex items-start gap-3 rounded-[var(--radius-control)] border border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] p-3.5">
            <input type="checkbox" name="aiSupervision" value="1" className="mt-0.5" />
            <span className="text-[13px] leading-relaxed text-[var(--color-ink-soft)]">
              <span className="font-medium text-[var(--color-ink)]">Enable AI supervision.</span>
              Activity in this playground will be analysed against assignment rules you set. Participants
              are told when this is on.
            </span>
          </label>
        </form>
      </Dialog>
    </>
  );
}
