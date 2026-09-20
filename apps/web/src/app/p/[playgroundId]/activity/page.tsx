import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { renderEventMessage, relativeTime } from '@playground/shared';
import { currentUserId } from '@/lib/auth';
import { requirePlaygroundAccess, supabase } from '@playground/db';
import { ActivityTimeline } from './activity-timeline';

export const metadata: Metadata = { title: 'Activity' };

/**
 * The activity history page (§28, §30).
 *
 * A filterable timeline of everything that happened in the playground. Members
 * see the full stream — activity here is workspace activity, not a secret — but
 * the AI-flag filter and per-user deep views are host-facing.
 */
export default async function ActivityPage({
  params,
  searchParams,
}: {
  params: Promise<{ playgroundId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { playgroundId } = await params;
  const query = await searchParams;

  const userId = await currentUserId();
  if (!userId) redirect(`/sign-in?redirectTo=/p/${playgroundId}/activity`);

  const { access, playground } = await requirePlaygroundAccess(userId, playgroundId).catch(() => {
    notFound();
  });

  if (!access.isMember) notFound();

  const canReadAll = access.capabilities.has('activity:read:all');

  // ---- filters ------------------------------------------------------------
  const single = (key: string): string | undefined => {
    const value = query[key];
    return Array.isArray(value) ? value[0] : value;
  };

  const filterUser = single('user');
  const filterCategory = single('category');
  const filterSeverity = single('severity');
  const filterAi = single('ai') === '1';
  const cursor = single('cursor');

  const severities = ['debug', 'info', 'notice', 'warning', 'critical'] as const;
  const severityFilter = severities.find((value) => value === filterSeverity);

  const PAGE_SIZE = 50;

  let eventsQuery = supabase
    .from('activity_events')
    .select(
      'id, type, category, severity, targetType, targetLabel, metadata, count, aiFlagged, occurredAt, actor:users!activity_events_actorId_fkey(id, name, color)',
    )
    .eq('playgroundId', playgroundId)
    .order('occurredAt', { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (!canReadAll) eventsQuery = eventsQuery.eq('actorId', userId);
  if (filterUser) eventsQuery = eventsQuery.eq('actorId', filterUser);
  if (filterCategory) eventsQuery = eventsQuery.eq('category', filterCategory);
  if (severityFilter) eventsQuery = eventsQuery.eq('severity', severityFilter);
  if (filterAi) eventsQuery = eventsQuery.eq('aiFlagged', true);
  // Cursor pagination is handled by skipping the first matched id after the
  // initial fetch; supabase-js has no native cursor, so we resolve it by
  // looking up that id's `occurredAt` and using it as a timestamp boundary.
  let cursorBoundary: string | null = null;
  if (cursor) {
    const { data: cursorRow } = await supabase
      .from('activity_events')
      .select('occurredAt')
      .eq('id', cursor)
      .maybeSingle();
    if (cursorRow) {
      cursorBoundary = cursorRow.occurredAt as string;
      eventsQuery = eventsQuery.lt('occurredAt', cursorBoundary);
    }
  }

  const [{ data: rawEvents }, { data: membersData }, { count: flaggedCount }] =
    await Promise.all([
      eventsQuery,
      supabase
        .from('playground_members')
        .select('user:users!playground_members_userId_fkey(id, name)')
        .eq('playgroundId', playgroundId)
        .is('suspendedAt', null)
        .order('joinedAt', { ascending: true }),
      supabase
        .from('activity_events')
        .select('id', { count: 'exact', head: true })
        .eq('playgroundId', playgroundId)
        .eq('aiFlagged', true),
    ]);

  const events = (rawEvents ?? []).map((event) => {
    const actorRow = Array.isArray(event.actor) ? event.actor[0] : event.actor;
    return {
      ...event,
      actor: actorRow ?? null,
      occurredAt: new Date(event.occurredAt as string),
    };
  });
  const members = (membersData ?? []).map((m) => {
    const u = Array.isArray(m.user) ? m.user[0] : m.user;
    return u ? { id: u.id as string, name: u.name as string } : null;
  }).filter(Boolean) as { id: string; name: string }[];

  const hasMore = events.length > PAGE_SIZE;
  const page = events.slice(0, PAGE_SIZE);

  return (
    <div className="min-h-screen bg-[var(--color-paper)]">
      <div className="mx-auto w-full max-w-3xl px-6 py-10">
        <nav className="mb-6 flex items-center gap-2 text-sm text-[var(--color-ink-soft)]">
          <a href={`/p/${playgroundId}`} className="hover:text-[var(--color-accent)] hover:underline">
            ← {playground.name}
          </a>
        </nav>

        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">Activity</h1>
            <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
              {canReadAll ? 'Everything that happened, newest first.' : 'Your activity in this playground.'}
            </p>
          </div>
          {flaggedCount && flaggedCount > 0 ? (
            <a
              href={`/p/${playgroundId}/activity?ai=1`}
              className="badge badge-warning"
            >
              {flaggedCount} AI-flagged {flaggedCount === 1 ? 'event' : 'events'}
            </a>
          ) : null}
        </header>

        <ActivityTimeline
          playgroundId={playgroundId}
          events={page.map((event) => ({
            id: event.id,
            type: event.type,
            category: event.category,
            severity: event.severity as 'debug' | 'info' | 'notice' | 'warning' | 'critical',
            message: renderTimelineMessage(event),
            count: event.count,
            aiFlagged: event.aiFlagged,
            occurredAt: event.occurredAt.toISOString(),
            occurredAtLabel: new Date(event.occurredAt).toLocaleString(),
            relative: relativeTime(event.occurredAt),
            actor: event.actor
              ? { id: event.actor.id, name: event.actor.name, color: event.actor.color }
              : null,
          }))}
          members={members}
          filters={{
            user: filterUser ?? '',
            category: filterCategory ?? '',
            severity: filterSeverity ?? '',
            ai: filterAi,
          }}
          nextCursor={hasMore ? page[page.length - 1]!.id : null}
          canReadAll={canReadAll}
        />
      </div>
    </div>
  );
}

/** Renders the stored event into a sentence, including coalesced counts. */
function renderTimelineMessage(event: {
  type: string;
  targetLabel: string | null;
  count: number;
  actor: { name: string } | null;
}): string {
  // Narrowed view of the row this page selects.
  const base = renderEventMessage({
    id: event.type,
    // Reuse the catalogue's template by rebuilding the minimal event shape.
    type: event.type as never,
    category: 'canvas',
    severity: 'info',
    source: 'web',
    organizationId: '',
    workspaceId: '',
    playgroundId: null,
    actor: event.actor ? { id: '', name: event.actor.name } : null,
    target: { type: 'object', id: null, label: event.targetLabel },
    metadata: {},
    occurredAt: new Date().toISOString(),
  });

  return event.count > 1 ? `${base} ×${event.count}` : base;
}
