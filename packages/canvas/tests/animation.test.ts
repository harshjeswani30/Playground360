import { describe, expect, it } from 'vitest';
import { applyEntrance, animationUntil } from '../src/animation.js';
import type { CanvasObject, ObjectAnimation } from '@playground/shared';

/** A minimal object stub: only the fields applyEntrance reads. */
function stub(animation: unknown): CanvasObject {
  return { id: 'obj_1', animation } as unknown as CanvasObject;
}

describe('entrance animations', () => {
  const openedAt = 10_000;

  it('rests immediately when there is no animation', () => {
    const object = stub(undefined);
    expect(applyEntrance(object, openedAt + 5_000, openedAt)).toEqual({
      opacity: 1,
      offsetY: 0,
      scale: 1,
    });
  });

  it('rests when the preset is none', () => {
    const object = stub({ preset: 'none', durationMs: 600, delayMs: 0 });
    expect(applyEntrance(object, openedAt + 5_000, openedAt).scale).toBe(1);
    expect(applyEntrance(object, openedAt + 5_000, openedAt).opacity).toBe(1);
  });

  it('holds invisible before the delay elapses', () => {
    const object = stub({ preset: 'fade', durationMs: 600, delayMs: 1_000 });
    expect(applyEntrance(object, openedAt + 500, openedAt).opacity).toBe(0);
  });

  it('completes fade to full opacity and stays there', () => {
    const object = stub({ preset: 'fade', durationMs: 600, delayMs: 0 });
    expect(applyEntrance(object, openedAt + 300, openedAt).opacity).toBeGreaterThan(0);
    expect(applyEntrance(object, openedAt + 300, openedAt).opacity).toBeLessThan(1);
    expect(applyEntrance(object, openedAt + 700, openedAt).opacity).toBe(1);
  });

  it('rise starts below the resting position and settles', () => {
    const object = stub({ preset: 'rise', durationMs: 600, delayMs: 0 });
    expect(applyEntrance(object, openedAt + 100, openedAt).offsetY).toBeGreaterThan(0);
    expect(applyEntrance(object, openedAt + 700, openedAt).offsetY).toBe(0);
  });

  it('grow scales up from a fraction and settles at 1', () => {
    const object = stub({ preset: 'grow', durationMs: 600, delayMs: 0 });
    const mid = applyEntrance(object, openedAt + 300, openedAt);
    expect(mid.scale).toBeGreaterThan(0.4);
    expect(mid.scale).toBeLessThan(1);
    expect(applyEntrance(object, openedAt + 700, openedAt).scale).toBe(1);
  });

  it('pop overshoots its final scale', () => {
    const object = stub({ preset: 'pop', durationMs: 600, delayMs: 0 });
    const late = applyEntrance(object, openedAt + 480, openedAt);
    expect(late.scale).toBeGreaterThan(1);
  });

  it('loops restart the animation every loopEveryMs', () => {
    const animation: ObjectAnimation = { preset: 'fade', durationMs: 400, delayMs: 0, loopEveryMs: 1_000 };
    const object = stub(animation);
    // Within the first window: mid-fade.
    expect(applyEntrance(object, openedAt + 200, openedAt).opacity).toBeLessThan(1);
    // Inside the gap between plays: resting.
    expect(applyEntrance(object, openedAt + 700, openedAt).opacity).toBe(1);
    // Second loop start: animating again.
    expect(applyEntrance(object, openedAt + 1_200, openedAt).opacity).toBeLessThan(1);
  });

  it('falls back to sane defaults for malformed durations', () => {
    const object = stub({ preset: 'fade', durationMs: 0, delayMs: -5 });
    expect(applyEntrance(object, openedAt + 5_000, openedAt).opacity).toBe(1);
  });

  it('animationUntil reports Infinity for looping animations and a bounded time otherwise', () => {
    expect(
      animationUntil({ preset: 'fade', durationMs: 400, delayMs: 0, loopEveryMs: 1_000 }, openedAt),
    ).toBe(Infinity);
    const until = animationUntil({ preset: 'fade', durationMs: 400, delayMs: 0 }, openedAt);
    expect(until).toBeGreaterThan(openedAt);
    expect(until).toBeLessThan(openedAt + 1_000);
    expect(animationUntil({ preset: 'none', durationMs: 400, delayMs: 0 }, openedAt)).toBe(Infinity);
  });
});
