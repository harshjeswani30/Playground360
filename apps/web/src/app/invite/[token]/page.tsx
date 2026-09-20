import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { getInvitationPreview, acceptInvitationAction } from '@/lib/actions/tenancy';
import { AcceptInvite } from './accept-invite';
import { LogoMark, AlertIcon } from '@/components/ui/icons';

/**
 * Invitation landing page (§7).
 *
 * Reachable both signed-out (shows a preview, then sign-up/sign-in carries the
 * token through) and signed-in (accepts directly). The preview deliberately
 * reveals the workspace and inviter names to anyone holding the token: the
 * token itself is the capability, and a 128-bit random value is not guessable.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const session = await auth();

  const preview = await getInvitationPreview(token);

  if (!preview.ok) {
    return (
      <InviteShell>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
          <AlertIcon size={22} />
        </span>
        <h1 className="mt-5 text-center text-xl font-semibold text-[var(--color-ink)]">
          This invitation is not valid
        </h1>
        <p className="mt-2 text-center text-sm leading-relaxed text-[var(--color-ink-soft)]">
          {preview.error}
        </p>
      </InviteShell>
    );
  }

  const data = preview.data;

  if (!data.valid) {
    return (
      <InviteShell>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-warning-soft)] text-[var(--color-warning)]">
          <AlertIcon size={22} />
        </span>
        <h1 className="mt-5 text-center text-xl font-semibold text-[var(--color-ink)]">
          {data.status === 'ACCEPTED' ? 'This invitation was already used' : 'This invitation has expired'}
        </h1>
        <p className="mt-2 text-center text-sm leading-relaxed text-[var(--color-ink-soft)]">
          Ask {data.inviterName} to send you a fresh invitation link.
        </p>
      </InviteShell>
    );
  }

  // Signed-in: accept immediately on confirmation.
  if (session?.user?.id) {
    async function accept() {
      'use server';
      const result = await acceptInvitationAction(token);
      redirect(
        result.ok && result.data.playgroundId
          ? `/p/${result.data.playgroundId}`
          : result.ok
            ? '/dashboard'
            : `/invite/${token}`,
      );
    }

    return (
      <InviteShell>
        <h1 className="text-center text-xl font-semibold text-[var(--color-ink)]">
          You have been invited
        </h1>
        <InvitationCard data={data} />
        <AcceptInvite action={accept} />
      </InviteShell>
    );
  }

  // Signed-out: the token rides along to sign-up or sign-in.
  return (
    <InviteShell>
      <h1 className="text-center text-xl font-semibold text-[var(--color-ink)]">You have been invited</h1>
      <InvitationCard data={data} />

      <div className="mt-7 space-y-2">
        <a href={`/sign-up?invite=${encodeURIComponent(token)}`} className="btn btn-primary btn-lg w-full">
          Create an account to join
        </a>
        <a
          href={`/sign-in?redirectTo=${encodeURIComponent(`/invite/${token}`)}`}
          className="btn btn-secondary btn-lg w-full"
        >
          I already have an account
        </a>
      </div>
    </InviteShell>
  );
}

interface InvitationPreview {
  playgroundName: string | null;
  workspaceName: string;
  inviterName: string;
  role: string | null;
  status: string;
  expiresAt: string;
  valid: boolean;
}

function InvitationCard({ data }: { data: InvitationPreview }) {
  return (
    <div className="panel mt-6 p-5">
      <p className="text-sm leading-relaxed text-[var(--color-ink-soft)]">
        <strong className="text-[var(--color-ink)]">{data.inviterName}</strong> invited you to join{' '}
        <strong className="text-[var(--color-ink)]">
          {data.playgroundName ?? data.workspaceName}
        </strong>
        {data.playgroundName ? (
          <>
            {' '}
            in <strong className="text-[var(--color-ink)]">{data.workspaceName}</strong>
          </>
        ) : null}{' '}
        as a <strong className="text-[var(--color-ink)]">{(data.role ?? 'participant').toLowerCase()}</strong>.
      </p>
      <p className="mt-3 text-xs text-[var(--color-ink-faint)]">
        Expires {new Date(data.expiresAt).toLocaleString()}
      </p>
    </div>
  );
}

function InviteShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="paper-texture flex min-h-screen flex-col items-center justify-center px-6">
      <a href="/" className="mb-8 inline-flex items-center gap-2.5">
        <span className="text-[var(--color-accent)]">
          <LogoMark size={24} />
        </span>
        <span className="text-[15px] font-semibold tracking-tight text-[var(--color-ink)]">Playground</span>
      </a>
      <div className="panel w-full max-w-md p-8">{children}</div>
    </div>
  );
}
