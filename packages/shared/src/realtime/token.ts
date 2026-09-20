import type { PlaygroundRole, WorkspaceRole } from '../permissions/roles.js';
import type { RoomKind } from './rooms.js';

/**
 * Short-lived realtime access token.
 *
 * The browser never connects to the realtime server with a session cookie.
 * Instead `apps/web` mints a signed, single-room, 2-minute token *after*
 * running the full database authorisation check. The realtime server verifies
 * the signature and therefore does not need its own database round-trip on the
 * hot connect path — but it still re-resolves capabilities from the database
 * on connect, so a revoked membership cannot be replayed with a valid token.
 *
 * This is a deliberately minimal HS256 JWT implementation: it avoids pulling a
 * JWT library into both the browser bundle and the realtime server, and it
 * only ever needs one algorithm.
 */

export interface RealtimeTokenClaims {
  /** Subject — user id. */
  sub: string;
  /** Room this token is valid for, e.g. `playground:pgd_...`. */
  room: string;
  /** Room kind, duplicated for cheap routing before parsing. */
  kind: RoomKind;
  /** Playground the room belongs to (a document room resolves to its playground). */
  pid: string;
  /** Workspace id. */
  wid: string;
  /** Organization id — used for tenant isolation assertions. */
  oid: string;
  /** Playground role at mint time. Re-verified on connect. */
  role: PlaygroundRole;
  /** Workspace role at mint time. */
  wrole: WorkspaceRole | null;
  /** Display name, avatar and colour so presence needs no extra query. */
  name: string;
  avatar: string | null;
  color: string;
  /** Issued-at / expiry, seconds since epoch. */
  iat: number;
  exp: number;
  /** Random nonce — lets the server reject replayed tokens if desired. */
  jti: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Always returns a view over a plain `ArrayBuffer` (never `SharedArrayBuffer`)
 * so the result satisfies WebCrypto's `BufferSource` on TypeScript >= 5.7,
 * where `Uint8Array` became generic over its backing buffer.
 */
function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);

  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  const buffer = Buffer.from(padded, 'base64');
  const bytes = new Uint8Array(new ArrayBuffer(buffer.length));
  bytes.set(buffer);
  return bytes;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Resolved from the global `crypto` object rather than the DOM lib, so this
 * module typechecks in packages that only include the Node lib (the realtime
 * server, worker and database package) as well as in the browser bundle.
 */
type SubtleKey = Awaited<ReturnType<typeof globalThis.crypto.subtle.importKey>>;

async function hmacKey(secret: string): Promise<SubtleKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

const HEADER = base64UrlEncode(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));

export async function signRealtimeToken(
  claims: Omit<RealtimeTokenClaims, 'iat' | 'exp' | 'jti'>,
  secret: string,
  ttlSeconds: number,
): Promise<string> {
  if (!secret || secret.length < 16) {
    throw new Error('REALTIME_SHARED_SECRET must be at least 16 characters');
  }

  const now = Math.floor(Date.now() / 1000);
  const nonce = new Uint8Array(12);
  globalThis.crypto.getRandomValues(nonce);

  const full: RealtimeTokenClaims = {
    ...claims,
    iat: now,
    exp: now + Math.max(15, ttlSeconds),
    jti: base64UrlEncode(nonce),
  };

  const payload = base64UrlEncode(encoder.encode(JSON.stringify(full)));
  const data = `${HEADER}.${payload}`;
  const key = await hmacKey(secret);
  const signature = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(data)));
  return `${data}.${base64UrlEncode(signature)}`;
}

export type TokenVerifyResult =
  | { ok: true; claims: RealtimeTokenClaims }
  | { ok: false; reason: 'malformed' | 'bad-signature' | 'expired' | 'not-yet-valid' };

export async function verifyRealtimeToken(
  token: string,
  secret: string,
  options: { clockToleranceSeconds?: number } = {},
): Promise<TokenVerifyResult> {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };

  const [header, payload, signature] = parts as [string, string, string];
  if (header !== HEADER) return { ok: false, reason: 'malformed' };

  let key: SubtleKey;
  try {
    key = await hmacKey(secret);
  } catch {
    return { ok: false, reason: 'bad-signature' };
  }

  const valid = await globalThis.crypto.subtle.verify(
    'HMAC',
    key,
    base64UrlDecode(signature),
    encoder.encode(`${header}.${payload}`),
  );
  if (!valid) return { ok: false, reason: 'bad-signature' };

  let claims: RealtimeTokenClaims;
  try {
    claims = JSON.parse(decoder.decode(base64UrlDecode(payload))) as RealtimeTokenClaims;
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (
    typeof claims.sub !== 'string' ||
    typeof claims.room !== 'string' ||
    typeof claims.pid !== 'string' ||
    typeof claims.exp !== 'number' ||
    typeof claims.iat !== 'number'
  ) {
    return { ok: false, reason: 'malformed' };
  }

  const tolerance = options.clockToleranceSeconds ?? 10;
  const now = Math.floor(Date.now() / 1000);
  if (claims.exp + tolerance < now) return { ok: false, reason: 'expired' };
  if (claims.iat - tolerance > now) return { ok: false, reason: 'not-yet-valid' };

  return { ok: true, claims };
}

/**
 * Deterministic per-user presence colour.
 *
 * Assigned from the user id (not random) so the same person is the same colour
 * for everyone, in every session, without any coordination.
 */
const PRESENCE_COLORS = [
  '#e0564a', // vermillion
  '#e08a2e', // amber
  '#c9a227', // ochre
  '#5f9e58', // sage
  '#2f8f83', // teal
  '#3d7fbf', // azure
  '#5b6bc7', // indigo
  '#8b5fb8', // violet
  '#c4568f', // magenta
  '#9c6b4f', // umber
  '#4f7d6b', // pine
  '#b5534f', // brick
] as const;

export function presenceColorFor(userId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i += 1) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % PRESENCE_COLORS.length;
  return PRESENCE_COLORS[index]!;
}

export const PRESENCE_PALETTE = PRESENCE_COLORS;
