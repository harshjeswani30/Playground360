import type { CanvasObject, ObjectAnimation } from '@playground/shared';

/**
 * Entrance animations, applied at render time.
 *
 * Animation is *playback*, not editing: every participant computes the same
 * transform locally from the object's own fields, so nothing is ever written
 * to the CRDT while an animation runs and collaboration stays conflict-free.
 * The controller's render loop marks itself dirty while any animation is in
 * flight (see `animationUntil`), and the renderer applies the transform via
 * `applyEntrance` immediately before each object draws itself.
 *
 * The clock is `document`-independent — callers pass a timestamp — so these
 * helpers stay unit-testable outside a browser.
 */

/** Milliseconds of wall clock that must pass before easing starts, so the very first frame is not a half-drawn object. */
const START_EPSILON_MS = 16;

/**
 * Eases t∈[0,1] with a cubic ease-out — the curve the viewport's own
 * zoom-to-fit animation uses, so object entrances feel native to the canvas.
 */
function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - (1 - clamped) ** 3;
}

/**
 * Eases t∈[0,1] with an overshooting spring — the "pop" preset.
 *
 * A single damped oscillation rather than a physics solver: it must be a pure
 * function of t so two machines at the same timestamp agree on the frame.
 */
function easeOutBack(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamped - 1;
  return 1 + c3 * x ** 3 + c1 * x ** 2;
}

export interface EntranceState {
  /** Multiplier on the object's style opacity (0..1). */
  opacity: number;
  /** Vertical offset in world units; negative is above the resting position. */
  offsetY: number;
  /** Scale about the object's centre (1 == resting). */
  scale: number;
}

/** The state an object rests in: fully present, unscaled, in place. */
export const RESTING_ENTRANCE: EntranceState = { opacity: 1, offsetY: 0, scale: 1 };

/**
 * The earliest timestamp at which the animation's latest play-through ends,
 * given `now`. Infinity when there is no animation.
 *
 * The render loop compares this against `now` to decide whether to keep
 * requesting frames; a looping animation therefore keeps the loop alive
 * deliberately, at the cost of one frame per loop rather than per rAF tick.
 */
export function animationUntil(animation: ObjectAnimation, now: number): number {
  if (!animation || animation.preset === 'none') return Infinity;
  const duration = animation.durationMs > 0 ? animation.durationMs : 600;
  const delay = animation.delayMs > 0 ? animation.delayMs : 0;
  const loop = animation.loopEveryMs && animation.loopEveryMs > 0 ? animation.loopEveryMs : null;

  if (!loop) return now + delay + duration + START_EPSILON_MS;
  return Infinity;
}

/**
 * Applies an object's entrance animation at `now`, returning the transform to
 * draw with. Objects without an animation — or finished ones — return the
 * resting state, so the common path costs one branch.
 *
 * `openedAt` is when this client opened (or re-rendered) the canvas: entrance
 * animations play for whoever is looking, from their own arrival, which is
 * what makes them presentation rather than state.
 */
export function applyEntrance(
  object: CanvasObject,
  now: number,
  openedAt: number,
): EntranceState {
  const animation = (object as { animation?: ObjectAnimation | null }).animation;
  if (!animation || animation.preset === 'none') return RESTING_ENTRANCE;

  const duration = animation.durationMs > 0 ? animation.durationMs : 600;
  const delay = animation.delayMs > 0 ? animation.delayMs : 0;
  const loop = animation.loopEveryMs && animation.loopEveryMs > 0 ? animation.loopEveryMs : null;

  let elapsed = now - openedAt - delay;
  if (elapsed < 0) return { opacity: 0, offsetY: 0, scale: 1 };

  if (loop) {
    elapsed %= loop;
    if (elapsed >= duration) return RESTING_ENTRANCE;
  } else if (elapsed >= duration) {
    return RESTING_ENTRANCE;
  }

  // Never ease from exactly zero: the first frame would be the finish frame
  // for a zero-length segment and the object would blink in a frame late.
  const t = easeOutCubic(Math.min(1, (elapsed + START_EPSILON_MS) / duration));

  switch (animation.preset) {
    case 'fade':
      return { opacity: t, offsetY: 0, scale: 1 };
    case 'rise':
      return { opacity: Math.min(1, t * 1.5), offsetY: (1 - t) * 24, scale: 1 };
    case 'grow':
      return { opacity: Math.min(1, t * 2), offsetY: 0, scale: 0.4 + 0.6 * t };
    case 'pop': {
      const spring = easeOutBack(Math.min(1, (elapsed + START_EPSILON_MS) / duration));
      return { opacity: Math.min(1, elapsed), offsetY: 0, scale: 0.5 + 0.5 * spring };
    }
    default:
      return RESTING_ENTRANCE;
  }
}
