import { supabaseAdmin } from '../supabase';
import { IST_OFFSET_MS } from './ist';
import { logTaskActivity } from './taskActivity';
import { isTaskExcludedFromTimeReports } from './taskViewReporting';

export type LogTaskTimeSource = 'timer' | 'manual' | 'work_block';

export interface LogTaskTimeParams {
  taskId: string;
  userId: string;
  /** ISO timestamp the entry started at. */
  startedAt: string;
  /** Actual end of an explicitly timed segment, independent of its credited seconds. */
  stoppedAt?: string;
  /** Seconds logged. May be negative for a manual correction. */
  durationSeconds: number;
  source: LogTaskTimeSource;
  /** Set for source='work_block' so the Time Sheet can nest the run's sub-items. */
  workBlockRunId?: string | null;
  /** Free-text note the logger attached to this entry (manual logs only). */
  note?: string | null;
  /**
   * Skip the daily_time_summaries bump when this wall-clock is already counted
   * elsewhere — e.g. a per-task timer that overlapped a work-block run, where
   * the block itself is the authoritative contribution to the daily total.
   */
  skipDailySummary?: boolean;
}

export interface LogTaskTimeResult {
  ok: boolean;
  error?: string;
  entry?: any;
  reused?: boolean;
  workspaceId?: string;
}

/**
 * Record one time entry on a task and keep the three shared aggregates in sync:
 *   1. task_time_entries — per-session history (rail Time Sheet panel)
 *   2. tasks.time_tracked — the task detail "Logged" field
 *   3. daily_time_summaries — daily timesheet total + design Reports
 *      (unless skipDailySummary).
 *
 * Also applies the unassigned-task fallback: logging positive time on a task
 * with no assignees makes the logger the assignee (see ensureAssigneeOnTimeLogged).
 *
 * Extracted from POST /pm/tasks/:id/time-entries so the work-block run-close
 * path logs block time through the exact same flow. Callers are responsible for
 * any access-control checks before invoking.
 */
/**
 * Did this user's [startedAt, stoppedAt] window fall inside one of their work
 * block runs? A block already counts that wall-clock toward the daily total, so
 * an overlapping per-task entry must NOT bump daily_time_summaries.
 *
 * Both the log path and the delete path ask this, so that a delete only unwinds
 * the day when the log actually fed it.
 */
export async function getOverlappingWorkBlockRun(
  userId: string,
  startedAt: string,
  stoppedAt: string,
): Promise<{ id: string; task_id: string; started_at: string; ended_at: string | null } | null> {
  const { data: activeRun } = await supabaseAdmin
    .from('work_block_runs')
    .select('id, task_id, started_at, ended_at')
    .eq('user_id', userId)
    .is('ended_at', null)
    .lte('started_at', stoppedAt)
    .limit(1);
  if (activeRun && activeRun.length) return activeRun[0] as any;

  const { data: closedRun } = await supabaseAdmin
    .from('work_block_runs')
    .select('id, task_id, started_at, ended_at')
    .eq('user_id', userId)
    .not('ended_at', 'is', null)
    .lte('started_at', stoppedAt)
    .gte('ended_at', startedAt)
    .limit(1);
  if (closedRun && closedRun.length) return closedRun[0] as any;

  return null;
}

export async function overlapsWorkBlockRun(
  userId: string,
  startedAt: string,
  stoppedAt: string,
): Promise<boolean> {
  const run = await getOverlappingWorkBlockRun(userId, startedAt, stoppedAt);
  return !!run;
}

// Task timer sessions stop at 6 hours (see MAX_TIMER_SESSION_MS on the web). The
// server enforces it too, so an out-of-date client can't log a forgotten timer.
// Manually logged time is the user's own statement and isn't capped.
export const MAX_TIMER_ENTRY_SECONDS = 6 * 60 * 60;

export function capTimerSeconds(seconds: number, source: string): number {
  return source === 'timer' ? Math.min(seconds, MAX_TIMER_ENTRY_SECONDS) : seconds;
}

export async function logTaskTimeEntry(params: LogTaskTimeParams): Promise<LogTaskTimeResult> {
  const { taskId, userId, startedAt, stoppedAt: explicitStop, durationSeconds, source, workBlockRunId, note, skipDailySummary } = params;

  // Resolve list → space → workspace for the entry's workspace_id.
  const { data: task } = await supabaseAdmin
    .from('tasks')
    .select('id, list_id, time_tracked, assignee_ids')
    .eq('id', taskId)
    .single();
  if (!task) return { ok: false, error: 'Task not found' };

  const { data: list } = await supabaseAdmin
    .from('lists').select('space_id').eq('id', (task as any).list_id).single();
  const { data: space } = (list as any)?.space_id
    ? await supabaseAdmin.from('spaces').select('workspace_id').eq('id', (list as any).space_id).single()
    : { data: null as any };
  const workspaceId = (space as any)?.workspace_id;
  if (!workspaceId) return { ok: false, error: 'Cannot resolve workspace for task' };

  // A negative correction (source='manual') runs backwards in wall clock. Store
  // the pair ordered so `started_at <= stopped_at` holds for every row — the
  // sign lives in duration_seconds, which is what every aggregate reads.
  const edgeAt = new Date(new Date(startedAt).getTime() + durationSeconds * 1000).toISOString();
  const entryStartedAt = durationSeconds < 0 ? edgeAt : startedAt;
  const stoppedAt = durationSeconds < 0 ? startedAt : explicitStop ?? edgeAt;

  // Retried shares must retain their original credit and interval.
  if (explicitStop) {
    const { data: existing, error } = await supabaseAdmin
      .from('task_time_entries')
      .select('*')
      .eq('task_id', taskId)
      .eq('user_id', userId)
      .eq('source', source)
      .eq('started_at', entryStartedAt)
      .eq('stopped_at', stoppedAt)
      .eq('duration_seconds', durationSeconds)
      .limit(1)
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (existing) return { ok: true, entry: existing, workspaceId, reused: true };
  }

  let entryRecord: any = null;
  let effectiveDelta = durationSeconds;

  // When source='timer' and positive with no note, protect against concurrent/duplicate
  // flushes from multiple tabs or network retries by checking for overlapping entries.
  if (!explicitStop && source === 'timer' && durationSeconds > 0 && !note) {
    const currStartMs = new Date(entryStartedAt).getTime();
    const currStopMs = new Date(stoppedAt).getTime();

    // Query existing timer entries on this task by this user within 24 hours.
    const lookbackStart = new Date(currStartMs - 24 * 3600 * 1000).toISOString();
    const lookaheadStop = new Date(currStopMs + 24 * 3600 * 1000).toISOString();

    const { data: existingTimerRows } = await supabaseAdmin
      .from('task_time_entries')
      .select('*')
      .eq('task_id', taskId)
      .eq('user_id', userId)
      .eq('source', 'timer')
      .is('note', null)
      .gt('duration_seconds', 0)
      .gte('started_at', lookbackStart)
      .lte('started_at', lookaheadStop);

    const overlapping = (existingTimerRows || []).filter((r: any) => {
      if ((r.work_block_run_id ?? null) !== (workBlockRunId ?? null)) return false;
      const rStart = new Date(r.started_at).getTime();
      const rStop = new Date(r.stopped_at).getTime();
      if (Math.round((rStop - rStart) / 1000) !== r.duration_seconds) return false;
      // Overlap: new chunk starts before existing chunk stops, and new chunk stops after existing starts
      return currStartMs < rStop - 1000 && currStopMs > rStart + 1000;
    });

    if (overlapping.length > 0) {
      // Merge overlapping entries into a single continuous window
      const allStartMs = Math.min(currStartMs, ...overlapping.map((r: any) => new Date(r.started_at).getTime()));
      const allStopMs = Math.max(currStopMs, ...overlapping.map((r: any) => new Date(r.stopped_at).getTime()));
      const mergedDurationSeconds = Math.max(1, Math.round((allStopMs - allStartMs) / 1000));
      const alreadyLoggedSeconds = overlapping.reduce((acc: number, r: any) => acc + (r.duration_seconds || 0), 0);

      // Only count net-new non-overlapping seconds toward aggregates
      effectiveDelta = Math.max(0, mergedDurationSeconds - alreadyLoggedSeconds);

      // Keep the first existing entry and expand it to cover the merged window
      const primary = overlapping[0];
      const { data: updated, error: updateErr } = await supabaseAdmin
        .from('task_time_entries')
        .update({
          started_at: new Date(allStartMs).toISOString(),
          stopped_at: new Date(allStopMs).toISOString(),
          duration_seconds: mergedDurationSeconds,
        })
        .eq('id', primary.id)
        .select()
        .single();

      if (updateErr) return { ok: false, error: updateErr.message };
      entryRecord = updated;

      // Delete any secondary overlapping entries that were absorbed into the primary
      const extraIds = overlapping.slice(1).map((r: any) => r.id);
      if (extraIds.length > 0) {
        await supabaseAdmin.from('task_time_entries').delete().in('id', extraIds);
      }
    }
  }

  // Concurrent/duplicate protection for manual time entries: if an identical entry
  // was logged within +/- 4 seconds on this task by this user, reuse it without double-bumping.
  if (!entryRecord && source === 'manual' && durationSeconds > 0) {
    const windowStart = new Date(new Date(entryStartedAt).getTime() - 4000).toISOString();
    const windowStop = new Date(new Date(entryStartedAt).getTime() + 4000).toISOString();
    const { data: existingManual } = await supabaseAdmin
      .from('task_time_entries')
      .select('*')
      .eq('task_id', taskId)
      .eq('user_id', userId)
      .eq('source', 'manual')
      .eq('duration_seconds', durationSeconds)
      .gte('started_at', windowStart)
      .lte('started_at', windowStop)
      .limit(1)
      .maybeSingle();

    if (existingManual) {
      entryRecord = existingManual;
      effectiveDelta = 0;
    }
  }

  if (!entryRecord) {
    const { data: entry, error: insertErr } = await supabaseAdmin
      .from('task_time_entries')
      .insert({
        task_id: taskId,
        user_id: userId,
        workspace_id: workspaceId,
        started_at: entryStartedAt,
        stopped_at: stoppedAt,
        duration_seconds: durationSeconds,
        source,
        work_block_run_id: workBlockRunId ?? null,
        note: note ?? null,
      })
      .select()
      .single();
    if (insertErr) return { ok: false, error: insertErr.message };
    entryRecord = entry;
  }

  // Bump the aggregate cache on the task (task detail "Logged" field) by effectiveDelta.
  if (effectiveDelta !== 0) {
    const newTotal = Math.max(0, ((task as any).time_tracked || 0) + effectiveDelta);
    await supabaseAdmin
      .from('tasks')
      .update({ time_tracked: newTotal })
      .eq('id', taskId);

    if (effectiveDelta > 0) {
      await ensureAssigneeOnTimeLogged(taskId, userId, ((task as any).assignee_ids as string[] | null) ?? null);
    }

    if (!skipDailySummary) {
      const isExcluded = await isTaskExcludedFromTimeReports(taskId);
      if (!isExcluded) {
        // Bucket the day by the entry's own start, not the reordered row, so a
        // negative correction lands on the date the user picked.
        await upsertDailySummary(userId, workspaceId, startedAt, stoppedAt, effectiveDelta);
      }
    }
  }

  return { ok: true, entry: entryRecord, workspaceId };
}

/**
 * Unassigned-task fallback: whoever logs time on a task with no assignees
 * becomes its assignee — logged work implies ownership. Only fires when
 * `currentAssigneeIds` is empty/null; callers must pass the value they read
 * in the same flow (never undefined) so we can't clobber existing assignees.
 */
export async function ensureAssigneeOnTimeLogged(
  taskId: string,
  userId: string,
  currentAssigneeIds: string[] | null,
): Promise<void> {
  if (!currentAssigneeIds || currentAssigneeIds.length === 0) {
    // Attribute self-assignment to the logger. The assignment trigger skips
    // notifying the actor, so this automatic fallback creates no notification.
    // Re-check in the UPDATE to preserve an assignee added since the caller read.
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .update({ assignee_ids: [userId], last_modified_by: userId })
      .eq('id', taskId)
      .or('assignee_ids.is.null,assignee_ids.eq.{}')
      .select('id');
    if (error || !data?.length) return;

    const { data: user } = await supabaseAdmin
      .from('users').select('display_name, email').eq('id', userId).maybeSingle();
    await logTaskActivity(taskId, userId, [{
      event_type: 'assignee_added',
      new_value: { id: userId, name: user?.display_name || user?.email || 'Unknown', source: 'time_tracked' },
    }]);
  }
}

/**
 * Public wrapper: add wall-clock to the user's daily timesheet total + design
 * Reports (daily_time_summaries, context='default') without recording a
 * task_time_entry. Used by group runs, which have no task row of their own to
 * attribute a per-session time entry to but should still feed the daily total.
 */
export async function addDailyWorkSeconds(params: {
  userId: string;
  workspaceId: string;
  startedAt: string;
  durationSeconds: number;
}): Promise<void> {
  const stoppedAt = new Date(
    new Date(params.startedAt).getTime() + params.durationSeconds * 1000,
  ).toISOString();
  await upsertDailySummary(
    params.userId,
    params.workspaceId,
    params.startedAt,
    stoppedAt,
    params.durationSeconds,
  );
}

/**
 * Add `durationSeconds` to the user's daily_time_summaries row for the IST date
 * of `startedAt` (context='default'), creating the row if needed. This is the
 * aggregate the daily timesheet total and design Reports read.
 */
async function upsertDailySummary(
  userId: string,
  workspaceId: string,
  startedAt: string,
  stoppedAt: string,
  durationSeconds: number,
): Promise<void> {
  const startedIst = new Date(new Date(startedAt).getTime() + IST_OFFSET_MS);
  const entryDate = `${startedIst.getUTCFullYear()}-${String(startedIst.getUTCMonth() + 1).padStart(2, '0')}-${String(startedIst.getUTCDate()).padStart(2, '0')}`;

  const { data: existingSummary } = await supabaseAdmin
    .from('daily_time_summaries')
    .select('id, total_work_seconds')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .eq('date', entryDate)
    .eq('context', 'default')
    .maybeSingle();

  if (existingSummary) {
    await supabaseAdmin
      .from('daily_time_summaries')
      .update({
        // Clamp: a negative correction can exceed what the day actually holds
        // (e.g. removing time logged on an earlier date).
        total_work_seconds: Math.max(0, (existingSummary as any).total_work_seconds + durationSeconds),
        updated_at: new Date().toISOString(),
      })
      .eq('id', (existingSummary as any).id);
  } else {
    await supabaseAdmin
      .from('daily_time_summaries')
      .insert({
        user_id: userId,
        workspace_id: workspaceId,
        context: 'default',
        date: entryDate,
        total_work_seconds: Math.max(0, durationSeconds),
        total_break_seconds: 0,
        total_no_work_seconds: 0,
        session_count: 1,
        first_start: stoppedAt,
        last_stop: stoppedAt,
      });
  }
}

/**
 * Consolidate contiguous time entries for the same task, user, and source.
 * Merges adjacent segments where the gap between the previous entry's stopped_at
 * and the next entry's started_at is <= 5 seconds (or slight overlap up to 5s).
 * Combines durations, extends the time range, and merges work_block children.
 */
export function consolidateContiguousEntries<
  T extends {
    id?: string;
    task_id: string;
    user_id?: string;
    started_at: string;
    stopped_at: string;
    duration_seconds: number;
    source?: string;
    work_block_run_id?: string | null;
    note?: string | null;
    children?: any[];
    [key: string]: any;
  }
>(entries: T[]): T[] {
  if (!entries || entries.length <= 1) return entries || [];

  // Sort chronologically ascending to merge forward
  const sorted = [...entries].sort(
    (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
  );

  const merged: T[] = [];

  for (const entry of sorted) {
    if (merged.length === 0) {
      merged.push({ ...entry });
      continue;
    }

    const prev = merged[merged.length - 1];

    const sameTask = prev.task_id === entry.task_id;
    const sameUser = !prev.user_id || !entry.user_id || prev.user_id === entry.user_id;
    const sameSource = (prev.source || 'timer') === (entry.source || 'timer');
    const sameRun = (prev.work_block_run_id ?? null) === (entry.work_block_run_id ?? null);
    const sameNote = (prev.note ?? null) === (entry.note ?? null);
    const sameEdited = Boolean((prev as any).edited_at) === Boolean((entry as any).edited_at);
    const bothPositive = prev.duration_seconds > 0 && entry.duration_seconds > 0;

    if (sameTask && sameUser && sameSource && sameRun && sameNote && sameEdited && bothPositive) {
      const prevEnd = new Date(prev.stopped_at).getTime();
      const currStart = new Date(entry.started_at).getTime();
      const currEnd = new Date(entry.stopped_at).getTime();

      // Contiguous or overlapping (currStart <= prevEnd + 5s)
      if (currStart <= prevEnd + 5000) {
        if (currEnd > prevEnd) {
          prev.stopped_at = entry.stopped_at;
          // If strictly contiguous (currStart >= prevEnd - 1s), add full duration
          if (currStart >= prevEnd - 1000) {
            prev.duration_seconds += entry.duration_seconds;
          } else {
            // Overlapping duplicate chunk: add only the non-overlapping portion
            const addedSec = Math.max(0, Math.round((currEnd - prevEnd) / 1000));
            prev.duration_seconds += addedSec;
          }
        }

        // Combine work-block children if present
        if (entry.children && entry.children.length > 0) {
          const childMap = new Map<string, { task_id: string; title: string; seconds: number; completed: boolean }>();
          for (const c of prev.children || []) childMap.set(c.task_id, { ...c });
          for (const c of entry.children) {
            const existing = childMap.get(c.task_id);
            if (existing) {
              existing.seconds += c.seconds || 0;
              existing.completed = existing.completed || c.completed;
            } else {
              childMap.set(c.task_id, { ...c });
            }
          }
          prev.children = Array.from(childMap.values()).sort((a, b) => b.seconds - a.seconds);
        }
        continue;
      }
    }

    merged.push({ ...entry });
  }

  // Restore descending order (newest first)
  return merged.sort(
    (a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime()
  );
}

