import { useEffect, useMemo, useReducer } from 'react';
import type { Task } from '@squadhub/shared';

const noTasks: Task[] = [];

export function isTaskSnoozed(task: Pick<Task, 'snoozed_until'>, now = Date.now()) {
  return !!task.snoozed_until && Date.parse(task.snoozed_until) > now;
}

export function useTaskSnoozes(tasks: Task[] = noTasks) {
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const result = useMemo(() => {
    const now = Date.now();
    const active: Task[] = [];
    const snoozed: Task[] = [];
    let nextWake = Infinity;
    for (const task of tasks) {
      if (isTaskSnoozed(task, now)) {
        snoozed.push(task);
        nextWake = Math.min(nextWake, Date.parse(task.snoozed_until!));
      } else {
        active.push(task);
      }
    }
    return { active, snoozed, nextWake };
  }, [tasks, revision]);

  useEffect(() => {
    if (!Number.isFinite(result.nextWake)) return;
    const timer = window.setTimeout(refresh, Math.min(2_147_483_647, Math.max(0, result.nextWake - Date.now())));
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [result.nextWake, revision]);

  return result;
}
