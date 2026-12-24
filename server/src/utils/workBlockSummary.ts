import { nextTaskRecurrenceDate, type TaskRecurrence } from '@squadhub/shared';
import { formatTimeIST, IST_OFFSET_MS } from './ist';

// Pure helpers behind GET /pm/work-blocks. A block can repeat two ways: as a
// routine (tasks.recurrence, a fresh copy each day) or on its own schedule
// (work_blocks.recurrence, one task shown on each matching day).

export const FINISHED_BLOCK_STATUSES = new Set(['done', 'closed', 'cancelled']);

export interface BlockRunRow {
  block_id: string;
  started_at: string;
  duration_seconds: number;
}

interface BlockTask {
  recurrence?: unknown;
  recurrence_paused?: boolean | null;
  work_date?: string | null;
  time_estimate?: number | null;
}

interface BlockConfig {
  start_minute: number;
  end_minute: number;
  recurrence: { kind: string; starts_on?: string } | null;
}

export function nextDayStr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Time of day shown for the block. Copies of a routine are placed by its work
 *  date, so that wins there; other blocks use their own schedule first. */
export function blockTimes(
  task: BlockTask,
  config: BlockConfig | null,
): { start_minute: number | null; end_minute: number | null } {
  const fromConfig = config ? { start_minute: config.start_minute, end_minute: config.end_minute } : null;
  let fromDate: { start_minute: number; end_minute: number | null } | null = null;
  if (task.work_date) {
    const [h, m] = formatTimeIST(new Date(task.work_date)).split(':').map(Number);
    const start = h * 60 + m;
    // Midnight means a date with no time of day.
    if (start > 0) {
      fromDate = { start_minute: start, end_minute: task.time_estimate ? Math.min(1440, start + task.time_estimate) : null };
    }
  }
  return (task.recurrence ? fromDate ?? fromConfig : fromConfig ?? fromDate)
    ?? { start_minute: null, end_minute: null };
}

/** Next day (YYYY-MM-DD, IST) the block is on, or null. */
export function nextBlockDate(
  task: BlockTask,
  config: BlockConfig | null,
  today: string,
  hasCopyToday: boolean,
): string | null {
  if (task.recurrence) {
    if (task.recurrence_paused) return null;
    return nextTaskRecurrenceDate(task.recurrence as TaskRecurrence, hasCopyToday ? nextDayStr(today) : today);
  }
  const rule = config?.recurrence;
  if (rule && rule.kind !== 'none') return nextTaskRecurrenceDate(rule as TaskRecurrence, today);
  const date = rule?.starts_on
    ?? (task.work_date ? new Date(new Date(task.work_date).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10) : null);
  return date && date >= today ? date : null;
}

/** `today` (YYYY-MM-DD, IST) picks out the sessions counted in today_seconds. */
export function rollUpBlockRuns(rows: BlockRunRow[], today: string) {
  const dayStart = Date.parse(`${today}T00:00:00+05:30`);
  const totals = new Map<string, { sessions: number; total_seconds: number; today_seconds: number; last_session_at: string }>();
  for (const r of rows) {
    const cur = totals.get(r.block_id) ?? { sessions: 0, total_seconds: 0, today_seconds: 0, last_session_at: r.started_at };
    cur.sessions++;
    cur.total_seconds += r.duration_seconds;
    if (Date.parse(r.started_at) >= dayStart) cur.today_seconds += r.duration_seconds;
    if (r.started_at > cur.last_session_at) cur.last_session_at = r.started_at;
    totals.set(r.block_id, cur);
  }
  return totals;
}
