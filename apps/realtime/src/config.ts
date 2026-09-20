import { envBoolean, envList, envNumber, loadRootEnv, optionalEnv, requireEnv } from '@playground/shared/env';

loadRootEnv();

/**
 * Realtime server configuration.
 *
 * Every value is read once at startup and validated here, so a misconfiguration
 * fails immediately with a clear message rather than surfacing as a confusing
 * auth failure on the first WebSocket connection.
 */
export const config = {
  port: envNumber('REALTIME_PORT', 3001),
  nodeEnv: optionalEnv('NODE_ENV', 'development'),
  isProduction: optionalEnv('NODE_ENV', 'development') === 'production',

  /** Shared HS256 secret; must match apps/web. */
  sharedSecret: requireEnv('REALTIME_SHARED_SECRET'),

  /**
   * Allowed WebSocket origins. An empty list in development means "any", but
   * production refuses to start without an explicit list — a permissive origin
   * policy on an authenticated socket is a cross-site hijack waiting to happen.
   */
  allowedOrigins: envList('REALTIME_ALLOWED_ORIGINS', ['http://localhost:3000']),

  redisUrl: optionalEnv('REDIS_URL', ''),

  snapshotIntervalMs: envNumber('REALTIME_SNAPSHOT_INTERVAL_MS', 10_000),
  maxMessageBytes: envNumber('REALTIME_MAX_MESSAGE_BYTES', 1_048_576),

  /** Turn credentials, minted per connection when configured. */
  stunUrls: envList('NEXT_PUBLIC_STUN_URLS', ['stun:stun.l.google.com:19302']),
  turnUrl: optionalEnv('TURN_URL', ''),
  turnSecret: optionalEnv('TURN_STATIC_SECRET', ''),
  turnTtlSeconds: envNumber('TURN_TTL_SECONDS', 3600),

  meshVideoLimit: envNumber('NEXT_PUBLIC_MESH_VIDEO_LIMIT', 8),

  logLevel: optionalEnv('LOG_LEVEL', 'info'),
  logPretty: envBoolean('LOG_PRETTY', true),

  /** Drop a room from memory this long after its last connection closes. */
  roomIdleTtlMs: envNumber('REALTIME_ROOM_IDLE_TTL_MS', 60_000),
} as const;

export function assertConfig(): void {
  if (config.sharedSecret.length < 16) {
    throw new Error('REALTIME_SHARED_SECRET must be at least 16 characters');
  }

  if (config.isProduction) {
    if (config.allowedOrigins.length === 0) {
      throw new Error('REALTIME_ALLOWED_ORIGINS must be set in production');
    }
    if (config.sharedSecret.startsWith('dev-only')) {
      throw new Error('REALTIME_SHARED_SECRET is still the development placeholder');
    }
    if (!config.redisUrl) {
      // Supabase provides no Redis, so single-process is now the supported
      // topology: presence and room fan-out run in memory, which is correct as
      // long as exactly one realtime process is running. Running more than one
      // behind a load balancer without Redis WOULD split rooms silently, so
      // this is a loud warning rather than a hard failure.
      // eslint-disable-next-line no-console
      console.warn(
        '[realtime] REDIS_URL is not set — running single-process with in-memory ' +
          'fan-out. Set REDIS_URL only if you scale to more than one realtime process.',
      );
    }
  }
}
