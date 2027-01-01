import { useEffect, useState } from 'react';
import type { Task } from '@squadhub/shared';
import { usePMStore } from '../../../stores/pmStore';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useActiveWorkBlockRun, useStopWorkBlockRun } from '../../../hooks/useWorkBlocks';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { QIcon } from '../../../components/qx';

/** The timer of one task: a normal task timer, or the work block running on it. */
export function useTaskTimer(task: Task, listId: string | null) {
  const { data: activeWB } = useActiveWorkBlockRun();
  const stopWBRun = useStopWorkBlockRun();
  const { requestStartTimer, stopTimer } = useParallelTimers();
  const startedAt = usePMStore((s) => s.timers.find((t) => t.taskId === task.id)?.startedAt);
  const currentTypeId = task.task_type_id || undefined;
  const { data: taskTypes } = useTaskTypes({
    listId: listId || undefined,
    includeIds: currentTypeId ? [currentTypeId] : undefined,
  });
  const taskType = (task as any).task_type || taskTypes?.find((t) => t.id === task.task_type_id) || null;
  const isWorkBlockRun = activeWB?.task.id === task.id && !activeWB?.run.ended_at;
  const blockStartedAt = isWorkBlockRun ? activeWB!.run.started_at : undefined;
  const isTiming = startedAt !== undefined || isWorkBlockRun;

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!isTiming) { setElapsed(0); return; }
    const startMs = startedAt ?? new Date(blockStartedAt!).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isTiming, startedAt, blockStartedAt]);

  const start = () =>
    requestStartTimer({
      taskId: task.id,
      taskTitle: task.title,
      listId: listId || '',
      baseTracked: task.time_tracked || 0,
      isWorkBlock: taskType?.key === 'work_block',
    });
  const stop = async () => {
    if (isWorkBlockRun && activeWB) {
      try {
        await stopWBRun.mutateAsync({ run_id: activeWB.run.id, task_id: task.id });
      } catch (err) {
        console.error('Failed to stop work-block run:', err);
      }
      return;
    }
    await stopTimer(task.id);
  };
  return { taskType, isTiming, elapsed, start, stop };
}

const pad = (n: number) => String(n).padStart(2, '0');
function clockText(seconds: number) {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Round play button that turns into a running clock. */
export function TaskTimerButton({ timer }: { timer: Pick<ReturnType<typeof useTaskTimer>, 'isTiming' | 'elapsed' | 'start' | 'stop'> }) {
  const label = timer.isTiming ? 'Stop timer' : 'Start timer';
  return (
    <button
      type="button" className="pl" data-r={timer.isTiming || undefined} title={label} aria-label={label}
      onClick={(e) => { e.stopPropagation(); void (timer.isTiming ? timer.stop() : timer.start()); }}
    >
      {timer.isTiming ? <><QIcon n="stop" s={10} />{clockText(timer.elapsed)}</> : <QIcon n="play" s={12} />}
    </button>
  );
}
