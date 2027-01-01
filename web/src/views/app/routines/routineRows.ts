import { useState } from 'react';
import { describeTaskRecurrence, type Task } from '@squadhub/shared';
import { useActiveWorkBlockRun, useStopWorkBlockRun, type WorkBlockSummary } from '../../../hooks/useWorkBlocks';
import { useStartToday } from '../../../hooks/useStartToday';
import { isTaskCompleted } from '../../../lib/taskGrouping';
import { describeRecurrence, formatMinute } from '../../../utils/workBlockRecurrence';
import { showToast } from '../../../components/Toast';

/** "Today" / "Tomorrow" / "Mon, Jun 16" for a YYYY-MM-DD next-run date. */
export function formatRunDate(dateStr: string | null): string {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  const date = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((date.getTime() - today.getTime()) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

/** State and start/stop of one work block, shared by the desktop card and the phone row. */
export function useWorkBlockRow(block: WorkBlockSummary) {
  const startToday = useStartToday();
  const { data: active } = useActiveWorkBlockRun();
  const stopRun = useStopWorkBlockRun();
  const [busy, setBusy] = useState(false);

  const repeatsAsRoutine = !!block.recurrence;
  const paused = repeatsAsRoutine && !!block.recurrence_paused;
  const copy = block.today_copy;
  // Sessions belong to the day's copy when the block repeats as a routine.
  const target = repeatsAsRoutine ? copy : block;
  const activeRun = active && !active.run.ended_at && active.task && (active.task.id === target?.id || active.task.id === block.id) ? active : null;
  const cancelledToday = String(copy?.status || '').toLowerCase() === 'cancelled';
  const finishedToday = !!copy && isTaskCompleted(copy as unknown as Task);

  const repeats = repeatsAsRoutine ? describeTaskRecurrence(block.recurrence) : describeRecurrence(block.block_recurrence);
  const time = block.start_minute == null
    ? 'No set time'
    : [block.start_minute, block.end_minute].filter((m): m is number => m != null).map((m) => formatMinute(m % 1440)).join(' – ');

  const toggle = async () => {
    setBusy(true);
    try {
      if (activeRun) {
        await stopRun.mutateAsync({ run_id: activeRun.run.id, task_id: activeRun.task.id });
        return;
      }
      if (await startToday(block, true) === 'noop') showToast('Could not start the work block');
    } catch (err) {
      console.error('Work block start/stop failed:', err);
      showToast(activeRun ? 'Could not stop the work block' : 'Could not start the work block');
    } finally {
      setBusy(false);
    }
  };

  return { repeatsAsRoutine, paused, activeRun, cancelledToday, finishedToday, repeats, time, busy, toggle };
}
