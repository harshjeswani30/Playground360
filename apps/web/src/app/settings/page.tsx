import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { supabase } from '@playground/db';
import { ProfileForm, SignOutButton } from './profile-form';
import { DangerZone } from './danger-zone';

/**
 * Account settings: profile, password, sessions, deletion.
 */
export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/sign-in?redirectTo=/settings');

  const { data: user } = await supabase
    .from('users')
    .select('id, name, email, avatar_url, color, emailVerified, timezone')
    .eq('id', session.user.id)
    .maybeSingle();
  if (!user) redirect('/sign-in');

  const { data: sessionRows } = await supabase
    .from('sessions')
    .select('id, createdAt, userAgent, expires')
    .eq('userId', session.user.id)
    .order('lastActivityAt', { ascending: false });
  const sessions = sessionRows ?? [];

  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-10">
      <nav className="mb-6 flex items-center gap-2 text-sm text-[var(--color-ink-soft)]">
        <a href="/dashboard" className="hover:text-[var(--color-accent)] hover:underline">
          Dashboard
        </a>
        <span aria-hidden>/</span>
        <span className="font-medium text-[var(--color-ink)]">Settings</span>
      </nav>

      <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Account settings</h1>

      <section className="panel mt-8 p-6">
        <h2 className="text-sm font-semibold tracking-wide text-[var(--color-ink-soft)] uppercase">
          Profile
        </h2>
        <ProfileForm
          name={user.name as string}
          email={user.email as string}
          image={(user.avatar_url as string | null) ?? null}
          color={user.color as string}
          timezone={user.timezone as string}
          emailVerified={Boolean(user.emailVerified)}
        />
      </section>

      <section className="panel mt-6 p-6">
        <h2 className="text-sm font-semibold tracking-wide text-[var(--color-ink-soft)] uppercase">
          Active sessions
        </h2>
        <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
          {sessions.length} active session{sessions.length === 1 ? '' : 's'}. Signing out
          everywhere keeps this device signed in.
        </p>
        <SignOutButton sessionCount={sessions.length} />
      </section>

      <section className="panel mt-6 border-[rgb(192_74_62/0.35)] p-6">
        <h2 className="text-sm font-semibold tracking-wide text-[var(--color-danger)] uppercase">
          Danger zone
        </h2>
        <DangerZone email={user.email as string} />
      </section>
    </div>
  );
}
