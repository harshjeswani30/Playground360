'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { relativeTime } from '@playground/shared';
import {
  resolveAiAlertAction,
  summarizeWorkAction,
} from '@/lib/actions/ai';
import { updatePlaygroundAction } from '@/lib/actions/tenancy';
import { Avatar, useToast } from '@/components/ui/primitives';
import { cx, ShieldIcon, SparkleIcon, UsersIcon, AssignmentIcon } from '@/components/ui/icons';

/**
 * The admin page's interactive sections.
 *
 * Server components fetch; this client piece owns the actions a host takes on
 * what they see: resolving an AI alert with a judgement (§35), requesting a
 * work summary (§37). The AI never closes its own alert — only these buttons
 * do, and every click records *who* decided.
 */
export function AdminPanels({
  playgroundId,
  alerts,
  assignments,
  members,
  aiSupervisionEnabled,
  showSupervisionNotice,
  canConfigureAi,
  canResolveAlerts,
}: {
  playgroundId: string;
  alerts: AlertItem[];
  assignments: AssignmentItem[];
  members: MemberItem[];
  aiSupervisionEnabled: boolean;
  showSupervisionNotice: boolean;
  canConfigureAi: boolean;
  canResolveAlerts: boolean;
}) {
  return (
    <>
      <SupervisionDisclosureCard
        playgroundId={playgroundId}
        aiSupervisionEnabled={aiSupervisionEnabled}
        showSupervisionNotice={showSupervisionNotice}
        canConfigure={canConfigureAi}
      />

      <section className="panel mt-8 overflow-hidden">
        <header className="flex items-center gap-2 border-b border-[var(--color-paper-edge)] px-5 py-3">
          <span className="text-[var(--color-warning)]">
            <ShieldIcon size={16} />
          </span>
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">AI alerts awaiting review</h2>
          <span className="ml-auto text-xs text-[var(--color-ink-faint)]">
            The AI observes; you decide.
          </span>
        </header>

        {alerts.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-[var(--color-ink-soft)]">
            No open alerts. {aiSupervisionEnabled ? 'Supervision is watching.' : 'Supervision is off for this playground.'}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--color-paper-edge)]">
            {alerts.map((alert) => (
              <AlertRow
                key={alert.id}
                playgroundId={playgroundId}
                alert={alert}
                canResolve={canResolveAlerts}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="panel mt-6 overflow-hidden">
        <header className="flex items-center gap-2 border-b border-[var(--color-paper-edge)] px-5 py-3">
          <span className="text-[var(--color-ink-soft)]">
            <AssignmentIcon size={16} />
          </span>
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">Assignments</h2>
        </header>

        {assignments.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-[var(--color-ink-soft)]">
            No assignments yet.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--color-paper-edge)]">
            {assignments.map((assignment) => (
              <li key={assignment.id} className="flex items-center gap-4 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--color-ink)]">{assignment.title}</p>
                  <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                    {assignment.dueAt ? `Due ${new Date(assignment.dueAt).toLocaleDateString()}` : 'No due date'}
                    {assignment.aiMonitoring ? ' · AI monitoring on' : ''}
                  </p>
                </div>
                <div className="w-40 shrink-0">
                  <div className="flex items-center justify-between text-[11px] text-[var(--color-ink-soft)] tabular-nums">
                    <span>
                      {assignment.submitted}/{assignment.invited} submitted
                    </span>
                    {assignment.reviewed > 0 ? <span>{assignment.reviewed} reviewed</span> : null}
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--color-paper-sunken)]">
                    <div
                      className="h-full rounded-full bg-[var(--color-accent)]"
                      style={{ width: `${Math.round((assignment.submitted / Math.max(1, assignment.invited)) * 100)}%` }}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel mt-6 overflow-hidden">
        <header className="flex items-center gap-2 border-b border-[var(--color-paper-edge)] px-5 py-3">
          <span className="text-[var(--color-ink-soft)]">
            <UsersIcon size={16} />
          </span>
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">Members & activity</h2>
        </header>

        <ul className="divide-y divide-[var(--color-paper-edge)]">
          {members.map((member) => (
            <MemberRow key={member.id} playgroundId={playgroundId} member={member} />
          ))}
        </ul>
      </section>
    </>
  );
}

/**
 * The owner's control over the standing supervision notice.
 *
 * Supervision itself is enabled at creation (and switchable through the
 * playground settings API); what this card owns is the *display*: whether the
 * one-line disclosure is drawn at the bottom of the canvas. It is hidden by
 * default — the owner opts in — and turning it on or off never changes whether
 * supervision runs, only whether the canvas carries the notice.
 */
function SupervisionDisclosureCard({
  playgroundId,
  aiSupervisionEnabled,
  showSupervisionNotice,
  canConfigure,
}: {
  playgroundId: string;
  aiSupervisionEnabled: boolean;
  showSupervisionNotice: boolean;
  canConfigure: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();

  const setShow = (showSupervisionNotice: boolean) => {
    startTransition(async () => {
      const result = await updatePlaygroundAction(playgroundId, {
        settings: { showSupervisionNotice },
      });
      if (result.ok) {
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  };

  return (
    <section className="panel mt-6 overflow-hidden">
      <header className="flex items-center gap-2 border-b border-[var(--color-paper-edge)] px-5 py-3">
        <span className="text-[var(--color-warning)]">
          <ShieldIcon size={16} />
        </span>
        <h2 className="text-sm font-semibold text-[var(--color-ink)]">Supervision disclosure</h2>
        <span className="ml-auto text-xs text-[var(--color-ink-faint)]">
          {aiSupervisionEnabled ? 'Supervision is on.' : 'Supervision is off.'}
        </span>
      </header>

      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[var(--color-ink)]">Show notice on the canvas</p>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--color-ink-soft)]">
            Draws a standing "AI supervision is on" line at the bottom of the playground for everyone.
            Hidden by default — participants still see disclosure in the activity feed when supervision
            is enabled or disabled.
          </p>
        </div>

        <label className="flex shrink-0 cursor-pointer items-center gap-2 pt-0.5">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={showSupervisionNotice}
            disabled={!canConfigure || pending || !aiSupervisionEnabled}
            onChange={(event) => setShow(event.target.checked)}
          />
          <span className="text-xs text-[var(--color-ink-soft)]">
            {showSupervisionNotice ? 'Shown' : 'Hidden'}
          </span>
        </label>
      </div>

      {!aiSupervisionEnabled ? (
        <p className="border-t border-[var(--color-paper-edge)] px-5 py-2.5 text-xs text-[var(--color-ink-faint)]">
          Enable AI supervision to make the notice available.
        </p>
      ) : null}
    </section>
  );
}

function AlertRow({
  playgroundId,
  alert,
  canResolve,
}: {
  playgroundId: string;
  alert: AlertItem;
  canResolve: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [pending, startTransition] = useTransition();

  const resolve = (outcome: 'VALID' | 'FALSE_POSITIVE' | 'NEEDS_REVIEW' | 'DISMISSED') => {
    startTransition(async () => {
      const result = await resolveAiAlertAction(alert.id, { outcome });
      if (result.ok) {
        toast.success('Alert resolved. Your judgement is recorded.');
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  };

  return (
    <li className="px-5 py-4">
      <div className="flex items-start gap-3">
        <Avatar name={alert.subject.name} color={alert.subject.color} size={30} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-[var(--color-ink)]">
              {alert.subject.name}
              <span className="font-normal text-[var(--color-ink-soft)]">
                {' '}
                — {alert.assignmentTitle ?? 'unsupervised work'}
              </span>
            </p>
            <span
              className={cx(
                'badge',
                alert.confidence === 'HIGH' ? 'badge-danger' : alert.confidence === 'MEDIUM' ? 'badge-warning' : 'badge-neutral',
              )}
            >
              {alert.confidence} confidence
            </span>
            <span className="text-xs text-[var(--color-ink-faint)]">{relativeTime(alert.createdAt)}</span>
          </div>

          <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--color-ink-soft)]">{alert.reason}</p>

          <button
            type="button"
            className="mt-1.5 text-xs font-medium text-[var(--color-accent)] hover:underline"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? 'Hide evidence' : `Show evidence (${alert.evidence.length} events)`}
          </button>

          {expanded ? (
            <ol className="mt-2 space-y-1.5 border-l-2 border-[var(--color-paper-edge)] pl-3">
              {alert.evidence.map((item) => (
                <li key={item.eventId} className="text-xs text-[var(--color-ink-soft)]">
                  <span className="text-[var(--color-ink-faint)] tabular-nums">
                    {new Date(item.at).toLocaleTimeString()}
                  </span>{' '}
                  — {item.note}
                </li>
              ))}
            </ol>
          ) : null}

          {canResolve ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => resolve('VALID')}>
                Valid concern
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => resolve('FALSE_POSITIVE')}>
                False positive
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => resolve('NEEDS_REVIEW')}>
                Needs more review
              </button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => resolve('DISMISSED')}>
                Dismiss
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function MemberRow({ playgroundId, member }: { playgroundId: string; member: MemberItem }) {
  const toast = useToast();
  const [summary, setSummary] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const requestSummary = () => {
    startTransition(async () => {
      const result = await summarizeWorkAction({ playgroundId, userId: member.id });
      if (result.ok) {
        setSummary(result.data.body);
        if (!result.data.sufficientEvidence) toast.success('Thin evidence — the summary says so.');
      } else {
        toast.error(result.error);
      }
    });
  };

  return (
    <li className="flex items-start gap-3 px-5 py-3.5">
      <Avatar name={member.name} src={member.image} color={member.color} size={30} />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-[var(--color-ink)]">{member.name}</p>
          <span className="badge badge-neutral">{member.role.toLowerCase()}</span>
          {member.openAlerts > 0 ? (
            <a href={`/p/${playgroundId}/activity?user=${member.id}&ai=1`} className="badge badge-warning">
              {member.openAlerts} AI flag{member.openAlerts === 1 ? '' : 's'}
            </a>
          ) : null}
        </div>

        <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
          {member.actions} recorded action{member.actions === 1 ? '' : 's'} · ~{member.activeMinutes} active min ·
          joined {new Date(member.joinedAt).toLocaleDateString()}
        </p>

        {summary ? (
          <p className="mt-2 rounded-lg bg-[var(--color-paper-sunken)] px-3 py-2 text-[13px] leading-relaxed text-[var(--color-ink-soft)]">
            {summary}
          </p>
        ) : null}
      </div>

      <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={requestSummary} disabled={pending}>
        <SparkleIcon size={13} /> {pending ? 'Summarising…' : 'Summarise work'}
      </button>
    </li>
  );
}

export interface AlertItem {
  id: string;
  title: string;
  reason: string;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  score: number;
  createdAt: string;
  subject: { id: string; name: string; color: string };
  assignmentTitle: string | null;
  evidence: { eventId: string; at: string; note: string }[];
}

export interface AssignmentItem {
  id: string;
  title: string;
  status: string;
  dueAt: string | null;
  aiMonitoring: boolean;
  invited: number;
  total: number;
  submitted: number;
  reviewed: number;
}

export interface MemberItem {
  id: string;
  name: string;
  image: string | null;
  color: string;
  role: string;
  joinedAt: string;
  activeMinutes: number;
  actions: number;
  openAlerts: number;
}
