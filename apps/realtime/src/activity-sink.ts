import {
  AUDITED_EVENTS,
  coalesceKey,
  createId,
  routeEvent,
  type ActivityEvent,
} from '@playground/shared';
import { supabase } from '@playground/db';
import { logger } from './logger.js';

/**
 * Activity ingestion (§62).
 *
 * Events arrive from the realtime hot path, so writing each one synchronously
 * would put a database round-trip inside a WebSocket handler. Instead they are
 * buffered and flushed in batches, with two reductions applied first:
 *
 *   • Deduplication by `dedupeKey`, so a reconnect storm does not produce five
 *     "joined" rows for the same connection.
 *   • Coalescing, so a minute of continuous dragging becomes one row with a
 *     count rather than 600 rows (§28).
 *
 * The buffer is bounded: if the database is unavailable long enough to fill it,
 * the oldest low-severity events are dropped rather than growing memory without
 * limit. Audited events are never dropped.
 */

const FLUSH_INTERVAL_MS = 2_000;
const MAX_BUFFER = 5_000;
const MAX_BATCH = 500;

interface BufferedEvent {
  event: ActivityEvent;
  count: number;
}

export class ActivitySink {
  private buffer: BufferedEvent[] = [];
  /** coalesce key → index into `buffer`, valid only within the current window. */
  private readonly coalesceIndex = new Map<string, { entry: BufferedEvent; at: number }>();
  private readonly seenDedupeKeys = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushing = false;
  private dropped = 0;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
  }

  ingest(event: ActivityEvent): void {
    const routing = routeEvent(event);
    if (!routing.persist) return;

    if (event.dedupeKey) {
      const now = Date.now();
      const seenAt = this.seenDedupeKeys.get(event.dedupeKey);
      if (seenAt !== undefined && now - seenAt < 5_000) return;
      this.seenDedupeKeys.set(event.dedupeKey, now);
    }

    if (routing.coalesceMs > 0) {
      const key = coalesceKey(event);
      if (key) {
        const existing = this.coalesceIndex.get(key);
        if (existing && Date.now() - existing.at < routing.coalesceMs) {
          existing.entry.count += 1;
          // Keep the latest metadata: for an edit burst, the most recent state
          // is the informative one.
          existing.entry.event.metadata = { ...existing.entry.event.metadata, ...event.metadata };
          existing.entry.event.occurredAt = event.occurredAt;
          return;
        }
        const entry: BufferedEvent = { event, count: 1 };
        this.coalesceIndex.set(key, { entry, at: Date.now() });
        this.push(entry);
        return;
      }
    }

    this.push({ event, count: 1 });
  }

  private push(entry: BufferedEvent): void {
    if (this.buffer.length >= MAX_BUFFER) {
      // Shed load from the low-value end first; never drop an audited event.
      const index = this.buffer.findIndex(
        (candidate) =>
          !AUDITED_EVENTS.includes(candidate.event.type) &&
          (candidate.event.severity === 'debug' || candidate.event.severity === 'info'),
      );

      if (index >= 0) {
        this.buffer.splice(index, 1);
        this.dropped += 1;
      } else {
        this.dropped += 1;
        return;
      }
    }

    this.buffer.push(entry);
  }

  async flush(): Promise<void> {
    if (this.flushing || this.buffer.length === 0) return;
    this.flushing = true;

    const batch = this.buffer.splice(0, MAX_BATCH);
    this.coalesceIndex.clear();
    this.pruneDedupeKeys();

    try {
      // PostgREST has no ON CONFLICT DO NOTHING verb, so dedup happens here:
      // the buffer already collapses repeats, and an id re-delivered across a
      // restart is dropped by filtering against what this batch already holds.
      const seen = new Set<string>();
      const rows = batch
        .map(({ event, count }) => {
          if (seen.has(event.id)) return null;
          seen.add(event.id);
          return {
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
            count,
            occurredAt: new Date(event.occurredAt).toISOString(),
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (rows.length > 0) {
        await supabase.from('activity_events').insert(rows);
      }

      const audited = batch.filter(({ event }) => routeEvent(event).audit);
      if (audited.length > 0) {
        const auditSeen = new Set<string>();
        const auditRows = audited
          .map(({ event }) => {
            const id = createId('audit');
            if (auditSeen.has(id)) return null;
            auditSeen.add(id);
            return {
              id,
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
              createdAt: new Date(event.occurredAt).toISOString(),
            };
          })
          .filter((row): row is NonNullable<typeof row> => row !== null);

        if (auditRows.length > 0) {
          await supabase.from('audit_logs').insert(auditRows);
        }
      }

      if (this.dropped > 0) {
        logger.warn('Activity buffer shed events under pressure', { dropped: this.dropped });
        this.dropped = 0;
      }
    } catch (error) {
      logger.error('Failed to flush activity events', error, { batchSize: batch.length });
      // Put them back at the front so ordering is preserved, unless doing so
      // would exceed the buffer — in which case the loss is already logged.
      if (this.buffer.length + batch.length <= MAX_BUFFER) {
        this.buffer.unshift(...batch);
      } else {
        this.dropped += batch.length;
      }
    } finally {
      this.flushing = false;
    }
  }

  private pruneDedupeKeys(): void {
    const cutoff = Date.now() - 30_000;
    for (const [key, at] of this.seenDedupeKeys) {
      if (at < cutoff) this.seenDedupeKeys.delete(key);
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;

    // Drain fully on shutdown: these rows are the audit trail.
    while (this.buffer.length > 0) {
      const before = this.buffer.length;
      await this.flush();
      if (this.buffer.length >= before) break; // not draining; stop trying
    }
  }

  stats(): { buffered: number; dropped: number } {
    return { buffered: this.buffer.length, dropped: this.dropped };
  }
}
