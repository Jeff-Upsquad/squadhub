import { supabaseAdmin } from '../supabase';

/** Latest saved work per task for this user, newest first, including older history. */
export async function getUserWorkedTaskHistory(userId: string): Promise<Map<string, string>> {
  const history = new Map<string, string>();
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabaseAdmin
      .from('task_time_entries')
      .select('task_id, started_at')
      .eq('user_id', userId)
      .order('started_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const entry of data ?? []) {
      if (entry.task_id && !history.has(entry.task_id)) history.set(entry.task_id, entry.started_at);
    }
    if (!data || data.length < pageSize) break;
  }
  return history;
}

/**
 * Metadata recording when the work date moved, or null when it didn't. Home
 * uses it to tell "worked on, then rescheduled" from "worked on ahead of plan".
 */
export function workDateMovedStamp(
  before: string | null | undefined,
  after: string | null | undefined,
): { work_date_moved_at: string } | null {
  if (after === undefined) return null;
  const time = (value: string | null | undefined) => (value ? Date.parse(value) : null);
  return time(before) === time(after) ? null : { work_date_moved_at: new Date().toISOString() };
}

type WorkedTask = {
  status?: string | null; work_date?: string | null; focused_at?: string | null;
  snoozed_until?: string | null; metadata?: Record<string, unknown> | null;
};

/**
 * Whether a task the user has worked on still belongs in "In progress".
 * Mirrors My Home (web/src/lib/inProgressTasks.ts): snoozed, removed and
 * rescheduled tasks step aside until they are due or worked on again.
 */
export function staysInProgress(task: WorkedTask, workedAt: string, timeZone: string, now = new Date()): boolean {
  if (task.snoozed_until && Date.parse(task.snoozed_until) > now.getTime()) return false;
  if (task.metadata?.focus_removed_at != null && task.focused_at == null) return false;
  if (!task.work_date) return true;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const workedDay = day.format(new Date(workedAt));
  const movedSinceWork = Date.parse(String(task.metadata?.work_date_moved_at ?? '')) > Date.parse(workedAt);
  const deferred = (workedDay !== day.format(now) || movedSinceWork) && day.format(new Date(task.work_date)) > workedDay;
  return !deferred;
}
