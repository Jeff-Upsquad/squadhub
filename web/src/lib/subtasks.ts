import type { QueryClient } from '@tanstack/react-query';
import type { Task, TaskTimeEntry } from '@squadhub/shared';
import { formatDateHeader, toLocalDateKey } from './formatDuration';

type Section = { id: string; title: string };

export const isClosedStatus = (status: unknown) =>
  status === 'done' || status === 'closed' || status === 'cancelled';

export function subtaskSectionsOf(task: Pick<Task, 'metadata'> | null | undefined): Section[] {
  const raw = (task?.metadata as { subtask_sections?: unknown } | null | undefined)?.subtask_sections;
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is Section => !!s && typeof s === 'object'
    && typeof (s as Section).id === 'string' && typeof (s as Section).title === 'string');
}

/** Subtasks split the way the panel lists them: loose ones first, then each section. */
export function groupSubtasks(task: Pick<Task, 'metadata' | 'subtasks'> | null | undefined) {
  const subtasks = task?.subtasks || [];
  const sections = subtaskSectionsOf(task);
  const known = new Set(sections.map((s) => s.id));
  const sectionOf = (st: Task) => (st.metadata as { subtask_section_id?: string } | null)?.subtask_section_id;
  return {
    loose: subtasks.filter((st) => !known.has(sectionOf(st) ?? '')),
    sections: sections.map((s) => ({ ...s, subtasks: subtasks.filter((st) => sectionOf(st) === s.id) })),
  };
}

/** Where a subtask sits among its siblings, with the ones either side (wrapping round). */
export function subtaskPosition(parent: Pick<Task, 'metadata' | 'subtasks'> | null | undefined, id: string) {
  const { loose, sections } = groupSubtasks(parent);
  const ids = [...loose, ...sections.flatMap((s) => s.subtasks)].map((st) => st.id);
  const at = ids.indexOf(id);
  if (at < 0) return null;
  return { index: at + 1, total: ids.length, prev: ids[(at - 1 + ids.length) % ids.length], next: ids[(at + 1) % ids.length] };
}

export const subtaskCode = (n: number | null | undefined) => (n == null ? '' : `SQ-${String(n).padStart(3, '0')}`);

/** A date-only value is that day here, not midnight UTC. */
export function parseTaskDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isPastDay(iso: string | null | undefined, now = new Date()): boolean {
  const d = parseTaskDate(iso);
  return !!d && d < new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** `day` as an ISO string, keeping the time of day the old value had. */
export function moveToDay(day: Date, old: string | null | undefined): string {
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const prev = parseTaskDate(old);
  if (prev) d.setHours(prev.getHours(), prev.getMinutes(), 0, 0);
  return d.toISOString();
}

/** Full weeks covering a month, Sunday first. */
export function monthCells(year: number, month: number): Date[] {
  const lead = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => new Date(year, month, 1 - lead + i));
}

export const shortDay = (d: Date) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });
export const shortTime = (d: Date) =>
  d.toLocaleTimeString('en-US', { hour: 'numeric', ...(d.getMinutes() ? { minute: '2-digit' as const } : {}) });

/** "9 PM" today, "tomorrow", then "Dec 28": when a snoozed subtask is back. */
export function backLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  return days <= 0 ? shortTime(d) : days === 1 ? 'tomorrow' : shortDay(d);
}

/** Logged time per day, newest first. `live` seconds count towards today. */
export function timeByDay(entries: Pick<TaskTimeEntry, 'started_at' | 'duration_seconds'>[], live = 0, now = new Date()) {
  const days = new Map<string, number>();
  const today = toLocalDateKey(now.toISOString());
  if (live > 0) days.set(today, live);
  for (const e of entries) {
    const key = toLocalDateKey(e.started_at);
    days.set(key, (days.get(key) || 0) + (e.duration_seconds || 0));
  }
  return [...days].sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([key, seconds]) => ({ key, label: formatDateHeader(key), seconds, live: live > 0 && key === today }));
}

/** "0m", "42m", "1h 15m". */
export function hoursMinutes(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

/** A subtask's row is drawn from its PARENT's cached detail, so anything that
 *  changes a subtask on the server has to refresh the parent as well. */
export function refreshParentsOf(qc: QueryClient, taskIds: Iterable<string>) {
  const ids = new Set(taskIds);
  for (const [key, data] of qc.getQueriesData<Task>({ queryKey: ['task'] })) {
    if (data?.subtasks?.some((st) => ids.has(st.id))) void qc.invalidateQueries({ queryKey: key, exact: true });
  }
}
