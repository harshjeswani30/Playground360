import type { CanvasObjectType, Point, StrokePoint } from '@playground/shared';

/**
 * Tool definitions and input helpers.
 *
 * A tool is data, not a class hierarchy: the interaction controller in the web
 * app switches on `kind`, which keeps tool behaviour in one readable place
 * instead of spread across a dozen subclasses.
 */

export const TOOL_IDS = [
  'select',
  'hand',
  'text',
  'pen',
  'pencil',
  'highlighter',
  'eraser',
  'line',
  'arrow',
  'rectangle',
  'rounded-rectangle',
  'ellipse',
  'polygon',
  'star',
  'frame',
  'sticky',
  'comment',
  'image',
  'video',
  'audio',
  'file',
  'embed',
  'connector',
  'table',
  'document',
  'spreadsheet',
  'presentation',
  'code',
  'laser',
] as const;

export type ToolId = (typeof TOOL_IDS)[number];

export type ToolKind =
  | 'select'
  | 'pan'
  | 'draw'
  | 'erase'
  | 'shape'
  | 'linear'
  | 'place'
  | 'text'
  | 'laser';

export interface ToolDefinition {
  id: ToolId;
  kind: ToolKind;
  label: string;
  /** Keyboard shortcut, single key. */
  shortcut: string;
  /** Object type created by this tool, when it creates one. */
  creates?: CanvasObjectType;
  cursor: string;
  /** Capability required to use the tool; null == always available. */
  capability: string | null;
  /** Return to Select after one use (§9 — one-shot placement tools). */
  oneShot?: boolean;
  group: 'basic' | 'draw' | 'shape' | 'content' | 'apps';
}

export const TOOLS: Record<ToolId, ToolDefinition> = {
  select: { id: 'select', kind: 'select', label: 'Select', shortcut: 'v', cursor: 'default', capability: null, group: 'basic' },
  hand: { id: 'hand', kind: 'pan', label: 'Pan', shortcut: 'h', cursor: 'grab', capability: null, group: 'basic' },
  text: { id: 'text', kind: 'text', label: 'Text', shortcut: 't', creates: 'text', cursor: 'text', capability: 'object:create', group: 'basic' },

  pen: { id: 'pen', kind: 'draw', label: 'Pen', shortcut: 'p', creates: 'pen', cursor: 'crosshair', capability: 'object:create', group: 'draw' },
  pencil: { id: 'pencil', kind: 'draw', label: 'Pencil', shortcut: 'n', creates: 'pencil', cursor: 'crosshair', capability: 'object:create', group: 'draw' },
  highlighter: { id: 'highlighter', kind: 'draw', label: 'Highlighter', shortcut: 'm', creates: 'highlighter', cursor: 'crosshair', capability: 'object:create', group: 'draw' },
  eraser: { id: 'eraser', kind: 'erase', label: 'Eraser', shortcut: 'e', cursor: 'crosshair', capability: 'object:delete', group: 'draw' },
  laser: { id: 'laser', kind: 'laser', label: 'Laser pointer', shortcut: 'l', cursor: 'crosshair', capability: null, group: 'draw' },

  line: { id: 'line', kind: 'linear', label: 'Line', shortcut: 'shift+l', creates: 'line', cursor: 'crosshair', capability: 'object:create', group: 'shape' },
  arrow: { id: 'arrow', kind: 'linear', label: 'Arrow', shortcut: 'a', creates: 'arrow', cursor: 'crosshair', capability: 'object:create', group: 'shape' },
  connector: { id: 'connector', kind: 'linear', label: 'Connector', shortcut: 'c', creates: 'connector', cursor: 'crosshair', capability: 'object:create', group: 'shape' },
  rectangle: { id: 'rectangle', kind: 'shape', label: 'Rectangle', shortcut: 'r', creates: 'rectangle', cursor: 'crosshair', capability: 'object:create', group: 'shape' },
  'rounded-rectangle': { id: 'rounded-rectangle', kind: 'shape', label: 'Rounded rectangle', shortcut: 'shift+r', creates: 'rounded-rectangle', cursor: 'crosshair', capability: 'object:create', group: 'shape' },
  ellipse: { id: 'ellipse', kind: 'shape', label: 'Ellipse', shortcut: 'o', creates: 'ellipse', cursor: 'crosshair', capability: 'object:create', group: 'shape' },
  polygon: { id: 'polygon', kind: 'shape', label: 'Polygon', shortcut: 'g', creates: 'polygon', cursor: 'crosshair', capability: 'object:create', group: 'shape' },
  star: { id: 'star', kind: 'shape', label: 'Star', shortcut: 'shift+s', creates: 'star', cursor: 'crosshair', capability: 'object:create', group: 'shape' },

  frame: { id: 'frame', kind: 'shape', label: 'Frame', shortcut: 'f', creates: 'frame', cursor: 'crosshair', capability: 'object:create', group: 'content' },
  sticky: { id: 'sticky', kind: 'place', label: 'Sticky note', shortcut: 's', creates: 'sticky', cursor: 'crosshair', capability: 'object:create', oneShot: true, group: 'content' },
  comment: { id: 'comment', kind: 'place', label: 'Comment', shortcut: 'k', cursor: 'crosshair', capability: 'comment:create', oneShot: true, group: 'content' },
  table: { id: 'table', kind: 'shape', label: 'Table', shortcut: 'shift+t', creates: 'table', cursor: 'crosshair', capability: 'object:create', group: 'content' },
  image: { id: 'image', kind: 'place', label: 'Image', shortcut: 'i', creates: 'image', cursor: 'copy', capability: 'file:upload', oneShot: true, group: 'content' },
  video: { id: 'video', kind: 'place', label: 'Video', shortcut: 'shift+v', creates: 'video', cursor: 'copy', capability: 'file:upload', oneShot: true, group: 'content' },
  audio: { id: 'audio', kind: 'place', label: 'Audio', shortcut: 'shift+a', creates: 'audio', cursor: 'copy', capability: 'file:upload', oneShot: true, group: 'content' },
  file: { id: 'file', kind: 'place', label: 'File', shortcut: 'u', creates: 'file', cursor: 'copy', capability: 'file:upload', oneShot: true, group: 'content' },
  embed: { id: 'embed', kind: 'place', label: 'Embed', shortcut: 'shift+e', creates: 'embed', cursor: 'copy', capability: 'object:create', oneShot: true, group: 'content' },

  document: { id: 'document', kind: 'place', label: 'Document', shortcut: 'shift+d', creates: 'document', cursor: 'copy', capability: 'document:create', oneShot: true, group: 'apps' },
  spreadsheet: { id: 'spreadsheet', kind: 'place', label: 'Spreadsheet', shortcut: 'shift+x', creates: 'spreadsheet', cursor: 'copy', capability: 'spreadsheet:create', oneShot: true, group: 'apps' },
  presentation: { id: 'presentation', kind: 'place', label: 'Presentation', shortcut: 'shift+p', creates: 'presentation', cursor: 'copy', capability: 'presentation:create', oneShot: true, group: 'apps' },
  code: { id: 'code', kind: 'place', label: 'Code workspace', shortcut: 'shift+c', creates: 'code', cursor: 'copy', capability: 'code:create', oneShot: true, group: 'apps' },
};

export const TOOL_LIST: readonly ToolDefinition[] = TOOL_IDS.map((id) => TOOLS[id]);

/** Resolves a keyboard event to a tool id. */
export function toolForShortcut(key: string, shift: boolean): ToolId | null {
  const needle = shift ? `shift+${key.toLowerCase()}` : key.toLowerCase();
  for (const tool of TOOL_LIST) {
    if (tool.shortcut === needle) return tool.id;
  }
  return null;
}

/** Default style overrides per tool, layered on DEFAULT_STYLE. */
export const TOOL_STYLE_DEFAULTS: Partial<Record<ToolId, Record<string, unknown>>> = {
  pen: { strokeWidth: 2.5 },
  pencil: { strokeWidth: 1.5, opacity: 0.85 },
  highlighter: { strokeWidth: 18, opacity: 0.35, stroke: '#f2c14e' },
  sticky: { fontSize: 18, fill: '#fbe9a8', fillStyle: 'solid', shadow: true },
  frame: { stroke: '#c9bfae', strokeWidth: 2, fill: '#fffdf7', fillStyle: 'solid', radius: 12 },
  text: { fontSize: 20 },
  arrow: { endHead: 'arrow' },
  line: { endHead: 'none' },
  connector: { endHead: 'arrow', dash: 'dashed' },
};

/** Default size for placement tools, in world units. */
export const TOOL_DEFAULT_SIZE: Partial<Record<ToolId, { width: number; height: number }>> = {
  sticky: { width: 220, height: 180 },
  text: { width: 320, height: 48 },
  frame: { width: 800, height: 600 },
  table: { width: 480, height: 240 },
  image: { width: 400, height: 300 },
  video: { width: 480, height: 270 },
  audio: { width: 320, height: 72 },
  file: { width: 280, height: 96 },
  embed: { width: 560, height: 315 },
  // App anchors are compact cards (see the renderer): big enough to read and
  // double-click, small enough to never read as a blank document page.
  document: { width: 300, height: 132 },
  spreadsheet: { width: 300, height: 132 },
  presentation: { width: 300, height: 132 },
  code: { width: 300, height: 132 },
};

// ---------------------------------------------------------------------------
// Stroke building
// ---------------------------------------------------------------------------

/**
 * Accumulates pointer samples into a stroke.
 *
 * Two filters run while drawing:
 *   • A minimum-distance gate, so a stationary pointer does not emit hundreds
 *     of duplicate samples (which would bloat the CRDT update).
 *   • Exponential smoothing, which removes the high-frequency jitter that makes
 *     mouse-drawn lines look shaky without introducing visible lag.
 */
export class StrokeBuilder {
  private readonly points: StrokePoint[] = [];
  private lastRaw: Point | null = null;
  private smoothed: Point | null = null;

  constructor(
    private readonly minDistance = 1.2,
    private readonly smoothing = 0.45,
  ) {}

  add(point: Point, pressure = 0.5): boolean {
    if (this.lastRaw) {
      const distance = Math.hypot(point.x - this.lastRaw.x, point.y - this.lastRaw.y);
      if (distance < this.minDistance) return false;
    }

    this.lastRaw = point;

    if (!this.smoothed) {
      this.smoothed = { ...point };
    } else {
      this.smoothed = {
        x: this.smoothed.x + (point.x - this.smoothed.x) * (1 - this.smoothing),
        y: this.smoothed.y + (point.y - this.smoothed.y) * (1 - this.smoothing),
      };
    }

    this.points.push({ x: this.smoothed.x, y: this.smoothed.y, p: pressure });
    return true;
  }

  get length(): number {
    return this.points.length;
  }

  current(): readonly StrokePoint[] {
    return this.points;
  }

  /** Finalises the stroke, returning the simplified points and bounding box. */
  finish(): { points: StrokePoint[]; simplified: StrokePoint[]; bounds: { x: number; y: number; width: number; height: number } } | null {
    if (this.points.length === 0) return null;

    // A tap becomes a dot: duplicate the point so renderers always see a path.
    const points = this.points.length === 1 ? [this.points[0]!, { ...this.points[0]! }] : this.points;

    return {
      points,
      simplified: simplifyStroke(points, 1.5),
      bounds: strokeBounds(points),
    };
  }

  reset(): void {
    this.points.length = 0;
    this.lastRaw = null;
    this.smoothed = null;
  }
}

export function strokeBounds(points: readonly StrokePoint[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }

  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/**
 * Ramer–Douglas–Peucker simplification.
 *
 * A freehand stroke can easily hold 2,000 samples. Storing a simplified copy
 * means the low-zoom render path walks ~50 points instead, which is the
 * difference between a smooth and a stuttering zoom-out on a dense canvas.
 */
export function simplifyStroke(points: readonly StrokePoint[], tolerance: number): StrokePoint[] {
  if (points.length <= 2) return [...points];

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  // Iterative to avoid deep recursion on long strokes.
  const stack: [number, number][] = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start < 2) continue;

    const a = points[start]!;
    const b = points[end]!;

    let maxDistance = -1;
    let maxIndex = -1;

    for (let i = start + 1; i < end; i += 1) {
      const distance = perpendicularDistance(points[i]!, a, b);
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = i;
      }
    }

    if (maxDistance > tolerance && maxIndex > 0) {
      keep[maxIndex] = 1;
      stack.push([start, maxIndex], [maxIndex, end]);
    }
  }

  const result: StrokePoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) result.push(points[i]!);
  }
  return result;
}

function perpendicularDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y);

  const t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared;
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(point.x - (a.x + clamped * dx), point.y - (a.y + clamped * dy));
}

// ---------------------------------------------------------------------------
// Shape drag helpers
// ---------------------------------------------------------------------------

/**
 * Normalises a drag into a rectangle.
 *
 * `constrain` (Shift) forces a square/circle; `fromCenter` (Alt) grows the
 * shape outward from the drag origin.
 */
export function rectFromDrag(
  origin: Point,
  current: Point,
  options: { constrain?: boolean; fromCenter?: boolean } = {},
): { x: number; y: number; width: number; height: number } {
  let dx = current.x - origin.x;
  let dy = current.y - origin.y;

  if (options.constrain) {
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * size;
    dy = Math.sign(dy || 1) * size;
  }

  if (options.fromCenter) {
    return {
      x: origin.x - Math.abs(dx),
      y: origin.y - Math.abs(dy),
      width: Math.abs(dx) * 2,
      height: Math.abs(dy) * 2,
    };
  }

  return {
    x: dx < 0 ? origin.x + dx : origin.x,
    y: dy < 0 ? origin.y + dy : origin.y,
    width: Math.abs(dx),
    height: Math.abs(dy),
  };
}

/** Snaps a line's angle to 15° increments while Shift is held. */
export function constrainAngle(origin: Point, current: Point, stepDegrees = 15): Point {
  const dx = current.x - origin.x;
  const dy = current.y - origin.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return current;

  const step = (stepDegrees * Math.PI) / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;

  return { x: origin.x + Math.cos(angle) * length, y: origin.y + Math.sin(angle) * length };
}

/** Minimum drag distance (screen px) before a drag counts as a shape, not a click. */
export const DRAG_THRESHOLD = 4;

export function exceedsDragThreshold(origin: Point, current: Point, zoom: number): boolean {
  const worldThreshold = DRAG_THRESHOLD / Math.max(zoom, 0.01);
  return Math.abs(current.x - origin.x) > worldThreshold || Math.abs(current.y - origin.y) > worldThreshold;
}
