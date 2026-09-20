import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  backingStoreSize,
  centerOn,
  createViewport,
  cullRect,
  fitRect,
  gridSpacing,
  lerpViewport,
  matchRemoteViewport,
  pan,
  resetZoom,
  screenToWorld,
  snapPoint,
  visibleWorldRect,
  worldToScreen,
  zoomAt,
  zoomByWheel,
  zoomIn,
  zoomOut,
} from '../src/viewport.js';

const base = () => ({ ...createViewport(1600, 900) });

describe('coordinate conversion', () => {
  it('round-trips world → screen → world', () => {
    const viewport = { ...base(), x: 250, y: -80, zoom: 2.5 };
    const world = { x: 640, y: 480 };

    const screen = worldToScreen(viewport, world);
    const back = screenToWorld(viewport, screen);

    expect(back.x).toBeCloseTo(world.x, 9);
    expect(back.y).toBeCloseTo(world.y, 9);
  });

  it('places the viewport origin at the top-left of the screen', () => {
    const viewport = { ...base(), x: 100, y: 200, zoom: 1 };
    expect(worldToScreen(viewport, { x: 100, y: 200 })).toEqual({ x: 0, y: 0 });
  });

  it('reports the visible world rectangle', () => {
    const viewport = { ...base(), x: 0, y: 0, zoom: 2 };
    expect(visibleWorldRect(viewport)).toEqual({ x: 0, y: 0, width: 800, height: 450 });
  });

  it('pads the cull rectangle beyond the visible area', () => {
    const viewport = base();
    const visible = visibleWorldRect(viewport);
    const cull = cullRect(viewport, 100);

    expect(cull.x).toBeLessThan(visible.x);
    expect(cull.width).toBeGreaterThan(visible.width);
  });
});

describe('panning', () => {
  it('moves the world in the opposite direction to the gesture', () => {
    const viewport = base();
    // Dragging the canvas right reveals content to the left.
    const panned = pan(viewport, 100, 50);
    expect(panned.x).toBe(-100);
    expect(panned.y).toBe(-50);
  });

  it('scales pan distance by zoom', () => {
    const viewport = { ...base(), zoom: 4 };
    const panned = pan(viewport, 100, 0);
    expect(panned.x).toBe(-25);
  });
});

describe('zooming', () => {
  it('keeps the anchor point fixed — the core wheel-zoom invariant', () => {
    const viewport = { ...base(), x: 300, y: 150, zoom: 1 };
    const anchor = { x: 420, y: 260 };

    const worldBefore = screenToWorld(viewport, anchor);
    const zoomed = zoomAt(viewport, anchor, 3.7);
    const worldAfter = screenToWorld(zoomed, anchor);

    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 6);
  });

  it('holds the anchor across many wheel events', () => {
    let viewport = { ...base(), x: 0, y: 0, zoom: 1 };
    const anchor = { x: 800, y: 450 };
    const worldBefore = screenToWorld(viewport, anchor);

    // 20 notches each way stays inside the zoom limits, so the round trip is
    // lossless and the anchor invariant is testable end to end.
    for (let i = 0; i < 20; i += 1) viewport = zoomByWheel(viewport, anchor, -100);
    expect(viewport.zoom).toBeLessThan(MAX_ZOOM);
    for (let i = 0; i < 20; i += 1) viewport = zoomByWheel(viewport, anchor, 100);

    const worldAfter = screenToWorld(viewport, anchor);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 3);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 3);
    expect(viewport.zoom).toBeCloseTo(1, 3);
  });

  it('keeps the anchor fixed even while clamped at the zoom limit', () => {
    let viewport = { ...base(), x: 0, y: 0, zoom: 1 };
    const anchor = { x: 640, y: 360 };

    // Far more notches than the limit allows: zoom saturates, but the world
    // point under the cursor must never drift.
    for (let i = 0; i < 80; i += 1) viewport = zoomByWheel(viewport, anchor, -100);
    expect(viewport.zoom).toBe(MAX_ZOOM);

    const worldAtLimit = screenToWorld(viewport, anchor);
    for (let i = 0; i < 10; i += 1) viewport = zoomByWheel(viewport, anchor, -100);

    expect(screenToWorld(viewport, anchor).x).toBeCloseTo(worldAtLimit.x, 6);
    expect(screenToWorld(viewport, anchor).y).toBeCloseTo(worldAtLimit.y, 6);
  });

  it('clamps to the zoom limits', () => {
    const viewport = base();
    expect(zoomAt(viewport, { x: 0, y: 0 }, 1000).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(viewport, { x: 0, y: 0 }, 0.0001).zoom).toBe(MIN_ZOOM);
  });

  it('steps through discrete zoom levels', () => {
    let viewport = base();
    const start = viewport.zoom;

    viewport = zoomIn(viewport);
    expect(viewport.zoom).toBeGreaterThan(start);

    viewport = zoomOut(viewport);
    expect(viewport.zoom).toBeCloseTo(start, 6);
  });

  it('never stalls at the zoom extremes', () => {
    let viewport = { ...base(), zoom: MAX_ZOOM };
    expect(zoomIn(viewport).zoom).toBe(MAX_ZOOM);

    viewport = { ...base(), zoom: MIN_ZOOM };
    expect(zoomOut(viewport).zoom).toBe(MIN_ZOOM);
  });

  it('resets to 1× about the viewport centre', () => {
    const viewport = { ...base(), zoom: 8, x: 500, y: 500 };
    const reset = resetZoom(viewport);
    expect(reset.zoom).toBe(1);

    const centerWorldBefore = screenToWorld(viewport, { x: 800, y: 450 });
    const centerWorldAfter = screenToWorld(reset, { x: 800, y: 450 });
    expect(centerWorldAfter.x).toBeCloseTo(centerWorldBefore.x, 6);
  });
});

describe('centring and fitting', () => {
  it('centres on a world point', () => {
    const viewport = { ...base(), zoom: 2 };
    const centered = centerOn(viewport, { x: 1000, y: 500 });
    const screenCenter = worldToScreen(centered, { x: 1000, y: 500 });

    expect(screenCenter.x).toBeCloseTo(800, 6);
    expect(screenCenter.y).toBeCloseTo(450, 6);
  });

  it('fits a rectangle with padding and centres it', () => {
    const viewport = base();
    const rect = { x: 0, y: 0, width: 3200, height: 1800 };
    const fitted = fitRect(viewport, rect, { padding: 50 });

    // The rect must be fully visible.
    const visible = visibleWorldRect(fitted);
    expect(visible.x).toBeLessThanOrEqual(rect.x);
    expect(visible.y).toBeLessThanOrEqual(rect.y);
    expect(visible.x + visible.width).toBeGreaterThanOrEqual(rect.x + rect.width);
    expect(visible.y + visible.height).toBeGreaterThanOrEqual(rect.y + rect.height);

    // And centred.
    const center = worldToScreen(fitted, { x: 1600, y: 900 });
    expect(center.x).toBeCloseTo(800, 3);
    expect(center.y).toBeCloseTo(450, 3);
  });

  it('does not zoom past maxZoom when fitting something tiny', () => {
    const fitted = fitRect(base(), { x: 0, y: 0, width: 10, height: 10 }, { maxZoom: 1.5 });
    expect(fitted.zoom).toBe(1.5);
  });

  it('handles a degenerate rectangle by centring on it', () => {
    const fitted = fitRect(base(), { x: 500, y: 500, width: 0, height: 0 });
    expect(Number.isFinite(fitted.x)).toBe(true);
    expect(Number.isFinite(fitted.zoom)).toBe(true);
    expect(fitted.zoom).toBe(1);
  });

  it('is a no-op when the viewport has no size yet', () => {
    const viewport = createViewport(0, 0);
    expect(fitRect(viewport, { x: 0, y: 0, width: 100, height: 100 })).toEqual(viewport);
  });
});

describe('follow presenter', () => {
  it('shows the presenter’s content on a differently-sized screen', () => {
    // Presenter on a wide monitor, follower on a small laptop.
    const follower = createViewport(1280, 800);
    const presenter = { x: 2000, y: 1000, zoom: 1.5, width: 2560, height: 1440 };

    const matched = matchRemoteViewport(follower, presenter);
    const presenterWorld = {
      x: presenter.x,
      y: presenter.y,
      width: presenter.width / presenter.zoom,
      height: presenter.height / presenter.zoom,
    };
    const visible = visibleWorldRect(matched);

    // The presenter's whole visible area must be inside ours.
    expect(visible.x).toBeLessThanOrEqual(presenterWorld.x + 0.001);
    expect(visible.x + visible.width).toBeGreaterThanOrEqual(
      presenterWorld.x + presenterWorld.width - 0.001,
    );

    // Centres must coincide, so the same thing is "in the middle" for both.
    const presenterCenter = {
      x: presenterWorld.x + presenterWorld.width / 2,
      y: presenterWorld.y + presenterWorld.height / 2,
    };
    const screenCenter = worldToScreen(matched, presenterCenter);
    expect(screenCenter.x).toBeCloseTo(follower.width / 2, 2);
    expect(screenCenter.y).toBeCloseTo(follower.height / 2, 2);
  });

  it('ignores a malformed remote viewport', () => {
    const follower = base();
    expect(matchRemoteViewport(follower, { x: 0, y: 0, zoom: 0, width: 100, height: 100 })).toEqual(follower);
  });
});

describe('interpolation', () => {
  it('returns the endpoints at t=0 and t=1', () => {
    const from = { ...base(), x: 0, y: 0, zoom: 1 };
    const to = { ...base(), x: 500, y: 300, zoom: 4 };

    expect(lerpViewport(from, to, 0).x).toBeCloseTo(0, 9);
    expect(lerpViewport(from, to, 1).x).toBeCloseTo(500, 9);
    expect(lerpViewport(from, to, 1).zoom).toBeCloseTo(4, 9);
  });

  it('interpolates zoom geometrically, not linearly', () => {
    const from = { ...base(), zoom: 1 };
    const to = { ...base(), zoom: 16 };

    // Geometric midpoint of 1 and 16 is 4, not 8.5.
    expect(lerpViewport(from, to, 0.5).zoom).toBeCloseTo(4, 6);
  });

  it('clamps t outside [0,1]', () => {
    const from = { ...base(), x: 0 };
    const to = { ...base(), x: 100 };
    expect(lerpViewport(from, to, -1).x).toBe(0);
    expect(lerpViewport(from, to, 2).x).toBe(100);
  });
});

describe('grid and snapping', () => {
  it('keeps on-screen grid spacing within a readable band', () => {
    for (const zoom of [0.02, 0.1, 0.5, 1, 2, 8, 32]) {
      const screenSpacing = gridSpacing(zoom) * zoom;
      expect(screenSpacing, `zoom ${zoom}`).toBeGreaterThanOrEqual(20);
      expect(screenSpacing, `zoom ${zoom}`).toBeLessThanOrEqual(100);
    }
  });

  it('snaps to the nearest grid multiple', () => {
    expect(snapPoint({ x: 23, y: 37 }, 20)).toEqual({ x: 20, y: 40 });
    expect(snapPoint({ x: -23, y: -37 }, 20)).toEqual({ x: -20, y: -40 });
  });

  it('is a no-op when spacing is zero', () => {
    expect(snapPoint({ x: 23.5, y: 37.2 }, 0)).toEqual({ x: 23.5, y: 37.2 });
  });
});

describe('backing store sizing', () => {
  it('scales by device pixel ratio, capped at 2', () => {
    expect(backingStoreSize(800, 600, 1)).toEqual({ width: 800, height: 600, ratio: 1 });
    expect(backingStoreSize(800, 600, 2)).toEqual({ width: 1600, height: 1200, ratio: 2 });
    expect(backingStoreSize(800, 600, 3)).toEqual({ width: 1600, height: 1200, ratio: 2 });
  });

  it('never produces a zero-sized backing store', () => {
    const size = backingStoreSize(0, 0, 1);
    expect(size.width).toBeGreaterThan(0);
    expect(size.height).toBeGreaterThan(0);
  });
});
