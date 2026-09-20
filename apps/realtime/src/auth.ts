import { createHmac } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  CLOSE_CODE,
  createId,
  parseRoomId,
  presenceColorFor,
  verifyRealtimeToken,
  type Capability,
  type IceServerConfig,
  type PlaygroundRole,
  type RealtimeTokenClaims,
} from '@playground/shared';
import { requirePlaygroundAccess } from '@playground/db';
import { config } from './config.js';
import { logger } from './logger.js';
import type { Connection } from './connection.js';

/**
 * Connection authentication.
 *
 * Three independent checks run before a socket is accepted:
 *
 *   1. Origin allow-list — a WebSocket is not subject to CORS, so without this
 *      any site could open an authenticated socket on a visitor's behalf.
 *   2. Signed token — proves the browser went through `apps/web`, which already
 *      performed the database authorisation check.
 *   3. Fresh database authorisation — re-resolves the caller's capabilities.
 *      This is what makes revocation immediate: a token minted two minutes ago
 *      for a member who has since been removed is useless.
 *
 * Step 3 is the load-bearing one. The token is an optimisation and an identity
 * assertion, never the authority.
 */

export type AuthFailure =
  | { code: typeof CLOSE_CODE.UNAUTHENTICATED; reason: string }
  | { code: typeof CLOSE_CODE.FORBIDDEN; reason: string }
  | { code: typeof CLOSE_CODE.ROOM_NOT_FOUND; reason: string }
  | { code: typeof CLOSE_CODE.BAD_ORIGIN; reason: string };

export interface AuthSuccess {
  claims: RealtimeTokenClaims;
  room: string;
  playgroundId: string;
  workspaceId: string;
  organizationId: string;
  role: PlaygroundRole;
  capabilities: Set<Capability>;
  connectionId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
}

export type AuthResult = { ok: true; value: AuthSuccess } | { ok: false; failure: AuthFailure };

export function checkOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;

  // Non-browser clients (health checks, tests) send no Origin at all.
  if (!origin) return true;

  // An empty allow-list is permitted only outside production; `assertConfig`
  // refuses to start a production server without one.
  if (config.allowedOrigins.length === 0) return !config.isProduction;

  return config.allowedOrigins.includes(origin);
}

export async function authenticate(request: IncomingMessage): Promise<AuthResult> {
  if (!checkOrigin(request)) {
    logger.warn('Rejected a socket from a disallowed origin', { origin: request.headers.origin });
    return { ok: false, failure: { code: CLOSE_CODE.BAD_ORIGIN, reason: 'Origin not allowed' } };
  }

  const url = new URL(request.url ?? '/', 'http://localhost');
  const token = url.searchParams.get('token');
  const roomParam = url.searchParams.get('room');

  if (!token || !roomParam) {
    return { ok: false, failure: { code: CLOSE_CODE.UNAUTHENTICATED, reason: 'Missing token or room' } };
  }

  const ref = parseRoomId(roomParam);
  if (!ref) {
    return { ok: false, failure: { code: CLOSE_CODE.ROOM_NOT_FOUND, reason: 'Malformed room' } };
  }

  const verification = await verifyRealtimeToken(token, config.sharedSecret);
  if (!verification.ok) {
    return {
      ok: false,
      failure: { code: CLOSE_CODE.UNAUTHENTICATED, reason: `Token ${verification.reason}` },
    };
  }

  const claims = verification.claims;

  // The token is bound to one room; a token for room A must never open room B.
  if (claims.room !== roomParam) {
    logger.warn('Token room mismatch', { tokenRoom: claims.room, requested: roomParam, userId: claims.sub });
    return { ok: false, failure: { code: CLOSE_CODE.FORBIDDEN, reason: 'Token is not valid for this room' } };
  }

  // Authoritative check against current database state.
  let access;
  try {
    const context = await requirePlaygroundAccess(claims.sub, claims.pid);
    access = context.access;

    if (context.playground.archivedAt) {
      // Archived playgrounds are readable but never writable; the capability
      // resolver has already stripped the write verbs.
      logger.debug('Connection to an archived playground', { playgroundId: claims.pid });
    }
  } catch (error) {
    logger.warn('Database authorisation refused a socket', {
      userId: claims.sub,
      playgroundId: claims.pid,
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, failure: { code: CLOSE_CODE.FORBIDDEN, reason: 'No access to this playground' } };
  }

  if (!access.isMember) {
    return { ok: false, failure: { code: CLOSE_CODE.FORBIDDEN, reason: 'No access to this playground' } };
  }

  // Tenant isolation: a token cannot be replayed across organizations even if
  // its signature is valid.
  if (access.organizationId !== claims.oid) {
    logger.error('Token organization mismatch — possible replay', {
      userId: claims.sub,
      tokenOrg: claims.oid,
      actualOrg: access.organizationId,
    });
    return { ok: false, failure: { code: CLOSE_CODE.FORBIDDEN, reason: 'Organization mismatch' } };
  }

  return {
    ok: true,
    value: {
      claims,
      room: roomParam,
      playgroundId: access.playgroundId,
      workspaceId: access.workspaceId,
      organizationId: access.organizationId,
      role: access.role ?? 'VIEWER',
      capabilities: new Set(access.capabilities),
      connectionId: createId('session'),
      // Display fields come from the token (already database-sourced at mint
      // time) to keep the connect path to a single query.
      name: claims.name,
      avatarUrl: claims.avatar,
      color: claims.color || presenceColorFor(claims.sub),
    },
  };
}

/**
 * Re-resolves a live connection's capabilities.
 *
 * Called after a role change, a presenter grant or an editing-mode change, so a
 * client's permissions never lag behind the database.
 */
export async function refreshConnectionAccess(connection: Connection, isPresenter: boolean): Promise<void> {
  try {
    const { access } = await requirePlaygroundAccess(connection.userId, connection.playgroundId, {
      isPresenter,
    });

    connection.capabilities = new Set(access.capabilities);
    connection.role = access.role ?? 'VIEWER';
  } catch {
    // Access was revoked while connected: drop to nothing and let the caller
    // evict. Failing closed is the only safe outcome here.
    connection.capabilities = new Set();
    connection.role = 'VIEWER';
  }
}

/**
 * ICE servers for this connection.
 *
 * TURN credentials use the standard time-limited HMAC scheme: the username is
 * an expiry timestamp and the password is its HMAC, so a leaked credential
 * expires on its own rather than granting indefinite relay access.
 */
export function iceServersFor(userId: string): IceServerConfig[] {
  const servers: IceServerConfig[] = [{ urls: config.stunUrls }];

  if (config.turnUrl && config.turnSecret) {
    const expiry = Math.floor(Date.now() / 1000) + config.turnTtlSeconds;
    const username = `${expiry}:${userId}`;
    const credential = createHmac('sha1', config.turnSecret).update(username).digest('base64');
    servers.push({ urls: config.turnUrl, username, credential });
  }

  return servers;
}
