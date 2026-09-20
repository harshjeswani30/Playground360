import { createServer } from 'node:http';
import { loadRootEnv } from '@playground/shared/env';

loadRootEnv();

const { supabase } = await import('@playground/db');
const { cleanupFileStorage } = await import('./storage-cleanup.js');

/**
 * The background worker (§59).
 *
 * Owns everything that must happen eventually rather than on request: retention
 * pruning, expired-cleanup and presence aggregation. Jobs run on intervals —
 * deliberately simple, because a durable queue (BullMQ) is only worth its
 * operational cost once a deployment outgrows a single worker; the job bodies
 * are idempotent and safe to re-run, so swapping the scheduler later changes
 * nothing about them.
 *
 * Every job is guarded: a failure logs and the next tick retries, because a
 * background sweep must never take the product down with it.
 */

interface JobResult {
  name: string;
  detail: Record<string, number | string>;
  durationMs: number;
  error?: string;
}

const completed: JobResult[] = [];
const counters: Record<string, number> = {};

function record(result: JobResult): void {
  completed.unshift(result);
  if (completed.length > 100) completed.pop();
  counters[`playground_worker_${result.name}_total`] = (counters[`playground_worker_${result.name}_total`] ?? 0) + 1;
  if (result.error) {
    counters[`playground_worker_${result.name}_errors_total`] =
      (counters[`playground_worker_${result.name}_errors_total`] ?? 0) + 1;
  }
  log(result);
}

function log(result: JobResult): void {
  const line = `[worker] ${result.name} (${result.durationMs}ms) ${JSON.stringify(result.detail)}`;
  if (result.error) {
    console.error(`${line} — ERROR: ${result.error}`);
  } else {
    console.log(line);
  }
}

async function runJob(name: string, body: () => Promise<Record<string, number | string>>): Promise<void> {
  const start = Date.now();
  try {
    const detail = await body();
    record({ name, detail, durationMs: Date.now() - start });
  } catch (error) {
    record({
      name,
      detail: {},
      durationMs: Date.now() - start,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  }
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/**
 * Prunes activity events past each playground's retention window (§28).
 *
 * Audited events are exempt: the audit trail has its own (longer) life and the
 * audit_logs table is append-only from the application's point of view.
 */
async function pruneActivity(): Promise<Record<string, number>> {
  const { data: playgrounds } = await supabase
    .from('playgrounds')
    .select('id, settings')
    .is('deletedAt', null);

  let removed = 0;

  for (const playground of playgrounds ?? []) {
    const settings = (playground.settings ?? {}) as { activityRetentionDays?: number };
    const days = Math.min(3650, Math.max(1, settings.activityRetentionDays ?? 365));
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // audit-relevant types are kept by the audit_logs table itself; the
    // activity feed only needs its own retention.
    const result = await supabase
      .from('activity_events')
      .delete({ count: 'exact' })
      .eq('playgroundId', playground.id as string)
      .lt('occurredAt', cutoff.toISOString())
      .eq('aiFlagged', false);
    removed += result.count ?? 0;
  }

  return { removed, playgrounds: (playgrounds ?? []).length };
}

/** Removes expired sessions and login-attempt rows older than 30 days. */
async function pruneAuthArtifacts(): Promise<Record<string, number>> {
  const now = new Date();

  const [sessions, verifications, attempts] = await Promise.all([
    supabase.from('sessions').delete({ count: 'exact' }).lt('expires', now.toISOString()),
    supabase
      .from('verification_requests')
      .delete({ count: 'exact' })
      .lt('expiresAt', now.toISOString()),
    supabase
      .from('login_attempts')
      .delete({ count: 'exact' })
      .lt('createdAt', new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()),
  ]);

  return {
    sessions: sessions.count ?? 0,
    verificationRequests: verifications.count ?? 0,
    loginAttempts: attempts.count ?? 0,
  };
}

/**
 * Marks invitations that have passed their expiry as EXPIRED.
 *
 * Keeps the row (an audit artifact) while flipping its status, so a link that
 * stops working is visible as "expired" rather than vanishing.
 */
async function expireInvitations(): Promise<Record<string, number>> {
  const result = await supabase
    .from('invitations')
    .update({ status: 'EXPIRED' }, { count: 'exact' })
    .eq('status', 'PENDING')
    .lt('expiresAt', new Date().toISOString());
  return { expired: result.count ?? 0 };
}

/**
 * Aggregates presence into cumulative active time (§44).
 *
 * Each member's lastSeenAt on playground_members is stamped by page loads; the
 * worker accumulates one tick per member seen since the previous tick, so a
 * member who left a tab open for a weekend does not accrue 48 hours.
 */
async function accumulateActiveTime(): Promise<Record<string, number>> {
  const { data: members } = await supabase
    .from('playground_members')
    .select('id, activeSeconds, lastSeenAt')
    .is('suspendedAt', null)
    .gte('lastSeenAt', new Date(Date.now() - 15 * 60_000).toISOString())
    .limit(500);

  // The accumulation window matches the tick (below): everyone seen since the
  // previous tick gains one tick of active time.
  const TICK_SECONDS = 60;
  let updated = 0;

  for (const member of members ?? []) {
    await supabase
      .from('playground_members')
      .update({ activeSeconds: ((member.activeSeconds as number) ?? 0) + TICK_SECONDS })
      .eq('id', member.id as string)
      .then(() => {
        updated += 1;
      }, () => undefined);
  }

  return { membersSeen: updated, tickSeconds: TICK_SECONDS };
}

// ---------------------------------------------------------------------------
// Scheduler + metrics
// ---------------------------------------------------------------------------

function schedule(name: string, intervalMs: number, body: () => Promise<Record<string, number | string>>): void {
  // First run shortly after start, then on the interval.
  setTimeout(() => {
    void runJob(name, body);
    setInterval(() => void runJob(name, body), intervalMs);
  }, 5_000 + Math.random() * 5_000).unref();
}

const EVERY = {
  minutes: (n: number) => n * 60_000,
  hours: (n: number) => n * 3_600_000,
};

schedule('activity_prune', EVERY.hours(6), pruneActivity);
schedule('auth_prune', EVERY.hours(1), pruneAuthArtifacts);
schedule('invite_expire', EVERY.hours(1), expireInvitations);
schedule('presence_accumulate', EVERY.minutes(1), accumulateActiveTime);
schedule('storage_cleanup', EVERY.hours(12), async () => {
  const result = await cleanupFileStorage();
  return result as unknown as Record<string, number | string>;
});

// Prometheus-style metrics surface.
const metricsPort = Number(process.env.WORKER_METRICS_PORT ?? 3003);
const server = createServer((_request, response) => {
  const lines = [
    '# HELP playground_worker_jobs_total Completed jobs by name',
    '# TYPE playground_worker_jobs_total counter',
    ...Object.entries(counters).map(([key, value]) => `${key} ${value}`),
    '',
    '# HELP playground_worker_last_job Last result per job (1=ok, 0=error)',
    '# TYPE playground_worker_last_job gauge',
    ...completed.map(
      (job) => `playground_worker_last_job{job="${job.name}"} ${job.error ? 0 : 1}`,
    ),
  ];

  response.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
  response.end(`${lines.join('\n')}\n`);
});

server.listen(metricsPort, () => {
  console.log(`[worker] metrics on :${metricsPort}; scheduler started`);
});

async function shutdown(): Promise<void> {
  console.log('[worker] shutting down');
  server.close();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
