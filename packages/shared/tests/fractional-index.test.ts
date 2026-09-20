import { describe, expect, it } from 'vitest';
import {
  between,
  betweenMany,
  compareIndex,
  first,
  last,
  sortByIndex,
  INITIAL_INDEX,
} from '../src/canvas/fractional-index.js';

describe('fractional indexing', () => {
  it('produces a key between two bounds', () => {
    const a = 'V';
    const b = 'W';
    const mid = between(a, b);
    expect(mid > a).toBe(true);
    expect(mid < b).toBe(true);
  });

  it('appends after an open upper bound', () => {
    const key = between('V', null);
    expect(key > 'V').toBe(true);
  });

  it('prepends before an open lower bound', () => {
    const key = between(null, 'V');
    expect(key < 'V').toBe(true);
  });

  it('returns a usable key for an empty collection', () => {
    const key = between(null, null);
    expect(key.startsWith(INITIAL_INDEX)).toBe(true);
  });

  it('rejects inverted bounds', () => {
    expect(() => between('W', 'V')).toThrow();
    expect(() => between('V', 'V')).toThrow();
  });

  it('survives repeated insertion at the same position', () => {
    let lower = 'A';
    const upper = 'B';
    const generated: string[] = [];
    for (let i = 0; i < 200; i += 1) {
      const key = between(lower, upper);
      expect(key > lower, `iteration ${i}: ${key} !> ${lower}`).toBe(true);
      expect(key < upper, `iteration ${i}: ${key} !< ${upper}`).toBe(true);
      generated.push(key);
      lower = key;
    }
    // Every generated key must be distinct and ascending.
    expect(new Set(generated).size).toBe(generated.length);
    const sorted = [...generated].sort();
    expect(sorted).toEqual(generated);
  });

  it('survives repeated prepending', () => {
    let upper = 'V';
    for (let i = 0; i < 200; i += 1) {
      const key = between(null, upper);
      expect(key < upper, `iteration ${i}: ${key} !< ${upper}`).toBe(true);
      upper = key;
    }
  });

  it('survives repeated appending', () => {
    let lower = 'V';
    for (let i = 0; i < 200; i += 1) {
      const key = between(lower, null);
      expect(key > lower, `iteration ${i}: ${key} !> ${lower}`).toBe(true);
      lower = key;
    }
  });

  it('keeps keys reasonably short under heavy midpoint pressure', () => {
    let lower = 'A';
    const upper = 'B';
    for (let i = 0; i < 300; i += 1) lower = between(lower, upper);
    // Without jitter-free midpoints this grows unboundedly; guard the regression.
    expect(lower.length).toBeLessThan(80);
  });

  it('generates an ordered batch with betweenMany', () => {
    const keys = betweenMany('A', 'B', 10);
    expect(keys).toHaveLength(10);
    for (let i = 1; i < keys.length; i += 1) {
      expect(keys[i]! > keys[i - 1]!).toBe(true);
    }
    expect(keys[0]! > 'A').toBe(true);
    expect(keys[keys.length - 1]! < 'B').toBe(true);
  });

  it('betweenMany with count 0 returns nothing', () => {
    expect(betweenMany('A', 'B', 0)).toEqual([]);
  });

  it('last() sorts after every existing key', () => {
    const existing = ['A', 'M', 'Z'];
    const key = last(existing);
    for (const item of existing) expect(key > item).toBe(true);
  });

  it('first() sorts before every existing key', () => {
    const existing = ['A', 'M', 'Z'];
    const key = first(existing);
    for (const item of existing) expect(key < item).toBe(true);
  });

  it('handles empty collections in first/last', () => {
    expect(first([]).length).toBeGreaterThan(0);
    expect(last([]).length).toBeGreaterThan(0);
  });

  it('sortByIndex orders objects by their z key', () => {
    const items = [{ z: 'Z' }, { z: 'A' }, { z: 'M' }];
    expect(sortByIndex(items).map((item) => item.z)).toEqual(['A', 'M', 'Z']);
  });

  it('compareIndex behaves like a standard comparator', () => {
    expect(compareIndex('A', 'B')).toBe(-1);
    expect(compareIndex('B', 'A')).toBe(1);
    expect(compareIndex('A', 'A')).toBe(0);
  });

  it('two concurrent inserts at the same slot both stay in range and differ', () => {
    // Simulates two offline clients inserting between the same neighbours.
    const clientA = between('A', 'B');
    const clientB = between('A', 'B');
    expect(clientA).not.toBe(clientB);
    for (const key of [clientA, clientB]) {
      expect(key > 'A').toBe(true);
      expect(key < 'B').toBe(true);
    }
  });
});
