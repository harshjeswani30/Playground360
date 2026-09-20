import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import {
  BINARY_TAG,
  CLOSE_CODE,
  REALTIME_BUDGET,
  buildActivityEvent,
  createId,
  presenceKey,
  presenterKey,
  roomChannel,
  type ActivityEvent,
  type EditingMode,
  type PresenceUser,
  type PresenterState,
  type ServerMessage,
} from '@playground/shared';
import type { Connection } from './connection.js';
import type { PubSub } from './pubsub.js';
import { logger } from './logger.js';
import { config } from './config.js';
import { createVersionCheckpoint, loadDocument, saveDocument } from './persistence.js';

/**
 * A room: one collaborative document plus the presence and session state of
 * everyone currently inside it.
 *
 * Responsibilities:
 *   • Relay Yjs sync/update frames between local sockets and, via pub/sub, to
 *     other server processes.
 *   • Coalesce ephemeral presence into one broadcast per tick, instead of one
 *     per cursor move — the difference between 6,000 and 20 messages/second in
 *     a 100-person room (§11, §44).
 *   • Own the presenter baton and editing mode, persisted in Redis so they
 *     survive a process restart.
 *   • Persist the document on a debounce and write version checkpoints.
 */

/** Presence patches accumulated during the current broadcast tick. */
interface PendingPatch {
  connectionId: string;
  patch: Record<string, unknown>;
}

export interface RoomDeps {
  pubsub: PubSub;
  /** Emits an activity event onto the application event bus. */
  emitActivity: (event: ActivityEvent) => void;
  /** Re-resolves a connection's capabilities from the database. */
  refreshAccess: (connection: Connection) => Promise<void>;
}

export class Room {
  readonly id: string;
  readonly doc: Y.Doc;
  readonly playgroundId: string;

  private readonly connections = new Map<string, Connection>();
  private readonly deps: RoomDeps;
  private readonly log: ReturnType<typeof logger.child>;

  private editingMode: EditingMode = 'OPEN';
  private presenter: PresenterState = {
    userId: null,
    name: null,
    grantedBy: null,
    grantedAt: null,
    followEnforced: false,
    presentationActive: false,
  };

  private pendingPatches: PendingPatch[] = [];
  private broadcastTimer: ReturnType<typeof setInterval> | null = null;

  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private lastCheckpointAt = 0;
  private closed = false;

  /** Set while a remote update is being applied, so it is not re-published. */
  private applyingRemote = false;

  private constructor(id: string, playgroundId: string, doc: Y.Doc, deps: RoomDeps) {
    this.id = id;
    this.playgroundId = playgroundId;
    this.doc = doc;
    this.deps = deps;
    this.log = logger.child({ room: id });

    this.doc.on('update', this.handleLocalUpdate);
  }

  static async open(
    id: string,
    playgroundId: string,
    editingMode: EditingMode,
    deps: RoomDeps,
  ): Promise<Room | null> {
    const loaded = await loadDocument(id);
    if (!loaded) return null;

    const room = new Room(id, playgroundId, loaded.doc, deps);
    room.editingMode = editingMode;

    await deps.pubsub.subscribe(roomChannel(id), (payload) => room.handleRemoteFrame(payload));
    await room.restoreSessionState();

    room.broadcastTimer = setInterval(() => room.flushPresence(), REALTIME_BUDGET.broadcastTickMs);

    room.log.info('Room opened', { fresh: loaded.fresh, version: loaded.version });
    return room;
  }

  get size(): number {
    return this.connections.size;
  }

  get isEmpty(): boolean {
    return this.connections.size === 0;
  }

  get currentEditingMode(): EditingMode {
    return this.editingMode;
  }

  get presenterState(): PresenterState {
    return { ...this.presenter };
  }

  isPresenter(userId: string): boolean {
    return this.presenter.userId === userId;
  }

  peers(exclude?: string): PresenceUser[] {
    const result: PresenceUser[] = [];
    for (const connection of this.connections.values()) {
      if (connection.connectionId === exclude) continue;
      result.push(connection.toPresence(this.isPresenter(connection.userId)));
    }
    return result;
  }

  connectionsForUser(userId: string): Connection[] {
    return [...this.connections.values()].filter((connection) => connection.userId === userId);
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  async join(connection: Connection): Promise<void> {
    this.connections.set(connection.connectionId, connection);

    await this.deps.pubsub.hset(
      presenceKey(this.id),
      connection.connectionId,
      JSON.stringify({ userId: connection.userId, nodeId: this.deps.pubsub.nodeId }),
      REALTIME_BUDGET.presenceTtlMs,
    );

    // Yjs sync step 1: the server offers its state vector so the client can
    // reply with only the updates the server is missing.
    //
    // This handshake is symmetric — the client sends its own step 1 on open,
    // and the server's reply is what delivers existing history to a late
    // joiner. Sending only from one side leaves the other permanently behind.
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    connection.sendBinary(encoding.toUint8Array(encoder));

    this.broadcast(
      { t: 'presence:join', peer: connection.toPresence(this.isPresenter(connection.userId)) },
      connection.connectionId,
    );

    this.emitActivity(connection, 'USER_JOINED');
  }

  async leave(connection: Connection): Promise<void> {
    if (!this.connections.delete(connection.connectionId)) return;

    await this.deps.pubsub.hdel(presenceKey(this.id), connection.connectionId);

    this.broadcast({
      t: 'presence:leave',
      connectionId: connection.connectionId,
      userId: connection.userId,
    });

    // Releasing the baton on disconnect matters: otherwise a presenter who
    // closes their laptop leaves the room in RESTRICTED mode with nobody able
    // to take over.
    if (this.presenter.userId === connection.userId && this.connectionsForUser(connection.userId).length === 0) {
      await this.setPresenter(null, null);
    }

    this.emitActivity(connection, 'USER_LEFT');

    // Last one out flushes synchronously so no work is lost.
    if (this.isEmpty && this.dirty) await this.save();
  }

  // -------------------------------------------------------------------------
  // Yjs sync
  // -------------------------------------------------------------------------

  /** Handles a binary frame from a client. Returns false to close the socket. */
  handleBinary(connection: Connection, data: Uint8Array): boolean {
    if (data.byteLength > config.maxMessageBytes) {
      connection.close(CLOSE_CODE.MESSAGE_TOO_LARGE, 'Update too large');
      return false;
    }

    if (!connection.allowUpdateBytes(data.byteLength)) {
      connection.send({
        t: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many updates. Slow down.',
        fatal: false,
      });
      return true;
    }

    const decoder = decoding.createDecoder(data);
    const tag = decoding.readVarUint(decoder);

    switch (tag) {
      case BINARY_TAG.SYNC: {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, BINARY_TAG.SYNC);

        // y-protocols decides whether this is step 1, step 2 or an update, and
        // applies it. `connection` is passed as the transaction origin so the
        // update is not echoed back to its author.
        const messageType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, connection);

        if (encoding.length(encoder) > 1) {
          connection.sendBinary(encoding.toUint8Array(encoder));
        }

        if (messageType === syncProtocol.messageYjsSyncStep2) {
          connection.synced = true;
        }
        return true;
      }

      case BINARY_TAG.RESYNC_REQUEST: {
        // A client that was offline long enough to be unsure of its state asks
        // for everything (§56).
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
        syncProtocol.writeSyncStep1(encoder, this.doc);
        connection.sendBinary(encoding.toUint8Array(encoder));
        return true;
      }

      case BINARY_TAG.AWARENESS: {
        // In-document awareness (text cursors inside an editor) is relayed
        // verbatim: only the editor bound to it can interpret the payload.
        this.relayBinary(data, connection.connectionId);
        return true;
      }

      default:
        connection.send({ t: 'error', code: 'BAD_FRAME', message: 'Unknown frame type', fatal: false });
        return true;
    }
  }

  /**
   * Fan-out for document updates.
   *
   * Uses the transaction origin to skip the author: they already applied the
   * change locally, and echoing it would make their own edit round-trip.
   */
  private handleLocalUpdate = (update: Uint8Array, origin: unknown): void => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const frame = encoding.toUint8Array(encoder);

    const authorConnectionId = origin instanceof Object && 'connectionId' in origin
      ? (origin as { connectionId: string }).connectionId
      : undefined;

    for (const connection of this.connections.values()) {
      if (connection.connectionId === authorConnectionId) continue;
      connection.sendBinary(frame);
    }

    // Only publish updates that originated here, or two processes would bounce
    // the same update between each other indefinitely.
    if (!this.applyingRemote && origin !== 'storage' && origin !== 'remote') {
      void this.deps.pubsub.publish(roomChannel(this.id), frame);
    }

    this.markDirty();
  };

  /** Relays a raw frame to local sockets and to other processes. */
  private relayBinary(frame: Uint8Array, excludeConnectionId?: string): void {
    for (const connection of this.connections.values()) {
      if (connection.connectionId === excludeConnectionId) continue;
      connection.sendBinary(frame);
    }
    void this.deps.pubsub.publish(roomChannel(this.id), frame);
  }

  /** A frame arriving from another server process. */
  private handleRemoteFrame(payload: Uint8Array): void {
    const decoder = decoding.createDecoder(payload);
    const tag = decoding.readVarUint(decoder);

    if (tag === BINARY_TAG.SYNC) {
      this.applyingRemote = true;
      try {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, BINARY_TAG.SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, this.doc, 'remote');
      } catch (error) {
        this.log.error('Failed to apply a remote update', error);
      } finally {
        this.applyingRemote = false;
      }
      return;
    }

    // Awareness and anything else is opaque here; deliver it to local sockets.
    for (const connection of this.connections.values()) connection.sendBinary(payload);
  }

  // -------------------------------------------------------------------------
  // Presence
  // -------------------------------------------------------------------------

  /**
   * Queues an ephemeral presence patch.
   *
   * Patches are not sent immediately: they accumulate and are flushed once per
   * tick, so a hundred cursors moving at 60 Hz still produce 20 broadcasts per
   * second rather than 6,000.
   */
  queuePresence(connection: Connection, patch: Record<string, unknown>): void {
    connection.lastSeenAt = Date.now();

    // Collapse repeated patches from the same connection within the tick: only
    // the latest cursor position is worth sending.
    const existing = this.pendingPatches.find((entry) => entry.connectionId === connection.connectionId);
    if (existing) {
      Object.assign(existing.patch, patch);
      return;
    }

    this.pendingPatches.push({ connectionId: connection.connectionId, patch });
  }

  private flushPresence(): void {
    if (this.pendingPatches.length === 0) return;

    const patches = this.pendingPatches;
    this.pendingPatches = [];

    for (const entry of patches) {
      const connection = this.connections.get(entry.connectionId);
      if (!connection) continue;

      this.broadcast(
        {
          t: 'presence:update',
          connectionId: entry.connectionId,
          patch: entry.patch as never,
          lastSeenAt: connection.lastSeenAt,
        },
        entry.connectionId,
      );
    }
  }

  /** Drops connections that stopped sending frames. */
  sweepStale(): void {
    const now = Date.now();
    for (const connection of this.connections.values()) {
      if (connection.isStale(now)) {
        this.log.debug('Dropping a stale connection', { connectionId: connection.connectionId });
        connection.close(CLOSE_CODE.STALE, 'Idle timeout');
        void this.leave(connection);
      }
    }
  }

  /** Refreshes the Redis presence TTL for every local connection. */
  async refreshPresenceTtl(): Promise<void> {
    for (const connection of this.connections.values()) {
      await this.deps.pubsub.hset(
        presenceKey(this.id),
        connection.connectionId,
        JSON.stringify({ userId: connection.userId, nodeId: this.deps.pubsub.nodeId }),
        REALTIME_BUDGET.presenceTtlMs,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Session control
  // -------------------------------------------------------------------------

  private async restoreSessionState(): Promise<void> {
    const stored = await this.deps.pubsub.get(presenterKey(this.playgroundId));
    if (!stored) return;

    try {
      this.presenter = { ...this.presenter, ...(JSON.parse(stored) as PresenterState) };
    } catch {
      await this.deps.pubsub.del(presenterKey(this.playgroundId));
    }
  }

  async setPresenter(
    userId: string | null,
    grantedBy: string | null,
    name?: string | null,
  ): Promise<void> {
    const previousUserId = this.presenter.userId;

    this.presenter = {
      userId,
      name: userId ? (name ?? this.connectionsForUser(userId)[0]?.name ?? null) : null,
      grantedBy,
      grantedAt: userId ? Date.now() : null,
      // Follow-enforcement and presentation mode are meaningless with no
      // presenter, so clear them together.
      followEnforced: userId ? this.presenter.followEnforced : false,
      presentationActive: userId ? this.presenter.presentationActive : false,
    };

    if (userId) {
      await this.deps.pubsub.set(presenterKey(this.playgroundId), JSON.stringify(this.presenter));
    } else {
      await this.deps.pubsub.del(presenterKey(this.playgroundId));
    }

    this.broadcast({ t: 'presenter:changed', presenter: this.presenterState });

    // Gaining or losing the baton changes capabilities, so everyone affected
    // needs a fresh access snapshot.
    for (const affectedUserId of [previousUserId, userId]) {
      if (!affectedUserId) continue;
      for (const connection of this.connectionsForUser(affectedUserId)) {
        await this.deps.refreshAccess(connection);
        connection.send({
          t: 'access:changed',
          capabilities: [...connection.capabilities],
          role: connection.role,
          isPresenter: this.isPresenter(connection.userId),
        });
      }
    }
  }

  setFollowEnforced(enabled: boolean): void {
    this.presenter = { ...this.presenter, followEnforced: enabled };
    void this.deps.pubsub.set(presenterKey(this.playgroundId), JSON.stringify(this.presenter));
    this.broadcast({ t: 'presenter:changed', presenter: this.presenterState });
  }

  setPresentationActive(active: boolean): void {
    this.presenter = { ...this.presenter, presentationActive: active };
    void this.deps.pubsub.set(presenterKey(this.playgroundId), JSON.stringify(this.presenter));
    this.broadcast({ t: 'presenter:changed', presenter: this.presenterState });
  }

  async setEditingMode(mode: EditingMode, byUserId: string): Promise<void> {
    this.editingMode = mode;
    this.broadcast({ t: 'editing-mode:changed', mode, byUserId });

    // Every connection's write capability just changed.
    for (const connection of this.connections.values()) {
      await this.deps.refreshAccess(connection);
      connection.send({
        t: 'access:changed',
        capabilities: [...connection.capabilities],
        role: connection.role,
        isPresenter: this.isPresenter(connection.userId),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Broadcast
  // -------------------------------------------------------------------------

  broadcast(message: ServerMessage, excludeConnectionId?: string): void {
    for (const connection of this.connections.values()) {
      if (connection.connectionId === excludeConnectionId) continue;
      connection.send(message);
    }
  }

  sendToUser(userId: string, message: ServerMessage): void {
    for (const connection of this.connectionsForUser(userId)) connection.send(message);
  }

  sendToConnection(connectionId: string, message: ServerMessage): boolean {
    const connection = this.connections.get(connectionId);
    if (!connection) return false;
    connection.send(message);
    return true;
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------

  private markDirty(): void {
    this.dirty = true;
    if (this.saveTimer || this.closed) return;

    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, config.snapshotIntervalMs);
  }

  async save(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;

    const saved = await saveDocument(this.id, this.doc);
    if (!saved) {
      // Re-arm rather than dropping the change: a transient database error must
      // not silently lose work (§56).
      this.dirty = true;
      return;
    }

    // Checkpoint at most once every ten snapshot intervals, so history stays
    // useful without one row per autosave (§31).
    const checkpointInterval = config.snapshotIntervalMs * 10;
    if (Date.now() - this.lastCheckpointAt > checkpointInterval) {
      this.lastCheckpointAt = Date.now();
      const anyConnection = this.connections.values().next().value as Connection | undefined;
      await createVersionCheckpoint(this.id, this.doc, {
        playgroundId: this.playgroundId,
        authorId: anyConnection?.userId ?? null,
        trigger: 'AUTOSAVE',
      });
    }
  }

  private emitActivity(connection: Connection, type: 'USER_JOINED' | 'USER_LEFT'): void {
    this.deps.emitActivity(
      buildActivityEvent({
        type,
        source: 'realtime',
        organizationId: connection.organizationId,
        workspaceId: connection.workspaceId,
        playgroundId: connection.playgroundId,
        actor: {
          id: connection.userId,
          name: connection.name,
          avatarUrl: connection.avatarUrl,
          color: connection.color,
        },
        target: { type: 'playground', id: connection.playgroundId, label: null },
        metadata: { connectionId: connection.connectionId, room: this.id },
        dedupeKey: `${type}:${connection.connectionId}`,
      }),
    );
  }

  // -------------------------------------------------------------------------
  // Shutdown
  // -------------------------------------------------------------------------

  async close(reason: string): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    if (this.broadcastTimer) clearInterval(this.broadcastTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);

    this.doc.off('update', this.handleLocalUpdate);

    await this.save();
    await this.deps.pubsub.unsubscribe(roomChannel(this.id));

    for (const connection of this.connections.values()) {
      connection.close(CLOSE_CODE.GOING_AWAY, reason);
    }
    this.connections.clear();

    this.doc.destroy();
    this.log.info('Room closed', { reason });
  }

  /** Generates a fresh chat message id. */
  static newChatId(): string {
    return createId('chat');
  }
}
