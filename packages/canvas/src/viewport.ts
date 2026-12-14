import { clamp, type Point, type Rect } from '@playground/shared';

/**
 * The viewport: the mapping between world space (the infinite plane objects
 * live on) and screen space (CSS pixels inside the canvas element).
 *
 * The transform is `screen = (world - offset) * zoom`, which keeps every
 * conversion a single multiply-add. Rendering applies it once via
 * `ctx.setTransform`, so object drawing code only ever deals in world units.
 */

export interface ViewportState {
  /** World coordinate displayed at the top-left of the canvas element. */
  x: number;
  y: number;
  /** Screen pixels per world unit. */
  zoom: number;
  /** Canvas element size in CSS pixels. */
  width: number;
  height: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 32;

/** Zoom steps used by keyboard shortcuts and the zoom control. */
export const ZOOM_STEPS = [
  0.02, 0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32,
] as const;

export function createViewport(width = 0, height = 0): ViewportState {
  return { x: 0, y: 0, zoom: 1, width, height };
}

export function clampZoom(zoom: number): number {
  return clamp(zoom, MIN_ZOOM, MAX_ZOOM);
}

// ---------------------------------------------------------------------------
// Coordinate conversion
// ---------------------------------------------------------------------------

export function worldToScreen(viewport: ViewportState, world: Point): Point {
  return {
    x: (world.x - viewport.x) * viewport.zoom,
    y: (world.y - viewport.y) * viewport.zoom,
  };
}

export function screenToWorld(viewport: ViewportState, screen: Point): Point {
  return {
    x: screen.x / viewport.zoom + viewport.x,
    y: screen.y / viewport.zoom + viewport.y,
  };
}

export function worldRectToScreen(viewport: ViewportState, rect: Rect): Rect {
  return {
    x: (rect.x - viewport.x) * viewport.zoom,
    y: (rect.y - viewport.y) * viewport.zoom,
    width: rect.width * viewport.zoom,
    height: rect.height * viewport.zoom,
  };
}

/** The world-space rectangle currently visible. */
export function visibleWorldRect(viewport: ViewportState): Rect {
  return {
    x: viewport.x,
    y: viewport.y,
    width: viewport.width / viewport.zoom,
    height: viewport.height / viewport.zoom,
  };
}

/**
 * Visible rectangle grown by a margin, used for render culling.
 *
 * The margin means an object being dragged just off-screen keeps rendering for
 * one more frame, which avoids a visible pop at the viewport edge.
 */
export function cullRect(viewport: ViewportState, marginPx = 256): Rect {
  const margin = marginPx / viewport.zoom;
  return {
    x: viewport.x - margin,
    y: viewport.y - margin,
    width: viewport.width / viewport.zoom + margin * 2,
    height: viewport.height / viewport.zoom + margin * 2,
  };
}

// ---------------------------------------------------------------------------
// Panning and zooming
// ---------------------------------------------------------------------------

export function pan(viewport: ViewportState, screenDx: number, screenDy: number): ViewportState {
  return {
    ...viewport,
    x: viewport.x - screenDx / viewport.zoom,
    y: viewport.y - screenDy / viewport.zoom,
  };
}

/**
 * Zooms while holding one screen point fixed.
 *
 * This is what makes wheel-zoom feel correct: the world point under the cursor
 * must stay under the cursor, so the offset is recomputed from the invariant
 * `screenToWorld(before, anchor) === screenToWorld(after, anchor)`.
 */
export function zoomAt(viewport: ViewportState, anchor: Point, nextZoom: number): ViewportState {
  const zoom = clampZoom(nextZoom);
  if (zoom === viewport.zoom) return viewport;

  const worldAnchor = screenToWorld(viewport, anchor);
  return {
    ...viewport,
    zoom,
    x: worldAnchor.x - anchor.x / zoom,
    y: worldAnchor.y - anchor.y / zoom,
  };
}

/** Wheel/pinch zoom. `delta` is a signed wheel amount. */
export function zoomByWheel(viewport: ViewportState, anchor: Point, delta: number): ViewportState {
  // Exponential so each notch is a constant *ratio*, which is how zoom is
  // perceived. 0.0015 is tuned to roughly one ZOOM_STEP per wheel notch.
  const factor = Math.exp(-delta * 0.0015);
  return zoomAt(viewport, anchor, viewport.zoom * factor);
}

export function zoomIn(viewport: ViewportState, anchor?: Point): ViewportState {
  const next = ZOOM_STEPS.find((step) => step > viewport.zoom * 1.001) ?? MAX_ZOOM;
  return zoomAt(viewport, anchor ?? viewportCenter(viewport), next);
}

export function zoomOut(viewport: ViewportState, anchor?: Point): ViewportState {
  const reversed = [...ZOOM_STEPS].reverse();
  const next = reversed.find((step) => step < viewport.zoom * 0.999) ?? MIN_ZOOM;
  return zoomAt(viewport, anchor ?? viewportCenter(viewport), next);
}

export function viewportCenter(viewport: ViewportState): Point {
  return { x: viewport.width / 2, y: viewport.height / 2 };
}

export function resetZoom(viewport: ViewportState): ViewportState {
  return zoomAt(viewport, viewportCenter(viewport), 1);
}

/** Centres the viewport on a world point without changing zoom. */
export function centerOn(viewport: ViewportState, world: Point): ViewportState {
  return {
    ...viewport,
    x: world.x - viewport.width / (2 * viewport.zoom),
    y: world.y - viewport.height / (2 * viewport.zoom),
  };
}

/**
 * Fits a world rectangle into the viewport with padding.
 *
 * Used by "zoom to fit", "zoom to selection" and by follow-presenter when a
 * remote viewport has a different aspect ratio to ours.
 */
export function fitRect(
  viewport: ViewportState,
  rect: Rect,
  options: { padding?: number; maxZoom?: number } = {},
): ViewportState {
  const padding = options.padding ?? 64;
  const maxZoom = options.maxZoom ?? 1.5;

  if (viewport.width <= 0 || viewport.height <= 0) return viewport;

  // An empty or degenerate rect has no meaningful fit; centre on it instead.
  if (rect.width <= 0 || rect.height <= 0) {
    return centerOn(viewport, { x: rect.x, y: rect.y });
  }

  const availableWidth = Math.max(1, viewport.width - padding * 2);
  const availableHeight = Math.max(1, viewport.height - padding * 2);

  const zoom = clampZoom(
    Math.min(availableWidth / rect.width, availableHeight / rect.height, maxZoom),
  );

  return {
    ...viewport,
    zoom,
    x: rect.x + rect.width / 2 - viewport.width / (2 * zoom),
    y: rect.y + rect.height / 2 - viewport.height / (2 * zoom),
  };
}

/**
 * Matches this viewport to a remote one (follow presenter, §18).
 *
 * Rather than copying the remote zoom directly — which would crop or letterbox
 * on a different screen size — the remote *visible area* is fitted into ours.
 * Everyone then sees the same content, whatever their window size.
 */
export function matchRemoteViewport(
  viewport: ViewportState,
  remote: { x: number; y: number; zoom: number; width: number; height: number },
): ViewportState {
  if (remote.zoom <= 0 || remote.width <= 0 || remote.height <= 0) return viewport;

  const remoteWorld: Rect = {
    x: remote.x,
    y: remote.y,
    width: remote.width / remote.zoom,
    height: remote.height / remote.zoom,
  };

  return fitRect(viewport, remoteWorld, { padding: 0, maxZoom: MAX_ZOOM });
}

// ---------------------------------------------------------------------------
// Animation
// ---------------------------------------------------------------------------

/**
 * Interpolates between two viewports.
 *
 * Zoom is interpolated geometrically (in log space) so a 1× → 8× transition
 * appears to accelerate evenly rather than crawling then lurching.
 */
export function lerpViewport(from: ViewportState, to: ViewportState, t: number): ViewportState {
  const clamped = clamp(t, 0, 1);
  if (clamped === 0) return { x: from.x, y: from.y, zoom: from.zoom, width: to.width, height: to.height };
  if (clamped === 1) return { ...to };

  const zoom = from.zoom * (to.zoom / from.zoom) ** clamped;

  // Interpolate the world point at the centre of the screen, then place the
  // viewport around it. Lerping x/y (the top-left corner) directly made the
  // view drift sideways mid-zoom, even when zooming about the centre.
  const fromCenterX = from.x + from.width / (2 * from.zoom);
  const fromCenterY = from.y + from.height / (2 * from.zoom);
  const toCenterX = to.x + to.width / (2 * to.zoom);
  const toCenterY = to.y + to.height / (2 * to.zoom);
  const centerX = fromCenterX + (toCenterX - fromCenterX) * clamped;
  const centerY = fromCenterY + (toCenterY - fromCenterY) * clamped;

  return {
    x: centerX - to.width / (2 * zoom),
    y: centerY - to.height / (2 * zoom),
    zoom,
    width: to.width,
    height: to.height,
  };
}

/** Cubic ease-out: fast start, gentle settle. */
export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

export function viewportsEqual(a: ViewportState, b: ViewportState, epsilon = 0.01): boolean {
  return (
    Math.abs(a.x - b.x) < epsilon &&
    Math.abs(a.y - b.y) < epsilon &&
    Math.abs(a.zoom - b.zoom) < epsilon / 100
  );
}

// ---------------------------------------------------------------------------
// Grid & snapping
// ---------------------------------------------------------------------------

/**
 * Grid spacing that stays visually stable across zoom levels.
 *
 * A fixed world-space grid becomes an unreadable moiré when zoomed out and a
 * vast empty field when zoomed in, so the spacing steps through powers of two
 * to keep the on-screen interval within a comfortable band.
 */
export function gridSpacing(zoom: number, baseWorld = 20, targetScreenPx = 24): number {
  let spacing = baseWorld;
  while (spacing * zoom < targetScreenPx) spacing *= 2;
  while (spacing * zoom > targetScreenPx * 4) spacing /= 2;
  return spacing;
}

export function snapValue(value: number, spacing: number): number {
  if (spacing <= 0) return value;
  return Math.round(value / spacing) * spacing;
}

export function snapPoint(point: Point, spacing: number): Point {
  return { x: snapValue(point.x, spacing), y: snapValue(point.y, spacing) };
}

/** Device-pixel-ratio-aware backing-store size for a canvas element. */
export function backingStoreSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): { width: number; height: number; ratio: number } {
  // Capped at 2: beyond that the extra pixels cost real frame time on large
  // canvases without a perceptible quality gain.
  const ratio = clamp(devicePixelRatio || 1, 1, 2);
  return {
    width: Math.max(1, Math.round(cssWidth * ratio)),
    height: Math.max(1, Math.round(cssHeight * ratio)),
    ratio,
  };
}
