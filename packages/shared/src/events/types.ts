import { createId } from '../ids.js';
import {
  EVENT_CATALOG,
  type ActivityEventType,
  type EventCategory,
  type EventSeverity,
  type EventTargetType,
} from './catalog.js';

/** Where an event originated. Useful when auditing unusual activity. */
export const EVENT_SOURCES = [
  'web',
  'realtime',
  'worker',
  'system',
  'api',
  'import',
  /** Observed through a third-party integration's API or webhook (§27). */
  'integration',
] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

export interface ActivityActor {
  id: string;
  name: string;
  avatarUrl?: string | null;
  color?: string | null;
}

export interface ActivityTarget {
  type: EventTargetType;
  id: string | null;
  /** Human label used in the feed template, e.g. "structure.dwg". */
  label?: string | null;
}

/**
 * A single activity event. This is the wire format used by the event bus, the
 * realtime feed, the activity table and the AI analyser.
 */
export interface ActivityEvent {
  id: string;
  type: ActivityEventType;
  category: EventCategory;
  severity: EventSeverity;
  source: EventSource;

  organizationId: string;
  workspaceId: string;
  playgroundId: string | null;

  actor: ActivityActor | null;
  target: ActivityTarget | null;

  /** Free-form, JSON-serialisable. Never contains secrets or raw file bytes. */
  metadata: Record<string, unknown>;

  /** Before/after snapshots for audited events (§29). Small summaries only. */
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;

  /** ISO 8601. Assigned by the producer, trusted only to millisecond order. */
  occurredAt: string;

  /** Idempotency key — lets the bus drop duplicate deliveries (§10). */
  dedupeKey?: string | null;
}

export interface BuildEventInput {
  type: ActivityEventType;
  source: EventSource;
  organizationId: string;
  workspaceId: string;
  playgroundId?: string | null;
  actor?: ActivityActor | null;
  target?: ActivityTarget | null;
  metadata?: Record<string, unknown>;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  occurredAt?: Date | string;
  dedupeKey?: string | null;
}

export function buildActivityEvent(input: BuildEventInput): ActivityEvent {
  const definition = EVENT_CATALOG[input.type];
  if (!definition) {
    throw new Error(`Unknown activity event type: ${String(input.type)}`);
  }

  const occurredAt =
    input.occurredAt instanceof Date
      ? input.occurredAt.toISOString()
      : (input.occurredAt ?? new Date().toISOString());

  return {
    id: createId('activity'),
    type: input.type,
    category: definition.category,
    severity: definition.severity,
    source: input.source,
    organizationId: input.organizationId,
    workspaceId: input.workspaceId,
    playgroundId: input.playgroundId ?? null,
    actor: input.actor ?? null,
    target: input.target ?? null,
    metadata: input.metadata ?? {},
    previousState: input.previousState ?? null,
    newState: input.newState ?? null,
    occurredAt,
    dedupeKey: input.dedupeKey ?? null,
  };
}

/** Renders the feed line for an event, e.g. "Priya uploaded structure.dwg". */
export function renderEventMessage(event: ActivityEvent): string {
  const definition = EVENT_CATALOG[event.type];
  const actor = event.actor?.name ?? 'Someone';
  const target = event.target?.label ?? defaultTargetLabel(event.target?.type);
  return definition.template.replace('{actor}', actor).replace('{target}', target);
}

function defaultTargetLabel(type: EventTargetType | undefined): string {
  if (!type) return 'an item';
  const labels: Partial<Record<EventTargetType, string>> = {
    object: 'an object',
    frame: 'a frame',
    document: 'a document',
    spreadsheet: 'a spreadsheet',
    presentation: 'a presentation',
    slide: 'a slide',
    code_project: 'a code workspace',
    code_file: 'a file',
    file: 'a file',
    folder: 'a folder',
    comment: 'a comment',
    question: 'a question',
    assignment: 'an assignment',
    user: 'a member',
    playground: 'the playground',
  };
  return labels[type] ?? 'an item';
}

/**
 * Coalescing key: two events with the same key inside the definition's
 * `coalesceMs` window collapse into one activity row with a bumped count.
 */
export function coalesceKey(event: ActivityEvent): string | null {
  const definition = EVENT_CATALOG[event.type];
  if (definition.coalesceMs <= 0) return null;
  return [event.type, event.playgroundId ?? '-', event.actor?.id ?? '-', event.target?.id ?? '-'].join(
    ':',
  );
}

/** Routing decision for one event, derived entirely from the catalogue. */
export interface EventRouting {
  persist: boolean;
  audit: boolean;
  feed: boolean;
  ai: boolean;
  coalesceMs: number;
}

export function routeEvent(event: ActivityEvent): EventRouting {
  const definition = EVENT_CATALOG[event.type];
  return {
    persist: definition.persist,
    audit: definition.audit,
    feed: definition.feed,
    ai: definition.ai,
    coalesceMs: definition.coalesceMs,
  };
}
