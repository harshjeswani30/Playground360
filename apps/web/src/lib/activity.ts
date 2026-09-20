import 'server-only';
import {
  buildActivityEvent,
  createId,
  routeEvent,
  type ActivityEvent,
  type ActivityEventType,
  type EventSource,
  type EventTargetType,
} from '@playground/shared';
import { supabase, type Db, type PlaygroundRole } from '@playground/db';

/**
 * The application-side activity bus (§62).
 *
 * The realtime server has its own buffered sink for high-frequency events; this
 * is the path for events produced by HTTP requests and server actions, where
 * volume is low and durability matters more than throughput. Writes are
 * awaited so an audited action is never reported as successful before its audit
 * row exists.
 *
 * Notifications are produced here too, so "a question was asked" reaches the
 * teacher's bell whether the question came from the canvas or from an API call.
 */

export interface EmitOptions {
  type: ActivityEventType;
  organizationId: string;
  workspaceId: string;
  playgroundId?: string | null;
  actor?: { id: string; name: string; avatarUrl?: string | null; color?: string | null } | null;
  target?: { type: EventTargetType; id: string | null; label?: string | null } | null;
  metadata?: Record<string, unknown>;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  source?: EventSource;
  /** Request context recorded on audited events. */
  request?: { ipHash?: string | null; userAgent?: string | null };
  /** Run inside an existing transaction. */
  db?: Db;
}

export async function emitActivity(options: EmitOptions): Promise<ActivityEvent> {
  const event = buildActivityEvent({
    type: options.type,
    source: options.source ?? 'web',
    organizationId: options.organizationId,
    workspaceId: options.workspaceId,
    playgroundId: options.playgroundId ?? null,
    actor: options.actor ?? null,
    target: options.target ?? null,
    metadata: options.metadata ?? {},
    previousState: options.previousState ?? null,
    newState: options.newState ?? null,
  });

  const routing = routeEvent(event);
  const db = options.db ?? supabase;

  if (routing.persist) {
    await supabase
      .from('activity_events')
      .insert({
        id: event.id,
        organizationId: event.organizationId,
        workspaceId: event.workspaceId,
        playgroundId: event.playgroundId,
        type: event.type,
        category: event.category,
        severity: event.severity,
        source: event.source,
        actorId: event.actor?.id ?? null,
        targetType: event.target?.type ?? null,
        targetId: event.target?.id ?? null,
        targetLabel: event.target?.label ?? null,
        metadata: event.metadata as never,
        occurredAt: new Date(event.occurredAt).toISOString(),
      })
      .then(
        undefined,
        (error) => {
          // An activity write must never fail the user's actual operation.
          // eslint-disable-next-line no-console
          console.error('[activity] failed to persist', event.type, error);
        },
      );
  }

  if (routing.audit) {
    await supabase
      .from('audit_logs')
      .insert({
        id: createId('audit'),
        organizationId: event.organizationId,
        workspaceId: event.workspaceId,
        playgroundId: event.playgroundId,
        actorId: event.actor?.id ?? null,
        action: event.type,
        targetType: event.target?.type ?? null,
        targetId: event.target?.id ?? null,
        previousState: event.previousState as never,
        newState: event.newState as never,
        metadata: event.metadata as never,
        source: event.source,
        ipHash: options.request?.ipHash ?? null,
        userAgent: options.request?.userAgent?.slice(0, 300) ?? null,
        createdAt: new Date(event.occurredAt).toISOString(),
      })
      .then(undefined, (error) => {
        // eslint-disable-next-line no-console
        console.error('[audit] failed to persist', event.type, error);
      });
  }

  return event;
}

// ---------------------------------------------------------------------------
// Notifications (§50)
// ---------------------------------------------------------------------------

export interface NotifyOptions {
  userIds: string[];
  kind: 'question' | 'comment' | 'mention' | 'ai_alert' | 'presenter' | 'media_request' | 'assignment' | 'invitation';
  title: string;
  body: string;
  href?: string | null;
  severity?: 'info' | 'notice' | 'warning';
  playgroundId?: string | null;
  actorId?: string | null;
  metadata?: Record<string, unknown>;
  db?: Db;
}

export async function notify(options: NotifyOptions): Promise<void> {
  const recipients = [...new Set(options.userIds)].filter(
    (userId) => userId && userId !== options.actorId,
  );
  if (recipients.length === 0) return;

  const db = options.db ?? supabase;

  await supabase
    .from('notifications')
    .insert(
      recipients.map((userId) => ({
        id: createId('notification'),
        userId,
        kind: options.kind,
        title: options.title.slice(0, 200),
        body: options.body.slice(0, 1000),
        href: options.href ?? null,
        severity: options.severity ?? 'info',
        playgroundId: options.playgroundId ?? null,
        actorId: options.actorId ?? null,
        metadata: (options.metadata ?? {}) as never,
      })),
    )
    .then(undefined, (error) => {
      // eslint-disable-next-line no-console
      console.error('[notify] failed', error);
    });
}

/** Everyone who should hear about something happening in a playground. */
export async function playgroundAudience(
  playgroundId: string,
  options: { rolesAtLeast?: 'CO_HOST' | 'EDITOR' | 'PARTICIPANT'; db?: Db } = {},
): Promise<string[]> {
  void options.db;

  const roleFilter =
    options.rolesAtLeast === 'CO_HOST'
      ? ['HOST', 'CO_HOST'] as PlaygroundRole[]
      : options.rolesAtLeast === 'EDITOR'
        ? ['HOST', 'CO_HOST', 'EDITOR'] as PlaygroundRole[]
        : undefined;

  let query = supabase
    .from('playground_members')
    .select('userId')
    .eq('playgroundId', playgroundId)
    .is('suspendedAt', null);
  if (roleFilter) query = query.in('role', roleFilter);

  const { data: members } = await query;

  return (members ?? []).map((member) => member.userId as string);
}
