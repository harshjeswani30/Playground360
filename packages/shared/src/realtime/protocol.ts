import type { Capability } from '../permissions/capabilities.js';
import type { EditingMode, PlaygroundRole } from '../permissions/roles.js';
import type { ActivityEvent } from '../events/types.js';
import type { RoomKind } from './rooms.js';

/**
 * The realtime wire protocol.
 *
 * A socket carries two interleaved channels:
 *
 *   • BINARY frames — the standard y-protocols sync/awareness stream. These
 *     carry persistent CRDT state (canvas objects, document text, cells,
 *     code). The server relays and periodically snapshots them.
 *
 *   • TEXT frames — the JSON control plane defined in this file. These carry
 *     *ephemeral* state (cursors, viewports, speaking, hand-raise) plus
 *     session control (presenter baton, follow mode, WebRTC signalling).
 *
 * Ephemeral state is never written to PostgreSQL (§11, §45). It lives in
 * memory and in a short-TTL Redis hash so a reconnecting client can resync.
 */

// ---------------------------------------------------------------------------
// Binary frame tags (first byte of every binary message)
// ---------------------------------------------------------------------------

export const BINARY_TAG = {
  /** y-protocols sync step 1/2/update. */
  SYNC: 0,
  /** y-protocols awareness update (used for in-document cursors). */
  AWARENESS: 1,
  /** Server → client: authoritative snapshot after a resync request. */
  SNAPSHOT: 2,
  /** Client → server: request full state (after a long disconnect). */
  RESYNC_REQUEST: 3,
} as const;

export type BinaryTag = (typeof BINARY_TAG)[keyof typeof BINARY_TAG];

// ---------------------------------------------------------------------------
// Ephemeral presence
// ---------------------------------------------------------------------------

/** Cursor position in *world* coordinates, plus the tool being held. */
export interface CursorState {
  x: number;
  y: number;
  /** Active tool id, so peers can render a meaningful cursor glyph. */
  tool: string;
  /** True while the pointer button is down (drawing/dragging). */
  pressed?: boolean;
}

/** What part of the canvas a peer is looking at — drives follow mode. */
export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
}

export interface MediaState {
  audio: boolean;
  video: boolean;
  screen: boolean;
  /** Set by the client's own audio-level detector, throttled hard. */
  speaking?: boolean;
  handRaised?: boolean;
}

export interface PresenceUser {
  /** Stable user id. */
  userId: string;
  /** Per-connection id — one user may have two tabs open. */
  connectionId: string;
  name: string;
  avatarUrl: string | null;
  /** Deterministic per-user colour, assigned server-side. */
  color: string;
  role: PlaygroundRole;
  isPresenter: boolean;
  cursor: CursorState | null;
  viewport: ViewportState | null;
  /** Ids of objects this peer currently has selected. */
  selection: string[];
  /** Object id being text-edited, for a "typing…" affordance. */
  editing: string | null;
  media: MediaState;
  /** Epoch ms of the last frame received from this peer. */
  lastSeenAt: number;
  /** Which embedded app the peer currently has focused, if any. */
  focusedApp: { kind: RoomKind; id: string } | null;
}

/** The subset a client is allowed to publish about itself. */
export interface PresencePatch {
  cursor?: CursorState | null;
  viewport?: ViewportState | null;
  selection?: string[];
  editing?: string | null;
  media?: Partial<MediaState>;
  focusedApp?: { kind: RoomKind; id: string } | null;
}

// ---------------------------------------------------------------------------
// Session control state
// ---------------------------------------------------------------------------

export interface PresenterState {
  /** null == nobody is presenting. */
  userId: string | null;
  name: string | null;
  /** Who granted the baton (self-claim for hosts). */
  grantedBy: string | null;
  grantedAt: number | null;
  /** When true, non-presenters' viewports are driven by the presenter. */
  followEnforced: boolean;
  /** True while presentation mode (full-screen step-through) is active. */
  presentationActive: boolean;
}

export interface ChatMessage {
  id: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  body: string;
  sentAt: number;
  /** Set when the message is scoped to one recipient. */
  toUserId?: string | null;
}

// ---------------------------------------------------------------------------
// Client → Server
// ---------------------------------------------------------------------------

export type ClientMessage =
  /** Ephemeral self-state. Throttled client-side; rate-limited server-side. */
  | { t: 'presence'; patch: PresencePatch }
  /** Liveness. The server replies with `pong` carrying its clock. */
  | { t: 'ping'; ts: number }
  /** Ask for the full presence roster again (after reconnect). */
  | { t: 'presence:sync' }
  /** Take the presenter baton (requires `presenter:claim` + an active grant). */
  | { t: 'presenter:claim' }
  /** Give up the baton voluntarily. */
  | { t: 'presenter:release' }
  /** Host/co-host hands the baton to someone (requires `presenter:grant`). */
  | { t: 'presenter:grant'; userId: string }
  /** Host/co-host takes the baton back (requires `presenter:revoke`). */
  | { t: 'presenter:revoke' }
  /** Turn presentation mode on/off (requires `presentation:present`). */
  | { t: 'presentation:set'; active: boolean }
  /** Force followers' viewports (requires `follow:enforce`). */
  | { t: 'follow:enforce'; enabled: boolean }
  /** This client chooses to follow the presenter's viewport. */
  | { t: 'follow:self'; enabled: boolean }
  /** Change the canvas write policy (requires `playground:settings:manage`). */
  | { t: 'editing-mode:set'; mode: EditingMode }
  /** Ask a peer to enable camera/mic. Never forces — peer must accept. */
  | { t: 'media:request'; userId: string; kind: 'audio' | 'video'; reason?: string }
  /** Response to a media request. */
  | { t: 'media:respond'; requestId: string; accepted: boolean }
  /** Mute a peer's publishing (requires `comm:mute:others`). */
  | { t: 'media:force-mute'; userId: string; kind: 'audio' | 'video' }
  /** Remove a peer from the room (requires `comm:participant:remove`). */
  | { t: 'participant:remove'; userId: string }
  /** WebRTC offer/answer/candidate relay. Opaque payload. */
  | { t: 'webrtc'; to: string; signal: WebRtcSignal }
  /** Room chat. */
  | { t: 'chat'; body: string; toUserId?: string | null }
  /** Ping the server to re-evaluate this connection's capabilities. */
  | { t: 'access:refresh' };

export type WebRtcSignal =
  | { kind: 'offer'; sdp: string; streamKind: 'camera' | 'screen' }
  | { kind: 'answer'; sdp: string }
  | { kind: 'candidate'; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }
  | { kind: 'bye'; reason?: string };

// ---------------------------------------------------------------------------
// Server → Client
// ---------------------------------------------------------------------------

export type ServerMessage =
  /** Sent once immediately after a successful handshake. */
  | {
      t: 'hello';
      connectionId: string;
      self: PresenceUser;
      /** Resolved capability list — the client uses it only to hide UI. */
      capabilities: Capability[];
      editingMode: EditingMode;
      presenter: PresenterState;
      peers: PresenceUser[];
      serverTime: number;
      /** ICE servers, including short-lived TURN credentials when configured. */
      iceServers: IceServerConfig[];
      /** Hard limits the client must respect. */
      limits: { maxMessageBytes: number; presenceHz: number; meshVideoLimit: number };
    }
  | { t: 'pong'; ts: number; serverTime: number }
  | { t: 'presence:sync'; peers: PresenceUser[] }
  | { t: 'presence:join'; peer: PresenceUser }
  | { t: 'presence:leave'; connectionId: string; userId: string }
  | { t: 'presence:update'; connectionId: string; patch: PresencePatch; lastSeenAt: number }
  | { t: 'presenter:changed'; presenter: PresenterState }
  | { t: 'editing-mode:changed'; mode: EditingMode; byUserId: string }
  /** Your own capability set changed (role change, presenter grant, lock). */
  | { t: 'access:changed'; capabilities: Capability[]; role: PlaygroundRole; isPresenter: boolean }
  /** Someone asked you to enable a device. Render a prompt — never auto-enable. */
  | {
      t: 'media:request';
      requestId: string;
      fromUserId: string;
      fromName: string;
      kind: 'audio' | 'video';
      reason?: string;
      expiresAt: number;
    }
  | { t: 'media:request:result'; userId: string; kind: 'audio' | 'video'; accepted: boolean }
  /** A host muted your publishing. The client must stop sending that track. */
  | { t: 'media:force-muted'; kind: 'audio' | 'video'; byUserId: string }
  | { t: 'webrtc'; from: string; fromUserId: string; signal: WebRtcSignal }
  | { t: 'chat'; message: ChatMessage }
  /** Live activity feed item (§27). */
  | { t: 'activity'; event: ActivityEvent }
  /** A connection-scoped notification (AI alert, question, mention). */
  | { t: 'notification'; notification: RealtimeNotification }
  /** You were removed or your access was revoked; the socket closes after. */
  | { t: 'evicted'; reason: string }
  /** Recoverable problem — the client shows a toast and may retry. */
  | { t: 'error'; code: string; message: string; fatal: boolean };

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface RealtimeNotification {
  id: string;
  kind:
    | 'question'
    | 'comment'
    | 'mention'
    | 'ai_alert'
    | 'presenter'
    | 'media_request'
    | 'assignment'
    | 'invitation';
  title: string;
  body: string;
  /** Deep link inside the app. */
  href?: string | null;
  createdAt: number;
  severity: 'info' | 'notice' | 'warning';
}

// ---------------------------------------------------------------------------
// Close codes
// ---------------------------------------------------------------------------

/**
 * WebSocket close codes in the application range (4000–4999). The client maps
 * these to user-facing copy and decides whether to retry.
 */
export const CLOSE_CODE = {
  /** Token missing, malformed or expired. Client must fetch a new token. */
  UNAUTHENTICATED: 4001,
  /** Authenticated but not a member of this room's playground. */
  FORBIDDEN: 4003,
  /** Room id malformed or entity does not exist. */
  ROOM_NOT_FOUND: 4004,
  /** Rate limit exceeded. Client backs off. */
  RATE_LIMITED: 4029,
  /** Frame exceeded `maxMessageBytes`. */
  MESSAGE_TOO_LARGE: 4009,
  /** Host removed this participant. Do not auto-retry. */
  EVICTED: 4010,
  /** Server shutting down / rebalancing. Retry with backoff. */
  GOING_AWAY: 4015,
  /** Heartbeat missed. Retry immediately. */
  STALE: 4016,
  /** Origin not in the allow-list. */
  BAD_ORIGIN: 4002,
} as const;

export type CloseCode = (typeof CLOSE_CODE)[keyof typeof CLOSE_CODE];

/** Whether a client should attempt to reconnect after this close code. */
export function shouldReconnect(code: number): boolean {
  return code !== CLOSE_CODE.EVICTED && code !== CLOSE_CODE.FORBIDDEN && code !== CLOSE_CODE.BAD_ORIGIN;
}

/** Whether the client needs a *fresh* token before reconnecting. */
export function needsNewToken(code: number): boolean {
  return code === CLOSE_CODE.UNAUTHENTICATED || code === CLOSE_CODE.STALE;
}

export const CLOSE_CODE_MESSAGES: Record<number, string> = {
  [CLOSE_CODE.UNAUTHENTICATED]: 'Your session expired. Reconnecting…',
  [CLOSE_CODE.FORBIDDEN]: 'You no longer have access to this playground.',
  [CLOSE_CODE.ROOM_NOT_FOUND]: 'This playground could not be found.',
  [CLOSE_CODE.RATE_LIMITED]: 'Too many updates. Slowing down…',
  [CLOSE_CODE.MESSAGE_TOO_LARGE]: 'An update was too large to send.',
  [CLOSE_CODE.EVICTED]: 'A host removed you from this playground.',
  [CLOSE_CODE.GOING_AWAY]: 'Reconnecting to the collaboration server…',
  [CLOSE_CODE.STALE]: 'Connection lost. Reconnecting…',
  [CLOSE_CODE.BAD_ORIGIN]: 'This origin is not allowed to connect.',
};

// ---------------------------------------------------------------------------
// Throttling budget
// ---------------------------------------------------------------------------

/**
 * Ephemeral-update budget (§44, §75).
 *
 * Cursor frames are the highest-volume traffic in the product. At 60 Hz with
 * 100 participants a naive implementation is 6,000 messages/second *per room*.
 * We cap the publish rate client-side and enforce it server-side; the server
 * additionally coalesces bursts into one broadcast per tick.
 */
export const REALTIME_BUDGET = {
  /** Max cursor/viewport publishes per second, per connection. */
  presenceHz: 20,
  /** Server broadcast coalescing interval (ms). */
  broadcastTickMs: 50,
  /** Heartbeat interval (ms). */
  pingIntervalMs: 20_000,
  /** Drop a connection after this many ms with no frames. */
  idleTimeoutMs: 60_000,
  /** Presence entry TTL in Redis (ms) — survives brief reconnects. */
  presenceTtlMs: 45_000,
  /** Max control-plane (JSON) messages per second, per connection. */
  controlMessagesPerSecond: 30,
  /** Max Yjs update bytes per second, per connection. */
  updateBytesPerSecond: 512 * 1024,
  /** Max chat messages per 10s, per connection. */
  chatPer10s: 10,
} as const;
