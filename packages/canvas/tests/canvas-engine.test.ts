import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, type CanvasObject } from '@playground/shared';
import { SpatialIndex, buildIndex } from '../src/spatial-index.js';
import {
  distanceToSegment,
  handleCursor,
  hitTest,
  hitTestAll,
  hitTestHandles,
  hitTestObject,
  pointInEllipse,
  pointInPolygon,
  pointOnRectBorder,
  rotatedBounds,
  selectionHandles,
  toLocalSpace,
} from '../src/hit-test.js';
import { simplifyStroke, StrokeBuilder, rectFromDrag, constrainAngle, toolForShortcut, TOOLS } from '../src/tools.js';

function makeObject(overrides: Partial<CanvasObject> = {}): CanvasObject {
  return {
    id: 'obj_1',
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    z: 'V',
    style: { ...DEFAULT_STYLE },
    createdBy: 'usr_1',
    createdAt: 0,
    updatedBy: 'usr_1',
    updatedAt: 0,
    ...overrides,
  } as CanvasObject;
}

describe('spatial index', () => {
  it('finds objects intersecting a query area', () => {
    const index = new SpatialIndex(100);
    index.insert('a', { x: 0, y: 0, width: 50, height: 50 });
    index.insert('b', { x: 500, y: 500, width: 50, height: 50 });

    expect(index.query({ x: 0, y: 0, width: 100, height: 100 })).toEqual(['a']);
    expect(index.query({ x: 490, y: 490, width: 100, height: 100 })).toEqual(['b']);
    expect(index.query({ x: 2000, y: 2000, width: 10, height: 10 })).toEqual([]);
  });

  it('finds an object spanning several cells', () => {
    const index = new SpatialIndex(100);
    index.insert('wide', { x: 0, y: 0, width: 450, height: 20 });

    expect(index.query({ x: 400, y: 0, width: 10, height: 10 })).toEqual(['wide']);
    expect(index.query({ x: 200, y: 0, width: 10, height: 10 })).toEqual(['wide']);
  });

  it('removes objects cleanly', () => {
    const index = new SpatialIndex(100);
    index.insert('a', { x: 0, y: 0, width: 50, height: 50 });
    index.remove('a');

    expect(index.query({ x: 0, y: 0, width: 100, height: 100 })).toEqual([]);
    expect(index.size).toBe(0);
    expect(index.stats().cells).toBe(0);
  });

  it('updates in place when an object stays in the same cells', () => {
    const index = new SpatialIndex(1000);
    index.insert('a', { x: 10, y: 10, width: 20, height: 20 });

    index.update('a', { x: 15, y: 15, width: 20, height: 20 });

    expect(index.bounds('a')).toEqual({ x: 15, y: 15, width: 20, height: 20 });
    expect(index.query({ x: 15, y: 15, width: 5, height: 5 })).toEqual(['a']);
  });

  it('re-indexes when an object crosses a cell boundary', () => {
    const index = new SpatialIndex(100);
    index.insert('a', { x: 10, y: 10, width: 20, height: 20 });

    index.update('a', { x: 810, y: 810, width: 20, height: 20 });

    expect(index.query({ x: 0, y: 0, width: 100, height: 100 })).toEqual([]);
    expect(index.query({ x: 800, y: 800, width: 100, height: 100 })).toEqual(['a']);
  });

  it('handles a huge object without exploding the cell count', () => {
    const index = new SpatialIndex(100);
    // 100,000 × 100,000 would be 1,000,000 cells if inserted naively.
    index.insert('huge', { x: -50_000, y: -50_000, width: 100_000, height: 100_000 });

    const stats = index.stats();
    expect(stats.oversized).toBe(1);
    expect(stats.cells).toBe(0);
    // But it must still be found.
    expect(index.query({ x: 0, y: 0, width: 10, height: 10 })).toEqual(['huge']);
    expect(index.query({ x: 900_000, y: 0, width: 10, height: 10 })).toEqual([]);
  });

  it('queries only fully-contained objects for marquee selection', () => {
    const index = new SpatialIndex(100);
    index.insert('inside', { x: 20, y: 20, width: 30, height: 30 });
    index.insert('straddling', { x: 90, y: 20, width: 60, height: 30 });

    const area = { x: 0, y: 0, width: 120, height: 120 };
    expect(index.query(area).sort()).toEqual(['inside', 'straddling']);
    expect(index.queryContained(area)).toEqual(['inside']);
  });

  it('stays fast with thousands of objects', () => {
    const objects: CanvasObject[] = Array.from({ length: 5000 }, (_, i) =>
      makeObject({
        id: `obj_${i}`,
        x: (i % 100) * 300,
        y: Math.floor(i / 100) * 300,
        width: 120,
        height: 90,
      }),
    );

    const index = buildIndex(objects);
    expect(index.size).toBe(5000);

    const start = performance.now();
    for (let i = 0; i < 500; i += 1) {
      index.query({ x: (i % 100) * 300, y: 0, width: 1600, height: 900 });
    }
    const elapsed = performance.now() - start;

    // 500 viewport queries over 5,000 objects. A linear scan would be 2.5M
    // bounding-box tests; the index must be far below that.
    expect(elapsed).toBeLessThan(400);
  });

  it('skips deleted objects when building', () => {
    const index = buildIndex([makeObject({ id: 'live' }), makeObject({ id: 'gone', deleted: true })]);
    expect(index.size).toBe(1);
  });
});

describe('geometry primitives', () => {
  it('computes distance to a segment, clamping to the endpoints', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 100, y: 0 };

    expect(distanceToSegment({ x: 50, y: 10 }, a, b)).toBeCloseTo(10, 9);
    expect(distanceToSegment({ x: -10, y: 0 }, a, b)).toBeCloseTo(10, 9);
    expect(distanceToSegment({ x: 110, y: 0 }, a, b)).toBeCloseTo(10, 9);
  });

  it('handles a zero-length segment', () => {
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(5, 9);
  });

  it('tests points inside an ellipse', () => {
    const rect = { x: 0, y: 0, width: 100, height: 50 };
    expect(pointInEllipse({ x: 50, y: 25 }, rect)).toBe(true);
    expect(pointInEllipse({ x: 5, y: 5 }, rect)).toBe(false);
    expect(pointInEllipse({ x: 99, y: 25 }, rect)).toBe(true);
  });

  it('tests points inside a polygon', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(pointInPolygon({ x: 50, y: 50 }, square)).toBe(true);
    expect(pointInPolygon({ x: 150, y: 50 }, square)).toBe(false);
  });

  it('detects the border of a rectangle', () => {
    const rect = { x: 0, y: 0, width: 100, height: 100 };
    expect(pointOnRectBorder({ x: 0, y: 50 }, rect, 3)).toBe(true);
    expect(pointOnRectBorder({ x: 50, y: 50 }, rect, 3)).toBe(false);
  });
});

describe('rotation', () => {
  it('maps a point into an object’s local frame', () => {
    const object = makeObject({ rotation: Math.PI / 2 });
    // After a 90° rotation, the world point right of centre was above centre.
    const local = toLocalSpace(object, { x: 100, y: 50 });
    expect(local.x).toBeCloseTo(50, 6);
    expect(local.y).toBeCloseTo(0, 6);
  });

  it('computes the axis-aligned bounds of a rotated object', () => {
    const object = makeObject({ rotation: Math.PI / 4 });
    const bounds = rotatedBounds(object);

    // A 100×100 square rotated 45° has a bounding box of 100√2 ≈ 141.4.
    expect(bounds.width).toBeCloseTo(141.42, 1);
    expect(bounds.height).toBeCloseTo(141.42, 1);
    expect(bounds.x).toBeCloseTo(50 - 141.42 / 2, 1);
  });

  it('returns the plain box when unrotated', () => {
    expect(rotatedBounds(makeObject())).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});

describe('object hit-testing', () => {
  it('hits a filled rectangle anywhere inside', () => {
    const object = makeObject({ style: { ...DEFAULT_STYLE, fill: '#ff0000', fillStyle: 'solid' } });
    expect(hitTestObject(object, { x: 50, y: 50 }, 1)).toBe(true);
  });

  it('hits an unfilled rectangle only on its border', () => {
    const object = makeObject();
    expect(hitTestObject(object, { x: 50, y: 50 }, 1)).toBe(false);
    expect(hitTestObject(object, { x: 0, y: 50 }, 1)).toBe(true);
  });

  it('does not hit the hole in an unfilled circle', () => {
    const object = makeObject({ type: 'ellipse' });
    expect(hitTestObject(object, { x: 50, y: 50 }, 1)).toBe(false);
    expect(hitTestObject(object, { x: 50, y: 1 }, 1)).toBe(true);
  });

  it('hits a thin arrow along its line but not in the empty corner', () => {
    const object = makeObject({
      type: 'arrow',
      width: 100,
      height: 100,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
    } as Partial<CanvasObject>);

    expect(hitTestObject(object, { x: 50, y: 50 }, 1)).toBe(true);
    // Top-right corner is inside the bounding box but far from the line.
    expect(hitTestObject(object, { x: 95, y: 5 }, 1)).toBe(false);
  });

  it('hits a freehand stroke near the path only', () => {
    const object = makeObject({
      type: 'pen',
      points: [
        { x: 0, y: 0, p: 0.5 },
        { x: 100, y: 0, p: 0.5 },
        { x: 100, y: 100, p: 0.5 },
      ],
    } as Partial<CanvasObject>);

    expect(hitTestObject(object, { x: 50, y: 2 }, 1)).toBe(true);
    expect(hitTestObject(object, { x: 20, y: 80 }, 1)).toBe(false);
  });

  it('treats a frame as a container: border and title only', () => {
    const object = makeObject({ type: 'frame', width: 800, height: 600, name: 'Frame 12' } as Partial<CanvasObject>);

    expect(hitTestObject(object, { x: 400, y: 300 }, 1)).toBe(false);
    expect(hitTestObject(object, { x: 0, y: 300 }, 1)).toBe(true);
    // Title bar sits just above the frame.
    expect(hitTestObject(object, { x: 100, y: -10 }, 1)).toBe(true);
  });

  it('never hits a deleted or hidden object', () => {
    expect(hitTestObject(makeObject({ deleted: true, style: { ...DEFAULT_STYLE, fill: '#f00', fillStyle: 'solid' } }), { x: 50, y: 50 }, 1)).toBe(false);
    expect(hitTestObject(makeObject({ hidden: true, style: { ...DEFAULT_STYLE, fill: '#f00', fillStyle: 'solid' } }), { x: 50, y: 50 }, 1)).toBe(false);
  });

  it('grows the hit area as zoom decreases', () => {
    const object = makeObject({ type: 'line', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] } as Partial<CanvasObject>);

    // 4 world units away: missed when zoomed in, hit when zoomed out.
    expect(hitTestObject(object, { x: 50, y: 4 }, 8)).toBe(false);
    expect(hitTestObject(object, { x: 50, y: 4 }, 0.5)).toBe(true);
  });

  it('respects rotation', () => {
    const object = makeObject({
      type: 'rectangle',
      width: 200,
      height: 20,
      rotation: Math.PI / 2,
      style: { ...DEFAULT_STYLE, fill: '#f00', fillStyle: 'solid' },
    });

    // Rotated 90°, the long axis is now vertical through the centre.
    expect(hitTestObject(object, { x: 100, y: 100 }, 1)).toBe(true);
    expect(hitTestObject(object, { x: 190, y: 10 }, 1)).toBe(false);
  });
});

describe('hit-test ordering', () => {
  const lower = makeObject({ id: 'lower', z: 'A', style: { ...DEFAULT_STYLE, fill: '#f00', fillStyle: 'solid' } });
  const upper = makeObject({ id: 'upper', z: 'B', style: { ...DEFAULT_STYLE, fill: '#0f0', fillStyle: 'solid' } });

  it('returns the front-most object', () => {
    expect(hitTest([lower, upper], { x: 50, y: 50 }, 1)?.id).toBe('upper');
  });

  it('skips locked objects by default', () => {
    const lockedUpper = { ...upper, locked: true };
    expect(hitTest([lower, lockedUpper], { x: 50, y: 50 }, 1)?.id).toBe('lower');
    expect(hitTest([lower, lockedUpper], { x: 50, y: 50 }, 1, { includeLocked: true })?.id).toBe('upper');
  });

  it('lists every hit front-most first', () => {
    expect(hitTestAll([lower, upper], { x: 50, y: 50 }, 1).map((o) => o.id)).toEqual(['upper', 'lower']);
  });

  it('returns null when nothing is hit', () => {
    expect(hitTest([lower, upper], { x: 900, y: 900 }, 1)).toBeNull();
  });
});

describe('selection handles', () => {
  const bounds = { x: 0, y: 0, width: 200, height: 100 };

  it('produces eight resize handles plus a rotate handle', () => {
    const handles = selectionHandles(bounds, 0, 1);
    expect(handles).toHaveLength(9);
    expect(handles.map((h) => h.position)).toContain('rotate');
    expect(handles.find((h) => h.position === 'se')!.point).toEqual({ x: 200, y: 100 });
  });

  it('rotates handle positions with the object', () => {
    const handles = selectionHandles(bounds, Math.PI / 2, 1);
    const se = handles.find((h) => h.position === 'se')!;
    // Centre is (100, 50); the SE corner (200, 100) rotates a quarter turn to
    // (50, 150).
    expect(se.point.x).toBeCloseTo(50, 6);
    expect(se.point.y).toBeCloseTo(150, 6);
  });

  it('keeps the rotate handle at a constant screen distance', () => {
    const atOneX = selectionHandles(bounds, 0, 1).find((h) => h.position === 'rotate')!;
    const atFourX = selectionHandles(bounds, 0, 4).find((h) => h.position === 'rotate')!;

    // In world units the offset shrinks as zoom grows, keeping screen distance fixed.
    expect(Math.abs(atOneX.point.y)).toBeGreaterThan(Math.abs(atFourX.point.y));
  });

  it('hit-tests handles with a zoom-aware radius', () => {
    const handles = selectionHandles(bounds, 0, 1);
    expect(hitTestHandles(handles, { x: 200, y: 100 }, 1)).toBe('se');
    expect(hitTestHandles(handles, { x: 100, y: 50 }, 1)).toBeNull();
  });

  it('maps handles to sensible cursors, accounting for rotation', () => {
    expect(handleCursor('n')).toBe('ns-resize');
    expect(handleCursor('e')).toBe('ew-resize');
    expect(handleCursor('rotate')).toBe('grab');
    // Rotating the object 90° turns the north handle into an east-west drag.
    expect(handleCursor('n', Math.PI / 2)).toBe('ew-resize');
  });
});

describe('stroke building', () => {
  it('rejects samples closer than the minimum distance', () => {
    const builder = new StrokeBuilder(5);
    expect(builder.add({ x: 0, y: 0 })).toBe(true);
    expect(builder.add({ x: 1, y: 0 })).toBe(false);
    expect(builder.add({ x: 10, y: 0 })).toBe(true);
    expect(builder.length).toBe(2);
  });

  it('smooths jitter', () => {
    const builder = new StrokeBuilder(0, 0.8);
    builder.add({ x: 0, y: 0 });
    builder.add({ x: 100, y: 0 });

    // Heavy smoothing means the second point lags well behind the raw input.
    expect(builder.current()[1]!.x).toBeLessThan(100);
    expect(builder.current()[1]!.x).toBeGreaterThan(0);
  });

  it('turns a single tap into a drawable dot', () => {
    const builder = new StrokeBuilder();
    builder.add({ x: 10, y: 10 });

    const result = builder.finish()!;
    expect(result.points).toHaveLength(2);
    expect(result.bounds.width).toBeGreaterThan(0);
  });

  it('returns null for an empty stroke', () => {
    expect(new StrokeBuilder().finish()).toBeNull();
  });

  it('produces bounds that enclose every point', () => {
    const builder = new StrokeBuilder(0, 0);
    builder.add({ x: -50, y: 20 });
    builder.add({ x: 130, y: -10 });
    builder.add({ x: 40, y: 90 });

    const { bounds } = builder.finish()!;
    expect(bounds.x).toBeLessThanOrEqual(-50);
    expect(bounds.y).toBeLessThanOrEqual(-10);
    expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(130);
    expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(90);
  });
});

describe('stroke simplification', () => {
  it('reduces a dense straight line to its endpoints', () => {
    const points = Array.from({ length: 200 }, (_, i) => ({ x: i, y: 0, p: 0.5 }));
    expect(simplifyStroke(points, 1).length).toBeLessThanOrEqual(3);
  });

  it('keeps corners', () => {
    const points = [
      ...Array.from({ length: 50 }, (_, i) => ({ x: i * 2, y: 0, p: 0.5 })),
      ...Array.from({ length: 50 }, (_, i) => ({ x: 100, y: i * 2, p: 0.5 })),
    ];
    const simplified = simplifyStroke(points, 1);

    expect(simplified.length).toBeGreaterThanOrEqual(3);
    expect(simplified.length).toBeLessThan(points.length / 4);
    // The corner point must survive.
    expect(simplified.some((p) => p.x === 100 && p.y <= 2)).toBe(true);
  });

  it('preserves the first and last point', () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ x: i, y: Math.sin(i) * 10, p: 0.5 }));
    const simplified = simplifyStroke(points, 2);

    expect(simplified[0]).toEqual(points[0]);
    expect(simplified[simplified.length - 1]).toEqual(points[points.length - 1]);
  });

  it('handles very long strokes without stack overflow', () => {
    const points = Array.from({ length: 20_000 }, (_, i) => ({
      x: i * 0.5,
      y: Math.sin(i / 20) * 40,
      p: 0.5,
    }));
    expect(() => simplifyStroke(points, 1)).not.toThrow();
    expect(simplifyStroke(points, 1).length).toBeLessThan(points.length);
  });

  it('returns short inputs unchanged', () => {
    const points = [{ x: 0, y: 0, p: 0.5 }, { x: 1, y: 1, p: 0.5 }];
    expect(simplifyStroke(points, 1)).toEqual(points);
  });
});

describe('shape drag helpers', () => {
  it('normalises a drag in any direction', () => {
    expect(rectFromDrag({ x: 100, y: 100 }, { x: 200, y: 150 })).toEqual({ x: 100, y: 100, width: 100, height: 50 });
    expect(rectFromDrag({ x: 200, y: 150 }, { x: 100, y: 100 })).toEqual({ x: 100, y: 100, width: 100, height: 50 });
  });

  it('constrains to a square with Shift', () => {
    const rect = rectFromDrag({ x: 0, y: 0 }, { x: 100, y: 40 }, { constrain: true });
    expect(rect.width).toBe(rect.height);
    expect(rect.width).toBe(100);
  });

  it('grows from the centre with Alt', () => {
    const rect = rectFromDrag({ x: 100, y: 100 }, { x: 150, y: 130 }, { fromCenter: true });
    expect(rect).toEqual({ x: 50, y: 70, width: 100, height: 60 });
  });

  it('snaps a line to 15° increments', () => {
    const snapped = constrainAngle({ x: 0, y: 0 }, { x: 100, y: 10 });
    // ~5.7° snaps to 0°.
    expect(snapped.y).toBeCloseTo(0, 6);
    expect(snapped.x).toBeCloseTo(Math.hypot(100, 10), 6);
  });

  it('preserves length when constraining an angle', () => {
    const origin = { x: 0, y: 0 };
    const target = { x: 70, y: 71 };
    const snapped = constrainAngle(origin, target);
    expect(Math.hypot(snapped.x, snapped.y)).toBeCloseTo(Math.hypot(70, 71), 6);
  });
});

describe('tool shortcuts', () => {
  it('resolves single-key shortcuts', () => {
    expect(toolForShortcut('v', false)).toBe('select');
    expect(toolForShortcut('p', false)).toBe('pen');
    expect(toolForShortcut('r', false)).toBe('rectangle');
  });

  it('distinguishes shifted shortcuts', () => {
    expect(toolForShortcut('r', true)).toBe('rounded-rectangle');
    expect(toolForShortcut('c', true)).toBe('code');
    expect(toolForShortcut('c', false)).toBe('connector');
  });

  it('returns null for an unbound key', () => {
    expect(toolForShortcut('q', false)).toBeNull();
  });

  it('has no duplicate shortcuts', () => {
    const seen = new Map<string, string>();
    for (const [id, tool] of Object.entries(TOOLS)) {
      const existing = seen.get(tool.shortcut);
      expect(existing, `"${tool.shortcut}" is bound to both ${existing} and ${id}`).toBeUndefined();
      seen.set(tool.shortcut, id);
    }
  });
});
