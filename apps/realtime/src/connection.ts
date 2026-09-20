import type { WebSocket } from 'ws';
import type {
  Capability,
  EditingMode,
  MediaState,
  PlaygroundRole,
  PresenceUser,
  ServerMessage,
} from '@playground/shared';
import { REALTIME_BUDGET } from '@playground/shared';

/**
 * One WebSocket connection.
 *
 * Holds the connection's identity, its resolved capabilities and its rate-limit
 * counters. Capabilities are resolved once at handshake from the database and
 * refreshed when the server learns they changed (role update, presenter grant,
 * editing-mode change) — never taken from the client.
 */

export interface ConnectionInit {
  socket: WebSocket;
  connectionId: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  role: PlaygroundRole;
  capabilities: Set<Capability>;
  playgroundId: string;
  workspaceId: string;
  organizationId: string;
  room: string;
}

export class Connection {
  readonly socket: WebSocket;
  readonly connectionId: string;
  readonly userId: string;
  readonly playgroundId: string;
  readonly workspaceId: string;
  readonly organizationId: string;
  readonly room: string;

  name: string;
  avatarUrl: string | null;
  color: string;
  role: PlaygroundRole;
  capabilities: Set<Capability>;

  /** Ephemeral state published by this connection. */
  cursor: PresenceUser['cursor'] = null;
  viewport: PresenceUser['viewport'] = null;
  selection: string[] = [];
  editing: string | null = null;
  media: MediaState = { audio: false, video: false, screen: false, speaking: false, handRaised: false };
  focusedApp: PresenceUser['focusedApp'] = null;

  /** Whether this connection is following the presenter's viewport. */
  following = false;

  lastSeenAt = Date.now();
  lastPongAt = Date.now();
  readonly connectedAt = Date.now();

  /** True once the client has completed the Yjs sync handshake. */
  synced = false;

  // ---- rate limiting -----------------------------------------------------
  // Simple fixed-window counters. A token bucket would be smoother, but these
  // windows are short enough that the difference is not observable, and the
  // counters cost two numbers per connection rather than a timer.
  private presenceWindowStart = 0;
  private presenceCount = 0;
  private controlWindowStart = 0;
  private controlCount = 0;
  private chatWindowStart = 0;
  private chatCount = 0;
  private updateBytesWindowStart = 0;
  private updateBytes = 0;

  constructor(init: ConnectionInit) {
    this.socket = init.socket;
    this.connectionId = init.connectionId;
    this.userId = init.userId;
    this.name = init.name;
    this.avatarUrl = init.avatarUrl;
    this.color = init.color;
    this.role = init.role;
    this.capabilities = init.capabilities;
    this.playgroundId = init.playgroundId;
    this.workspaceId = init.workspaceId;
    this.organizationId = init.organizationId;
    this.room = init.room;
  }

  can(capability: Capability): boolean {
    return this.capabilities.has(capability);
  }

  /** Whether this connection may write to the shared document right now. */
  canWrite(editingMode: EditingMode, isPresenter: boolean): boolean {
    if (editingMode === 'LOCKED') return this.role === 'HOST';
    if (editingMode === 'RESTRICTED') {
      return this.role === 'HOST' || this.role === 'CO_HOST' || isPresenter;
    }
    return this.can('object:update') || this.can('object:create');
  }

  send(message: ServerMessage): void {
    if (this.socket.readyState !== 1) return;
    try {
      this.socket.send(JSON.stringify(message));
    } catch {
      // A failed send means the socket is already gone; the close handler will
      // clean up. Swallowing here avoids taking down the broadcast loop.
    }
  }

  sendBinary(payload: Uint8Array): void {
    if (this.socket.readyState !== 1) return;
    try {
      this.socket.send(payload, { binary: true });
    } catch {
      // See `send`.
    }
  }

  close(code: number, reason: string): void {
    try {
      this.socket.close(code, reason.slice(0, 120));
    } catch {
      // Already closing.
    }
  }

  // ---- rate limits --------------------------------------------------------

  allowPresence(now = Date.now()): boolean {
    if (now - this.presenceWindowStart >= 1000) {
      this.presenceWindowStart = now;
      this.presenceCount = 0;
    }
    this.presenceCount += 1;
    // A small overshoot allowance absorbs timer jitter without letting a client
    // sustain more than the budget.
    return this.presenceCount <= REALTIME_BUDGET.presenceHz + 5;
  }

  allowControl(now = Date.now()): boolean {
    if (now - this.controlWindowStart >= 1000) {
      this.controlWindowStart = now;
      this.controlCount = 0;
    }
    this.controlCount += 1;
    return this.controlCount <= REALTIME_BUDGET.controlMessagesPerSecond;
  }

  allowChat(now = Date.now()): boolean {
    if (now - this.chatWindowStart >= 10_000) {
      this.chatWindowStart = now;
      this.chatCount = 0;
    }
    this.chatCount += 1;
    return this.chatCount <= REALTIME_BUDGET.chatPer10s;
  }

  allowUpdateBytes(byteLength: number, now = Date.now()): boolean {
    if (now - this.updateBytesWindowStart >= 1000) {
      this.updateBytesWindowStart = now;
      this.updateBytes = 0;
    }
    this.updateBytes += byteLength;
    return this.updateBytes <= REALTIME_BUDGET.updateBytesPerSecond;
  }

  // ---- presence -----------------------------------------------------------

  toPresence(isPresenter: boolean): PresenceUser {
    return {
      userId: this.userId,
      connectionId: this.connectionId,
      name: this.name,
      avatarUrl: this.avatarUrl,
      color: this.color,
      role: this.role,
      isPresenter,
      cursor: this.cursor,
      viewport: this.viewport,
      selection: this.selection,
      editing: this.editing,
      media: this.media,
      lastSeenAt: this.lastSeenAt,
      focusedApp: this.focusedApp,
    };
  }

  isStale(now = Date.now()): boolean {
    return now - this.lastSeenAt > REALTIME_BUDGET.idleTimeoutMs;
  }
}
