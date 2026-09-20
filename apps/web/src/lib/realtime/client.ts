'use client';

import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import {
  BINARY_TAG,
  CLOSE_CODE,
  CLOSE_CODE_MESSAGES,
  REALTIME_BUDGET,
  backoffDelay,
  needsNewToken,
  shouldReconnect,
  throttle,
  type ClientMessage,
  type PresencePatch,
  type PresenceUser,
  type PresenterState,
  type ServerMessage,
  type Capability,
  type EditingMode,
  type IceServerConfig,
  type PlaygroundRole,
  type RealtimeNotification,
  type ChatMessage,
  type ActivityEvent,
} from '@playground/shared';

/**
 * The realtime client.
 *
 * One instance owns one WebSocket bound to one room, plus the Yjs document that
 * flows over it. It is deliberately framework-agnostic — a plain event emitter —
 * so the same object drives the canvas, an embedded editor and the presence bar
 * without any of them knowing about the others.
 *
 * Connection lifecycle (§10, §56):
 *   • A fresh short-lived token is minted server-side, then the socket opens.
 *   • On drop, it reconnects with jittered backoff, fetching a new token only
 *     when the close code says the old one is the problem.
 *   • Local Yjs edits made while offline are retained by Yjs itself; on
 *     reconnect the sync handshake exchanges exactly the missing updates, so no
 *     work is lost and nothing is double-applied.
 */

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'evicted';

export interface RealtimeClientOptions {
  /** ws(s)://host:port — no query string. */
  url: string;
  room: string;
  doc: Y.Doc;
  /** Mints a fresh realtime token for this room. Called on connect and reauth. */
  getToken: () => Promise<string>;
}

type Listener<T> = (value: T) => void;

interface Events {
  status: ConnectionStatus;
  hello: {
    self: PresenceUser;
    capabilities: Capability[];
    editingMode: EditingMode;
    presenter: PresenterState;
    peers: PresenceUser[];
    iceServers: IceServerConfig[];
    meshVideoLimit: number;
  };
  peers: PresenceUser[];
  presenter: PresenterState;
  editingMode: EditingMode;
  access: { capabilities: Capability[]; role: PlaygroundRole; isPresenter: boolean };
  activity: ActivityEvent;
  notification: RealtimeNotification;
  chat: ChatMessage;
  mediaRequest: Extract<ServerMessage, { t: 'media:request' }>;
  mediaResult: Extract<ServerMessage, { t: 'media:request:result' }>;
  forceMuted: Extract<ServerMessage, { t: 'media:force-muted' }>;
  webrtc: Extract<ServerMessage, { t: 'webrtc' }>;
  awareness: Uint8Array;
  error: { code: string; message: string; fatal: boolean };
}

export class RealtimeClient {
  readonly doc: Y.Doc;
  readonly room: string;

  private socket: WebSocket | null = null;
  private readonly url: string;
  private readonly getToken: () => Promise<string>;

  private status: ConnectionStatus = 'connecting';
  private connectionId: string | null = null;
  private self: PresenceUser | null = null;

  /** connectionId → peer, so a two-tab user shows as two cursors. */
  private readonly peers = new Map<string, PresenceUser>();
  private presenter: PresenterState | null = null;
  private editingMode: EditingMode = 'OPEN';
  private capabilities: Set<Capability> = new Set();

  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;
  private forceNewToken = false;

  private readonly listeners = new Map<keyof Events, Set<Listener<unknown>>>();

  constructor(options: RealtimeClientOptions) {
    this.doc = options.doc;
    this.room = options.room;
    this.url = options.url;
    this.getToken = options.getToken;

    // Publish local document updates to the server, tagged so the server's echo
    // is filtered and this client does not re-apply its own change.
    this.doc.on('update', this.handleDocUpdate);

    // Reconnect promptly when the tab regains focus or the network returns —
    // the backoff timer alone can leave a just-woken laptop stale for seconds.
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleBrowserOffline);
      document.addEventListener('visibilitychange', this.handleVisibility);
    }
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<unknown>);
    return () => set!.delete(listener as Listener<unknown>);
  }

  private emit<K extends keyof Events>(event: K, value: Events[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of set) (listener as Listener<Events[K]>)(value);
  }

  // -------------------------------------------------------------------------
  // Accessors
  // -------------------------------------------------------------------------

  get currentStatus(): ConnectionStatus {
    return this.status;
  }
  get currentPeers(): PresenceUser[] {
    return [...this.peers.values()];
  }
  get currentPresenter(): PresenterState | null {
    return this.presenter;
  }
  get currentEditingMode(): EditingMode {
    return this.editingMode;
  }
  get selfPresence(): PresenceUser | null {
    return this.self;
  }
  get myConnectionId(): string | null {
    return this.connectionId;
  }

  can(capability: Capability): boolean {
    return this.capabilities.has(capability);
  }

  get capabilityList(): Capability[] {
    return [...this.capabilities];
  }

  // -------------------------------------------------------------------------
  // Connection
  // -------------------------------------------------------------------------

  async connect(): Promise<void> {
    if (this.destroyed) return;
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');

    let token: string;
    try {
      token = await this.getToken();
    } catch {
      // Token minting failed (network, or access revoked). Back off and retry.
      this.scheduleReconnect();
      return;
    }

    if (this.destroyed) return;

    const query = `?token=${encodeURIComponent(token)}&room=${encodeURIComponent(this.room)}`;
    const socket = new WebSocket(`${this.url}${query}`);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.forceNewToken = false;

      // Client sends its own sync step 1 so the server replies with any updates
      // this document is missing — the reconnect resync path.
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
      syncProtocol.writeSyncStep1(encoder, this.doc);
      this.sendBinary(encoding.toUint8Array(encoder));

      this.startHeartbeat();
    };

    socket.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        this.handleBinary(new Uint8Array(event.data));
      } else {
        this.handleControl(event.data as string);
      }
    };

    socket.onclose = (event) => {
      this.stopHeartbeat();
      this.socket = null;

      if (this.destroyed) return;

      if (event.code === CLOSE_CODE.EVICTED) {
        this.setStatus('evicted');
        this.emit('error', {
          code: 'EVICTED',
          message: CLOSE_CODE_MESSAGES[CLOSE_CODE.EVICTED] ?? 'You were removed.',
          fatal: true,
        });
        return;
      }

      if (!shouldReconnect(event.code)) {
        this.setStatus('offline');
        this.emit('error', {
          code: String(event.code),
          message: CLOSE_CODE_MESSAGES[event.code] ?? 'Disconnected.',
          fatal: true,
        });
        return;
      }

      if (needsNewToken(event.code)) this.forceNewToken = true;
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // The close handler drives reconnection; onerror is only informational.
    };
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer) return;

    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');

    const delay = backoffDelay(this.attempt);
    this.attempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      this.send({ t: 'ping', ts: Date.now() });
    }, REALTIME_BUDGET.pingIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.emit('status', status);
  }

  // -------------------------------------------------------------------------
  // Inbound
  // -------------------------------------------------------------------------

  private handleBinary(data: Uint8Array): void {
    const decoder = decoding.createDecoder(data);
    const tag = decoding.readVarUint(decoder);

    if (tag === BINARY_TAG.SYNC || tag === BINARY_TAG.SNAPSHOT) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
      // `this` is the transaction origin: `handleDocUpdate` checks for it and
      // does not re-publish an update that came from the server.
      const messageType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
      if (encoding.length(encoder) > 1) this.sendBinary(encoding.toUint8Array(encoder));
      void messageType;
      return;
    }

    if (tag === BINARY_TAG.AWARENESS) {
      // In-document awareness (text cursors inside an editor). Forwarded to
      // whichever editor registered a handler; the frame includes the tag
      // byte, so it is stripped here.
      this.emit('awareness', data.subarray(1));
      return;
    }
  }

  private handleControl(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }

    switch (message.t) {
      case 'hello': {
        this.connectionId = message.connectionId;
        this.self = message.self;
        this.presenter = message.presenter;
        this.editingMode = message.editingMode;
        this.capabilities = new Set(message.capabilities);

        this.peers.clear();
        for (const peer of message.peers) this.peers.set(peer.connectionId, peer);

        this.setStatus('connected');
        this.emit('hello', {
          self: message.self,
          capabilities: message.capabilities,
          editingMode: message.editingMode,
          presenter: message.presenter,
          peers: message.peers,
          iceServers: message.iceServers,
          meshVideoLimit: message.limits.meshVideoLimit,
        });
        this.emit('peers', this.currentPeers);
        break;
      }

      case 'pong':
        break;

      case 'presence:sync':
        this.peers.clear();
        for (const peer of message.peers) this.peers.set(peer.connectionId, peer);
        this.emit('peers', this.currentPeers);
        break;

      case 'presence:join':
        this.peers.set(message.peer.connectionId, message.peer);
        this.emit('peers', this.currentPeers);
        break;

      case 'presence:leave':
        this.peers.delete(message.connectionId);
        this.emit('peers', this.currentPeers);
        break;

      case 'presence:update': {
        const peer = this.peers.get(message.connectionId);
        if (peer) {
          Object.assign(peer, applyPatch(peer, message.patch));
          peer.lastSeenAt = message.lastSeenAt;
          this.emit('peers', this.currentPeers);
        }
        break;
      }

      case 'presenter:changed':
        this.presenter = message.presenter;
        this.emit('presenter', message.presenter);
        break;

      case 'editing-mode:changed':
        this.editingMode = message.mode;
        this.emit('editingMode', message.mode);
        break;

      case 'access:changed':
        this.capabilities = new Set(message.capabilities);
        if (this.self) {
          this.self.role = message.role;
          this.self.isPresenter = message.isPresenter;
        }
        this.emit('access', {
          capabilities: message.capabilities,
          role: message.role,
          isPresenter: message.isPresenter,
        });
        break;

      case 'activity':
        this.emit('activity', message.event);
        break;

      case 'notification':
        this.emit('notification', message.notification);
        break;

      case 'chat':
        this.emit('chat', message.message);
        break;

      case 'media:request':
        this.emit('mediaRequest', message);
        break;

      case 'media:request:result':
        this.emit('mediaResult', message);
        break;

      case 'media:force-muted':
        this.emit('forceMuted', message);
        break;

      case 'webrtc':
        this.emit('webrtc', message);
        break;

      case 'evicted':
        this.setStatus('evicted');
        break;

      case 'error':
        this.emit('error', { code: message.code, message: message.message, fatal: message.fatal });
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Outbound
  // -------------------------------------------------------------------------

  private handleDocUpdate = (update: Uint8Array, origin: unknown): void => {
    // Skip updates the server or storage produced; only local edits go out.
    if (origin === this || origin === 'server' || origin === 'storage') return;

    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.sendBinary(encoding.toUint8Array(encoder));
  };

  send(message: ClientMessage): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify(message));
    } catch {
      // Socket closed between the check and the send; the close handler recovers.
    }
  }

  private sendBinary(data: Uint8Array): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(data);
    } catch {
      // See `send`.
    }
  }

  /**
   * Publishes an awareness update (editor cursors) for the bound room.
   *
   * The frame is tagged the same way the server relays it, so peers receive
   * the identical bytes and apply them with their own Awareness instance.
   */
  sendAwareness(update: Uint8Array): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, BINARY_TAG.AWARENESS);
    encoding.writeUint8Array(encoder, update);
    this.sendBinary(encoding.toUint8Array(encoder));
  }

  /**
   * Publishes an ephemeral presence patch.
   *
   * Cursor movement is throttled to the realtime budget so pointer input at
   * display rate becomes ~20 messages/second, not one per frame (§11).
   */
  private readonly publishPresence = throttle((patch: PresencePatch) => {
    this.send({ t: 'presence', patch });
  }, Math.floor(1000 / REALTIME_BUDGET.presenceHz));

  updatePresence(patch: PresencePatch): void {
    this.publishPresence(patch);
  }

  /** Immediate presence update, bypassing the throttle (selection, media). */
  updatePresenceNow(patch: PresencePatch): void {
    this.publishPresence.flush();
    this.send({ t: 'presence', patch });
  }

  // ---- session control shortcuts -----------------------------------------

  claimPresenter(): void {
    this.send({ t: 'presenter:claim' });
  }
  releasePresenter(): void {
    this.send({ t: 'presenter:release' });
  }
  grantPresenter(userId: string): void {
    this.send({ t: 'presenter:grant', userId });
  }
  revokePresenter(): void {
    this.send({ t: 'presenter:revoke' });
  }
  setPresentation(active: boolean): void {
    this.send({ t: 'presentation:set', active });
  }
  enforceFollow(enabled: boolean): void {
    this.send({ t: 'follow:enforce', enabled });
  }
  followSelf(enabled: boolean): void {
    this.send({ t: 'follow:self', enabled });
  }
  setEditingMode(mode: EditingMode): void {
    this.send({ t: 'editing-mode:set', mode });
  }
  requestMedia(userId: string, kind: 'audio' | 'video', reason?: string): void {
    this.send({ t: 'media:request', userId, kind, reason });
  }
  respondMedia(requestId: string, accepted: boolean): void {
    this.send({ t: 'media:respond', requestId, accepted });
  }
  forceMute(userId: string, kind: 'audio' | 'video'): void {
    this.send({ t: 'media:force-mute', userId, kind });
  }
  removeParticipant(userId: string): void {
    this.send({ t: 'participant:remove', userId });
  }
  sendChat(body: string, toUserId?: string | null): void {
    this.send({ t: 'chat', body, toUserId });
  }
  signalWebRtc(to: string, signal: Extract<ClientMessage, { t: 'webrtc' }>['signal']): void {
    this.send({ t: 'webrtc', to, signal });
  }

  // -------------------------------------------------------------------------
  // Browser lifecycle
  // -------------------------------------------------------------------------

  private handleOnline = (): void => {
    this.attempt = 0;
    if (this.status !== 'connected') void this.connect();
  };

  private handleBrowserOffline = (): void => {
    // The socket usually closes on its own, but flipping status immediately
    // makes the "Offline" indicator honest without waiting for the timeout.
    if (this.status === 'connected') this.setStatus('reconnecting');
  };

  private handleVisibility = (): void => {
    if (document.visibilityState === 'visible' && this.status !== 'connected' && !this.destroyed) {
      this.attempt = 0;
      void this.connect();
    }
  };

  destroy(): void {
    this.destroyed = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.publishPresence.cancel();

    this.doc.off('update', this.handleDocUpdate);

    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleBrowserOffline);
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }

    try {
      this.socket?.close(1000, 'Client closed');
    } catch {
      // Already closed.
    }
    this.socket = null;
    this.listeners.clear();
  }
}

/** Merges a presence patch into a peer, treating undefined as "unchanged". */
function applyPatch(peer: PresenceUser, patch: PresencePatch): Partial<PresenceUser> {
  const next: Partial<PresenceUser> = {};
  if (patch.cursor !== undefined) next.cursor = patch.cursor;
  if (patch.viewport !== undefined) next.viewport = patch.viewport;
  if (patch.selection !== undefined) next.selection = patch.selection;
  if (patch.editing !== undefined) next.editing = patch.editing;
  if (patch.focusedApp !== undefined) next.focusedApp = patch.focusedApp;
  if (patch.media) next.media = { ...peer.media, ...patch.media };
  return next;
}
