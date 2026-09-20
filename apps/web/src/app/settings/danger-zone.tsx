'use client';

import { useState } from 'react';
import { deleteAccountAction } from '@/lib/actions/auth';
import { Confirm } from '@/components/ui/primitives';

/**
 * Account deletion.
 *
 * The action itself is a hard redirect that signs the user out; this wrapper
 * only guards it behind a typed confirmation. Deletion is a *soft* delete —
 * authored content and the audit trail remain, which is exactly why the copy
 * here says the account closes rather than that everything vanishes.
 */
export function DangerZone({ email }: { email: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <p className="mt-1 text-sm leading-relaxed text-[var(--color-ink-soft)]">
        Closing your account signs you out and disables sign-in. Content you authored in shared
        playgrounds stays visible to its members, with your name attached.
      </p>
      <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
        You will be asked to confirm with <strong className="text-[var(--color-ink)]">{email}</strong>.
      </p>

      <button type="button" className="btn btn-danger btn-sm mt-4" onClick={() => setOpen(true)}>
        Close my account
      </button>

      <Confirm
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={() => deleteAccountAction()}
        title="Close this account?"
        message="This cannot be undone from the app. Your sessions end immediately, and playgrounds you host keep running without you."
        confirmLabel="Close account"
        danger
      />
    </>
  );
}
