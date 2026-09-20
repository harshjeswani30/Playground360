import { AppError } from '@playground/shared';
import { hashIp } from '@playground/db';

/**
 * Rate limiting (§48).
 *
 * Backed by Redis when configured so limits hold across processes; otherwise an
 * in-memory sliding window, which is correct for a single instance and is what
 * local development runs on.
 *
 * The algorithm is a sliding window counter: two fixed windows are weighted by
 * how far into the current one we are. It costs one Redis round-trip and avoids
 * the burst-at-the-boundary problem a plain fixed window has.
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  limit: number;
}

export interface RateLimitRule {
  /** Requests allowed per window. */
  limit: number;
  windowMs: number;
}

export const RATE_LIMITS = {
  /** Sign-in, sign-up, password reset request. */
  auth: { limit: 10, windowMs: 15 * 60_000 },
  /** Sending invitations. */
  invite: { limit: 30, windowMs: 60 * 60_000 },
  /** Creating playgrounds / workspaces. */
  create: { limit: 40, windowMs: 60 * 60_000 },
  /** File upload requests. */
  upload: { limit: 120, windowMs: 60 * 60_000 },
  /** Code execution — the most expensive operation available to a user. */
  execute: { limit: 40, windowMs: 10 * 60_000 },
  /** AI analysis and summaries. */
  ai: { limit: 30, windowMs: 60 * 60_000 },
  /** Realtime token minting: one per room join plus reconnects. */
  realtimeToken: { limit: 120, windowMs: 5 * 60_000 },
  /** General read APIs. */
  read: { limit: 600, windowMs: 60_000 },
  /** General write APIs. */
  write: { limit: 180, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitName = keyof typeof RATE_LIMITS;

// ---------------------------------------------------------------------------
// Backends
// ---------------------------------------------------------------------------

interface Backend {
  hit(key: string, rule: RateLimitRule): Promise<{ count: number }>;
}

class MemoryBackend implements Backend {
  private readonly windows = new Map<string, { start: number; count: number; previous: number }>();
  private lastSweep = Date.now();

  async hit(key: string, rule: RateLimitRule): Promise<{ count: number }> {
    this.sweep(rule.windowMs);

    const now = Date.now();
    const windowStart = Math.floor(now / rule.windowMs) * rule.windowMs;

    let entry = this.windows.get(key);
    if (!entry || entry.start !== windowStart) {
      const previous = entry && entry.start === windowStart - rule.windowMs ? entry.count : 0;
      entry = { start: windowStart, count: 0, previous };
      this.windows.set(key, entry);
    }

    entry.count += 1;

    const elapsed = (now - windowStart) / rule.windowMs;
    const weighted = entry.previous * (1 - elapsed) + entry.count;

    return { count: Math.ceil(weighted) };
  }

  private sweep(windowMs: number): void {
    const now = Date.now();
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;

    const cutoff = now - windowMs * 2;
    for (const [key, entry] of this.windows) {
      if (entry.start < cutoff) this.windows.delete(key);
    }
  }
}

class RedisBackend implements Backend {
  private client: import('ioredis').Redis | null = null;
  private failed = false;

  constructor(private readonly url: string) {}

  private async connect(): Promise<import('ioredis').Redis | null> {
    if (this.failed) return null;
    if (this.client) return this.client;

    try {
      const { Redis } = await import('ioredis');
      this.client = new Redis(this.url, {
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        lazyConnect: false,
      });
      this.client.on('error', () => {
        // Logged once by the realtime service; here we simply degrade.
        this.failed = true;
      });
      return this.client;
    } catch {
      this.failed = true;
      return null;
    }
  }

  async hit(key: string, rule: RateLimitRule): Promise<{ count: number }> {
    const client = await this.connect();
    if (!client) return fallback.hit(key, rule);

    try {
      const now = Date.now();
      const windowStart = Math.floor(now / rule.windowMs) * rule.windowMs;
      const currentKey = `rl:${key}:${windowStart}`;
      const previousKey = `rl:${key}:${windowStart - rule.windowMs}`;

      const pipeline = client.pipeline();
      pipeline.incr(currentKey);
      pipeline.pexpire(currentKey, rule.windowMs * 2);
      pipeline.get(previousKey);
      const results = await pipeline.exec();

      const current = Number(results?.[0]?.[1] ?? 1);
      const previous = Number(results?.[2]?.[1] ?? 0);

      const elapsed = (now - windowStart) / rule.windowMs;
      return { count: Math.ceil(previous * (1 - elapsed) + current) };
    } catch {
      return fallback.hit(key, rule);
    }
  }
}

const fallback = new MemoryBackend();

let backend: Backend | null = null;

function getBackend(): Backend {
  if (backend) return backend;

  const url = process.env.REDIS_URL;
  backend = url ? new RedisBackend(url) : fallback;
  return backend;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function checkRateLimit(
  name: RateLimitName,
  identifier: string,
): Promise<RateLimitResult> {
  if (process.env.RATE_LIMIT_ENABLED === 'false') {
    const rule = RATE_LIMITS[name];
    return { allowed: true, remaining: rule.limit, retryAfterSeconds: 0, limit: rule.limit };
  }

  const rule = RATE_LIMITS[name];
  const { count } = await getBackend().hit(`${name}:${identifier}`, rule);

  const allowed = count <= rule.limit;
  return {
    allowed,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSeconds: allowed ? 0 : Math.ceil(rule.windowMs / 1000),
    limit: rule.limit,
  };
}

/** Throws a 429 AppError when the limit is exceeded. */
export async function enforceRateLimit(name: RateLimitName, identifier: string): Promise<void> {
  const result = await checkRateLimit(name, identifier);
  if (!result.allowed) throw AppError.rateLimited(result.retryAfterSeconds);
}

/**
 * Builds a rate-limit identity.
 *
 * Prefers the authenticated user, because that is the thing worth limiting;
 * falls back to a hashed IP for anonymous endpoints such as sign-in.
 */
export function rateLimitKey(userId: string | null, ip: string | null): string {
  if (userId) return `u:${userId}`;
  return `i:${hashIp(ip)}`;
}
