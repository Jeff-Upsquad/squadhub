import { useQueryClient } from '@tanstack/react-query';
import type { Task } from '@squadhub/shared';
import { useRunRoutineNow } from './useRoutines';
import { useParallelTimers, type StartTimerResult } from './useParallelTimers';
import { WORK_BLOCK_LIST_KEY, type TodayCopy } from './useWorkBlocks';

type Startable = Task & { today_copy: TodayCopy | null };

/**
 * Start a work block or routine for today. Time on a repeating one belongs to
 * the day's copy, so a missing copy is created first.
 */
export function useStartToday() {
  const qc = useQueryClient();
  const runNow = useRunRoutineNow();
  const { requestStartTimer } = useParallelTimers();

  return async (item: Startable, isWorkBlock: boolean): Promise<StartTimerResult> => {
    let t: Pick<TodayCopy, 'id' | 'title' | 'list_id'> & { time_tracked?: number | null } | null | undefined =
      item.recurrence ? item.today_copy : item;
    if (!t) {
      await runNow.mutateAsync(item.id);
      const queryKey = isWorkBlock ? WORK_BLOCK_LIST_KEY : ['routines'];
      await qc.refetchQueries({ queryKey });
      t = qc.getQueryData<Startable[]>(queryKey)?.find((x) => x.id === item.id)?.today_copy;
    }
    if (!t) return 'noop';
    return requestStartTimer({
      taskId: t.id, taskTitle: t.title, listId: t.list_id, baseTracked: t.time_tracked || 0, isWorkBlock,
    });
  };
}
