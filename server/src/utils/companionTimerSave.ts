import { supabaseAdmin } from '../supabase';
import { checkResourceAccess, meetsAccessLevel } from '../middleware/permissions';
import { ensureAssigneeOnTimeLogged, getOverlappingWorkBlockRun, MAX_TIMER_ENTRY_SECONDS } from './taskTime';
import { isTaskExcludedFromTimeReports } from './taskViewReporting';
import { planDetachedTimerStep, remainingBrowserShare } from './detachedTimerPlan';
import type { CompanionTaskTimer, CompanionTimerReply, CompanionTimerSegment, CompanionTimerTransition } from '@squadhub/shared';

export async function closeCompanionSegment(
  userId: string, taskId: string, startedAt: string, seconds: number,
  workBlockRunId: string | null = null,
  stoppedAt?: string,
): Promise<{ id: string | null; existing: boolean }> {
  const { data: receipt, error: lookupError } = await supabaseAdmin.from('companion_timer_segment_receipts')
    .select('entry_id').eq('user_id', userId).eq('task_id', taskId).eq('started_at', startedAt).maybeSingle();
  if (lookupError) throw lookupError;
  if (receipt) return { id: receipt.entry_id, existing: true };

  const { data, error } = await supabaseAdmin.rpc(stoppedAt ? 'record_companion_timer_share' : 'close_companion_timer_segment', {
    p_user_id: userId, p_task_id: taskId, p_started_at: startedAt, p_seconds: seconds,
    p_skip_summary: !!workBlockRunId || await isTaskExcludedFromTimeReports(taskId),
    p_work_block_run_id: workBlockRunId,
    ...(stoppedAt ? { p_stopped_at: stoppedAt } : {}),
  });
  if (error) throw error;
  const { data: task } = await supabaseAdmin.from('tasks').select('assignee_ids').eq('id', taskId).maybeSingle();
  if (task) await ensureAssigneeOnTimeLogged(taskId, userId, task.assignee_ids);
  return { id: data as string | null, existing: false };
}

/** Save a browser's share without repeating or losing time around phone stops. */
export async function closeBrowserSegment(
  userId: string, taskId: string, startedAt: string, stoppedAt: string,
  seconds: number, timers: number, workBlockRunId: string | null,
): Promise<{ id: string | null }> {
  const remaining = await remainingBrowserShare({ taskId, startedAt, stoppedAt, seconds, timers }, async start => {
    const { data, error } = await supabaseAdmin.from('companion_timer_transitions')
      .select('stopped_at, stopped_task_ids').eq('user_id', userId).eq('started_at', start).maybeSingle();
    if (error) throw error;
    return data as CompanionTimerTransition | null;
  });
  if (!remaining) return { id: null };
  return closeCompanionSegment(userId, taskId, remaining.startedAt, remaining.seconds, workBlockRunId, stoppedAt);
}

export async function stopDisconnectedCompanionTimer(userId: string, timer: CompanionTaskTimer): Promise<CompanionTimerReply> {
  const start = timer.exclusiveSegmentStartedAt;
  if (start == null) return { success: false, error: 'Open SquadHub on the web to stop this timer.' };
  const stop = Date.now();
  const seconds = Math.min(MAX_TIMER_ENTRY_SECONDS, Math.round((stop - start) / 1000));
  if (seconds < 1) return { success: false, error: 'The timer has not run for a full second yet.' };

  const { data: task, error } = await supabaseAdmin.from('tasks').select('list_id').eq('id', timer.taskId).maybeSingle();
  if (error) throw error;
  const level = task?.list_id && await checkResourceAccess(userId, 'list', task.list_id);
  if (!level || !meetsAccessLevel(level, 'member')) {
    return { success: false, error: 'You need member access to save time on this task.' };
  }

  const startedAt = new Date(start).toISOString();
  const endedAt = new Date(start + seconds * 1000).toISOString();
  if (await getOverlappingWorkBlockRun(userId, startedAt, endedAt)) {
    return { success: false, error: 'Open SquadHub on the web to stop a timer that overlaps a work block.' };
  }
  const { data: groups, error: groupError } = await supabaseAdmin.from('group_runs')
    .select('id').eq('user_id', userId).lt('started_at', endedAt)
    .or(`ended_at.is.null,ended_at.gt.${startedAt}`).limit(1);
  if (groupError) throw groupError;
  if (groups?.length) {
    return { success: false, error: 'Open SquadHub on the web to stop a timer that overlaps a group run.' };
  }
  await closeCompanionSegment(userId, timer.taskId, startedAt, seconds);
  return { success: true };
}

export async function stopDetachedTimerSegment(
  userId: string, segment: CompanionTimerSegment, taskId: string,
): Promise<{ reply: CompanionTimerReply; segment: CompanionTimerSegment; stoppedSessions: string[] }> {
  const now = Date.now();
  const failed = (error: string) => ({ reply: { success: false, error }, segment, stoppedSessions: [] });
  const assignees = new Map<string, string[] | null>();
  // Authorize every contribution before closing any portion of the segment.
  const allowed = await Promise.all(segment.timers.map(async timer => {
    const { data: task, error } = await supabaseAdmin.from('tasks')
      .select('list_id, assignee_ids').eq('id', timer.taskId).maybeSingle();
    if (error) throw error;
    const level = task?.list_id && await checkResourceAccess(userId, 'list', task.list_id);
    if (task) assignees.set(timer.taskId, task.assignee_ids);
    return !!level && meetsAccessLevel(level, 'member');
  }));
  if (allowed.some(level => !level)) return failed('Member access is needed for every task in this timer segment.');
  if (now <= segment.startedAt) return failed('The timer has just started. Try again in a moment.');

  const excluded = new Map(await Promise.all(segment.timers.map(async timer =>
    [timer.taskId, await isTaskExcludedFromTimeReports(timer.taskId)] as const)));
  let current = segment;
  const stoppedSessions: string[] = [];
  while (current.timers.some(timer => timer.taskId === taskId)) {
    const step = planDetachedTimerStep(current, taskId, now);
    const { data, error } = await supabaseAdmin.rpc('stop_detached_timer_segment', {
      p_user_id: userId,
      p_started_at: new Date(current.startedAt).toISOString(),
      p_stopped_at: new Date(step.end).toISOString(),
      p_stopped_task_ids: step.stoppedIds,
      p_shares: step.shares.map(share => ({ ...share, excluded: excluded.get(share.task_id) })),
    });
    if (error) throw error;
    const transition = data as CompanionTimerTransition;
    const endedAt = Date.parse(transition.stopped_at);
    if (!(endedAt > current.startedAt)) throw new Error('Invalid detached timer transition');
    const stoppedIds = new Set(transition.stopped_task_ids);
    stoppedSessions.push(...current.timers.filter(t => stoppedIds.has(t.taskId)).map(t => t.sessionId));
    current = { startedAt: endedAt, timers: current.timers.filter(t => !stoppedIds.has(t.taskId)) };
    if (endedAt >= now) break;
  }
  // The time is already saved; a failed ownership fallback must not undo the stop.
  for (const [id, current] of assignees) {
    await ensureAssigneeOnTimeLogged(id, userId, current)
      .catch(error => console.error('[companion] assignee fallback failed', error));
  }
  return {
    reply: current.timers.some(timer => timer.taskId === taskId)
      ? { success: false, error: 'The timer changed. Tap Stop again.' }
      : { success: true },
    segment: current,
    stoppedSessions,
  };
}
