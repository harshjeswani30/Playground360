/**
 * Realtime rooms.
 *
 * One WebSocket connection is bound to exactly one room. A room is the unit of
 * authorisation: the realtime server resolves the caller's capabilities for the
 * room's playground once, at handshake time, and re-checks write capability on
 * every mutating frame.
 *
 * Room id format: `<kind>:<entityId>`
 */

export const ROOM_KINDS = [
  /** The infinite canvas + presence for a playground. */
  'playground',
  /** One collaborative rich-text document. */
  'document',
  /** One collaborative spreadsheet. */
  'spreadsheet',
  /** One collaborative slide deck. */
  'presentation',
  /** One collaborative code project. */
  'code',
] as const;

export type RoomKind = (typeof ROOM_KINDS)[number];

export interface RoomRef {
  kind: RoomKind;
  entityId: string;
}

export function roomId(kind: RoomKind, entityId: string): string {
  return `${kind}:${entityId}`;
}

export function parseRoomId(value: string): RoomRef | null {
  const separator = value.indexOf(':');
  if (separator <= 0) return null;

  const kind = value.slice(0, separator);
  const entityId = value.slice(separator + 1);

  if (!(ROOM_KINDS as readonly string[]).includes(kind)) return null;
  // Entity ids are our prefixed ids; reject anything else early so a malformed
  // room can never reach a database query.
  if (!/^[a-z]{3}_[0-9a-z]{20,40}$/.test(entityId)) return null;

  return { kind: kind as RoomKind, entityId };
}

export function isRoomKind(value: unknown): value is RoomKind {
  return typeof value === 'string' && (ROOM_KINDS as readonly string[]).includes(value);
}

/** Redis pub/sub channel that fans a room's frames across server processes. */
export function roomChannel(room: string): string {
  return `rt:room:${room}`;
}

/** Redis key holding the presence hash for a room. */
export function presenceKey(room: string): string {
  return `rt:presence:${room}`;
}

/** Redis key holding the current presenter for a playground. */
export function presenterKey(playgroundId: string): string {
  return `rt:presenter:${playgroundId}`;
}

/** Redis key used to debounce snapshot persistence for a document. */
export function snapshotLockKey(room: string): string {
  return `rt:snapshot-lock:${room}`;
}
