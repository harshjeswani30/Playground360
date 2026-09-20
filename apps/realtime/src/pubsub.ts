// ioredis ships a CommonJS default export; under NodeNext module resolution the
// class must be reached through the named `Redis` binding.
import { Redis, type RedisOptions } from 'ioredis';
import { config } from './config.js';
import { logger } from './logger.js';

/**
 * Cross-process fan-out.
 *
 * A single realtime process can broadcast to its own sockets directly, but the
 * moment there are two processes behind a load balancer, two users in the same
 * room may be connected to different ones (§75 — "realtime server must not
 * assume one process"). Redis pub/sub carries every room frame between them.
 *
 * When `REDIS_URL` is unset (local development), an in-memory implementation is
 * used instead. It is functionally identical for a single process, so the rest
 * of the server has exactly one code path.
 */

export interface PubSub {
  readonly kind: 'redis' | 'memory';
  /** Unique id of this server process, used to ignore our own echo. */
  readonly nodeId: string;

  publish(channel: string, payload: Uint8Array): Promise<void>;
  subscribe(channel: string, handler: (payload: Uint8Array, fromNodeId: string) => void): Promise<void>;
  unsubscribe(channel: string): Promise<void>;

  /** Small key/value operations used for presence and the presenter baton. */
  hset(key: string, field: string, value: string, ttlMs: number): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  hgetall(key: string): Promise<Record<string, string>>;
  set(key: string, value: string, ttlMs?: number): Promise<void>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<void>;

  healthy(): boolean;
  close(): Promise<void>;
}

function makeNodeId(): string {
  return `${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Frames are prefixed with the originating node id so a process can drop the
 * copy of its own broadcast that comes back through Redis.
 */
const NODE_ID_BYTES = 16;

function encodeFrame(nodeId: string, payload: Uint8Array): Buffer {
  const header = Buffer.alloc(NODE_ID_BYTES);
  header.write(nodeId.slice(0, NODE_ID_BYTES), 'utf8');
  return Buffer.concat([header, Buffer.from(payload)]);
}

function decodeFrame(frame: Buffer): { nodeId: string; payload: Uint8Array } {
  const nodeId = frame.subarray(0, NODE_ID_BYTES).toString('utf8').replace(/\0+$/, '');
  return { nodeId, payload: new Uint8Array(frame.subarray(NODE_ID_BYTES)) };
}

// ---------------------------------------------------------------------------
// Redis
// ---------------------------------------------------------------------------

class RedisPubSub implements PubSub {
  readonly kind = 'redis' as const;
  readonly nodeId = makeNodeId();

  // Two connections: a subscriber connection cannot issue normal commands.
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly handlers = new Map<string, (payload: Uint8Array, fromNodeId: string) => void>();
  private connected = false;

  constructor(url: string) {
    const options: RedisOptions = {
      lazyConnect: false,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      retryStrategy: (attempt: number) => Math.min(attempt * 200, 5_000),
    };

    this.publisher = new Redis(url, options);
    this.subscriber = new Redis(url, options);

    this.publisher.on('ready', () => {
      this.connected = true;
      logger.info('Redis connected', { nodeId: this.nodeId });
    });
    this.publisher.on('error', (error: Error) => {
      this.connected = false;
      logger.error('Redis publisher error', error);
    });
    this.subscriber.on('error', (error: Error) => logger.error('Redis subscriber error', error));

    // `messageBuffer` preserves binary payloads; the string variant would
    // corrupt Yjs updates through UTF-8 replacement characters.
    this.subscriber.on('messageBuffer', (channelBuffer: Buffer, frame: Buffer) => {
      const channel = channelBuffer.toString('utf8');
      const handler = this.handlers.get(channel);
      if (!handler) return;

      const { nodeId, payload } = decodeFrame(frame);
      if (nodeId === this.nodeId) return; // our own echo
      handler(payload, nodeId);
    });
  }

  async publish(channel: string, payload: Uint8Array): Promise<void> {
    await this.publisher.publish(channel, encodeFrame(this.nodeId, payload));
  }

  async subscribe(channel: string, handler: (payload: Uint8Array, fromNodeId: string) => void): Promise<void> {
    this.handlers.set(channel, handler);
    await this.subscriber.subscribe(channel);
  }

  async unsubscribe(channel: string): Promise<void> {
    this.handlers.delete(channel);
    await this.subscriber.unsubscribe(channel);
  }

  async hset(key: string, field: string, value: string, ttlMs: number): Promise<void> {
    await this.publisher.hset(key, field, value);
    await this.publisher.pexpire(key, ttlMs);
  }

  async hdel(key: string, field: string): Promise<void> {
    await this.publisher.hdel(key, field);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return this.publisher.hgetall(key);
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    if (ttlMs) await this.publisher.set(key, value, 'PX', ttlMs);
    else await this.publisher.set(key, value);
  }

  async get(key: string): Promise<string | null> {
    return this.publisher.get(key);
  }

  async del(key: string): Promise<void> {
    await this.publisher.del(key);
  }

  healthy(): boolean {
    return this.connected;
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.publisher.quit(), this.subscriber.quit()]);
  }
}

// ---------------------------------------------------------------------------
// In-memory
// ---------------------------------------------------------------------------

class MemoryPubSub implements PubSub {
  readonly kind = 'memory' as const;
  readonly nodeId = makeNodeId();

  private readonly handlers = new Map<string, (payload: Uint8Array, fromNodeId: string) => void>();
  private readonly hashes = new Map<string, Map<string, { value: string; expiresAt: number }>>();
  private readonly values = new Map<string, { value: string; expiresAt: number }>();

  async publish(): Promise<void> {
    // Single process: local delivery already happened, and there is no peer to
    // forward to. Deliberately a no-op rather than a self-delivery, which would
    // double every message.
  }

  async subscribe(channel: string, handler: (payload: Uint8Array, fromNodeId: string) => void): Promise<void> {
    this.handlers.set(channel, handler);
  }

  async unsubscribe(channel: string): Promise<void> {
    this.handlers.delete(channel);
  }

  async hset(key: string, field: string, value: string, ttlMs: number): Promise<void> {
    let hash = this.hashes.get(key);
    if (!hash) {
      hash = new Map();
      this.hashes.set(key, hash);
    }
    hash.set(field, { value, expiresAt: Date.now() + ttlMs });
  }

  async hdel(key: string, field: string): Promise<void> {
    this.hashes.get(key)?.delete(field);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    const hash = this.hashes.get(key);
    if (!hash) return {};

    const now = Date.now();
    const result: Record<string, string> = {};
    for (const [field, entry] of hash) {
      if (entry.expiresAt < now) hash.delete(field);
      else result[field] = entry.value;
    }
    return result;
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    this.values.set(key, { value, expiresAt: ttlMs ? Date.now() + ttlMs : Number.MAX_SAFE_INTEGER });
  }

  async get(key: string): Promise<string | null> {
    const entry = this.values.get(key);
    if (!entry) return null;
    if (entry.expiresAt < Date.now()) {
      this.values.delete(key);
      return null;
    }
    return entry.value;
  }

  async del(key: string): Promise<void> {
    this.values.delete(key);
  }

  healthy(): boolean {
    return true;
  }

  async close(): Promise<void> {
    this.handlers.clear();
    this.hashes.clear();
    this.values.clear();
  }
}

export function createPubSub(): PubSub {
  if (config.redisUrl) return new RedisPubSub(config.redisUrl);

  logger.warn('REDIS_URL is not set — using in-memory pub/sub. Single process only.');
  return new MemoryPubSub();
}
