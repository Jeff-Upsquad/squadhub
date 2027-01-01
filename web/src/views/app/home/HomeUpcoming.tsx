import { useEffect, useMemo, useReducer, type ReactNode } from 'react';
import type { Task } from '@squadhub/shared';
import { isTaskSnoozed } from '../../../hooks/useTaskSnoozes';
import { useSnoozeTask } from '../../../hooks/useDayPlanner';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { showToast } from '../../../components/Toast';
import { ClockIcon, WakeIcon } from './homeUi';
import { openProps } from './useHomeTask';
import { usePMStore } from '../../../stores/pmStore';

export function useHomeUpcoming<T extends Pick<Task, 'id' | 'snoozed_until'>>(tasks: T[]) {
  const deferred = usePMStore((s) => s.homeDeferredUntil);
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const result = useMemo(() => {
    const now = Date.now();
    const active: T[] = [];
    const upcoming: T[] = [];
    const snoozed: T[] = [];
    let nextWake = Infinity;
    for (const task of tasks) {
      const until = deferred[task.id];
      if (isTaskSnoozed(task, now)) {
        snoozed.push(task);
        nextWake = Math.min(nextWake, Date.parse(task.snoozed_until!));
      } else if (until > now) {
        upcoming.push(task);
        nextWake = Math.min(nextWake, until);
      } else {
        active.push(task);
      }
    }
    return { active, upcoming, snoozed, nextWake };
  }, [deferred, tasks, revision]);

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

export function heldTaskCount(upcoming: number, snoozed: number) {
  return [
    upcoming > 0 ? `${upcoming} upcoming` : '',
    snoozed > 0 ? `${snoozed} snoozed` : '',
  ].filter(Boolean).join(' · ');
}

export function HomeUpcoming({ count, children }: { count: number; children: ReactNode }) {
  if (!count) return null;
  return (
    <details className="home-upcoming">
      <summary>Upcoming <span className="t-num">{count}</span></summary>
      {children}
    </details>
  );
}

const wakeTime = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

export function HomeSnoozed({ tasks, onOpen }: { tasks: Task[]; onOpen?: (task: Task) => void }) {
  const isMobile = useIsMobile();
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setPeekTask = usePMStore((s) => s.setPeekTask);
  const snooze = useSnoozeTask();
  if (!tasks.length) return null;

  return (
    <details className="home-upcoming">
      <summary>Snoozed <span className="t-num">{tasks.length}</span></summary>
      {[...tasks].sort((a, b) => Date.parse(a.snoozed_until!) - Date.parse(b.snoozed_until!)).map((t) => {
        const open = () => onOpen ? onOpen(t) : (isMobile ? setActiveTask(t.id) : setPeekTask(t.id));
        return (
          <div key={t.id} className="hs-item">
            <div className="hs-row hs-snoozed" {...openProps(open, t.title)}>
              <span className="hr-check" aria-hidden="true"><ClockIcon size={16} /></span>
              <span className="hr-title">{t.title}</span>
              <time className="hs-when t-num" dateTime={t.snoozed_until!}>Back {wakeTime.format(new Date(t.snoozed_until!))}</time>
              <button type="button" className="tl-act" disabled={snooze.isPending} title="Wake now" aria-label={`Wake ${t.title} now`}
                onClick={(e) => {
                  e.stopPropagation();
                  snooze.mutate({ id: t.id, until: null, notify: false }, { onError: () => showToast('Could not wake the task. Try again.', 'error') });
                }}><WakeIcon /></button>
            </div>
          </div>
        );
      })}
    </details>
  );
}
