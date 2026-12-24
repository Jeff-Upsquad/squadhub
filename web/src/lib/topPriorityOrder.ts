/** Hand-set order of the Top Priority card. Keys are `t:<task id>` and `g:<goal id>`. */

const MAX_KEYS = 200;

/** Saved keys first, in their saved order; anything never placed follows in its default order. */
export function applyOrder<T extends { key: string }>(items: T[], saved: string[]): T[] {
  const rank = new Map(saved.map((key, i) => [key, i]));
  const at = (item: T) => rank.get(item.key) ?? Infinity;
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => (at(a.item) === at(b.item) ? a.i - b.i : at(a.item) - at(b.item)))
    .map(({ item }) => item);
}

/**
 * Fold a new visible order into the saved one. Items that are hidden right now
 * (waiting for their evening or work day) keep their slot for when they return.
 */
export function mergeOrder(saved: string[], visible: string[]): string[] {
  const shown = new Set(visible);
  const known = new Set(saved);
  const next = [...visible];
  const merged = [...saved, ...visible.filter((key) => !known.has(key))]
    .map((key) => (shown.has(key) ? next.shift()! : key));
  return merged.length > MAX_KEYS ? visible : merged;
}

export function moveKey(keys: string[], key: string, to: number): string[] {
  const rest = keys.filter((k) => k !== key);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, key);
  return rest;
}
