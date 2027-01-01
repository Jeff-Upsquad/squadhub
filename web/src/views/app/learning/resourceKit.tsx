import type { OpenSopTask } from '../../../hooks/useLms';

/** Round progress mark in front of a course. */
export function Ring({ percent }: { percent: number }) {
  const length = 2 * Math.PI * 10.5;
  return (
    <span className="rgs">
      <svg aria-hidden="true" width="26" height="26" viewBox="0 0 26 26" fill="none" strokeWidth="3.5">
        <circle cx="13" cy="13" r="10.5" stroke="var(--tile)" />
        {percent > 0 && <circle cx="13" cy="13" r="10.5" stroke="currentColor" strokeDasharray={`${(length * percent) / 100} ${length}`} />}
      </svg>
    </span>
  );
}

export const openTasksLabel = (n: number) => `${n} open ${n === 1 ? 'task' : 'tasks'}`;

export function TaskCount({ n }: { n: number }) {
  return n > 0 ? <span className="cnt" title={openTasksLabel(n)} aria-label={openTasksLabel(n)}>{n}</span> : null;
}

/** Open tasks counted by document, or by page inside one. */
export function countTasksBy(tasks: OpenSopTask[] | undefined, key: 'item_id' | 'lesson_id'): Map<string, number> {
  const counts = new Map<string, number>();
  for (const task of tasks || []) {
    const id = task[key];
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

const UNCATEGORIZED = '__none__';

/** Entries grouped by category, by name, with the uncategorised ones last. */
export function groupByCategory<T extends { item: { category?: { id: string; name: string; color: string } | null } }>(entries: T[]) {
  const map = new Map<string, { key: string; name: string; color: string | null; items: T[] }>();
  for (const entry of entries) {
    const cat = entry.item.category;
    const key = cat?.id || UNCATEGORIZED;
    if (!map.has(key)) map.set(key, { key, name: cat?.name || 'General', color: cat?.color || null, items: [] });
    map.get(key)!.items.push(entry);
  }
  return [...map.values()].sort((a, b) =>
    Number(a.key === UNCATEGORIZED) - Number(b.key === UNCATEGORIZED) || a.name.localeCompare(b.name));
}
