/**
 * Fractional indexing for conflict-free ordering.
 *
 * Canvas z-order, slide order and code-file order all need "insert between two
 * neighbours" to be a *single-key write*. With integer indices, inserting in the
 * middle renumbers every sibling — under a CRDT that turns one user's reorder
 * into a write conflict against every other object.
 *
 * A fractional index is a short string ordered by plain lexicographic
 * comparison, so `between(a, b)` always produces a key that sorts strictly
 * between `a` and `b` without touching anything else.
 *
 * Implementation follows the well-known "jitter-free" scheme used by Figma and
 * Notion: a base-62 digit string with an integer prefix for unbounded growth.
 * A small random suffix is appended so two clients inserting at the same
 * position concurrently produce different — but still correctly ordered — keys.
 */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length; // 62
const SMALLEST = DIGITS[0]!; // '0'
const LARGEST = DIGITS[BASE - 1]!; // 'z'
const JITTER_LENGTH = 4;

function digitValue(char: string): number {
  const index = DIGITS.indexOf(char);
  if (index < 0) throw new Error(`Invalid fractional index digit: ${char}`);
  return index;
}

function randomJitter(length = JITTER_LENGTH): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) out += DIGITS[bytes[i]! % BASE];
  return out;
}

/** Midpoint of the whole space — the first key in an empty collection. */
export const INITIAL_INDEX = 'V' as const;

/**
 * Returns a key strictly between `lower` and `upper`.
 * Pass `null` for an open end (prepend / append).
 */
export function between(lower: string | null, upper: string | null): string {
  if (lower !== null && upper !== null && lower >= upper) {
    throw new Error(`Fractional index bounds out of order: "${lower}" >= "${upper}"`);
  }

  if (lower === null && upper === null) return INITIAL_INDEX + randomJitter();
  if (lower === null) return before(upper!);
  if (upper === null) return after(lower);

  return midpoint(lower, upper) + randomJitter();
}

/** A key that sorts before `upper`. */
function before(upper: string): string {
  // Find the first digit we can decrement.
  for (let i = 0; i < upper.length; i += 1) {
    const value = digitValue(upper[i]!);
    if (value > 0) {
      // Halve the leading digit to leave room for future prepends.
      const head = upper.slice(0, i);
      return head + DIGITS[Math.floor(value / 2)] + (value === 1 ? randomJitter() : '');
    }
  }
  // Every digit is '0' — extend the string instead.
  return upper + DIGITS[Math.floor(BASE / 2)] + randomJitter();
}

/** A key that sorts after `lower`. */
function after(lower: string): string {
  for (let i = 0; i < lower.length; i += 1) {
    const value = digitValue(lower[i]!);
    if (value < BASE - 1) {
      const head = lower.slice(0, i);
      const next = value + Math.max(1, Math.floor((BASE - 1 - value) / 2));
      return head + DIGITS[next] + randomJitter();
    }
  }
  // Every digit is 'z' — append to grow the space.
  return lower + DIGITS[Math.floor(BASE / 2)] + randomJitter();
}

/** Lexicographic midpoint of two keys, without jitter. */
function midpoint(lower: string, upper: string): string {
  let prefixLength = 0;
  const maxShared = Math.min(lower.length, upper.length);
  while (prefixLength < maxShared && lower[prefixLength] === upper[prefixLength]) {
    prefixLength += 1;
  }

  const prefix = lower.slice(0, prefixLength);
  const lowerRest = lower.slice(prefixLength);
  const upperRest = upper.slice(prefixLength);

  const lowerDigit = lowerRest.length > 0 ? digitValue(lowerRest[0]!) : -1;
  const upperDigit = upperRest.length > 0 ? digitValue(upperRest[0]!) : BASE;

  if (upperDigit - lowerDigit > 1) {
    const mid = Math.floor((lowerDigit + upperDigit) / 2);
    return prefix + DIGITS[mid];
  }

  // Digits are adjacent: keep the lower digit and recurse one place deeper.
  if (lowerRest.length > 1) {
    return prefix + lowerRest[0] + midpoint(lowerRest.slice(1), LARGEST.repeat(4));
  }

  // Lower has no more digits — descend into the gap above it.
  return prefix + (lowerDigit >= 0 ? DIGITS[lowerDigit] : SMALLEST) + DIGITS[Math.floor(BASE / 2)];
}

/** Key that sorts after every key in `existing`. */
export function last(existing: readonly string[]): string {
  if (existing.length === 0) return INITIAL_INDEX + randomJitter();
  let max = existing[0]!;
  for (const key of existing) if (key > max) max = key;
  return between(max, null);
}

/** Key that sorts before every key in `existing`. */
export function first(existing: readonly string[]): string {
  if (existing.length === 0) return INITIAL_INDEX + randomJitter();
  let min = existing[0]!;
  for (const key of existing) if (key < min) min = key;
  return between(null, min);
}

/**
 * Generates `count` keys spread evenly between two bounds. Used when pasting
 * or importing a batch so the whole batch is one ordered insert.
 */
export function betweenMany(lower: string | null, upper: string | null, count: number): string[] {
  if (count <= 0) return [];
  const keys: string[] = [];
  let cursor = lower;
  for (let i = 0; i < count; i += 1) {
    const key = between(cursor, upper);
    keys.push(key);
    cursor = key;
  }
  return keys;
}

/** Comparator for sorting records that carry a fractional index. */
export function compareIndex(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function sortByIndex<T extends { z: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => compareIndex(a.z, b.z));
}
