import * as Y from 'yjs';
import {
  DEFAULT_STYLE,
  between,
  isPathObjectType,
  last as lastIndex,
  sortByIndex,
  type CanvasObject,
  type CanvasObjectType,
  type ObjectStyle,
  type Rect,
} from '@playground/shared';

/**
 * The canvas CRDT document.
 *
 * Layout inside the Yjs doc:
 *
 *   objects : Y.Map<string, Y.Map<any>>   one entry per canvas object
 *   meta    : Y.Map<any>                  document-level settings
 *
 * Why one `Y.Map` per object rather than one big JSON blob: Yjs merges at the
 * key level, so two people dragging two different shapes — or one person moving
 * a shape while another restyles it — produce non-conflicting updates. A blob
 * would make every edit a whole-document conflict.
 *
 * Point arrays inside a stroke are stored as a plain (immutable) array because
 * a freehand stroke is authored by exactly one person in one gesture; there is
 * no concurrent-edit case to merge, and a Y.Array of 2,000 points would carry
 * far more CRDT metadata than the payload itself.
 */

export const CANVAS_OBJECTS_KEY = 'objects';
export const CANVAS_META_KEY = 'meta';

export type YObject = Y.Map<unknown>;
export type YObjects = Y.Map<YObject>;

export function getObjects(doc: Y.Doc): YObjects {
  return doc.getMap<YObject>(CANVAS_OBJECTS_KEY);
}

export function getMeta(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(CANVAS_META_KEY);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Materialises one Yjs object entry into a plain `CanvasObject`. */
export function readObject(entry: YObject): CanvasObject | null {
  const plain = entry.toJSON() as Partial<CanvasObject>;
  if (!plain.id || !plain.type) return null;
  return plain as CanvasObject;
}

export function readAllObjects(doc: Y.Doc, options: { includeDeleted?: boolean } = {}): CanvasObject[] {
  const objects: CanvasObject[] = [];
  getObjects(doc).forEach((entry) => {
    const object = readObject(entry);
    if (!object) return;
    if (!options.includeDeleted && object.deleted) return;
    objects.push(object);
  });
  return sortByIndex(objects);
}

export function readObjectById(doc: Y.Doc, id: string): CanvasObject | null {
  const entry = getObjects(doc).get(id);
  return entry ? readObject(entry) : null;
}

export function countObjects(doc: Y.Doc, options: { includeDeleted?: boolean } = {}): number {
  if (options.includeDeleted) return getObjects(doc).size;
  let count = 0;
  getObjects(doc).forEach((entry) => {
    if (!entry.get('deleted')) count += 1;
  });
  return count;
}

/** Highest existing fractional index, for appending on top. */
export function topIndex(doc: Y.Doc): string {
  const keys: string[] = [];
  getObjects(doc).forEach((entry) => {
    const z = entry.get('z');
    if (typeof z === 'string') keys.push(z);
  });
  return lastIndex(keys);
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export interface CreateObjectInput {
  id: string;
  type: CanvasObjectType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  z?: string;
  style?: Partial<ObjectStyle>;
  userId: string;
  /** Type-specific fields: points, text, appId, fileId, name, … */
  data?: Record<string, unknown>;
  frameId?: string | null;
  groupId?: string | null;
}

/**
 * Inserts an object. All writes go through a transaction tagged with `origin`
 * so a client can tell its own echo apart from a remote change.
 */
export function createObject(doc: Y.Doc, input: CreateObjectInput, origin: unknown = 'local'): CanvasObject {
  const now = Date.now();
  const entry = new Y.Map<unknown>();

  const style: ObjectStyle = { ...DEFAULT_STYLE, ...input.style };
  const z = input.z ?? topIndex(doc);

  const base: Record<string, unknown> = {
    id: input.id,
    type: input.type,
    x: input.x,
    y: input.y,
    width: input.width,
    height: input.height,
    rotation: input.rotation ?? 0,
    z,
    style,
    frameId: input.frameId ?? null,
    groupId: input.groupId ?? null,
    locked: false,
    hidden: false,
    createdBy: input.userId,
    createdAt: now,
    updatedBy: input.userId,
    updatedAt: now,
    deleted: false,
    ...(input.data ?? {}),
  };

  doc.transact(() => {
    for (const [key, value] of Object.entries(base)) entry.set(key, value);
    getObjects(doc).set(input.id, entry);
  }, origin);

  return entry.toJSON() as CanvasObject;
}

/**
 * A patch accepted by `updateObject`.
 *
 * `style` is deliberately a *partial* style: the implementation merges it onto
 * the existing style, so a caller changing only the stroke colour must not be
 * forced to resend every other style property.
 */
export type ObjectPatch = Partial<Omit<CanvasObject, 'style'>> & {
  style?: Partial<ObjectStyle>;
} & Record<string, unknown>;

/**
 * Patches an object. Only the supplied keys are written, which is what keeps
 * concurrent property edits conflict-free.
 */
export function updateObject(
  doc: Y.Doc,
  id: string,
  patch: ObjectPatch,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const entry = getObjects(doc).get(id);
  if (!entry) return false;

  doc.transact(() => {
    for (const [key, value] of Object.entries(patch)) {
      // Identity and provenance are immutable once written.
      if (key === 'id' || key === 'type' || key === 'createdBy' || key === 'createdAt') continue;
      if (key === 'style' && value && typeof value === 'object') {
        const current = (entry.get('style') ?? {}) as ObjectStyle;
        entry.set('style', { ...current, ...(value as Partial<ObjectStyle>) });
        continue;
      }
      entry.set(key, value);
    }
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

/**
 * Soft-deletes. The entry is kept so undo, restore and "who deleted this?"
 * remain answerable (§28). Hard removal happens in a retention job.
 */
export function deleteObject(doc: Y.Doc, id: string, userId: string, origin: unknown = 'local'): boolean {
  const entry = getObjects(doc).get(id);
  if (!entry) return false;

  doc.transact(() => {
    entry.set('deleted', true);
    entry.set('deletedAt', Date.now());
    entry.set('deletedBy', userId);
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function restoreObject(doc: Y.Doc, id: string, userId: string, origin: unknown = 'local'): boolean {
  const entry = getObjects(doc).get(id);
  if (!entry) return false;

  doc.transact(() => {
    entry.set('deleted', false);
    entry.set('deletedAt', null);
    entry.set('deletedBy', null);
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

/** Permanently removes an entry. Only the retention job should call this. */
export function purgeObject(doc: Y.Doc, id: string, origin: unknown = 'system'): void {
  doc.transact(() => {
    getObjects(doc).delete(id);
  }, origin);
}

// ---------------------------------------------------------------------------
// Z-ordering
// ---------------------------------------------------------------------------

/** Moves `id` directly above `targetId` (or to the very top when null). */
export function bringAbove(
  doc: Y.Doc,
  id: string,
  targetId: string | null,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const objects = readAllObjects(doc);
  const entry = getObjects(doc).get(id);
  if (!entry) return false;

  const ordered = objects.filter((object) => object.id !== id);

  let lower: string | null;
  let upper: string | null;

  if (targetId === null) {
    lower = ordered.length > 0 ? ordered[ordered.length - 1]!.z : null;
    upper = null;
  } else {
    const targetPosition = ordered.findIndex((object) => object.id === targetId);
    if (targetPosition === -1) return false;
    lower = ordered[targetPosition]!.z;
    upper = targetPosition + 1 < ordered.length ? ordered[targetPosition + 1]!.z : null;
  }

  doc.transact(() => {
    entry.set('z', between(lower, upper));
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

/** Moves `id` directly below `targetId` (or to the very bottom when null). */
export function sendBelow(
  doc: Y.Doc,
  id: string,
  targetId: string | null,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const objects = readAllObjects(doc);
  const entry = getObjects(doc).get(id);
  if (!entry) return false;

  const ordered = objects.filter((object) => object.id !== id);

  let lower: string | null;
  let upper: string | null;

  if (targetId === null) {
    lower = null;
    upper = ordered.length > 0 ? ordered[0]!.z : null;
  } else {
    const targetPosition = ordered.findIndex((object) => object.id === targetId);
    if (targetPosition === -1) return false;
    lower = targetPosition > 0 ? ordered[targetPosition - 1]!.z : null;
    upper = ordered[targetPosition]!.z;
  }

  doc.transact(() => {
    entry.set('z', between(lower, upper));
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function bringToFront(doc: Y.Doc, id: string, userId: string, origin: unknown = 'local'): boolean {
  return bringAbove(doc, id, null, userId, origin);
}

export function sendToBack(doc: Y.Doc, id: string, userId: string, origin: unknown = 'local'): boolean {
  return sendBelow(doc, id, null, userId, origin);
}

// ---------------------------------------------------------------------------
// Batch geometry
// ---------------------------------------------------------------------------

/** Translates several objects in one transaction (one undo step, one update). */
export function translateObjects(
  doc: Y.Doc,
  ids: readonly string[],
  dx: number,
  dy: number,
  userId: string,
  origin: unknown = 'local',
): void {
  const objects = getObjects(doc);
  const now = Date.now();

  doc.transact(() => {
    for (const id of ids) {
      const entry = objects.get(id);
      if (!entry || entry.get('locked')) continue;

      entry.set('x', (entry.get('x') as number) + dx);
      entry.set('y', (entry.get('y') as number) + dy);

      // Path objects also carry absolute stroke points.
      const type = entry.get('type') as CanvasObjectType;
      if (isPathObjectType(type)) {
        const points = entry.get('points') as { x: number; y: number; p: number }[] | undefined;
        if (Array.isArray(points)) {
          entry.set(
            'points',
            points.map((point) => ({ x: point.x + dx, y: point.y + dy, p: point.p })),
          );
        }
      }

      entry.set('updatedBy', userId);
      entry.set('updatedAt', now);
    }
  }, origin);
}

/** Scales objects about an anchor point, preserving relative layout. */
export function scaleObjects(
  doc: Y.Doc,
  ids: readonly string[],
  anchor: { x: number; y: number },
  scaleX: number,
  scaleY: number,
  userId: string,
  origin: unknown = 'local',
): void {
  const objects = getObjects(doc);
  const now = Date.now();

  doc.transact(() => {
    for (const id of ids) {
      const entry = objects.get(id);
      if (!entry || entry.get('locked')) continue;

      const x = entry.get('x') as number;
      const y = entry.get('y') as number;

      entry.set('x', anchor.x + (x - anchor.x) * scaleX);
      entry.set('y', anchor.y + (y - anchor.y) * scaleY);
      entry.set('width', Math.max(1, (entry.get('width') as number) * scaleX));
      entry.set('height', Math.max(1, (entry.get('height') as number) * scaleY));

      const type = entry.get('type') as CanvasObjectType;
      if (isPathObjectType(type)) {
        const points = entry.get('points') as { x: number; y: number; p: number }[] | undefined;
        if (Array.isArray(points)) {
          entry.set(
            'points',
            points.map((point) => ({
              x: anchor.x + (point.x - anchor.x) * scaleX,
              y: anchor.y + (point.y - anchor.y) * scaleY,
              p: point.p,
            })),
          );
        }
      }

      entry.set('updatedBy', userId);
      entry.set('updatedAt', now);
    }
  }, origin);
}

// ---------------------------------------------------------------------------
// Frames & assignment
// ---------------------------------------------------------------------------

/** Assigns a frame to a participant (§12). Passing null clears the assignment. */
export function assignFrame(
  doc: Y.Doc,
  frameId: string,
  assigneeId: string | null,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const entry = getObjects(doc).get(frameId);
  if (!entry || entry.get('type') !== 'frame') return false;

  doc.transact(() => {
    entry.set('assignedToId', assigneeId);
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

/** Objects whose bounding box is fully inside the frame. */
export function objectsInFrame(doc: Y.Doc, frame: Rect): CanvasObject[] {
  return readAllObjects(doc).filter(
    (object) =>
      object.type !== 'frame' &&
      object.x >= frame.x &&
      object.y >= frame.y &&
      object.x + object.width <= frame.x + frame.width &&
      object.y + object.height <= frame.y + frame.height,
  );
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export function encodeSnapshot(doc: Y.Doc): Uint8Array {
  return Y.encodeStateAsUpdate(doc);
}

export function applySnapshot(doc: Y.Doc, snapshot: Uint8Array, origin: unknown = 'snapshot'): void {
  Y.applyUpdate(doc, snapshot, origin);
}

export function docFromSnapshot(snapshot: Uint8Array | null | undefined): Y.Doc {
  const doc = new Y.Doc();
  if (snapshot && snapshot.byteLength > 0) Y.applyUpdate(doc, snapshot, 'snapshot');
  return doc;
}

/**
 * Row projection written to `canvas_objects` so SQL can answer questions the
 * CRDT cannot: search, per-user counts, assignment, and AI evidence queries.
 */
export interface CanvasObjectRow {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: string;
  name: string | null;
  preview: string | null;
  assignedToId: string | null;
  frameId: string | null;
  groupId: string | null;
  locked: boolean;
  hidden: boolean;
  appKind: string | null;
  appId: string | null;
  createdById: string;
  deleted: boolean;
  deletedById: string | null;
}

export function projectToRows(doc: Y.Doc): CanvasObjectRow[] {
  const rows: CanvasObjectRow[] = [];

  getObjects(doc).forEach((entry) => {
    const object = readObject(entry);
    if (!object) return;

    const withText = object as { text?: string; name?: string; title?: string };
    const preview =
      typeof withText.text === 'string'
        ? withText.text.slice(0, 500)
        : typeof withText.title === 'string'
          ? withText.title.slice(0, 500)
          : null;

    rows.push({
      id: object.id,
      type: object.type,
      x: object.x,
      y: object.y,
      width: object.width,
      height: object.height,
      z: object.z,
      name: withText.name ?? withText.title ?? null,
      preview,
      assignedToId:
        object.type === 'frame' ? ((object as { assignedToId?: string | null }).assignedToId ?? null) : null,
      frameId: object.frameId ?? null,
      groupId: object.groupId ?? null,
      locked: Boolean(object.locked),
      hidden: Boolean(object.hidden),
      appKind: 'appId' in object ? object.type : null,
      appId: 'appId' in object ? ((object as { appId?: string }).appId ?? null) : null,
      createdById: object.createdBy,
      deleted: Boolean(object.deleted),
      deletedById: object.deletedBy ?? null,
    });
  });

  return rows;
}
