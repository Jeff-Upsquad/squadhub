import type { Task } from '@squadhub/shared';
import { isTaskCompleted } from './taskGrouping';
import { stageKeyOf } from './stageWorkflow';

export const OVERVIEW_TILES = [
  { key: 'all', name: 'All', dot: '#B7BCC0', compact: false },
  { key: 'urgent', name: 'Urgent', dot: '#FF453A', compact: false },
  { key: 'today', name: 'Today & Earlier', dot: '#39C66B', compact: false },
  { key: 'due', name: 'Due date', dot: '#FFB340', compact: false },
  { key: 'high', name: 'High', dot: '#f97316', compact: true },
  { key: 'normal', name: 'Normal', dot: '#3b82f6', compact: true },
  { key: 'low', name: 'Low', dot: '#6b7280', compact: true },
  { key: 'attention', name: 'Attention', dot: '#7c3aed', compact: true },
] as const;
export type OverviewTile = typeof OVERVIEW_TILES[number]['key'];

export function overviewDay(iso: string | null | undefined, tz: string): string | null {
  if (!iso) return null;
  // Calendar-only dates belong to the chosen day in every time zone.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function hasFutureWorkDate(task: Pick<Task, 'work_date'>, tz: string, today: string): boolean {
  const workDay = overviewDay(task.work_date, tz);
  return workDay !== null && workDay > today;
}

/** The shortcut tiles share the same predicates for counts and rows. */
export function matchesOverviewTile(task: Task, tile: OverviewTile, tz: string, now = new Date()): boolean {
  if (tile === 'all') return true;
  if (isTaskCompleted(task)) return false;
  if (tile === 'urgent') return task.priority === 'urgent' || task.priority === 'top' || task.priority === 'emergency';
  if (tile === 'high') return task.priority === 'high';
  if (tile === 'normal') return task.priority === 'normal';
  if (tile === 'low') return task.priority === 'low';
  if (tile === 'attention') return ['help', 'unblocked'].includes(stageKeyOf(task).toLowerCase());
  const today = overviewDay(now.toISOString(), tz)!;
  const work = overviewDay(task.work_date, tz);
  const due = overviewDay(task.due_date, tz);
  if (tile === 'today') return !!work && work <= today;
  if (tile === 'due') return !!due && due <= today;
  return false;
}

export function taskOverviewSummary(tasks: Task[], tz: string, scope?: string, now = new Date()): string {
  const open = tasks.filter((t) => !isTaskCompleted(t));
  const urgent = open.filter((t) => matchesOverviewTile(t, 'urgent', tz, now));
  const today = overviewDay(now.toISOString(), tz)!;
  const lead = open.find((t) => { const d = overviewDay(t.due_date, tz); return !!d && d < today; })
    || open.find((t) => overviewDay(t.due_date, tz) === today);
  return `You have ${open.length} open ${open.length === 1 ? 'task' : 'tasks'}${scope ? ` across ${scope}` : ''}`
    + (urgent.length ? `, ${urgent.length} marked urgent.` : '.')
    + (lead ? ` ${lead.title} is ${overviewDay(lead.due_date, tz)! < today ? 'overdue' : 'due today'}.` : '');
}
