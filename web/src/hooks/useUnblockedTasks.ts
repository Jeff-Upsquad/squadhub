import { useEffect, useMemo, useState } from 'react';
import type { Task } from '@squadhub/shared';
import { useAuthStore } from '../stores/authStore';
import type { MyTasksSummary } from './useMyTasksSummary';
import type { SecondaryCardData } from './useSecondaryCards';

export function useUnblockedTasks({ data, isLoading }: MyTasksSummary): SecondaryCardData {
  const userId = useAuthStore((s) => s.user?.id);
  const prefix = `squadhub:unblocked-review:${userId}:`;
  const [stored, setStored] = useState<Record<string, string>>({});
  const [reviewedHere, setReviewedHere] = useState<Record<string, string>>({});
  const [loadedPrefix, setLoadedPrefix] = useState<string>();

  const queue = useMemo(() => {
    if (!data) return [];
    const events = new Map<string, { task: Task; event: string }>();
    for (const task of [...data.overdue, ...data.today, ...data.tomorrow, ...data.upcoming, ...data.later]) {
      // Home supplies the stored status key rather than a joined status.
      const status: unknown = task.status;
      if (typeof status !== 'string' || status === 'waiting_on_dependency') continue;
      const wasUnblocked = status === 'unblocked' || task.metadata?.auto_unblocked_stage === status;
      const event = task.metadata?.dependency_unblocked_at || (wasUnblocked ? 'previous' : null);
      if (event) events.set(task.id, { task, event });
    }
    const time = (event: string) => event === 'previous' ? '' : event;
    return [...events.values()].sort((a, b) => time(b.event).localeCompare(time(a.event)));
  }, [data]);

  useEffect(() => {
    if (!userId) return;
    const read = () => {
      const next: Record<string, string> = {};
      try {
        for (const { task } of queue) {
          const event = localStorage.getItem(prefix + task.id);
          if (event) next[task.id] = event;
        }
      } catch {
        // In-memory acknowledgments still work when browser storage is disabled.
      }
      setStored(next);
      setLoadedPrefix(prefix);
    };
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) read();
    };
    read();
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [prefix, queue, userId]);

  function acknowledge(id: string, event: string) {
    const key = prefix + id;
    setReviewedHere((previous) => ({ ...previous, [key]: event }));
    try {
      localStorage.setItem(key, event);
    } catch {
      // Keep the in-memory acknowledgment.
    }
  }

  if (!userId || loadedPrefix !== prefix) return { items: [], isLoading: true };
  return {
    isLoading,
    items: queue
      .filter(({ task, event }) => stored[task.id] !== event && reviewedHere[prefix + task.id] !== event)
      .map(({ task, event }) => ({
        id: task.id,
        title: task.title,
        task,
        whenText: '',
        overdue: false,
        kind: 'unblocked',
        acknowledge: () => acknowledge(task.id, event),
      })),
  };
}
