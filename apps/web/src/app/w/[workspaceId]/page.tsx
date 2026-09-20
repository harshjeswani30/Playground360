import { notFound, redirect } from 'next/navigation';
import { currentUserId } from '@/lib/auth';
import { supabase } from '@playground/db';
import { NewPlaygroundButton } from './new-playground-button';

/**
 * A workspace page: its playgrounds and its members.
 *
 * The membership check happens here rather than in middleware, because a
 * session cookie in middleware proves only *that* the visitor signed in —
 * whether they may see *this* workspace is a database question.
 *
 * The nested Prisma query is unfolded into explicit supabase-js reads (no
 * embeds / `_count`), and the assembled shape matches what the render below
 * expects — dates as `Date`, `owner.name`, `_count.members`.
 */
export default async function WorkspacePage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const userId = await currentUserId();
  if (!userId) redirect(`/sign-in?redirectTo=/w/${workspaceId}`);

  const { data: membership } = await supabase
    .from('workspace_members')
    .select('id, role')
    .eq('workspaceId', workspaceId)
    .eq('userId', userId)
    .is('suspendedAt', null)
    .maybeSingle();
  if (!membership) notFound();

  const { data: wsRow } = await supabase
    .from('workspaces')
    .select('id, name, description, organizationId')
    .eq('id', workspaceId)
    .is('deletedAt', null)
    .maybeSingle();
  if (!wsRow) notFound();

  const { data: org } = await supabase
    .from('organizations')
    .select('name')
    .eq('id', wsRow.organizationId as string)
    .maybeSingle();

  const { data: pgRows } = await supabase
    .from('playgrounds')
    .select('id, name, description, kind, visibility, archivedAt, updatedAt, ownerId')
    .eq('workspaceId', workspaceId)
    .is('deletedAt', null)
    .order('updatedAt', { ascending: false });

  const playgrounds = [];
  for (const pg of pgRows ?? []) {
    const { data: owner } = await supabase
      .from('users')
      .select('name')
      .eq('id', pg.ownerId as string)
      .maybeSingle();
    const { count: memberCount } = await supabase
      .from('playground_members')
      .select('id', { count: 'exact', head: true })
      .eq('playgroundId', pg.id as string);
    playgrounds.push({
      id: pg.id as string,
      name: pg.name as string,
      description: (pg.description as string | null) ?? null,
      kind: pg.kind as string,
      visibility: pg.visibility as string,
      archivedAt: pg.archivedAt ? new Date(pg.archivedAt as string) : null,
      updatedAt: new Date(pg.updatedAt as string),
      owner: { name: (owner?.name as string) ?? 'Someone' },
      _count: { members: memberCount ?? 0 },
    });
  }

  const { data: memberRows } = await supabase
    .from('workspace_members')
    .select('role, userId')
    .eq('workspaceId', workspaceId)
    .is('suspendedAt', null)
    .order('joinedAt', { ascending: true })
    .limit(12);

  const members = [];
  for (const m of memberRows ?? []) {
    const { data: u } = await supabase
      .from('users')
      .select('id, name, avatar_url, color')
      .eq('id', m.userId as string)
      .maybeSingle();
    if (!u) continue;
    members.push({
      role: m.role as string,
      user: {
        id: u.id as string,
        name: u.name as string,
        image: (u.avatar_url as string | null) ?? null,
        color: u.color as string,
      },
    });
  }

  const workspace = {
    id: wsRow.id as string,
    name: wsRow.name as string,
    description: (wsRow.description as string | null) ?? null,
    organization: { name: (org?.name as string) ?? '' },
    playgrounds,
    members,
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-10">
      <nav className="mb-6 flex items-center gap-2 text-sm text-[var(--color-ink-soft)]">
        <a href="/dashboard" className="hover:text-[var(--color-accent)] hover:underline">
          Dashboard
        </a>
        <span aria-hidden>/</span>
        <span className="truncate font-medium text-[var(--color-ink)]">{workspace.name}</span>
      </nav>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-[var(--color-ink-faint)] uppercase">
            {workspace.organization.name}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
            {workspace.name}
          </h1>
          {workspace.description ? (
            <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-[var(--color-ink-soft)]">
              {workspace.description}
            </p>
          ) : null}
        </div>

        <NewPlaygroundButton workspaceId={workspace.id} />
      </header>

      <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-[1fr_260px]">
        <section>
          <h2 className="text-sm font-semibold tracking-wide text-[var(--color-ink-soft)] uppercase">
            Playgrounds
          </h2>

          {workspace.playgrounds.length === 0 ? (
            <div className="panel mt-4 p-10 text-center">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">Nothing here yet</h3>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--color-ink-soft)]">
                A playground is one shared room — a class to teach, a project to build, a workshop to
                run. Create the first one.
              </p>
            </div>
          ) : (
            <ul className="mt-4 space-y-3">
              {workspace.playgrounds.map((playground) => (
                <li key={playground.id} className="panel block">
                  <a href={`/p/${playground.id}`} className="flex items-start justify-between gap-4 px-5 py-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--color-ink)]">
                          {playground.name}
                        </span>
                        {playground.archivedAt ? <span className="badge badge-neutral">Archived</span> : null}
                      </div>
                      {playground.description ? (
                        <p className="mt-1 truncate text-[13px] text-[var(--color-ink-soft)]">
                          {playground.description}
                        </p>
                      ) : null}
                      <p className="mt-1.5 text-xs text-[var(--color-ink-faint)]">
                        {kindLabel(playground.kind)} · {playground._count.members} member
                        {playground._count.members === 1 ? '' : 's'} · hosted by {playground.owner.name}
                      </p>
                    </div>
                    <span className="mt-1 shrink-0 text-xs text-[var(--color-ink-faint)]">
                      {playground.updatedAt.toLocaleDateString()}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside>
          <h2 className="text-sm font-semibold tracking-wide text-[var(--color-ink-soft)] uppercase">
            Members
          </h2>
          <ul className="panel mt-4 divide-y divide-[var(--color-paper-edge)]">
            {workspace.members.map((member) => (
              <li key={member.user.id} className="flex items-center gap-3 px-4 py-2.5">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-[11px] font-semibold text-white"
                  style={{ backgroundColor: member.user.color ?? 'var(--color-ink-soft)' }}
                >
                  {member.user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={member.user.image} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initials(member.user.name)
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-[var(--color-ink)]">
                  {member.user.name}
                </span>
                <span className="badge badge-neutral shrink-0">{member.role.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        </aside>
      </div>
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

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}
