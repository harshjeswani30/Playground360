import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { currentUserId } from '@/lib/auth';
import { requirePlaygroundAccess, supabase } from '@playground/db';
import { DEFAULT_PLAYGROUND_SETTINGS, type PlaygroundSettings } from '@playground/shared';
import { AdminPanels } from './admin-panels';

export const metadata: Metadata = { title: 'Admin' };

/**
 * The playground admin dashboard (§64, §65).
 *
 * Hosts and co-hosts only. One page, four sections: classroom analytics up
 * top, then AI alerts awaiting review, assignments with submission progress,
 * and the member roster with per-person activity. Everything is read from the
 * real tables — no aggregates that the activity stream does not back.
 */
export default async function AdminPage({
  params,
}: {
  params: Promise<{ playgroundId: string }>;
}) {
  const { playgroundId } = await params;

  const userId = await currentUserId();
  if (!userId) redirect(`/sign-in?redirectTo=/p/${playgroundId}/admin`);

  const { access, playground } = await requirePlaygroundAccess(userId, playgroundId).catch(() => {
    notFound();
  });

  if (!access.capabilities.has('activity:read:all')) {
    // Admin surface is host/co-host territory (§16); workspace escalation
    // resolves them into CO_HOST, so this check covers both.
    notFound();
  }

  const settings: PlaygroundSettings = {
    ...DEFAULT_PLAYGROUND_SETTINGS,
    ...((playground.settings ?? {}) as Partial<PlaygroundSettings>),
  };

  const [membersRes, alertsRes, assignmentsRes, eventRows] = await Promise.all([
    supabase
      .from('playground_members')
      .select(
        'id, role, activeSeconds, joinedAt, suspendedAt, user:users!playground_members_userId_fkey(id, name, image, color)',
      )
      .eq('playgroundId', playgroundId)
      .is('suspendedAt', null)
      .order('role', { ascending: false })
      .order('joinedAt', { ascending: true }),
    supabase
      .from('ai_alerts')
      .select(
        'id, title, reason, confidence, score, evidence, createdAt, resolvedById, subject:users!ai_alerts_subjectId_fkey(id, name, color), assignment:assignments!ai_alerts_assignmentId_fkey(id, title)',
      )
      .eq('playgroundId', playgroundId)
      .in('status', ['OPEN', 'REVIEWING'])
      .order('createdAt', { ascending: false })
      .limit(20),
    supabase
      .from('assignments')
      .select(
        'id, title, status, dueAt, aiMonitoringEnabled, submissions:submissions(status)',
      )
      .eq('playgroundId', playgroundId)
      .is('deletedAt', null)
      .order('createdAt', { ascending: false }),
    // Action counts per actor: pull all actorIds then count in JS — the
    // playground is small and the supabase-js groupBy API is limited.
    (async () => {
      const { data } = await supabase
        .from('activity_events')
        .select('actorId')
        .eq('playgroundId', playgroundId);
      const counts = new Map<string, number>();
      for (const row of data ?? []) {
        const id = row.actorId as string;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return counts;
    })(),
  ]);

  const members = (membersRes.data ?? []).map((row) => {
    const u = Array.isArray(row.user) ? row.user[0] : row.user;
    return { ...row, user: u };
  });
  const alerts = (alertsRes.data ?? []).map((row) => {
    const subject = Array.isArray(row.subject) ? row.subject[0] : row.subject;
    const assignment = Array.isArray(row.assignment) ? row.assignment[0] : row.assignment;
    return { ...row, subject, assignment };
  });
  const assignments = (assignmentsRes.data ?? []).map((row) => {
    const subs = Array.isArray(row.submissions) ? row.submissions : [];
    return { ...row, submissions: subs };
  });
  const eventCounts = eventRows as Map<string, number>;
  const actionCount = eventCounts;

  const submissionsByAssignment = new Map(
    assignments.map((assignment) => [
      assignment.id,
      {
        total: assignment.submissions.length,
        submitted: assignment.submissions.filter((s) => s.status === 'SUBMITTED' || s.status === 'ACCEPTED').length,
        reviewed: assignment.submissions.filter((s) => s.status === 'REVIEWED' || s.status === 'ACCEPTED').length,
      },
    ]),
  );

  const { data: alertCountRows } = await supabase
    .from('ai_alerts')
    .select('subjectId')
    .eq('playgroundId', playgroundId)
    .in('status', ['OPEN', 'REVIEWING']);
  const openAlertsBySubject = new Map<string, number>();
  for (const row of alertCountRows ?? []) {
    const id = row.subjectId as string;
    openAlertsBySubject.set(id, (openAlertsBySubject.get(id) ?? 0) + 1);
  }

  const analytics = {
    members: members.length,
    // "Active" = seen in the last 30 minutes of recorded activity.
    active: await countRecentActors(playgroundId, 30),
    totalSubmissions: [...submissionsByAssignment.values()].reduce((total, s) => total + s.submitted, 0),
    openAlerts: alerts.length,
  };

  return (
    <div className="min-h-screen bg-[var(--color-paper)]">
      <div className="mx-auto w-full max-w-4xl px-6 py-10">
        <nav className="mb-6 flex items-center gap-2 text-sm text-[var(--color-ink-soft)]">
          <a href={`/p/${playgroundId}`} className="hover:text-[var(--color-accent)] hover:underline">
            ← {playground.name}
          </a>
        </nav>

        <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
          {playground.kind === 'CLASSROOM' ? 'Classroom' : 'Room'} overview
        </h1>

        {/* Analytics strip (§64) */}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Members" value={analytics.members} />
          <Stat label="Active now" value={analytics.active} accent />
          <Stat label="Submissions" value={analytics.totalSubmissions} />
          <Stat
            label="AI flags"
            value={analytics.openAlerts}
            tone={analytics.openAlerts > 0 ? 'warning' : 'default'}
          />
        </div>

        <AdminPanels
          playgroundId={playgroundId}
          alerts={alerts
            .filter((alert) => alert.subject)
            .map((alert) => ({
              id: alert.id as string,
              title: alert.title as string,
              reason: alert.reason as string,
              confidence: alert.confidence as 'LOW' | 'MEDIUM' | 'HIGH',
              score: (alert.score as number | null) ?? 0,
              createdAt: new Date(alert.createdAt as string).toISOString(),
              subject: {
                id: (alert.subject as { id: string }).id,
                name: (alert.subject as { name: string }).name,
                color: (alert.subject as { color: string }).color,
              },
              assignmentTitle: alert.assignment
                ? ((alert.assignment as { title: string }).title as string)
                : null,
              evidence: (alert.evidence as { eventId: string; at: string; note: string }[]) ?? [],
            }))}
          assignments={assignments.map((assignment) => ({
            id: assignment.id as string,
            title: assignment.title as string,
            status: assignment.status as string,
            dueAt: assignment.dueAt ? new Date(assignment.dueAt as string).toISOString() : null,
            aiMonitoring: assignment.aiMonitoringEnabled as boolean,
            invited: members.length,
            ...submissionsByAssignment.get(assignment.id as string)!,
          }))}
          members={members.map((member) => ({
            id: member.user.id as string,
            name: member.user.name as string,
            image: (member.user.image as string | null) ?? null,
            color: member.user.color as string,
            role: member.role as string,
            joinedAt: new Date(member.joinedAt as string).toISOString(),
            activeMinutes: Math.round((member.activeSeconds as number) / 60),
            actions: actionCount.get(member.user.id as string) ?? 0,
            openAlerts: openAlertsBySubject.get(member.user.id as string) ?? 0,
          }))}
          aiSupervisionEnabled={playground.aiSupervisionEnabled}
          showSupervisionNotice={settings.showSupervisionNotice}
          canConfigureAi={access.capabilities.has('ai:configure')}
          canResolveAlerts={access.capabilities.has('ai:alert:resolve')}
        />
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone = 'default',
  accent = false,
}: {
  label: string;
  value: number;
  tone?: 'default' | 'warning';
  accent?: boolean;
}) {
  return (
    <div className="panel px-4 py-3.5">
      <p className="text-[11px] font-semibold tracking-wide text-[var(--color-ink-faint)] uppercase">
        {label}
      </p>
      <p
        className={
          tone === 'warning'
            ? 'mt-1 text-2xl font-semibold text-[var(--color-warning)] tabular-nums'
            : accent
              ? 'mt-1 text-2xl font-semibold text-[var(--color-accent)] tabular-nums'
              : 'mt-1 text-2xl font-semibold text-[var(--color-ink)] tabular-nums'
        }
      >
        {value}
      </p>
    </div>
  );
}

async function countRecentActors(playgroundId: string, minutes: number): Promise<number> {
  const since = new Date(Date.now() - minutes * 60_000);
  const { data } = await supabase
    .from('playground_members')
    .select('id')
    .eq('playgroundId', playgroundId)
    .gte('lastSeenAt', since.toISOString())
    .is('suspendedAt', null);
  return (data ?? []).length;
}
