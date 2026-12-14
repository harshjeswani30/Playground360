import {
  isLinearObjectType,
  isPathObjectType,
  rectsIntersect,
  type AudioObject,
  type CanvasObject,
  type ExternalResourceObject,
  type FrameObject,
  type ImageObject,
  type LinearObject,
  type ObjectStyle,
  type PathObject,
  type Point,
  type Rect,
  type StickyObject,
  type TableObject,
  type TextObject,
  type VideoObject,
} from '@playground/shared';
import {
  fontStack,
  stickyTone,
  themeFor,
  type CanvasBackground,
  type CanvasTheme,
} from './theme.js';
import {
  polygonVertices,
  rotatedBounds,
  selectionHandles,
  starVertices,
  HANDLE_SCREEN_SIZE,
} from './hit-test.js';
import { cullRect, gridSpacing, type ViewportState } from './viewport.js';
import { applyEntrance, RESTING_ENTRANCE, type EntranceState } from './animation.js';

/**
 * Canvas2D renderer.
 *
 * Design decisions that matter for performance (§44 — must stay smooth with
 * thousands of objects and 100 participants):
 *
 *   • Culling first. Only objects intersecting the padded viewport are drawn.
 *   • One world transform. `setTransform` is applied once per frame and object
 *     code works in world units, so there is no per-object matrix maths.
 *   • Level of detail. Below ~0.3× zoom, strokes are sub-sampled and text
 *     collapses to grey bars — at that scale the glyphs are unreadable anyway,
 *     and text layout is by far the most expensive operation available.
 *   • No per-frame allocation in the hot path. Colours and fonts are strings
 *     already on the object; nothing is parsed or built per object per frame.
 */

export interface RenderOptions {
  viewport: ViewportState;
  objects: readonly CanvasObject[];
  background: CanvasBackground;
  /** Backing-store scale (device pixel ratio). */
  pixelRatio: number;
  selection?: ReadonlySet<string>;
  /** Remote peers' selections, for collaborative awareness. */
  remoteSelections?: readonly { userId: string; color: string; objectIds: readonly string[] }[];
  /** Frame id → assignee display name, drawn in the frame label (§12). */
  frameAssignees?: ReadonlyMap<string, string>;
  /** Loaded images, keyed by file id. */
  images?: ReadonlyMap<string, CanvasImageSource>;
  /** In-progress stroke, drawn without touching the CRDT. */
  draftStroke?: { points: readonly { x: number; y: number; p: number }[]; style: ObjectStyle } | null;
  /** In-progress shape preview. */
  draftShape?: { type: string; rect: Rect; style: ObjectStyle } | null;
  /** Marquee selection rectangle in world space. */
  marquee?: Rect | null;
  showGrid?: boolean;
  /** Object currently being text-edited; its text is drawn by a DOM overlay. */
  editingObjectId?: string | null;
  /**
   * Wall clock and the moment this client opened the canvas, for entrance
   * animations (§ media toolbar). Media autoplay is excluded by design:
   * motion is presentation, sound is a choice.
   */
  now?: number;
  openedAt?: number;
}

export interface RenderStats {
  total: number;
  drawn: number;
  culled: number;
  simplified: number;
  durationMs: number;
}

const LOD_SIMPLIFY_ZOOM = 0.3;
const LOD_TEXT_ZOOM = 0.22;

export function render(ctx: CanvasRenderingContext2D, options: RenderOptions): RenderStats {
  const start = performance.now();
  const { viewport, objects, pixelRatio } = options;
  const theme = themeFor(options.background);

  const stats: RenderStats = { total: objects.length, drawn: 0, culled: 0, simplified: 0, durationMs: 0 };

  // ---- reset & background ------------------------------------------------
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, viewport.width, viewport.height);
  drawBackground(ctx, viewport, theme, options.background, options.showGrid ?? false, pixelRatio);

  // ---- world transform ---------------------------------------------------
  ctx.setTransform(
    pixelRatio * viewport.zoom,
    0,
    0,
    pixelRatio * viewport.zoom,
    -viewport.x * viewport.zoom * pixelRatio,
    -viewport.y * viewport.zoom * pixelRatio,
  );

  const visible = cullRect(viewport);
  const simplify = viewport.zoom < LOD_SIMPLIFY_ZOOM;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const object of objects) {
    if (object.deleted || object.hidden) continue;

    if (!rectsIntersect(rotatedBounds(object), visible)) {
      stats.culled += 1;
      continue;
    }

    drawObject(ctx, object, {
      theme,
      viewport,
      simplify,
      images: options.images,
      frameAssignees: options.frameAssignees,
      isEditing: options.editingObjectId === object.id,
      now: options.now,
      openedAt: options.openedAt,
    });

    stats.drawn += 1;
    if (simplify) stats.simplified += 1;
  }

  // ---- drafts & overlays -------------------------------------------------
  if (options.draftStroke && options.draftStroke.points.length > 1) {
    drawStrokePath(ctx, options.draftStroke.points, options.draftStroke.style, false);
  }

  if (options.draftShape) {
    drawDraftShape(ctx, options.draftShape);
  }

  // Remote selections render beneath the local one so your own handles stay on
  // top and remain grabbable.
  if (options.remoteSelections) {
    for (const remote of options.remoteSelections) {
      for (const id of remote.objectIds) {
        const object = objects.find((candidate) => candidate.id === id);
        if (object) drawRemoteSelection(ctx, object, remote.color, viewport, theme);
      }
    }
  }

  if (options.selection && options.selection.size > 0) {
    drawSelection(ctx, objects, options.selection, viewport, theme);
  }

  if (options.marquee) {
    drawMarquee(ctx, options.marquee, viewport, theme);
  }

  stats.durationMs = performance.now() - start;
  return stats;
}

// ---------------------------------------------------------------------------
// Background
// ---------------------------------------------------------------------------

/** World size of the finest grid cell; also the snap grid's base step. */
const GRID_BASE = 20;

function drawBackground(
  ctx: CanvasRenderingContext2D,
  viewport: ViewportState,
  theme: CanvasTheme,
  background: CanvasBackground,
  showGrid: boolean,
  pixelRatio: number,
): void {
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, viewport.width, viewport.height);

  const pattern =
    background === 'DOTS'
      ? 'dots'
      : background === 'RULED'
        ? 'ruled'
        : background === 'GRID' || showGrid
          ? 'graph'
          : null;
  if (!pattern) return;

  ctx.save();
  // The grid is drawn in device pixels, not CSS pixels. At a fractional
  // display scale (125%, 150%) a CSS-pixel line falls between device pixels,
  // so lines came out uneven and shimmered as the canvas moved. Snapping in
  // device space keeps every line an even hairline and every dot the same shape.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = theme.gridInk;
  ctx.strokeStyle = theme.gridInk;

  if (pattern === 'dots') drawDotGrid(ctx, viewport, pixelRatio);
  else drawLineGrid(ctx, viewport, pixelRatio, pattern === 'ruled');

  ctx.restore();
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** How many times `factor` divides `index`, capped. Zero is divisible by everything. */
function divisibility(index: number, factor: number, cap: number): number {
  if (index === 0) return cap;
  let value = Math.abs(index);
  let count = 0;
  while (count < cap && value % factor === 0) {
    value /= factor;
    count += 1;
  }
  return count;
}

// ---- dots -------------------------------------------------------------------

/** On-screen gap (CSS px) at which the finest dot level starts to appear… */
const DOT_FADE_FROM = 12;
/** …and at which it is fully drawn. */
const DOT_FADE_TO = 24;
const DOT_RADIUS = 1.1;
const DOT_ALPHA = 0.38;

/**
 * Dot grid on a ×2 hierarchy: 20, 40, 80… world units, the same steps the snap
 * grid uses, so snapped objects land on dots. While zooming in, the next finer
 * level fades and grows in between the existing dots rather than the whole
 * pattern jumping to double density at a threshold.
 */
function drawDotGrid(ctx: CanvasRenderingContext2D, viewport: ViewportState, ratio: number): void {
  const { zoom } = viewport;

  // The finest level at least DOT_FADE_FROM apart on screen; its gap is in
  // [DOT_FADE_FROM, 2 × DOT_FADE_FROM).
  const level = Math.ceil(Math.log2(DOT_FADE_FROM / (GRID_BASE * zoom)));
  const spacing = GRID_BASE * 2 ** level;
  const fade = smoothstep(DOT_FADE_FROM, DOT_FADE_TO, spacing * zoom);
  const drawFine = fade > 0.02;

  const coarseRadius = DOT_RADIUS * ratio;
  const fineRadius = coarseRadius * (0.5 + 0.5 * fade);

  const startI = Math.floor(viewport.x / spacing);
  const endI = Math.ceil((viewport.x + viewport.width / zoom) / spacing);
  const startJ = Math.floor(viewport.y / spacing);
  const endJ = Math.ceil((viewport.y + viewport.height / zoom) / spacing);

  const coarse = new Path2D();
  const fine = new Path2D();

  for (let i = startI; i <= endI; i += 1) {
    const x = Math.round((i * spacing - viewport.x) * zoom * ratio);
    const evenColumn = i % 2 === 0;

    for (let j = startJ; j <= endJ; j += 1) {
      const onCoarse = evenColumn && j % 2 === 0;
      if (!onCoarse && !drawFine) continue;

      const y = Math.round((j * spacing - viewport.y) * zoom * ratio);
      const path = onCoarse ? coarse : fine;
      const radius = onCoarse ? coarseRadius : fineRadius;
      path.moveTo(x + radius, y);
      path.arc(x, y, radius, 0, Math.PI * 2);
    }
  }

  ctx.globalAlpha = DOT_ALPHA;
  ctx.fill(coarse);
  if (drawFine) {
    ctx.globalAlpha = DOT_ALPHA * fade;
    ctx.fill(fine);
  }
}

// ---- lines ------------------------------------------------------------------

/** On-screen gap (CSS px) at which the finest rule level starts to appear… */
const LINE_FADE_FROM = 7;
/** …and at which it is fully drawn. */
const LINE_FADE_TO = 20;
const LINE_MINOR_ALPHA = 0.11;
const LINE_MAJOR_ALPHA = 0.22;
/** A level reads as "major" as its gap grows from here… */
const LINE_MAJOR_FROM = 25;
/** …to here. */
const LINE_MAJOR_TO = 110;
const LINE_LEVELS = 4;

function lineAlpha(gap: number, ruled: boolean): number {
  const visible = smoothstep(LINE_FADE_FROM, LINE_FADE_TO, gap);
  // Notebook rules are all one weight; only graph paper has majors.
  if (ruled) return visible * LINE_MAJOR_ALPHA * 0.7;
  const emphasis = smoothstep(LINE_MAJOR_FROM, LINE_MAJOR_TO, gap);
  return visible * (LINE_MINOR_ALPHA + (LINE_MAJOR_ALPHA - LINE_MINOR_ALPHA) * emphasis);
}

/**
 * Graph paper on a ×5 hierarchy: 20-unit squares, a stronger rule every 5,
 * stronger again every 25. Each rule's weight follows how far apart its level
 * sits on screen, so zooming out hands the major role smoothly to the next
 * level up instead of the pattern switching at a threshold.
 */
function drawLineGrid(
  ctx: CanvasRenderingContext2D,
  viewport: ViewportState,
  ratio: number,
  ruled: boolean,
): void {
  const { zoom } = viewport;

  const level = Math.ceil(Math.log(LINE_FADE_FROM / (GRID_BASE * zoom)) / Math.log(5));
  const spacing = GRID_BASE * 5 ** level;
  const gap = spacing * zoom;

  // One device pixel on ordinary screens, one CSS pixel on high-density ones.
  const lineWidth = Math.max(1, Math.round(ratio * 0.8));
  const offset = lineWidth % 2 === 1 ? 0.5 : 0;
  const deviceWidth = viewport.width * ratio;
  const deviceHeight = viewport.height * ratio;

  // Each rule is drawn once, in the path of the coarsest level it belongs to.
  const paths = Array.from({ length: LINE_LEVELS }, () => new Path2D());

  const addRules = (origin: number, extent: number, vertical: boolean) => {
    const start = Math.floor(origin / spacing);
    const end = Math.ceil((origin + extent / zoom) / spacing);
    for (let i = start; i <= end; i += 1) {
      const pixel = Math.round((i * spacing - origin) * zoom * ratio) + offset;
      const path = paths[divisibility(i, 5, LINE_LEVELS - 1)]!;
      if (vertical) {
        path.moveTo(pixel, 0);
        path.lineTo(pixel, deviceHeight);
      } else {
        path.moveTo(0, pixel);
        path.lineTo(deviceWidth, pixel);
      }
    }
  };

  if (!ruled) addRules(viewport.x, viewport.width, true);
  addRules(viewport.y, viewport.height, false);

  ctx.lineWidth = lineWidth;
  paths.forEach((path, index) => {
    const alpha = lineAlpha(gap * 5 ** index, ruled);
    if (alpha < 0.004) return;
    ctx.globalAlpha = alpha;
    ctx.stroke(path);
  });
}

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

interface DrawContext {
  theme: CanvasTheme;
  viewport: ViewportState;
  simplify: boolean;
  images?: ReadonlyMap<string, CanvasImageSource>;
  frameAssignees?: ReadonlyMap<string, string>;
  isEditing: boolean;
  /** Wall clock for entrance animations; undefined disables them. */
  now?: number;
  openedAt?: number;
}

function applyStroke(ctx: CanvasRenderingContext2D, style: ObjectStyle): void {
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = style.strokeWidth;

  if (style.dash === 'dashed') ctx.setLineDash([style.strokeWidth * 3, style.strokeWidth * 2]);
  else if (style.dash === 'dotted') ctx.setLineDash([style.strokeWidth * 0.1, style.strokeWidth * 2]);
  else ctx.setLineDash([]);
}

function hasFill(style: ObjectStyle): boolean {
  return Boolean(style.fill) && style.fill !== 'transparent' && style.fill !== 'none' && style.fillStyle !== 'none';
}

function drawObject(ctx: CanvasRenderingContext2D, object: CanvasObject, context: DrawContext): void {
  // Entrance animation (§ media toolbar): a scale about the object's centre
  // plus a rise and an opacity ramp, computed from the wall clock. Applied as
  // matrix entries on the existing world transform so no extra save/restore
  // is needed for the transform itself.
  const entrance = context.now !== undefined && context.openedAt !== undefined
    ? applyEntrance(object, context.now, context.openedAt)
    : RESTING_ENTRANCE;
  if (entrance.opacity <= 0) return;
  ctx.save();
  ctx.globalAlpha = (object.style.opacity ?? 1) * entrance.opacity;

  if (entrance.scale !== 1) {
    const cx = object.x + object.width / 2;
    const cy = object.y + object.height / 2;
    ctx.translate(cx, cy);
    ctx.scale(entrance.scale, entrance.scale);
    ctx.translate(-cx, -cy);
  }

  if (object.rotation || entrance.offsetY !== 0) {
    const cx = object.x + object.width / 2;
    const cy = object.y + object.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(object.rotation);
    ctx.translate(-cx, -cy);
  }

  if (isPathObjectType(object.type)) {
    const path = object as PathObject;
    const points = context.simplify && path.simplified ? path.simplified : path.points;
    drawStrokePath(ctx, points, object.style, context.simplify);
  } else if (isLinearObjectType(object.type)) {
    drawLinear(ctx, object as LinearObject, context);
  } else {
    switch (object.type) {
      case 'rectangle':
        drawRect(ctx, object, 0);
        break;
      case 'rounded-rectangle':
        drawRect(ctx, object, object.style.radius ?? 8);
        break;
      case 'ellipse':
        drawEllipse(ctx, object);
        break;
      case 'polygon':
        drawPolygon(ctx, object, polygonVertices(bounds(object), (object as { sides?: number }).sides ?? 6));
        break;
      case 'star': {
        const shape = object as { sides?: number; innerRatio?: number };
        drawPolygon(ctx, object, starVertices(bounds(object), shape.sides ?? 5, shape.innerRatio ?? 0.45));
        break;
      }
      case 'text':
        if (!context.isEditing) drawText(ctx, object as TextObject, context);
        break;
      case 'sticky':
        drawSticky(ctx, object as StickyObject, context);
        break;
      case 'frame':
        drawFrame(ctx, object as FrameObject, context);
        break;
      case 'table':
        drawTable(ctx, object as TableObject, context);
        break;
      case 'image':
        drawImage(ctx, object as ImageObject, context);
        break;
      case 'video':
        drawVideoCard(ctx, object as VideoObject, context);
        break;
      case 'audio':
        drawAudioCard(ctx, object as AudioObject, context);
        break;
      case 'file':
      case 'embed':
        drawCard(ctx, object, context, object.type === 'file' ? 'File' : 'Embed');
        break;
      case 'document':
      case 'spreadsheet':
      case 'presentation':
      case 'code':
        drawAppWindow(ctx, object, context);
        break;
      case 'external':
        drawExternalCard(ctx, object as ExternalResourceObject, context);
        break;
      case 'group':
        // Groups are logical; their children draw themselves.
        break;
      default:
        drawRect(ctx, object, 0);
    }
  }

  ctx.restore();
}

function bounds(object: CanvasObject): Rect {
  return { x: object.x, y: object.y, width: object.width, height: object.height };
}

function drawStrokePath(
  ctx: CanvasRenderingContext2D,
  points: readonly { x: number; y: number; p: number }[],
  style: ObjectStyle,
  simplify: boolean,
): void {
  if (points.length === 0) return;

  ctx.save();
  ctx.strokeStyle = style.stroke;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);

  if (points.length === 1) {
    const only = points[0]!;
    ctx.fillStyle = style.stroke;
    ctx.beginPath();
    ctx.arc(only.x, only.y, style.strokeWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // At low zoom, or for a highlighter, a single constant-width polyline is both
  // faster and visually indistinguishable from per-segment pressure width.
  const constantWidth = simplify || style.strokeWidth > 10;

  if (constantWidth) {
    ctx.lineWidth = style.strokeWidth;
    ctx.beginPath();
    ctx.moveTo(points[0]!.x, points[0]!.y);
    const step = simplify ? Math.max(1, Math.floor(points.length / 64)) : 1;
    for (let i = step; i < points.length; i += step) {
      ctx.lineTo(points[i]!.x, points[i]!.y);
    }
    const lastPoint = points[points.length - 1]!;
    ctx.lineTo(lastPoint.x, lastPoint.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Pressure-varying stroke: quadratic segments through midpoints give a smooth
  // curve without fitting a spline.
  for (let i = 1; i < points.length; i += 1) {
    const previous = points[i - 1]!;
    const current = points[i]!;
    ctx.lineWidth = style.strokeWidth * (0.55 + ((previous.p + current.p) / 2) * 0.9);
    ctx.beginPath();
    ctx.moveTo(previous.x, previous.y);
    const midX = (previous.x + current.x) / 2;
    const midY = (previous.y + current.y) / 2;
    ctx.quadraticCurveTo(previous.x, previous.y, midX, midY);
    ctx.lineTo(current.x, current.y);
    ctx.stroke();
  }

  ctx.restore();
}

function drawLinear(ctx: CanvasRenderingContext2D, object: LinearObject, context: DrawContext): void {
  const points = object.points.map((point) => ({ x: object.x + point.x, y: object.y + point.y }));
  if (points.length < 2) return;

  applyStroke(ctx, object.style);

  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);

  if (object.curvature && points.length === 2) {
    const [a, b] = points as [Point, Point];
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    // Control point offset perpendicular to the line.
    const nx = -(b.y - a.y);
    const ny = b.x - a.x;
    const length = Math.hypot(nx, ny) || 1;
    ctx.quadraticCurveTo(
      midX + (nx / length) * object.curvature,
      midY + (ny / length) * object.curvature,
      b.x,
      b.y,
    );
  } else {
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i]!.x, points[i]!.y);
  }

  ctx.stroke();
  ctx.setLineDash([]);

  const size = Math.max(object.style.strokeWidth * 3.5, 8);
  if (object.style.endHead && object.style.endHead !== 'none') {
    drawArrowHead(ctx, points[points.length - 2]!, points[points.length - 1]!, size, object.style.endHead, object.style.stroke);
  }
  if (object.style.startHead && object.style.startHead !== 'none') {
    drawArrowHead(ctx, points[1]!, points[0]!, size, object.style.startHead, object.style.stroke);
  }

  if (object.label && !context.simplify) {
    const midpoint = points[Math.floor(points.length / 2)]!;
    ctx.save();
    ctx.fillStyle = object.style.stroke;
    ctx.font = `${Math.max(11, object.style.strokeWidth * 6)}px ${fontStack(object.style.fontFamily)}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const metrics = ctx.measureText(object.label);
    const padding = 4;
    ctx.fillStyle = context.theme.paper;
    ctx.fillRect(
      midpoint.x - metrics.width / 2 - padding,
      midpoint.y - 9,
      metrics.width + padding * 2,
      18,
    );
    ctx.fillStyle = object.style.stroke;
    ctx.fillText(object.label, midpoint.x, midpoint.y);
    ctx.restore();
  }
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  size: number,
  kind: string,
  color: string,
): void {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.save();
  ctx.translate(to.x, to.y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.setLineDash([]);

  switch (kind) {
    case 'triangle':
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-size, -size * 0.45);
      ctx.lineTo(-size, size * 0.45);
      ctx.closePath();
      ctx.fill();
      break;
    case 'dot':
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'bar':
      ctx.lineWidth = Math.max(1, size * 0.2);
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.5);
      ctx.lineTo(0, size * 0.5);
      ctx.stroke();
      break;
    default:
      // Open 'V' arrow.
      ctx.lineWidth = Math.max(1, size * 0.22);
      ctx.beginPath();
      ctx.moveTo(-size, -size * 0.5);
      ctx.lineTo(0, 0);
      ctx.lineTo(-size, size * 0.5);
      ctx.stroke();
  }

  ctx.restore();
}

function drawRect(ctx: CanvasRenderingContext2D, object: CanvasObject, radius: number): void {
  const rect = bounds(object);

  ctx.beginPath();
  if (radius > 0) {
    const r = Math.min(radius, rect.width / 2, rect.height / 2);
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, r);
  } else {
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
  }

  if (hasFill(object.style)) {
    ctx.fillStyle = object.style.fill;
    ctx.fill();
  }
  if (object.style.strokeWidth > 0) {
    applyStroke(ctx, object.style);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const label = (object as { text?: string }).text;
  if (label) drawCenteredLabel(ctx, label, rect, object.style);
}

function drawEllipse(ctx: CanvasRenderingContext2D, object: CanvasObject): void {
  const rect = bounds(object);

  ctx.beginPath();
  ctx.ellipse(
    rect.x + rect.width / 2,
    rect.y + rect.height / 2,
    Math.abs(rect.width / 2),
    Math.abs(rect.height / 2),
    0,
    0,
    Math.PI * 2,
  );

  if (hasFill(object.style)) {
    ctx.fillStyle = object.style.fill;
    ctx.fill();
  }
  if (object.style.strokeWidth > 0) {
    applyStroke(ctx, object.style);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const label = (object as { text?: string }).text;
  if (label) drawCenteredLabel(ctx, label, rect, object.style);
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  object: CanvasObject,
  vertices: readonly Point[],
): void {
  if (vertices.length < 3) return;

  ctx.beginPath();
  ctx.moveTo(vertices[0]!.x, vertices[0]!.y);
  for (let i = 1; i < vertices.length; i += 1) ctx.lineTo(vertices[i]!.x, vertices[i]!.y);
  ctx.closePath();

  if (hasFill(object.style)) {
    ctx.fillStyle = object.style.fill;
    ctx.fill();
  }
  if (object.style.strokeWidth > 0) {
    applyStroke(ctx, object.style);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawCenteredLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  rect: Rect,
  style: ObjectStyle,
): void {
  ctx.save();
  ctx.fillStyle = style.stroke;
  ctx.font = `${style.fontWeight ?? 400} ${style.fontSize ?? 18}px ${fontStack(style.fontFamily)}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width - 8);
  ctx.restore();
}

/**
 * Wraps text to a width and draws it.
 *
 * Word wrapping requires `measureText` per candidate line, which is the single
 * most expensive call in the renderer — hence the LOD guard in the callers.
 */
function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  rect: Rect,
  style: ObjectStyle,
  padding: number,
): void {
  const fontSize = style.fontSize ?? 18;
  const lineHeight = fontSize * (style.lineHeight ?? 1.45);
  const maxWidth = rect.width - padding * 2;
  if (maxWidth <= 0) return;

  ctx.font = `${style.italic ? 'italic ' : ''}${style.fontWeight ?? 400} ${fontSize}px ${fontStack(style.fontFamily)}`;
  ctx.textBaseline = 'top';

  const align = style.textAlign ?? 'left';
  ctx.textAlign = align === 'justify' ? 'left' : align;

  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of paragraph.split(' ')) {
      const candidate = current === '' ? word : `${current} ${word}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current !== '') lines.push(current);
        current = word;
      }
    }
    if (current !== '') lines.push(current);
  }

  const startX =
    align === 'center' ? rect.x + rect.width / 2 : align === 'right' ? rect.x + rect.width - padding : rect.x + padding;

  let y = rect.y + padding;
  const bottom = rect.y + rect.height - padding;

  for (const line of lines) {
    if (y > bottom) break;
    ctx.fillText(line, startX, y);
    if (style.underline || style.strikethrough) {
      const width = ctx.measureText(line).width;
      const lineY = style.underline ? y + fontSize * 1.05 : y + fontSize * 0.55;
      const lineX = align === 'center' ? startX - width / 2 : align === 'right' ? startX - width : startX;
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle as string;
      ctx.lineWidth = Math.max(1, fontSize / 14);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(lineX, lineY);
      ctx.lineTo(lineX + width, lineY);
      ctx.stroke();
      ctx.restore();
    }
    y += lineHeight;
  }
}

/** Grey bars standing in for text that is too small to read. */
function drawTextPlaceholder(ctx: CanvasRenderingContext2D, rect: Rect, style: ObjectStyle): void {
  const fontSize = style.fontSize ?? 18;
  const lineHeight = fontSize * (style.lineHeight ?? 1.45);

  ctx.save();
  ctx.fillStyle = style.stroke;
  ctx.globalAlpha = 0.35;

  let y = rect.y + 2;
  let index = 0;
  while (y + fontSize * 0.6 < rect.y + rect.height) {
    const width = rect.width * (index % 3 === 2 ? 0.62 : 0.94);
    ctx.fillRect(rect.x, y, width, Math.max(1, fontSize * 0.52));
    y += lineHeight;
    index += 1;
  }

  ctx.restore();
}

function drawText(ctx: CanvasRenderingContext2D, object: TextObject, context: DrawContext): void {
  if (!object.text) return;

  const rect = bounds(object);
  if (context.viewport.zoom < LOD_TEXT_ZOOM) {
    drawTextPlaceholder(ctx, rect, object.style);
    return;
  }

  ctx.fillStyle = object.style.stroke;
  drawWrappedText(ctx, object.text, rect, object.style, 2);
}

function drawSticky(ctx: CanvasRenderingContext2D, object: StickyObject, context: DrawContext): void {
  const rect = bounds(object);
  const tone = stickyTone(object.tone);

  ctx.save();
  if (object.style.shadow !== false) {
    ctx.shadowColor = 'rgba(60, 50, 35, 0.18)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
  }
  ctx.fillStyle = tone.fill;
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 3);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = tone.border;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 3);
  ctx.stroke();

  if (!object.text) return;

  const inner: Rect = { x: rect.x + 10, y: rect.y + 10, width: rect.width - 20, height: rect.height - 20 };
  if (context.viewport.zoom < LOD_TEXT_ZOOM) {
    drawTextPlaceholder(ctx, inner, { ...object.style, stroke: tone.ink });
    return;
  }

  ctx.fillStyle = tone.ink;
  drawWrappedText(ctx, object.text, inner, { ...object.style, stroke: tone.ink }, 0);
}

function drawFrame(ctx: CanvasRenderingContext2D, object: FrameObject, context: DrawContext): void {
  const rect = bounds(object);
  const assigned = Boolean(object.assignedToId);
  const radius = object.style.radius ?? 12;

  ctx.fillStyle = hasFill(object.style) ? object.style.fill : context.theme.frameFill;
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.fill();

  ctx.strokeStyle = assigned ? context.theme.frameAssigned : context.theme.frameBorder;
  ctx.lineWidth = Math.max(1, object.style.strokeWidth) / Math.max(context.viewport.zoom, 0.2);
  ctx.setLineDash(assigned ? [] : []);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.stroke();

  // Frame label sits above the frame and keeps a constant screen size so it
  // stays legible when zoomed out to survey everyone's work (§12).
  const labelSize = 13 / Math.max(context.viewport.zoom, 0.05);
  if (labelSize < 400) {
    const assignee = context.frameAssignees?.get(object.id);
    const label = assignee ? `${object.name} · ${assignee}` : object.name;

    ctx.save();
    ctx.font = `600 ${labelSize}px ${fontStack('sans')}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = assigned ? context.theme.frameAssigned : context.theme.frameLabel;
    ctx.fillText(label, rect.x, rect.y - labelSize * 0.4);
    ctx.restore();
  }
}

function drawTable(ctx: CanvasRenderingContext2D, object: TableObject, context: DrawContext): void {
  const rect = bounds(object);

  ctx.fillStyle = hasFill(object.style) ? object.style.fill : '#ffffff';
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

  const columnWidths =
    object.columnWidths && object.columnWidths.length === object.columns
      ? object.columnWidths
      : Array.from({ length: object.columns }, () => rect.width / object.columns);
  const rowHeights =
    object.rowHeights && object.rowHeights.length === object.rows
      ? object.rowHeights
      : Array.from({ length: object.rows }, () => rect.height / object.rows);

  ctx.strokeStyle = object.style.stroke;
  ctx.lineWidth = Math.max(0.5, object.style.strokeWidth * 0.5);
  ctx.setLineDash([]);

  if (object.headerRow) {
    ctx.save();
    ctx.fillStyle = 'rgba(120, 104, 80, 0.08)';
    ctx.fillRect(rect.x, rect.y, rect.width, rowHeights[0]!);
    ctx.restore();
  }

  ctx.beginPath();
  let x = rect.x;
  for (const width of columnWidths) {
    ctx.moveTo(x, rect.y);
    ctx.lineTo(x, rect.y + rect.height);
    x += width;
  }
  ctx.moveTo(rect.x + rect.width, rect.y);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height);

  let y = rect.y;
  for (const height of rowHeights) {
    ctx.moveTo(rect.x, y);
    ctx.lineTo(rect.x + rect.width, y);
    y += height;
  }
  ctx.moveTo(rect.x, rect.y + rect.height);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
  ctx.stroke();

  if (context.viewport.zoom < LOD_TEXT_ZOOM) return;

  ctx.fillStyle = object.style.stroke;
  ctx.font = `${object.style.fontSize ?? 14}px ${fontStack(object.style.fontFamily)}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  let cellY = rect.y;
  for (let row = 0; row < object.rows; row += 1) {
    let cellX = rect.x;
    for (let column = 0; column < object.columns; column += 1) {
      const text = object.cells[row * object.columns + column];
      if (text) {
        ctx.save();
        if (object.headerRow && row === 0) {
          ctx.font = `600 ${object.style.fontSize ?? 14}px ${fontStack(object.style.fontFamily)}`;
        }
        ctx.fillText(text, cellX + 6, cellY + rowHeights[row]! / 2, columnWidths[column]! - 12);
        ctx.restore();
      }
      cellX += columnWidths[column]!;
    }
    cellY += rowHeights[row]!;
  }
}

function drawImage(ctx: CanvasRenderingContext2D, object: ImageObject, context: DrawContext): void {
  const rect = bounds(object);
  const image = context.images?.get(object.fileId);

  if (image) {
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height);
    return;
  }

  // Placeholder until the signed URL resolves.
  ctx.fillStyle = 'rgba(120, 104, 80, 0.10)';
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.strokeStyle = context.theme.frameBorder;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.setLineDash([]);

  if (context.viewport.zoom > LOD_TEXT_ZOOM) {
    ctx.fillStyle = context.theme.inkSoft;
    ctx.font = `12px ${fontStack('sans')}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Loading image…', rect.x + rect.width / 2, rect.y + rect.height / 2);
  }
}

/**
 * A video draws as its poster frame when one exists, otherwise as a dark
 * player card. The bytes are never decoded on the canvas: playback opens in
 * a player overlay, so the render loop stays free of video work.
 */
function drawVideoCard(ctx: CanvasRenderingContext2D, object: VideoObject, context: DrawContext): void {
  const rect = bounds(object);
  const radius = 8;

  const poster = object.posterFileId ? context.images?.get(object.posterFileId) : undefined;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.clip();

  if (poster) {
    ctx.drawImage(poster, rect.x, rect.y, rect.width, rect.height);
    // A scrim keeps the play glyph legible over a bright frame.
    ctx.fillStyle = 'rgba(20, 16, 12, 0.18)';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  } else {
    ctx.fillStyle = '#2b2724';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  if (context.viewport.zoom > LOD_TEXT_ZOOM) {
    // Play affordance, centred.
    const size = Math.min(44, Math.max(20, Math.min(rect.width, rect.height) * 0.3));
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b2724';
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.16, cy - size * 0.24);
    ctx.lineTo(cx - size * 0.16, cy + size * 0.24);
    ctx.lineTo(cx + size * 0.24, cy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  ctx.strokeStyle = context.theme.frameBorder;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.stroke();

  if (context.viewport.zoom > LOD_TEXT_ZOOM && object.durationSeconds) {
    const label = formatDuration(object.durationSeconds);
    ctx.font = `600 11px ${fontStack('sans')}`;
    const width = ctx.measureText(label).width + 12;
    const bx = rect.x + rect.width - width - 8;
    const by = rect.y + rect.height - 24;
    ctx.fillStyle = 'rgba(20, 16, 12, 0.65)';
    ctx.beginPath();
    ctx.roundRect(bx, by, width, 17, 4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + width / 2, by + 9);
  }
}

/**
 * Audio is a waveform strip, not a card with a filename: a horizontal line
 * of bars reads as sound at any zoom and costs no bytes to draw.
 */
function drawAudioCard(ctx: CanvasRenderingContext2D, object: AudioObject, context: DrawContext): void {
  const rect = bounds(object);

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 10);
  ctx.fill();
  ctx.strokeStyle = context.theme.frameBorder;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.stroke();

  if (context.viewport.zoom < LOD_TEXT_ZOOM) return;

  // Deterministic pseudo-waveform from the object id: every client draws the
  // same bars without storing audio analysis in the CRDT.
  let seed = 0;
  for (let i = 0; i < object.id.length; i += 1) seed = (seed * 31 + object.id.charCodeAt(i)) | 0;

  const bars = Math.max(8, Math.floor((rect.width - 72) / 6));
  const midY = rect.y + rect.height / 2;
  const barWidth = 3;
  const gap = 3;
  const startX = rect.x + 56;

  ctx.fillStyle = '#b08d5b';
  for (let i = 0; i < bars; i += 1) {
    seed = (seed * 1103515245 + 12345) | 0;
    const amplitude = 0.25 + (Math.abs(seed % 1000) / 1000) * 0.75;
    const halfHeight = ((rect.height - 18) / 2) * amplitude;
    const x = startX + i * (barWidth + gap);
    if (x + barWidth > rect.x + rect.width - 12) break;
    ctx.beginPath();
    ctx.roundRect(x, midY - halfHeight, barWidth, halfHeight * 2, 1.5);
    ctx.fill();
  }

  // Play affordance at the left edge.
  ctx.fillStyle = '#2b2724';
  ctx.beginPath();
  ctx.arc(rect.x + 26, midY, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(rect.x + 22, midY - 6);
  ctx.lineTo(rect.x + 22, midY + 6);
  ctx.lineTo(rect.x + 32, midY);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = context.theme.ink;
  ctx.font = `600 12px ${fontStack('sans')}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(object.name, rect.x + 46, midY, rect.width - 100);
}

/** `91` → "1:31", `742` → "12:22". */
function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  object: CanvasObject,
  context: DrawContext,
  kind: string,
): void {
  const rect = bounds(object);

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 8);
  ctx.fill();

  ctx.strokeStyle = context.theme.frameBorder;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.stroke();

  if (context.viewport.zoom < LOD_TEXT_ZOOM) return;

  const name = (object as { name?: string; url?: string }).name ?? (object as { url?: string }).url ?? kind;
  ctx.fillStyle = context.theme.ink;
  ctx.font = `600 14px ${fontStack('sans')}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(name, rect.x + 12, rect.y + 12, rect.width - 24);

  ctx.fillStyle = context.theme.inkSoft;
  ctx.font = `12px ${fontStack('sans')}`;
  ctx.fillText(kind, rect.x + 12, rect.y + 34, rect.width - 24);
}

const APP_LABELS: Record<string, string> = {
  document: 'Document',
  spreadsheet: 'Spreadsheet',
  presentation: 'Presentation',
  code: 'Code workspace',
};

/**
 * App windows render as a chrome frame only.
 *
 * The live editor is a DOM overlay positioned over this rectangle: rebuilding a
 * rich-text or code editor on a 2D context would mean reimplementing text
 * input, IME and accessibility from scratch.
 */
/**
 * Per-app-type card identity: accent colour + glyph, matching the editor
 * window chrome so a closed app reads as the same thing you opened.
 */
const APP_CARD_META: Record<string, { label: string; accent: string; glyph: string }> = {
  document: { label: 'Document', accent: '#3d7fbf', glyph: '▤' },        // ▤
  spreadsheet: { label: 'Spreadsheet', accent: '#4a8b5c', glyph: '☷' },  // ☷
  presentation: { label: 'Presentation', accent: '#c9713f', glyph: '▦' }, // ▦
  code: { label: 'Code', accent: '#8b5fb8', glyph: '≡' },                 // ≡
};

/**
 * An app's canvas anchor: a compact card, not a blank document sheet.
 *
 * The live editor is a viewport overlay (see the web app); this card is what
 * remains when it closes — title, type, and a clear affordance to reopen. It
 * must never look like an empty page waiting for content.
 */
function drawAppWindow(
  ctx: CanvasRenderingContext2D,
  object: CanvasObject,
  context: DrawContext,
): void {
  const rect = bounds(object);
  const radius = 12;
  const meta = APP_CARD_META[object.type] ?? { label: 'App', accent: '#8a7f6d', glyph: '○' };
  const headerHeight = Math.min(34, rect.height * 0.32);

  // Card body.
  ctx.save();
  if (object.style.shadow !== false) {
    ctx.shadowColor = 'rgba(40, 34, 26, 0.14)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
  }
  ctx.fillStyle = '#fffdf7';
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.fill();
  ctx.restore();

  // Accent header band (clipped to the card).
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.clip();
  ctx.fillStyle = meta.accent;
  ctx.globalAlpha = 0.12;
  ctx.fillRect(rect.x, rect.y, rect.width, headerHeight);
  ctx.globalAlpha = 1;
  // Left accent bar — the type's identity at a glance.
  ctx.fillStyle = meta.accent;
  ctx.fillRect(rect.x, rect.y, 4, rect.height);
  ctx.restore();

  ctx.strokeStyle = context.theme.frameBorder;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.stroke();

  if (context.viewport.zoom < LOD_TEXT_ZOOM) return;

  // Header: glyph + title.
  ctx.fillStyle = context.theme.ink;
  ctx.font = `600 13px ${fontStack('sans')}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = meta.accent;
  ctx.font = `600 14px ${fontStack('sans')}`;
  ctx.fillText(meta.glyph, rect.x + 14, rect.y + headerHeight / 2);

  const title = (object as { title?: string }).title ?? meta.label;
  ctx.fillStyle = context.theme.ink;
  ctx.font = `600 13px ${fontStack('sans')}`;
  ctx.fillText(title, rect.x + 34, rect.y + headerHeight / 2, rect.width - 46);

  // Body: the type label and the reopen affordance, centred and muted — a
  // closed card, deliberately not an empty page.
  const bodyCenterY = rect.y + headerHeight + (rect.height - headerHeight) / 2;

  ctx.fillStyle = context.theme.inkSoft;
  ctx.font = `500 12px ${fontStack('sans')}`;
  ctx.textAlign = 'center';
  ctx.fillText(meta.label, rect.x + rect.width / 2, bodyCenterY - 7, rect.width - 20);

  ctx.fillStyle = '#9a9086';
  ctx.font = `400 11px ${fontStack('sans')}`;
  ctx.fillText('Double-click to open', rect.x + rect.width / 2, bodyCenterY + 11, rect.width - 20);
}

/** Glyph per resource kind, so the card reads at a glance. */
const RESOURCE_GLYPHS: Record<string, string> = {
  document: '▤',
  spreadsheet: '☷',
  presentation: '▦',
  design: '◈',
  pdf: '▥',
  image: '▣',
  video: '▶',
  audio: '♪',
  code: '≡',
  repository: '⑂',
  pull_request: '⇄',
  issue: '◎',
  project: '▩',
  board: '▤',
  card: '▫',
  meeting: '◉',
  channel: '#',
  folder: '▰',
  model_3d: '◭',
  diagram: '⋈',
};

/**
 * A third-party resource on the canvas.
 *
 * Deliberately card-shaped rather than page-shaped: this object is a reference
 * to a real document living in someone else's product, and it must never be
 * mistaken for an editable surface. The provider's accent colour, its name and
 * a "Open in …" affordance are the three things the card has to communicate.
 */
function drawExternalCard(
  ctx: CanvasRenderingContext2D,
  object: ExternalResourceObject,
  context: DrawContext,
): void {
  const rect = bounds(object);
  const radius = 10;
  const accent = object.accent ?? '#8a7f6d';
  const headerHeight = Math.min(30, rect.height * 0.34);
  const isStale = object.stale === true;

  ctx.save();
  if (object.style.shadow !== false) {
    ctx.shadowColor = 'rgba(40, 34, 26, 0.13)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 3;
  }
  ctx.fillStyle = '#fffdf7';
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.clip();

  // Provider band — the single strongest signal of "this is not ours".
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.14;
  ctx.fillRect(rect.x, rect.y, rect.width, headerHeight);
  ctx.globalAlpha = 1;
  ctx.fillStyle = accent;
  ctx.fillRect(rect.x, rect.y, 4, rect.height);
  ctx.restore();

  ctx.strokeStyle = isStale ? '#d9b48f' : context.theme.frameBorder;
  ctx.lineWidth = 1;
  ctx.setLineDash(isStale ? [5, 4] : []);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
  ctx.stroke();
  ctx.setLineDash([]);

  if (context.viewport.zoom < LOD_TEXT_ZOOM) return;

  const padding = 12;
  const textWidth = rect.width - padding * 2 - 8;

  // Provider name, in the provider's own colour.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.font = `600 10px ${fontStack('sans')}`;
  ctx.fillText(
    (object.providerName || object.provider).toUpperCase(),
    rect.x + padding,
    rect.y + headerHeight / 2,
    textWidth,
  );

  if (isStale) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#b07b4a';
    ctx.font = `500 10px ${fontStack('sans')}`;
    ctx.fillText('Not synced', rect.x + rect.width - padding, rect.y + headerHeight / 2, 70);
  }

  // Title.
  const bodyTop = rect.y + headerHeight;
  const glyph = RESOURCE_GLYPHS[object.resourceType] ?? '◦';

  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.font = `600 13px ${fontStack('sans')}`;
  ctx.fillText(glyph, rect.x + padding, bodyTop + 18);

  ctx.fillStyle = context.theme.ink;
  ctx.font = `600 12px ${fontStack('sans')}`;
  ctx.fillText(object.name, rect.x + padding + 20, bodyTop + 18, textWidth - 20);

  // Owner and the open affordance share the last line.
  const footerY = rect.y + rect.height - 14;
  if (rect.height >= 84) {
    ctx.fillStyle = context.theme.inkSoft;
    ctx.font = `400 10px ${fontStack('sans')}`;
    const owner = object.ownerName ? `${object.ownerName}` : 'Open in the real app';
    ctx.fillText(owner, rect.x + padding, footerY, textWidth * 0.6);

    ctx.textAlign = 'right';
    ctx.fillStyle = accent;
    ctx.font = `500 10px ${fontStack('sans')}`;
    ctx.fillText('Double-click to open ↗', rect.x + rect.width - padding, footerY, textWidth * 0.6);
  }
}

function drawDraftShape(
  ctx: CanvasRenderingContext2D,
  draft: { type: string; rect: Rect; style: ObjectStyle },
): void {
  const pseudo = {
    ...draft.rect,
    id: '__draft__',
    type: draft.type,
    rotation: 0,
    z: 'z',
    style: draft.style,
    createdBy: '',
    createdAt: 0,
    updatedBy: '',
    updatedAt: 0,
  } as unknown as CanvasObject;

  ctx.save();
  ctx.globalAlpha = 0.85;

  switch (draft.type) {
    case 'ellipse':
      drawEllipse(ctx, pseudo);
      break;
    case 'polygon':
      drawPolygon(ctx, pseudo, polygonVertices(draft.rect, 6));
      break;
    case 'star':
      drawPolygon(ctx, pseudo, starVertices(draft.rect, 5, 0.45));
      break;
    case 'line':
    case 'arrow': {
      const linear = {
        ...pseudo,
        points: [
          { x: 0, y: 0 },
          { x: draft.rect.width, y: draft.rect.height },
        ],
      } as unknown as LinearObject;
      drawLinear(ctx, linear, {
        theme: themeFor('CREAM_PAPER'),
        viewport: { x: 0, y: 0, zoom: 1, width: 0, height: 0 },
        simplify: false,
        isEditing: false,
      });
      break;
    }
    case 'rounded-rectangle':
      drawRect(ctx, pseudo, draft.style.radius ?? 8);
      break;
    default:
      drawRect(ctx, pseudo, 0);
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Selection chrome
// ---------------------------------------------------------------------------

function drawSelection(
  ctx: CanvasRenderingContext2D,
  objects: readonly CanvasObject[],
  selection: ReadonlySet<string>,
  viewport: ViewportState,
  theme: CanvasTheme,
): void {
  const selected = objects.filter((object) => selection.has(object.id) && !object.deleted);
  if (selected.length === 0) return;

  const lineWidth = 1.5 / viewport.zoom;

  ctx.save();
  ctx.strokeStyle = theme.selection;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([]);

  // Per-object outlines, so a multi-selection shows what is in it.
  if (selected.length > 1) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (const object of selected) {
      const rect = rotatedBounds(object);
      ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    }
    ctx.restore();
  }

  const single = selected.length === 1 ? selected[0]! : null;
  const box = single
    ? { x: single.x, y: single.y, width: single.width, height: single.height }
    : unionOf(selected.map(rotatedBounds));
  if (!box) {
    ctx.restore();
    return;
  }

  const rotation = single?.rotation ?? 0;

  ctx.save();
  if (rotation) {
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(rotation);
    ctx.translate(-cx, -cy);
  }
  ctx.strokeRect(box.x, box.y, box.width, box.height);
  ctx.restore();

  // Handles are drawn at constant screen size so they stay grabbable at any zoom.
  const handleSize = HANDLE_SCREEN_SIZE / viewport.zoom;
  const locked = selected.some((object) => object.locked);

  if (!locked) {
    for (const handle of selectionHandles(box, rotation, viewport.zoom)) {
      ctx.beginPath();
      if (handle.position === 'rotate') {
        ctx.arc(handle.point.x, handle.point.y, handleSize / 2, 0, Math.PI * 2);
      } else {
        ctx.rect(
          handle.point.x - handleSize / 2,
          handle.point.y - handleSize / 2,
          handleSize,
          handleSize,
        );
      }
      ctx.fillStyle = theme.handle;
      ctx.fill();
      ctx.strokeStyle = theme.handleBorder;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawRemoteSelection(
  ctx: CanvasRenderingContext2D,
  object: CanvasObject,
  color: string,
  viewport: ViewportState,
  theme: CanvasTheme,
): void {
  const rect = rotatedBounds(object);

  ctx.save();
  ctx.globalAlpha = theme.remoteSelectionAlpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 / viewport.zoom;
  ctx.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

function drawMarquee(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  viewport: ViewportState,
  theme: CanvasTheme,
): void {
  ctx.save();
  ctx.fillStyle = theme.selectionFill;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.strokeStyle = theme.selection;
  ctx.lineWidth = 1 / viewport.zoom;
  ctx.setLineDash([4 / viewport.zoom, 3 / viewport.zoom]);
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

function unionOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rect of rects) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
