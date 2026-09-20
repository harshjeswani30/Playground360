import { createId } from '@playground/shared';
import type { ResourceType } from './capabilities.js';
import type { IntegrationEvent, IntegrationEventActor, IntegrationEventType } from './types.js';

/**
 * Event normalisation (§33).
 *
 * Provider payloads arrive in whatever shape the vendor chose. Everything
 * downstream — the activity table, the AI analyser, the live feed — speaks one
 * vocabulary, and this module is the only place that translates.
 *
 * The rule that governs the whole file: **an event is only produced when the
 * provider actually told us something.** There is no inference, no gap-filling
 * and no "probably edited" heuristic. `RESOURCE_OPENED` exists only because
 * our own integration layer observed the open; no provider reports it, so no
 * webhook will ever produce it (§27 — never fabricate activity).
 */

export interface NormalisedEventInput {
  provider: string;
  externalEventId?: string | null;
  type: IntegrationEventType;
  actor?: Partial<IntegrationEventActor> | null;
  resource?: { externalId: string; name?: string | null; resourceType?: ResourceType } | null;
  occurredAt?: string | number | Date | null;
  metadata?: Record<string, unknown>;
}

/** ISO-8601, or now. Providers sometimes send epoch seconds as a string. */
export function toIsoTimestamp(value: string | number | Date | null | undefined): string {
  if (value == null) return new Date().toISOString();

  if (value instanceof Date) return value.toISOString();

  if (typeof value === 'number') {
    // Heuristic: values below this threshold are seconds, not milliseconds.
    const ms = value < 100_000_000_000 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }

  const parsed = Date.parse(value);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();

  // An unparsable timestamp must not become "1970" — the event is still real,
  // so it is recorded at the time we learned about it.
  return new Date().toISOString();
}

export function buildIntegrationEvent(input: NormalisedEventInput): IntegrationEvent {
  return {
    id: createId('activity'),
    provider: input.provider,
    externalEventId: input.externalEventId ?? null,
    type: input.type,
    actor: input.actor
      ? {
          externalId: input.actor.externalId ?? null,
          name: input.actor.name ?? 'Someone',
          email: input.actor.email ?? null,
          avatarUrl: input.actor.avatarUrl ?? null,
        }
      : null,
    resource: input.resource
      ? {
          externalId: input.resource.externalId,
          name: input.resource.name ?? null,
          resourceType: input.resource.resourceType ?? 'file',
        }
      : null,
    occurredAt: toIsoTimestamp(input.occurredAt),
    metadata: input.metadata ?? {},
  };
}

/**
 * Deduplicates a batch of events from one webhook delivery.
 *
 * Providers retry, and a retry must not become a second activity row. Events
 * without a provider-supplied id are kept — dropping them would lose real
 * activity, and the activity sink already dedupes on our own key.
 */
export function dedupeEvents(events: IntegrationEvent[]): IntegrationEvent[] {
  const seen = new Set<string>();
  const result: IntegrationEvent[] = [];

  for (const event of events) {
    if (event.externalEventId) {
      const key = `${event.provider}:${event.externalEventId}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    result.push(event);
  }

  return result;
}

/**
 * Orders events by when they happened.
 *
 * Webhooks arrive out of order routinely — a slow delivery for an older change
 * lands after a fast one for a newer change. Sorting before the activity sink
 * sees them keeps the timeline readable.
 */
export function sortByOccurredAt(events: IntegrationEvent[]): IntegrationEvent[] {
  return [...events].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
}

/**
 * Maps a normalised integration event onto the Playground activity vocabulary.
 *
 * Both vocabularies are small and explicit; the mapping is a table rather than
 * a pattern match so a reviewer can see every case.
 */
export const ACTIVITY_TYPE_BY_INTEGRATION_EVENT: Record<IntegrationEventType, string> = {
  RESOURCE_CREATED: 'OBJECT_CREATED',
  RESOURCE_UPDATED: 'OBJECT_UPDATED',
  RESOURCE_DELETED: 'OBJECT_DELETED',
  RESOURCE_RENAMED: 'OBJECT_UPDATED',
  RESOURCE_MOVED: 'OBJECT_UPDATED',
  RESOURCE_OPENED: 'OBJECT_UPDATED',
  RESOURCE_SHARED: 'PERMISSION_CHANGED',
  COMMENT_CREATED: 'COMMENT_CREATED',
  COMMENT_RESOLVED: 'COMMENT_RESOLVED',
  FILE_UPLOADED: 'FILE_UPLOADED',
  PERMISSION_CHANGED: 'PERMISSION_CHANGED',
  COMMIT_PUSHED: 'CODE_FILE_UPDATED',
  PULL_REQUEST_OPENED: 'OBJECT_CREATED',
  PULL_REQUEST_MERGED: 'OBJECT_UPDATED',
  ISSUE_OPENED: 'OBJECT_CREATED',
  ISSUE_CLOSED: 'OBJECT_UPDATED',
  TASK_COMPLETED: 'OBJECT_UPDATED',
  DOCUMENT_OPENED: 'OBJECT_UPDATED',
};

/** Human-readable sentence for the activity timeline. */
export function describeIntegrationEvent(event: IntegrationEvent): string {
  const who = event.actor?.name ?? 'Someone';
  const what = event.resource?.name ?? 'a resource';
  const provider = event.provider;

  switch (event.type) {
    case 'RESOURCE_CREATED':
      return `${who} created ${what} in ${provider}`;
    case 'RESOURCE_UPDATED':
      return `${who} updated ${what} in ${provider}`;
    case 'RESOURCE_DELETED':
      return `${who} deleted ${what} in ${provider}`;
    case 'RESOURCE_RENAMED':
      return `${who} renamed a ${provider} item`;
    case 'RESOURCE_MOVED':
      return `${who} moved ${what} in ${provider}`;
    case 'RESOURCE_SHARED':
      return `${who} shared ${what}`;
    case 'RESOURCE_OPENED':
      return `${who} opened ${what}`;
    case 'DOCUMENT_OPENED':
      return `${who} opened ${what} in ${provider}`;
    case 'COMMENT_CREATED':
      return `${who} commented on ${what}`;
    case 'COMMENT_RESOLVED':
      return `${who} resolved a comment on ${what}`;
    case 'FILE_UPLOADED':
      return `${who} uploaded ${what} to ${provider}`;
    case 'PERMISSION_CHANGED':
      return `${who} changed access on ${what}`;
    case 'COMMIT_PUSHED':
      return `${who} pushed a commit to ${what}`;
    case 'PULL_REQUEST_OPENED':
      return `${who} opened a pull request on ${what}`;
    case 'PULL_REQUEST_MERGED':
      return `${who} merged a pull request on ${what}`;
    case 'ISSUE_OPENED':
      return `${who} opened an issue on ${what}`;
    case 'ISSUE_CLOSED':
      return `${who} closed an issue on ${what}`;
    case 'TASK_COMPLETED':
      return `${who} completed a task in ${what}`;
    default:
      return `${who} did something in ${provider}`;
  }
}
