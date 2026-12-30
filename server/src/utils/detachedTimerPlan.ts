import type { CompanionTimerSegment, CompanionTimerTransition } from '@squadhub/shared';

export function planDetachedTimerStep(segment: CompanionTimerSegment, targetId: string, now: number) {
  const firstExpiry = Math.min(...segment.timers.map(timer => timer.expiresAt));
  const end = Math.min(firstExpiry, now);
  const stoppedIds = firstExpiry <= now
    ? segment.timers.filter(timer => timer.expiresAt <= end).map(timer => timer.taskId)
    : [targetId];
  if (end === now && !stoppedIds.includes(targetId)) stoppedIds.push(targetId);
  const count = segment.timers.length;
  const elapsed = (end - segment.startedAt) / 1000;
  const whole = count === 1 ? Math.round(elapsed) : Math.floor(elapsed);
  const perTimer = Math.floor(whole / count);
  const remainder = whole % count;
  const shares = segment.timers.map((timer, i) => ({
    task_id: timer.taskId,
    seconds: perTimer + Number(i < remainder),
  }));
  return { end, stoppedIds, shares };
}

/** A phone stop may have already closed the start of a segment the browser is
 * saving. Returns what is still unsaved for this task, or null if nothing is. */
export async function remainingBrowserShare(
  share: { taskId: string; startedAt: string; stoppedAt: string; seconds: number; timers: number },
  findTransition: (startedAt: string) => Promise<CompanionTimerTransition | null>,
): Promise<{ startedAt: string; seconds: number } | null> {
  let { startedAt, seconds, timers } = share;
  const stop = Date.parse(share.stoppedAt);
  for (;;) {
    const transition = await findTransition(startedAt);
    if (!transition) return { startedAt, seconds };
    if (transition.stopped_task_ids.includes(share.taskId)) return null;
    const next = Date.parse(transition.stopped_at);
    if (!(next > Date.parse(startedAt))) throw new Error('Invalid detached timer transition');
    timers = Math.max(1, timers - transition.stopped_task_ids.length);
    startedAt = new Date(next).toISOString();
    seconds = Math.floor((stop - next) / 1000 / timers);
    if (seconds < 1) return null;
  }
}
