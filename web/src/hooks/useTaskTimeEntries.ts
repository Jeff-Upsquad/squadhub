import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { TaskTimeEntry } from '@squadhub/shared';
import api from '../services/api';
import { refreshParentsOf } from '../lib/subtasks';
import { usePMStore } from '../stores/pmStore';
import { flushTimerShares } from './useParallelTimers';

export function useMyTimeEntries(enabled: boolean = true) {
  return useQuery<TaskTimeEntry[]>({
    queryKey: ['task-time-entries', 'my'],
    queryFn: async () => (await api.get('/pm/tasks/my-time-entries')).data.data,
    staleTime: 30_000,
    enabled,
  });
}

/** Every logged session on one task (all users), newest first. */
export function useTaskTimeEntries(taskId: string | null, enabled: boolean = true) {
  return useQuery<TaskTimeEntry[]>({
    queryKey: ['task-time-entries', 'task', taskId],
    queryFn: async () => (await api.get(`/pm/tasks/${taskId}/time-entries`)).data.data,
    staleTime: 15_000,
    enabled: enabled && !!taskId,
  });
}

// Everything a logged entry touches: the per-task history, the task itself
// (its `time_tracked` aggregate), the Activity feed (which folds sessions in),
// and every list view that renders the task.
function invalidateTimeQueries(qc: ReturnType<typeof useQueryClient>, taskId: string) {
  qc.invalidateQueries({ queryKey: ['task-time-entries'] });
  qc.invalidateQueries({ queryKey: ['task', taskId] });
  refreshParentsOf(qc, [taskId]);
  qc.invalidateQueries({ queryKey: ['task-activity', taskId] });
  qc.invalidateQueries({ queryKey: ['tasks'] });
  qc.invalidateQueries({ queryKey: ['folder-tasks'] });
  qc.invalidateQueries({ queryKey: ['space-tasks'] });
  qc.invalidateQueries({ queryKey: ['my-tasks'] });
  qc.invalidateQueries({ queryKey: ['folder-time-summary'] });
}

export function useCreateTaskTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskId, startedAt, durationSeconds, note, source }: {
      taskId: string;
      startedAt: string;
      /** Negative subtracts over-logged time (server gates that on role). */
      durationSeconds: number;
      note?: string | null;
      source?: 'timer' | 'manual';
    }) => {
      let finalDuration = durationSeconds;
      if (source === 'manual' && durationSeconds > 0) {
        const startMs = new Date(startedAt).getTime();
        const split = usePMStore
          .getState()
          .splitRunningTimersForManualEntry(taskId, startMs, durationSeconds);
        if (split.shares.length > 0) {
          await flushTimerShares(qc, split.shares);
        }
        finalDuration = split.effectiveManualDuration;
      }
      const res = await api.post(`/pm/tasks/${taskId}/time-entries`, {
        started_at: startedAt,
        duration_seconds: finalDuration,
        note: note ?? null,
        source,
      });
      return res.data.data as TaskTimeEntry;
    },
    onSuccess: (_data, vars) => {
      usePMStore.getState().setFocusBucket(vars.taskId, null);
      qc.invalidateQueries({ queryKey: ['work-block'] });
      invalidateTimeQueries(qc, vars.taskId);
    },
  });
}

export function useDeleteTaskTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskId, entryId }: { taskId: string; entryId: string }) => {
      await api.delete(`/pm/tasks/${taskId}/time-entries/${entryId}`);
      return entryId;
    },
    onSuccess: (_data, vars) => invalidateTimeQueries(qc, vars.taskId),
  });
}

/** Change an already logged entry in place (edit_logged_time skill). */
export function useUpdateTaskTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskId, entryId, durationSeconds, startedAt, stoppedAt, note }: {
      taskId: string;
      entryId: string;
      /** Omit to keep the current duration. */
      durationSeconds?: number;
      /** When the time was logged from (the entry's anchor). Omit to keep. */
      startedAt?: string;
      stoppedAt?: string;
      note?: string | null;
    }) => {
      const res = await api.patch(`/pm/tasks/${taskId}/time-entries/${entryId}`, {
        duration_seconds: durationSeconds,
        started_at: startedAt,
        stopped_at: stoppedAt,
        note,
      });
      return res.data.data as TaskTimeEntry;
    },
    onSuccess: (_data, vars) => invalidateTimeQueries(qc, vars.taskId),
  });
}
