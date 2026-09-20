'use client';

import { useFormStatus } from 'react-dom';
import { Spinner } from '@/components/ui/primitives';
import { CheckIcon } from '@/components/ui/icons';

/**
 * A plain form submit.
 *
 * Using a form (rather than a transition around a manual call) lets the server
 * action's redirect behave like any other form navigation, including error
 * recovery via the browser's back button.
 */
export function AcceptInvite({ action }: { action: (formData: FormData) => Promise<void> }) {
  const { pending } = useFormStatus();

  return (
    <form action={action} className="mt-7">
      <button type="submit" className="btn btn-primary btn-lg w-full" disabled={pending}>
        {pending ? (
          <>
            <Spinner size={15} /> Joining…
          </>
        ) : (
          <>
            <CheckIcon size={15} /> Accept invitation
          </>
        )}
      </button>
    </form>
  );
}
