/**
 * The canvas object model.
 *
 * These are plain JSON shapes because every object lives inside a Yjs
 * `Y.Map` (one map entry per object) so that two users editing two different
 * objects — or two different properties of the same object — never conflict.
 * Keeping the model flat and serialisable is what makes CRDT merging cheap.
 *
 * Coordinates are in *world space*: an unbounded 2D plane. The viewport
 * transform (see `@playground/canvas`) maps world space to screen pixels.
 */

export const CANVAS_OBJECT_TYPES = [
  // freehand
  'pen',
  'pencil',
  'highlighter',
  // vector primitives
  'line',
  'arrow',
  'rectangle',
  'rounded-rectangle',
  'ellipse',
  'polygon',
  'star',
  'freeform',
  // structure
  'frame',
  'group',
  'connector',
  // content
  'text',
  'sticky',
  'table',
  'image',
  'video',
  'audio',
  'file',
  'embed',
  // embedded applications
  'document',
  'spreadsheet',
  'presentation',
  'code',
  // third-party integrations
  'external',
] as const;

export type CanvasObjectType = (typeof CANVAS_OBJECT_TYPES)[number];

/** Object types that open an embedded collaborative application. */
export const APP_OBJECT_TYPES = ['document', 'spreadsheet', 'presentation', 'code'] as const;
export type AppObjectType = (typeof APP_OBJECT_TYPES)[number];

export function isAppObjectType(type: CanvasObjectType): type is AppObjectType {
  return (APP_OBJECT_TYPES as readonly string[]).includes(type);
}

/**
 * Object types that point at something living in a third-party product.
 *
 * These carry their own display metadata so the renderer never needs a
 * database round-trip to draw a card — the canvas stays a pure function of
 * the CRDT document.
 */
export const EXTERNAL_OBJECT_TYPES = ['external'] as const;
export type ExternalObjectType = (typeof EXTERNAL_OBJECT_TYPES)[number];

export function isExternalObjectType(type: CanvasObjectType): type is ExternalObjectType {
  return (EXTERNAL_OBJECT_TYPES as readonly string[]).includes(type);
}

/** Uploaded media that renders inline on the canvas (as opposed to file cards). */
export const MEDIA_OBJECT_TYPES = ['image', 'video', 'audio'] as const;
export type MediaObjectType = (typeof MEDIA_OBJECT_TYPES)[number];

export function isMediaObjectType(type: CanvasObjectType): type is MediaObjectType {
  return (MEDIA_OBJECT_TYPES as readonly string[]).includes(type);
}

/** Types drawn from a point list rather than a bounding box. */
export const PATH_OBJECT_TYPES = ['pen', 'pencil', 'highlighter', 'freeform'] as const;
export type PathObjectType = (typeof PATH_OBJECT_TYPES)[number];

export function isPathObjectType(type: CanvasObjectType): type is PathObjectType {
  return (PATH_OBJECT_TYPES as readonly string[]).includes(type);
}

export const LINEAR_OBJECT_TYPES = ['line', 'arrow', 'connector'] as const;
export type LinearObjectType = (typeof LINEAR_OBJECT_TYPES)[number];

export function isLinearObjectType(type: CanvasObjectType): type is LinearObjectType {
  return (LINEAR_OBJECT_TYPES as readonly string[]).includes(type);
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A stroke sample: x, y and pen pressure (0..1; 0.5 when unavailable). */
export interface StrokePoint {
  x: number;
  y: number;
  p: number;
}

// ---------------------------------------------------------------------------
// Style
// ---------------------------------------------------------------------------

export const DASH_STYLES = ['solid', 'dashed', 'dotted'] as const;
export type DashStyle = (typeof DASH_STYLES)[number];

export const FILL_STYLES = ['none', 'solid', 'hachure', 'cross-hatch'] as const;
export type FillStyle = (typeof FILL_STYLES)[number];

export const ARROW_HEADS = ['none', 'arrow', 'triangle', 'dot', 'bar'] as const;
export type ArrowHead = (typeof ARROW_HEADS)[number];

export const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

export const VERTICAL_ALIGNS = ['top', 'middle', 'bottom'] as const;
export type VerticalAlign = (typeof VERTICAL_ALIGNS)[number];

export const FONT_FAMILIES = ['sans', 'serif', 'mono', 'handwriting'] as const;
export type FontFamily = (typeof FONT_FAMILIES)[number];

export interface ObjectStyle {
  /** Stroke / text colour as a hex string. */
  stroke: string;
  strokeWidth: number;
  dash: DashStyle;
  fill: string;
  fillStyle: FillStyle;
  opacity: number;
  /** Corner radius for rounded rectangles and frames. */
  radius?: number;
  /** Simulated hand-drawn jitter, 0 == perfectly geometric. */
  roughness?: number;
  fontFamily?: FontFamily;
  fontSize?: number;
  fontWeight?: number;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  textAlign?: TextAlign;
  verticalAlign?: VerticalAlign;
  lineHeight?: number;
  startHead?: ArrowHead;
  endHead?: ArrowHead;
  /** Drop shadow toggle (used sparingly — sticky notes, app frames). */
  shadow?: boolean;
}

export const DEFAULT_STYLE: ObjectStyle = {
  stroke: '#2b2724',
  strokeWidth: 2,
  dash: 'solid',
  fill: 'transparent',
  fillStyle: 'none',
  opacity: 1,
  radius: 8,
  roughness: 0,
  fontFamily: 'sans',
  fontSize: 20,
  fontWeight: 400,
  textAlign: 'left',
  verticalAlign: 'top',
  lineHeight: 1.45,
  startHead: 'none',
  endHead: 'arrow',
};

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

export interface CanvasObjectBase {
  id: string;
  type: CanvasObjectType;

  /** Bounding box in world space. Path objects keep this in sync with points. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Radians, clockwise, about the bounding-box centre. */
  rotation: number;

  /**
   * Fractional z-index. Using a string fractional index (not an integer)
   * means "bring forward" is a single-key write that never renumbers
   * siblings, which is essential for conflict-free reordering.
   */
  z: string;

  style: ObjectStyle;

  /** Parent frame, if the object sits inside one. */
  frameId?: string | null;
  /** Parent group, if grouped. */
  groupId?: string | null;

  locked?: boolean;
  hidden?: boolean;

  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;

  /** Soft delete — keeps undo/restore possible (§28 "restored object"). */
  deleted?: boolean;
  deletedAt?: number | null;
  deletedBy?: string | null;
}

export interface PathObject extends CanvasObjectBase {
  type: PathObjectType;
  points: StrokePoint[];
  /** Pre-simplified path used at low zoom to keep rendering cheap. */
  simplified?: StrokePoint[];
}

export interface ShapeObject extends CanvasObjectBase {
  type: 'rectangle' | 'rounded-rectangle' | 'ellipse' | 'polygon' | 'star';
  /** Vertex count for polygon/star. */
  sides?: number;
  /** Inner-radius ratio for stars. */
  innerRatio?: number;
  /** Optional label rendered centred inside the shape. */
  text?: string;
}

export interface LinearObject extends CanvasObjectBase {
  type: LinearObjectType;
  /** Points are relative to `x`/`y` so moving the object is one write. */
  points: Point[];
  /** Anchored endpoints for connectors that follow objects. */
  startBinding?: ObjectBinding | null;
  endBinding?: ObjectBinding | null;
  /** 0 == straight, otherwise curvature of the mid control point. */
  curvature?: number;
  label?: string;
}

export interface ObjectBinding {
  objectId: string;
  /** Normalised anchor inside the target's bounding box (0..1). */
  anchorX: number;
  anchorY: number;
  /** Keeps the line visually detached from the shape edge. */
  gap: number;
}

export interface TextObject extends CanvasObjectBase {
  type: 'text';
  text: string;
  /** Auto-grow vertically instead of clipping. */
  autoHeight?: boolean;
}

export interface StickyObject extends CanvasObjectBase {
  type: 'sticky';
  text: string;
  /** Named palette entry, resolved by the theme. */
  tone?: string;
}

export interface FrameObject extends CanvasObjectBase {
  type: 'frame';
  name: string;
  /**
   * Region ownership (§12): a host can assign a frame to one participant, who
   * then gets write access inside it even in RESTRICTED editing mode.
   */
  assignedToId?: string | null;
  /** Clip children to the frame bounds when rendering/exporting. */
  clipContent?: boolean;
  /** Frames can act as presentation steps; null == not in the sequence. */
  slideIndex?: number | null;
}

export interface GroupObject extends CanvasObjectBase {
  type: 'group';
  childIds: string[];
}

export interface TableObject extends CanvasObjectBase {
  type: 'table';
  rows: number;
  columns: number;
  /** Row-major cell text. Length must equal rows * columns. */
  cells: string[];
  columnWidths?: number[];
  rowHeights?: number[];
  headerRow?: boolean;
}

export interface ImageObject extends CanvasObjectBase {
  type: 'image';
  /** FK into the `files` table. The URL is always signed on demand. */
  fileId: string;
  naturalWidth?: number;
  naturalHeight?: number;
  altText?: string;
  /** Low-resolution inline preview so the canvas paints before the fetch. */
  thumbnailDataUrl?: string | null;
}

export interface FileObject extends CanvasObjectBase {
  type: 'file';
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface VideoObject extends CanvasObjectBase {
  type: 'video';
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** Poster frame, drawn on the canvas; the element loads bytes only on play. */
  posterFileId?: string | null;
  /** Seconds, once the browser can read it from the upload. */
  durationSeconds?: number | null;
}

export interface AudioObject extends CanvasObjectBase {
  type: 'audio';
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds?: number | null;
}

/**
 * Entrance animation attached to any object (§: media toolbar).
 *
 * It is playback state, not editing state: every participant applies the same
 * transform locally from the object's own fields, so collaboration stays
 * conflict-free — nothing animates on the CRDT itself.
 *
 * `onCanvasEnter` covers anything drawn by the renderer's own loop (shapes,
 * text, cards, media). Autoplaying video/audio is deliberately excluded:
 * motion plus sound changes a page's meaning and is the browser's or the
 * viewer's call, made through the media's own controls.
 */
export interface ObjectAnimation {
  /** 
   * - 'none'        no animation
   * - 'fade'        opacity 0 → 1
   * - 'rise'        rises into place from below
   * - 'grow'        scales up from its centre
   * - 'pop'         overshoots its final size (spring)
   */
  preset: 'none' | 'fade' | 'rise' | 'grow' | 'pop';
  /** Duration of one play-through, milliseconds. */
  durationMs: number;
  /** Wait after the canvas opens before the animation starts. */
  delayMs: number;
  /** Replay after this many milliseconds idle; null / 0 == once. */
  loopEveryMs?: number | null;
}

export const DEFAULT_ANIMATION: ObjectAnimation = {
  preset: 'none',
  durationMs: 600,
  delayMs: 0,
  loopEveryMs: null,
};

export const ANIMATION_PRESETS = ['none', 'fade', 'rise', 'grow', 'pop'] as const;
export type AnimationPreset = (typeof ANIMATION_PRESETS)[number];

export interface EmbedObject extends CanvasObjectBase {
  type: 'embed';
  url: string;
  /** Resolved embed kind, e.g. 'youtube' | 'figma' | 'generic-iframe'. */
  provider: string;
  title?: string;
}

/**
 * A window onto an embedded collaborative application. The heavy state lives
 * in its own Yjs document (`doc:<appId>`); the canvas only stores the frame.
 */
export interface AppObject extends CanvasObjectBase {
  type: AppObjectType;
  /** FK to documents / spreadsheets / presentations / code_projects. */
  appId: string;
  title: string;
  /** Collapsed shows a compact card; expanded renders the live editor. */
  collapsed?: boolean;
}

/**
 * A reference to something that lives in a third-party product.
 *
 * The Playground does not own this content and never copies it. The object is
 * a card that says what the thing is, who owns it, and how to open it in the
 * real application. Everything needed to *draw* it is denormalised here so the
 * renderer stays a pure function of the CRDT; everything needed to *sync* it
 * lives in the `external_resources` row.
 */
export interface ExternalResourceObject extends CanvasObjectBase {
  type: 'external';
  /** FK to `external_resources`. */
  resourceId: string;
  /** Integration id, e.g. 'google' | 'figma' | 'link'. */
  provider: string;
  /** Display name of the provider, e.g. 'Google Workspace'. */
  providerName: string;
  /** Resource kind, e.g. 'document' | 'design' | 'repository'. */
  resourceType: string;
  name: string;
  /** Where Open sends the user. */
  externalUrl: string;
  /** A provider-documented embeddable URL, when one exists. */
  embedUrl?: string | null;
  thumbnailUrl?: string | null;
  ownerName?: string | null;
  /** Brand colour for the card accent. */
  accent?: string;
  launchMode?: string;
  /** Provider's last-modified time as of the last sync (ISO-8601). */
  externalModifiedAt?: string | null;
  /** True when the last sync attempt failed, so the card can say so. */
  stale?: boolean;
}

export type CanvasObject =
  | PathObject
  | ShapeObject
  | LinearObject
  | TextObject
  | StickyObject
  | FrameObject
  | GroupObject
  | TableObject
  | ImageObject
  | VideoObject
  | AudioObject
  | FileObject
  | EmbedObject
  | AppObject
  | ExternalResourceObject;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function objectBounds(object: CanvasObject): Rect {
  return { x: object.x, y: object.y, width: object.width, height: object.height };
}

export function isVisible(object: CanvasObject): boolean {
  return !object.deleted && !object.hidden;
}

/** True when the object should be selectable/draggable by the given user. */
export function isInteractive(object: CanvasObject): boolean {
  return isVisible(object) && !object.locked;
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  );
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

export function unionRects(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function expandRect(rect: Rect, by: number): Rect {
  return { x: rect.x - by, y: rect.y - by, width: rect.width + by * 2, height: rect.height + by * 2 };
}
