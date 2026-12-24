import { describeTaskRecurrence, type Task } from '@squadhub/shared';
import type { Routine } from '../hooks/useRoutines';
import type { WorkBlockSummary } from '../hooks/useWorkBlocks';
import { isTaskCompleted } from './taskGrouping';
import { formatTracked } from './formatDuration';

// Today's work blocks and routines, as listed in the Home timer widget.

export interface PlanItem {
  id: string;
  title: string;
  /** Task that a session or timer started today is recorded on. */
  taskId: string | null;
  kind: 'block' | 'routine';
  /** Null for a running session whose block isn't on today's list. */
  source: WorkBlockSummary | Routine | null;
  startMinute: number | null;
  /** Planned minutes, when the block has a start and an end. */
  minutes: number | null;
  /** Time already recorded today, not counting a running session. */
  seconds: number;
  repeats: string;
  done: boolean;
  now: boolean;
}

const IST_MS = 5.5 * 3600_000;

/** Schedules are kept in IST, whatever the viewer's own time zone is. */
export function istNow(at = Date.now()): { date: string; minute: number } {
  const d = new Date(at + IST_MS);
  return { date: d.toISOString().slice(0, 10), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

type Row = WorkBlockSummary | Routine;

const isMine = (t: Row, userId: string) =>
  t.assignees?.length ? t.assignees.some((u) => u.id === userId) : t.created_by === userId;

function isOnToday(t: Row, today: string): boolean {
  return !!t.today_copy || t.next_occurrence === today;
}

/** A one-off block nobody has put on a day yet can be started any time. */
function isUndated(b: WorkBlockSummary): boolean {
  const rule = b.block_recurrence;
  return !b.recurrence && !b.work_date && (!rule || (rule.kind === 'none' && !rule.starts_on));
}

const isDoneToday = (t: Row) => !!t.today_copy && isTaskCompleted(t.today_copy as unknown as Task);

export function planBlocks(blocks: WorkBlockSummary[], userId: string, now = istNow(), activeTaskId?: string | null): PlanItem[] {
  return blocks
    .filter((b) => (activeTaskId && (b.id === activeTaskId || b.today_copy?.id === activeTaskId))
      || (isMine(b, userId) && (isOnToday(b, now.date) || isUndated(b))))
    .map((b): PlanItem => {
      const { start_minute: start, end_minute: end } = b;
      // A block past midnight ends on a smaller minute than it starts.
      const minutes = start != null && end != null && end !== start ? (end - start + 1440) % 1440 || 1440 : null;
      const done = isDoneToday(b);
      return {
        id: b.id, title: b.title, kind: 'block', source: b,
        taskId: b.recurrence ? b.today_copy?.id ?? null : b.id,
        startMinute: start, minutes, seconds: b.today_seconds, repeats: '', done,
        now: !done && start != null && minutes != null && now.minute >= start && now.minute < start + minutes,
      };
    })
    .sort((a, b) => (a.startMinute ?? 1e4) - (b.startMinute ?? 1e4) || a.title.localeCompare(b.title));
}

export function planRoutines(routines: Routine[], userId: string, now = istNow(), activeTaskIds: string[] = []): PlanItem[] {
  return routines
    .filter((r) => r.task_type_key !== 'work_block'
      && ((!!r.today_copy && activeTaskIds.includes(r.today_copy.id)) || (isMine(r, userId) && isOnToday(r, now.date))))
    .map((r): PlanItem => ({
      id: r.id, title: r.title, kind: 'routine', source: r,
      taskId: r.today_copy?.id ?? null,
      startMinute: null, minutes: null, seconds: r.today_copy?.time_tracked || 0,
      repeats: describeTaskRecurrence(r.recurrence), done: isDoneToday(r), now: false,
    }))
    .sort((a, b) => Number(a.done) - Number(b.done) || a.title.localeCompare(b.title));
}

/** Second line of an idle row: "1h 30m · 28m tracked", "Every day". */
export function planMeta(item: PlanItem): string {
  const planned = item.kind === 'block' ? (item.minutes ? formatTracked(item.minutes * 60) : 'No set time') : item.repeats;
  const tracked = item.seconds > 0 ? `${item.seconds < 60 ? '<1m' : formatTracked(item.seconds)} tracked` : '';
  return [planned, tracked].filter(Boolean).join(' · ');
}
