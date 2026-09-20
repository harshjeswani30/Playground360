import {
  isLinearObjectType,
  isPathObjectType,
  type CanvasObject,
  type LinearObject,
  type PathObject,
  type Point,
  type Rect,
} from '@playground/shared';

/**
 * Precise hit-testing.
 *
 * The spatial index narrows a pointer position to a handful of candidates using
 * bounding boxes; this module decides whether the pointer is actually *on* the
 * object. Bounding-box-only hit-testing feels wrong the moment shapes overlap —
 * clicking the hole in a circle must not select it, and a thin diagonal arrow
 * must not claim a large rectangular area.
 */

/** Extra world-space slack so thin strokes stay clickable. */
export function hitTolerance(strokeWidth: number, zoom: number): number {
  // At low zoom a 1px stroke is sub-pixel on screen; grow the target so it
  // remains reachable without making it huge when zoomed in.
  const screenSlack = 6;
  return Math.max(strokeWidth / 2, screenSlack / Math.max(zoom, 0.01));
}

// ---------------------------------------------------------------------------
// Rotation
// ---------------------------------------------------------------------------

export function objectCenter(object: CanvasObject): Point {
  return { x: object.x + object.width / 2, y: object.y + object.height / 2 };
}

/** Rotates a world point into the object's unrotated local frame. */
export function toLocalSpace(object: CanvasObject, point: Point): Point {
  if (!object.rotation) return point;

  const center = objectCenter(object);
  const cos = Math.cos(-object.rotation);
  const sin = Math.sin(-object.rotation);
  const dx = point.x - center.x;
  const dy = point.y - center.y;

  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

export function rotatePoint(point: Point, center: Point, radians: number): Point {
  if (!radians) return point;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

/** Axis-aligned box that encloses a rotated object. */
export function rotatedBounds(object: CanvasObject): Rect {
  if (!object.rotation) {
    return { x: object.x, y: object.y, width: object.width, height: object.height };
  }

  const center = objectCenter(object);
  const corners: Point[] = [
    { x: object.x, y: object.y },
    { x: object.x + object.width, y: object.y },
    { x: object.x + object.width, y: object.y + object.height },
    { x: object.x, y: object.y + object.height },
  ].map((corner) => rotatePoint(corner, center, object.rotation));

  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);

  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}

// ---------------------------------------------------------------------------
// Primitive distance tests
// ---------------------------------------------------------------------------

export function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y);

  // Projection parameter, clamped to the segment.
  let t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared;
  t = t < 0 ? 0 : t > 1 ? 1 : t;

  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

export function pointInRect(point: Point, rect: Rect, tolerance = 0): boolean {
  return (
    point.x >= rect.x - tolerance &&
    point.x <= rect.x + rect.width + tolerance &&
    point.y >= rect.y - tolerance &&
    point.y <= rect.y + rect.height + tolerance
  );
}

export function pointOnRectBorder(point: Point, rect: Rect, tolerance: number): boolean {
  if (!pointInRect(point, rect, tolerance)) return false;

  const insideX = point.x > rect.x + tolerance && point.x < rect.x + rect.width - tolerance;
  const insideY = point.y > rect.y + tolerance && point.y < rect.y + rect.height - tolerance;

  return !(insideX && insideY);
}

export function pointInEllipse(point: Point, rect: Rect, tolerance = 0): boolean {
  const rx = rect.width / 2 + tolerance;
  const ry = rect.height / 2 + tolerance;
  if (rx <= 0 || ry <= 0) return false;

  const dx = (point.x - (rect.x + rect.width / 2)) / rx;
  const dy = (point.y - (rect.y + rect.height / 2)) / ry;
  return dx * dx + dy * dy <= 1;
}

export function pointOnEllipseBorder(point: Point, rect: Rect, tolerance: number): boolean {
  return (
    pointInEllipse(point, rect, tolerance) && !pointInEllipse(point, rect, -Math.abs(tolerance))
  );
}

/** Even-odd ray casting. */
export function pointInPolygon(point: Point, vertices: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const a = vertices[i]!;
    const b = vertices[j]!;
    const intersects =
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function distanceToPolyline(point: Point, points: readonly Point[]): number {
  if (points.length === 0) return Infinity;
  if (points.length === 1) return Math.hypot(point.x - points[0]!.x, point.y - points[0]!.y);

  let minimum = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const distance = distanceToSegment(point, points[i - 1]!, points[i]!);
    if (distance < minimum) minimum = distance;
  }
  return minimum;
}

// ---------------------------------------------------------------------------
// Shape vertices
// ---------------------------------------------------------------------------

export function polygonVertices(rect: Rect, sides: number): Point[] {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const rx = rect.width / 2;
  const ry = rect.height / 2;
  const count = Math.max(3, Math.floor(sides));

  return Array.from({ length: count }, (_, i) => {
    // Start at the top so a triangle points upward.
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    return { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry };
  });
}

export function starVertices(rect: Rect, points: number, innerRatio: number): Point[] {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const rx = rect.width / 2;
  const ry = rect.height / 2;
  const count = Math.max(3, Math.floor(points));
  const ratio = Math.min(0.95, Math.max(0.05, innerRatio));

  const vertices: Point[] = [];
  for (let i = 0; i < count * 2; i += 1) {
    const angle = (i / (count * 2)) * Math.PI * 2 - Math.PI / 2;
    const scale = i % 2 === 0 ? 1 : ratio;
    vertices.push({ x: cx + Math.cos(angle) * rx * scale, y: cy + Math.sin(angle) * ry * scale });
  }
  return vertices;
}

// ---------------------------------------------------------------------------
// Object hit-testing
// ---------------------------------------------------------------------------

/** Whether the object's interior participates in hit-testing. */
function hasFill(object: CanvasObject): boolean {
  const fill = object.style.fill;
  return Boolean(fill) && fill !== 'transparent' && fill !== 'none' && object.style.fillStyle !== 'none';
}

export function hitTestObject(object: CanvasObject, point: Point, zoom: number): boolean {
  if (object.deleted || object.hidden) return false;

  const tolerance = hitTolerance(object.style.strokeWidth, zoom);
  const local = toLocalSpace(object, point);
  const rect: Rect = { x: object.x, y: object.y, width: object.width, height: object.height };

  if (isPathObjectType(object.type)) {
    const path = object as PathObject;
    // Sub-sampled at low zoom: a 2,000-point stroke does not need every segment
    // tested when the whole stroke is 30 screen pixels wide.
    const step = zoom < 0.25 ? 4 : 1;
    const sampled = step === 1 ? path.points : path.points.filter((_, index) => index % step === 0);
    return distanceToPolyline(local, sampled) <= tolerance + object.style.strokeWidth / 2;
  }

  if (isLinearObjectType(object.type)) {
    const linear = object as LinearObject;
    const absolute = linear.points.map((p) => ({ x: object.x + p.x, y: object.y + p.y }));
    return distanceToPolyline(local, absolute) <= tolerance + object.style.strokeWidth / 2;
  }

  switch (object.type) {
    case 'ellipse':
      return hasFill(object)
        ? pointInEllipse(local, rect, tolerance)
        : pointOnEllipseBorder(local, rect, tolerance);

    case 'polygon': {
      const vertices = polygonVertices(rect, (object as { sides?: number }).sides ?? 6);
      return hasFill(object)
        ? pointInPolygon(local, vertices)
        : distanceToPolyline(local, [...vertices, vertices[0]!]) <= tolerance;
    }

    case 'star': {
      const shape = object as { sides?: number; innerRatio?: number };
      const vertices = starVertices(rect, shape.sides ?? 5, shape.innerRatio ?? 0.45);
      return hasFill(object)
        ? pointInPolygon(local, vertices)
        : distanceToPolyline(local, [...vertices, vertices[0]!]) <= tolerance;
    }

    case 'frame': {
      // Frames are containers: only the border and the title bar are grabbable,
      // otherwise a frame would swallow every click meant for its children.
      const titleBarHeight = 28 / Math.max(zoom, 0.01);
      const onTitle =
        local.y >= rect.y - titleBarHeight && local.y <= rect.y && pointInRect(local, { ...rect, height: 1 }, tolerance);
      return onTitle || pointOnRectBorder(local, rect, tolerance * 2);
    }

    case 'text':
    case 'sticky':
    case 'table':
    case 'image':
    case 'video':
    case 'audio':
    case 'file':
    case 'embed':
    case 'document':
    case 'spreadsheet':
    case 'presentation':
    case 'code':
    case 'group':
      // Content objects are solid rectangles.
      return pointInRect(local, rect, tolerance);

    case 'rectangle':
    case 'rounded-rectangle':
    default:
      return hasFill(object)
        ? pointInRect(local, rect, tolerance)
        : pointOnRectBorder(local, rect, tolerance);
  }
}

/**
 * Topmost object under a point.
 *
 * `candidates` must already be in ascending z-order; the search runs backwards
 * so the visually front-most object wins, which is what a click means.
 */
export function hitTest(
  candidates: readonly CanvasObject[],
  point: Point,
  zoom: number,
  options: { includeLocked?: boolean } = {},
): CanvasObject | null {
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const object = candidates[i]!;
    if (!options.includeLocked && object.locked) continue;
    if (hitTestObject(object, point, zoom)) return object;
  }
  return null;
}

/** Every object under a point, front-most first. */
export function hitTestAll(
  candidates: readonly CanvasObject[],
  point: Point,
  zoom: number,
): CanvasObject[] {
  const hits: CanvasObject[] = [];
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const object = candidates[i]!;
    if (hitTestObject(object, point, zoom)) hits.push(object);
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Selection handles
// ---------------------------------------------------------------------------

export const HANDLE_POSITIONS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rotate'] as const;
export type HandlePosition = (typeof HANDLE_POSITIONS)[number];

export interface Handle {
  position: HandlePosition;
  /** World-space centre of the handle. */
  point: Point;
}

/** Handle size in screen pixels; converted to world units at hit time. */
export const HANDLE_SCREEN_SIZE = 9;
export const ROTATE_HANDLE_SCREEN_OFFSET = 26;

export function selectionHandles(bounds: Rect, rotation: number, zoom: number): Handle[] {
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const rotateOffset = ROTATE_HANDLE_SCREEN_OFFSET / Math.max(zoom, 0.01);

  const raw: { position: HandlePosition; point: Point }[] = [
    { position: 'nw', point: { x: bounds.x, y: bounds.y } },
    { position: 'n', point: { x: center.x, y: bounds.y } },
    { position: 'ne', point: { x: bounds.x + bounds.width, y: bounds.y } },
    { position: 'e', point: { x: bounds.x + bounds.width, y: center.y } },
    { position: 'se', point: { x: bounds.x + bounds.width, y: bounds.y + bounds.height } },
    { position: 's', point: { x: center.x, y: bounds.y + bounds.height } },
    { position: 'sw', point: { x: bounds.x, y: bounds.y + bounds.height } },
    { position: 'w', point: { x: bounds.x, y: center.y } },
    { position: 'rotate', point: { x: center.x, y: bounds.y - rotateOffset } },
  ];

  return raw.map((handle) => ({
    position: handle.position,
    point: rotation ? rotatePoint(handle.point, center, rotation) : handle.point,
  }));
}

export function hitTestHandles(
  handles: readonly Handle[],
  point: Point,
  zoom: number,
): HandlePosition | null {
  const radius = (HANDLE_SCREEN_SIZE / Math.max(zoom, 0.01)) * 0.85;

  for (const handle of handles) {
    if (Math.hypot(point.x - handle.point.x, point.y - handle.point.y) <= radius) {
      return handle.position;
    }
  }
  return null;
}

/** CSS cursor for a handle, accounting for the object's rotation. */
export function handleCursor(position: HandlePosition, rotation = 0): string {
  if (position === 'rotate') return 'grab';

  const baseAngles: Record<Exclude<HandlePosition, 'rotate'>, number> = {
    n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315,
  };

  const degrees = (baseAngles[position as Exclude<HandlePosition, 'rotate'>] + (rotation * 180) / Math.PI + 360) % 360;
  const cursors = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
  return cursors[Math.round(degrees / 45) % 4]!;
}
