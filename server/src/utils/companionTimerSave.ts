import { supabaseAdmin } from '../supabase';
import { checkResourceAccess, meetsAccessLevel } from '../middleware/permissions';
import { ensureAssigneeOnTimeLogged, getOverlappingWorkBlockRun, MAX_TIMER_ENTRY_SECONDS } from './taskTime';
import { isTaskExcludedFromTimeReports } from './taskViewReporting';
import type { CompanionTaskTimer, CompanionTimerReply } from '@squadhub/shared';

export async function closeCompanionSegment(
  userId: string, taskId: string, startedAt: string, seconds: number,
  workBlockRunId: string | null = null,
): Promise<{ id: string | null; existing: boolean }> {
  const { data: receipt, error: lookupError } = await supabaseAdmin.from('companion_timer_segment_receipts')
    .select('entry_id').eq('user_id', userId).eq('task_id', taskId).eq('started_at', startedAt).maybeSingle();
  if (lookupError) throw lookupError;
  if (receipt) return { id: receipt.entry_id, existing: true };

  const { data, error } = await supabaseAdmin.rpc('close_companion_timer_segment', {
    p_user_id: userId, p_task_id: taskId, p_started_at: startedAt, p_seconds: seconds,
    p_skip_summary: !!workBlockRunId || await isTaskExcludedFromTimeReports(taskId),
    p_work_block_run_id: workBlockRunId,
  });
  if (error) throw error;
  const { data: task } = await supabaseAdmin.from('tasks').select('assignee_ids').eq('id', taskId).maybeSingle();
  if (task) await ensureAssigneeOnTimeLogged(taskId, userId, task.assignee_ids);
  return { id: data as string | null, existing: false };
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
