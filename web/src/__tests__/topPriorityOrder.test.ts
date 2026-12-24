import { describe, expect, it } from 'vitest';
import { applyOrder, mergeOrder, moveKey } from '../lib/topPriorityOrder';

const items = (...keys: string[]) => keys.map((key) => ({ key }));
const keys = (list: { key: string }[]) => list.map((i) => i.key);

describe('Top Priority order', () => {
  it('keeps the default order until something is moved', () => {
    expect(keys(applyOrder(items('a', 'b', 'c'), []))).toEqual(['a', 'b', 'c']);
  });
  it('puts saved items first and new ones after them', () => {
    expect(keys(applyOrder(items('new', 'a', 'b'), ['b', 'a']))).toEqual(['b', 'a', 'new']);
  });
  it('moves a key and clamps the target', () => {
    expect(moveKey(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(moveKey(['a', 'b', 'c'], 'a', 9)).toEqual(['b', 'c', 'a']);
    expect(moveKey(['a', 'b', 'c'], 'c', -1)).toEqual(['c', 'a', 'b']);
  });
  it('keeps the slot of an item that is hidden right now', () => {
    expect(mergeOrder(['a', 'hidden', 'b'], ['b', 'a', 'c'])).toEqual(['b', 'hidden', 'a', 'c']);
  });
});
