import { createContext, useContext } from 'react';
import type { Task } from '@squadhub/shared';
import { computeSnoozeTargets } from '../../../hooks/useDayPlanner';
import { useUpdateTask } from '../../../hooks/useTasks';
import { toLocalDateKey } from '../../../lib/formatDuration';
import { EVENING_START_HOUR, NIGHT_START_HOUR, type FocusBucket, type FocusPlan } from '../../../lib/focusBuckets';
import { effectiveFocusBucket, todayKey, usePMStore, type HomeCardReturn } from '../../../stores/pmStore';

export const HomeDateCard = createContext<HomeCardReturn['card'] | null>(null);

export function useRememberHomeCard() {
  const card = useContext(HomeDateCard);
  return (taskId: string, until: string | null) => {
    const store = usePMStore.getState();
    const previous = store.homeCardReturns[taskId] ?? null;
    if (until && card) store.setHomeCardReturn(taskId, { card, through: toLocalDateKey(until) });
    else if (!until && previous) store.setHomeCardReturn(taskId, null);
    return () => {
      if (previous || (until && card)) store.setHomeCardReturn(taskId, previous);
    };
  };
}

export type MoveSlot = 'evening' | 'night';
export interface MoveDay {
  name: string; iso: string; key: string;
  /** Set for a day picked in the calendar: whether `iso` carries an exact time. */
  timed?: boolean;
}
export interface MovePlace { key: string; slot: MoveSlot | null }

/** The four days every Move panel on My Home offers. */
export function moveDays(now = new Date()): MoveDay[] {
  const t = computeSnoozeTargets(now);
  return [
    { name: 'Today', iso: t.today.iso },
    { name: 'Tomorrow', iso: t.tomorrow.iso },
    { name: 'Weekend', iso: t.saturday.iso },
    { name: 'Next week', iso: t.nextMonday.iso },
  ].map((d) => ({ ...d, key: toLocalDateKey(d.iso) }));
}

export const shortDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// Date-only values are already local days, not UTC midnight.
const workDay = (t: Task) => (t.work_date ? (t.work_date.length === 10 ? t.work_date : toLocalDateKey(t.work_date)) : null);

export const slotOf = (bucket: FocusBucket | null | undefined): MoveSlot | null => (bucket === 'evening' || bucket === 'night' ? bucket : null);

/**
 * Whether moving to this day changes the work date. The offered days keep a time
 * already set on that day; a calendar pick replaces it.
 */
export function changesWorkDate(t: Task, day: MoveDay): boolean {
  const key = workDay(t);
  if (key !== day.key) return true;
  if (day.timed === undefined) return false;
  const now = new Date(t.work_date!.length === 10 ? `${key}T00:00:00` : t.work_date!);
  return now.getTime() !== new Date(day.iso).getTime();
}

/** Where a task sits now, so the panel can mark it. Null when it is on none of the offered days. */
export function currentPlace(t: Task, bucket: FocusBucket | undefined, plan: FocusPlan | undefined, inFocus: boolean): MovePlace | null {
  // An undated starred task counts as today: that is where the Focus list shows it.
  const key = workDay(t) ?? (inFocus ? todayKey() : null);
  if (!key) return null;
  if (key === todayKey()) return { key, slot: slotOf(bucket) };
  return { key, slot: plan?.date === key ? slotOf(plan.bucket) : null };
}

export function deferredPlace(until: number | undefined): MovePlace | null {
  if (until == null || until <= Date.now()) return null;
  const at = new Date(until);
  return { key: toLocalDateKey(at.toISOString()), slot: at.getHours() >= NIGHT_START_HOUR ? 'night' : at.getHours() >= EVENING_START_HOUR ? 'evening' : null };
}

/** Date selections reschedule work. Time slots defer the task within My Home. */
export function useMoveTask() {
  const updateTask = useUpdateTask(null);
  const rememberCard = useRememberHomeCard();
  return (t: Task, day: MoveDay, slot: MoveSlot | null, { inFocus, isInProgress, datesOnly = false }: { inFocus: boolean; isInProgress: boolean; datesOnly?: boolean }) => {
    const store = usePMStore.getState();
    const before = store.homeDeferredUntil[t.id] ?? null;
    if (!datesOnly && slot) {
      // Timed placement is personal to My Home. Keep the card's work date and
      // membership intact so the task returns to the same list at the chosen time.
      const at = new Date(day.iso);
      if (!day.timed) at.setHours(slot === 'night' ? NIGHT_START_HOUR : EVENING_START_HOUR, 0, 0, 0);
      store.setHomeDeferredUntil(t.id, at.getTime());
      const restoreCard = at.getTime() > Date.now() ? rememberCard(t.id, at.toISOString()) : () => {};
      return { saved: Promise.resolve(), undo: () => { store.setHomeDeferredUntil(t.id, before); restoreCard(); } };
    }
    if (before != null) store.setHomeDeferredUntil(t.id, null);
    const restoreCard = rememberCard(t.id, null);

    const parent = t.recurring_parent_id ?? undefined;
    const own = store.focusBuckets[t.id];
    const plan = store.focusPlans[t.id];
    const template = parent ? store.recurringFocusBuckets[parent] : undefined;

    if (datesOnly) {
      store.setFocusPlan(t.id, null);
    } else if (day.key === todayKey()) {
      // Worked tasks need an explicit Focus placement to leave In progress.
      const next = inFocus && isInProgress ? 'focus' : null;
      if (next || plan || effectiveFocusBucket(t, store.focusBuckets, store.recurringFocusBuckets, isInProgress)) {
        // Recurring tasks also store the section on their template, so future
        // copies inherit it and it survives the midnight rollover.
        store.setFocusBucket(t.id, next, parent);
      }
    } else {
      if (own) store.setFocusBucket(t.id, null);
      // Without a slot, a routine's own Evening / Night would still apply on the day.
      const bucket = slotOf(template) ? 'focus' : null;
      store.setFocusPlan(t.id, bucket ? { date: day.key, bucket } : null);
    }

    const star = inFocus && !t.focused_at;
    const redate = changesWorkDate(t, day);
    const restorePlace = () => {
      restoreCard();
      if (before != null) store.setHomeDeferredUntil(t.id, before);
      if (parent && usePMStore.getState().recurringFocusBuckets[parent] !== template) store.setFocusBucket(t.id, template ?? null, parent);
      if (usePMStore.getState().focusBuckets[t.id] !== own) store.setFocusBucket(t.id, own ?? null);
      store.setFocusPlan(t.id, plan ?? null);
    };
    const saved: Promise<unknown> = star || redate
      ? updateTask.mutateAsync({
        id: t.id,
        ...(redate ? { work_date: day.iso } : {}),
        ...(star ? { focused_at: new Date().toISOString() } : {}),
      } as any).catch((err) => { restorePlace(); throw err; })
      : Promise.resolve();
    const undo = () => {
      restorePlace();
      if (star || redate) {
        updateTask.mutate({
          id: t.id,
          ...(redate ? { work_date: t.work_date ?? null } : {}),
          ...(star ? { focused_at: null } : {}),
        } as any);
      }
    };
    return { saved, undo };
  };
}

export const placeName = (day: MoveDay, slot: MoveSlot | null) => (slot && !day.timed ? `${day.name} · ${slot === 'evening' ? 'Evening' : 'Night'}` : day.name);
