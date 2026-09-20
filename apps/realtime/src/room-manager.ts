import { parseRoomId, type ActivityEvent, type EditingMode } from '@playground/shared';
import { supabase } from '@playground/db';
import { Room, type RoomDeps } from './room.js';
import type { Connection } from './connection.js';
import type { PubSub } from './pubsub.js';
import { config } from './config.js';
import { logger } from './logger.js';

/**
 * Owns the set of rooms live in this process.
 *
 * Rooms are created on first join and torn down after an idle grace period
 * rather than immediately: a page refresh briefly empties a room, and
 * reloading a large document from the database on every refresh would be both
 * slow and pointless.
 */

export interface RoomManagerDeps {
  pubsub: PubSub;
  emitActivity: (event: ActivityEvent) => void;
  refreshAccess: (connection: Connection) => Promise<void>;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly opening = new Map<string, Promise<Room | null>>();
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly deps: RoomDeps;

  private maintenanceTimer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: RoomManagerDeps) {
    this.deps = deps;
  }

  start(): void {
    this.maintenanceTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        room.sweepStale();
        void room.refreshPresenceTtl();
      }
    }, 15_000);
  }

  get size(): number {
    return this.rooms.size;
  }

  get totalConnections(): number {
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  /**
   * Returns the room, opening it if necessary.
   *
   * Concurrent joins for the same room share one open promise — otherwise two
   * simultaneous first-joins would each load the document and one would
   * silently discard the other's edits.
   */
  async acquire(roomId: string, playgroundId: string, editingMode: EditingMode): Promise<Room | null> {
    const existing = this.rooms.get(roomId);
    if (existing) {
      this.cancelIdleTimer(roomId);
      return existing;
    }

    const inFlight = this.opening.get(roomId);
    if (inFlight) return inFlight;

    const promise = Room.open(roomId, playgroundId, editingMode, this.deps)
      .then((room) => {
        if (room) this.rooms.set(roomId, room);
        return room;
      })
      .catch((error) => {
        logger.error('Failed to open room', error, { room: roomId });
        return null;
      })
      .finally(() => {
        this.opening.delete(roomId);
      });

    this.opening.set(roomId, promise);
    return promise;
  }

  get(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  /** Schedules teardown when a room becomes empty. */
  scheduleIdleCheck(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room || !room.isEmpty) return;

    this.cancelIdleTimer(roomId);

    const timer = setTimeout(() => {
      this.idleTimers.delete(roomId);
      const current = this.rooms.get(roomId);
      if (!current || !current.isEmpty) return;

      this.rooms.delete(roomId);
      void current.close('idle');
    }, config.roomIdleTtlMs);

    this.idleTimers.set(roomId, timer);
  }

  private cancelIdleTimer(roomId: string): void {
    const timer = this.idleTimers.get(roomId);
    if (timer) {
      clearTimeout(timer);
      this.idleTimers.delete(roomId);
    }
  }

  /**
   * Resolves the playground a room belongs to, plus its current editing mode.
   *
   * A document/spreadsheet/code room inherits its parent playground's policy,
   * so permissions cannot be bypassed by connecting to a nested room directly.
   */
  async resolveRoom(
    roomId: string,
  ): Promise<{ playgroundId: string; editingMode: EditingMode; archived: boolean } | null> {
    const ref = parseRoomId(roomId);
    if (!ref) return null;

    if (ref.kind === 'playground') {
      const { data: row } = await supabase
        .from('playgrounds')
        .select('id, editingMode, archivedAt')
        .eq('id', ref.entityId)
        .is('deletedAt', null)
        .maybeSingle();
      return row
        ? { playgroundId: row.id as string, editingMode: row.editingMode as EditingMode, archived: row.archivedAt !== null }
        : null;
    }

    // App rooms inherit the owning playground's mode. The nested Prisma
    // include becomes a two-step lookup through the entity's playgroundId.
    const table =
      ref.kind === 'document'
        ? 'documents'
        : ref.kind === 'spreadsheet'
          ? 'spreadsheets'
          : ref.kind === 'presentation'
            ? 'presentations'
            : 'code_projects';

    const { data: entity } = await supabase
      .from(table)
      .select('playgroundId')
      .eq('id', ref.entityId)
      .is('deletedAt', null)
      .maybeSingle();
    if (!entity?.playgroundId) return null;

    const { data: playground } = await supabase
      .from('playgrounds')
      .select('id, editingMode, archivedAt')
      .eq('id', entity.playgroundId as string)
      .is('deletedAt', null)
      .maybeSingle();
    if (!playground) return null;

    return {
      playgroundId: playground.id as string,
      editingMode: playground.editingMode as EditingMode,
      archived: playground.archivedAt !== null,
    };
  }

  async shutdown(reason: string): Promise<void> {
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);

    for (const timer of this.idleTimers.values()) clearTimeout(timer);
    this.idleTimers.clear();

    // Close rooms in parallel but wait for all saves to land before the process
    // exits, so a deploy never drops unsaved work.
    await Promise.allSettled([...this.rooms.values()].map((room) => room.close(reason)));
    this.rooms.clear();
  }

  stats(): { rooms: number; connections: number; byRoom: { room: string; connections: number }[] } {
    return {
      rooms: this.rooms.size,
      connections: this.totalConnections,
      byRoom: [...this.rooms.entries()].map(([room, instance]) => ({ room, connections: instance.size })),
    };
  }
}
