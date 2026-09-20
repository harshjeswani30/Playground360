'use client';

import { useRouter } from 'next/navigation';
import type { ActivityEvent } from '@playground/shared';
import { cx } from '@/components/ui/icons';

/**
 * The filterable activity timeline (§30).
 *
 * Filters are URL search params, so a filtered view is shareable and the
 * browser's back button works as expected. The list itself is server-rendered;
 * only the filter bar needs the client.
 */
export function ActivityTimeline({
  playgroundId,
  events,
  members,
  filters,
  nextCursor,
  canReadAll,
}: {
  playgroundId: string;
  events: TimelineEvent[];
  members: { id: string; name: string }[];
  filters: { user: string; category: string; severity: string; ai: boolean };
  nextCursor: string | null;
  canReadAll: boolean;
}) {
  const router = useRouter();

  const applyFilter = (key: string, value: string) => {
    const params = new URLSearchParams();
    if (filters.user) params.set('user', filters.user);
    if (filters.category) params.set('category', filters.category);
    if (filters.severity) params.set('severity', filters.severity);
    if (filters.ai) params.set('ai', '1');
    if (value) params.set(key, value);
    else params.delete(key);
    router.push(`/p/${playgroundId}/activity?${params.toString()}`);
  };

  const toggleAi = () => {
    const params = new URLSearchParams();
    if (filters.user) params.set('user', filters.user);
    if (filters.category) params.set('category', filters.category);
    if (filters.severity) params.set('severity', filters.severity);
    if (!filters.ai) params.set('ai', '1');
    router.push(`/p/${playgroundId}/activity?${params.toString()}`);
  };

  const hasFilters = filters.user || filters.category || filters.severity || filters.ai;

  return (
    <>
      <div className="panel mt-8 flex flex-wrap items-center gap-2 p-3">
        {canReadAll ? (
          <select
            value={filters.user}
            onChange={(event) => applyFilter('user', event.target.value)}
            className="field !w-auto !py-1.5 text-[13px]"
            aria-label="Filter by member"
          >
            <option value="">Everyone</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        ) : null}

        <select
          value={filters.category}
          onChange={(event) => applyFilter('category', event.target.value)}
          className="field !w-auto !py-1.5 text-[13px]"
          aria-label="Filter by category"
        >
          <option value="">All categories</option>
          <option value="canvas">Canvas</option>
          <option value="files">Files</option>
          <option value="apps">Documents & sheets</option>
          <option value="code">Code</option>
          <option value="discussion">Discussion</option>
          <option value="session">Session</option>
          <option value="communication">Communication</option>
          <option value="assignment">Assignments</option>
          <option value="ai">AI</option>
        </select>

        <select
          value={filters.severity}
          onChange={(event) => applyFilter('severity', event.target.value)}
          className="field !w-auto !py-1.5 text-[13px]"
          aria-label="Filter by severity"
        >
          <option value="">Any severity</option>
          <option value="notice">Notice</option>
          <option value="warning">Warning</option>
          <option value="critical">Critical</option>
        </select>

        <button
          type="button"
          onClick={toggleAi}
          className={cx('btn btn-sm', filters.ai ? 'btn-primary' : 'btn-secondary')}
          aria-pressed={filters.ai}
        >
          AI-flagged only
        </button>

        {hasFilters ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => router.push(`/p/${playgroundId}/activity`)}
          >
            Clear
          </button>
        ) : null}
      </div>

      {events.length === 0 ? (
        <div className="panel mt-4 p-10 text-center">
          <p className="text-sm text-[var(--color-ink-soft)]">No activity matches these filters.</p>
        </div>
      ) : (
        <ol className="panel mt-4 divide-y divide-[var(--color-paper-edge)]">
          {events.map((event) => (
            <li key={event.id} className="flex items-start gap-3 px-5 py-3.5">
              <span
                className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: severityColor(event.severity, event.aiFlagged) }}
                title={event.aiFlagged ? 'Contributed to an AI alert' : event.severity}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-snug text-[var(--color-ink)]">{event.message}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--color-ink-faint)]">
                  <span>{event.occurredAtLabel}</span>
                  <span aria-hidden>·</span>
                  <span>{event.relative}</span>
                  <span aria-hidden>·</span>
                  <span className="uppercase">{event.category}</span>
                  {event.aiFlagged ? (
                    <span className="badge badge-warning">AI evidence</span>
                  ) : null}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}

      {nextCursor ? (
        <div className="mt-4 text-center">
          <a
            href={`/p/${playgroundId}/activity?${cursorParams(filters, nextCursor)}`}
            className="btn btn-secondary btn-sm"
          >
            Load older activity
          </a>
        </div>
      ) : null}
    </>
  );
}

function cursorParams(filters: { user: string; category: string; severity: string; ai: boolean }, cursor: string): string {
  const params = new URLSearchParams();
  if (filters.user) params.set('user', filters.user);
  if (filters.category) params.set('category', filters.category);
  if (filters.severity) params.set('severity', filters.severity);
  if (filters.ai) params.set('ai', '1');
  params.set('cursor', cursor);
  return params.toString();
}

function severityColor(severity: TimelineEvent['severity'], aiFlagged: boolean): string {
  if (aiFlagged) return 'var(--color-warning)';
  switch (severity) {
    case 'critical': return 'var(--color-danger)';
    case 'warning': return 'var(--color-warning)';
    case 'notice': return 'var(--color-info)';
    default: return 'var(--color-ink-faint)';
  }
}

export interface TimelineEvent {
  id: string;
  type: string;
  category: string;
  severity: 'debug' | 'info' | 'notice' | 'warning' | 'critical';
  message: string;
  count: number;
  aiFlagged: boolean;
  occurredAt: string;
  occurredAtLabel: string;
  relative: string;
  actor: { id: string; name: string; color: string } | null;
}

export type { ActivityEvent };
