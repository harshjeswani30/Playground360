import { redirect } from 'next/navigation';
import { currentUserId } from '@/lib/auth';
import { supabase } from '@playground/db';
import { NewPlaygroundButton } from '@/app/w/[workspaceId]/new-playground-button';

/**
 * The dashboard: every workspace the user belongs to, with the playgrounds in
 * each. Server-rendered and read-only — mutations happen through actions.
 */
export default async function DashboardPage() {
  const userId = await currentUserId();
  if (!userId) redirect('/sign-in?redirectTo=/dashboard');

  const { data: userRow } = await supabase
    .from('users')
    .select('name, avatar_url, color')
    .eq('id', userId)
    .maybeSingle();
  const user = userRow
    ? { name: userRow.name as string, image: (userRow.avatar_url as string | null) ?? null, color: userRow.color as string }
    : null;

  // The nested Prisma query becomes a handful of explicit reads. PostgREST has
  // no `_count` or filtered nested includes, so playground lists and their
  // member counts are gathered per workspace. A dashboard is small, so the
  // extra round-trips are cheap and the shape stays identical for the render.
  const { data: memberRows } = await supabase
    .from('workspace_members')
    .select('role, workspaceId, joinedAt')
    .eq('userId', userId)
    .is('suspendedAt', null)
    .order('joinedAt', { ascending: true });

  const memberships: {
    role: string;
    workspace: {
      id: string;
      name: string;
      description: string | null;
      slug: string;
      organization: { name: string };
      playgrounds: { id: string; name: string; kind: string; updatedAt: string; _count: { members: number } }[];
      _count: { playgrounds: number };
    };
  }[] = [];

  for (const member of memberRows ?? []) {
    const { data: ws } = await supabase
      .from('workspaces')
      .select('id, name, description, slug, organizationId')
      .eq('id', member.workspaceId as string)
      .is('deletedAt', null)
      .maybeSingle();
    if (!ws) continue;

    const { data: org } = await supabase
      .from('organizations')
      .select('name')
      .eq('id', ws.organizationId as string)
      .maybeSingle();

    const { data: pgs } = await supabase
      .from('playgrounds')
      .select('id, name, kind, updatedAt')
      .eq('workspaceId', ws.id as string)
      .is('deletedAt', null)
      .is('archivedAt', null)
      .order('updatedAt', { ascending: false })
      .limit(8);

    const { count: playgroundCount } = await supabase
      .from('playgrounds')
      .select('id', { count: 'exact', head: true })
      .eq('workspaceId', ws.id as string)
      .is('deletedAt', null);

    const playgrounds: { id: string; name: string; kind: string; updatedAt: string; _count: { members: number } }[] = [];
    for (const pg of pgs ?? []) {
      const { count: memberCount } = await supabase
        .from('playground_members')
        .select('id', { count: 'exact', head: true })
        .eq('playgroundId', pg.id as string);
      playgrounds.push({
        id: pg.id as string,
        name: pg.name as string,
        kind: pg.kind as string,
        updatedAt: pg.updatedAt as string,
        _count: { members: memberCount ?? 0 },
      });
    }

    memberships.push({
      role: member.role as string,
      workspace: {
        id: ws.id as string,
        name: ws.name as string,
        description: (ws.description as string | null) ?? null,
        slug: ws.slug as string,
        organization: { name: (org?.name as string) ?? '' },
        playgrounds,
        _count: { playgrounds: playgroundCount ?? 0 },
      },
    });
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
            Welcome back{user?.name ? `, ${user.name.split(' ')[0]}` : ''}
          </h1>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            Your workspaces and everything happening inside them.
          </p>
        </div>

        <a href="/onboarding" className="btn btn-primary">
          New workspace
        </a>
      </header>

      {memberships.length === 0 ? (
        <div className="panel mt-10 p-10 text-center">
          <h2 className="text-base font-semibold text-[var(--color-ink)]">No workspaces yet</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--color-ink-soft)]">
            A workspace holds your classrooms, team rooms and projects. Create your first one to get started.
          </p>
          <a href="/onboarding" className="btn btn-primary mt-6">
            Create a workspace
          </a>
        </div>
      ) : (
        <div className="mt-8 space-y-8">
          {memberships.map(({ role, workspace }) => {
            // Mirrors the workspace capability matrix: GUEST cannot create,
            // everything else can. Checked here so a guest is not shown a
            // button that would only ever return a permission error.
            const canCreate = role !== 'GUEST';

            return (
            <section key={workspace.id} className="panel overflow-hidden">
              <div className="flex items-center justify-between gap-4 border-b border-[var(--color-paper-edge)] px-6 py-4">
                <div className="min-w-0">
                  <a
                    href={`/w/${workspace.id}`}
                    className="truncate text-[15px] font-semibold text-[var(--color-ink)] hover:text-[var(--color-accent)] hover:underline"
                  >
                    {workspace.name}
                  </a>
                  <p className="mt-0.5 truncate text-xs text-[var(--color-ink-faint)]">
                    {workspace.organization.name} · {workspace._count.playgrounds} playground
                    {workspace._count.playgrounds === 1 ? '' : 's'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {canCreate ? <NewPlaygroundButton workspaceId={workspace.id} /> : null}
                  <a href={`/w/${workspace.id}`} className="btn btn-secondary btn-sm">
                    Open
                  </a>
                </div>
              </div>

              {workspace.playgrounds.length === 0 ? (
                <p className="px-6 py-5 text-sm text-[var(--color-ink-soft)]">
                  No playgrounds here yet.
                </p>
              ) : (
                <ul className="grid grid-cols-1 gap-px bg-[var(--color-paper-edge)] sm:grid-cols-2 lg:grid-cols-3">
                  {workspace.playgrounds.map((playground) => (
                    <li key={playground.id} className="bg-[var(--color-paper-raised)]">
                      <a
                        href={`/p/${playground.id}`}
                        className="block px-6 py-4 transition-colors hover:bg-[var(--color-paper-sunken)]"
                      >
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-[var(--color-ink)]">
                            {playground.name}
                          </span>
                        </span>
                        <span className="mt-1.5 block text-xs text-[var(--color-ink-faint)]">
                          {kindLabel(playground.kind)} ·{' '}
                          {playground._count.members} member{playground._count.members === 1 ? '' : 's'}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'CLASSROOM':
      return 'Classroom';
    case 'OFFICE':
      return 'Team room';
    case 'WORKSHOP':
      return 'Workshop';
    default:
      return 'Playground';
  }
}
