import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { LogoMark } from '@/components/ui/icons';

export default async function LandingPage() {
  const session = await auth();
  if (session?.user) redirect('/dashboard');

  return (
    <div className="paper-texture flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 py-6">
        <span className="inline-flex items-center gap-2.5">
          <span className="text-[var(--color-accent)]">
            <LogoMark size={26} />
          </span>
          <span className="text-[15px] font-semibold tracking-tight">Playground</span>
        </span>

        <nav className="flex items-center gap-2">
          <Link href="/sign-in" className="btn btn-ghost">
            Sign in
          </Link>
          <Link href="/sign-up" className="btn btn-primary">
            Get started
          </Link>
        </nav>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-6 py-16 text-center">
        <h1 className="text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl">
          One shared playground where a team can talk, teach, build and track everything in real time.
        </h1>

        <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed text-[var(--color-ink-soft)]">
          An infinite cream-paper canvas that also holds your documents, spreadsheets, slide decks, code
          workspaces and live video — without anyone leaving the room.
        </p>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          <Link href="/sign-up" className="btn btn-primary btn-lg">
            Create a playground
          </Link>
          <Link href="/sign-in" className="btn btn-secondary btn-lg">
            Sign in
          </Link>
        </div>

        <dl className="mx-auto mt-16 grid max-w-2xl grid-cols-1 gap-x-10 gap-y-7 text-left sm:grid-cols-2">
          {[
            ['Infinite canvas', 'Pan, zoom and work anywhere on a shared surface that holds thousands of objects.'],
            ['Live collaboration', 'Cursors, presence and conflict-free editing built on CRDTs — not polling.'],
            ['Everything in one room', 'Documents, sheets, slides and a browser IDE open as windows on the canvas.'],
            ['Talk while you work', 'Voice, video and screen sharing float above the canvas instead of shrinking it.'],
            ['Assign and follow', 'Give each student a frame, hand over presenter control, and everyone can follow along.'],
            ['Activity you can review', 'Every meaningful action is recorded, auditable and — when enabled — AI-analysed.'],
          ].map(([title, description]) => (
            <div key={title}>
              <dt className="text-sm font-semibold text-[var(--color-ink)]">{title}</dt>
              <dd className="mt-1 text-sm leading-relaxed text-[var(--color-ink-soft)]">{description}</dd>
            </div>
          ))}
        </dl>
      </main>

      <footer className="mx-auto w-full max-w-5xl px-6 py-8 text-center text-xs text-[var(--color-ink-faint)]">
        Playground — a real-time collaborative workspace.
      </footer>
    </div>
  );
}
