import { justStarted } from '../../../hooks/justStarted';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '@squadhub/shared';
import { useUpdateTask } from '../../../hooks/useTasks';
import { useCompletionGate } from '../../../hooks/useCompletionGate';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { useActiveWorkBlockRun, useStopWorkBlockRun } from '../../../hooks/useWorkBlocks';
import { useFocusTask } from '../../../hooks/useDayPlanner';
import { usePMStore } from '../../../stores/pmStore';
import { useAuthStore } from '../../../stores/authStore';
import { formatClock, formatTracked } from '../../../lib/formatDuration';
import { isTaskCompleted, isTaskFocused } from '../../../lib/taskGrouping';
import { formatTaskDates } from '../pm/taskHelpers';
import AssigneePicker from '../pm/AssigneePicker';
import IncompleteItemsDialog from '../pm/IncompleteItemsDialog';
import NoAssigneeCompleteDialog from '../pm/NoAssigneeCompleteDialog';
import { SnoozeDays } from './HomeDays';
import { SubtaskMovePicker } from './SubtaskMovePicker';
import MovePicker, { type MoveAction } from './MovePicker';
import { changesWorkDate, currentPlace, deferredPlace, moveDays, placeName, useMoveTask, type MoveDay, type MoveSlot } from './homeMove';
import { offerHomeUndo } from './homeUndo';

function daysLate(iso: string | null | undefined): number {
  if (!iso) return 0;
  // Date-only values are local days, not UTC midnight.
  const day = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  const now = new Date();
  return Math.round((new Date(now).setHours(0, 0, 0, 0) - day.setHours(0, 0, 0, 0)) / 86_400_000);
}

/** One short date for narrow columns: "Due 2d late", "Work today". */
function shortWhen(t: Task): string {
  const { text, overdue } = formatTaskDates(t);
  if (text === 'No dates') return '';
  if (overdue) {
    const [kind, days] = daysLate(t.due_date) > 0 ? ['Due', daysLate(t.due_date)] : ['Work', daysLate(t.work_date)];
    if (days > 0) return `${kind} ${days}d late`;
  }
  return formatTaskDates(t.work_date ? { work_date: t.work_date } : t).text;
}

/** Running state and Start / Stop for one task: a parallel timer or a work-block run. */
export function useHomeTaskTimer(t: Task) {
  const { timers, requestStartTimer, stopTimer } = useParallelTimers();
  const timer = timers.find((x) => x.taskId === t.id) || null;
  // Work-block tasks are timed via runs, never per-task timers (the timer hook
  // redirects them), so Stop ends the run when one is active on this task.
  const { data: taskTypes } = useTaskTypes();
  const isWorkBlock =
    (t as any).task_type?.key === 'work_block' ||
    (!!(t as any).task_type_id && !!taskTypes?.some((x) => x.id === (t as any).task_type_id && (x as any).key === 'work_block'));
  const { data: activeWB } = useActiveWorkBlockRun();
  const stopWBRun = useStopWorkBlockRun();
  const isRunning = !!activeWB && !activeWB.run.ended_at && activeWB.task.id === t.id;
  const live = !!timer || isRunning;
  const startedAt = timer ? timer.startedAt ?? null : isRunning && activeWB ? new Date(activeWB.run.started_at).getTime() : null;

  const toggle = async (e?: React.SyntheticEvent) => {
    e?.stopPropagation();
    if (isRunning && activeWB) {
      try {
        await stopWBRun.mutateAsync({ run_id: activeWB.run.id, task_id: t.id });
      } catch (err) {
        console.error('Failed to stop work-block run:', err);
      }
      return;
    }
    if (timer) { await stopTimer(t.id); return; }
    // With nothing running this starts the primary timer; otherwise it opens
    // the global conflict dialog offering to add this task as a secondary.
    await requestStartTimer({ taskId: t.id, taskTitle: t.title, listId: t.list_id || '', baseTracked: t.time_tracked || 0, isWorkBlock });
  };
  return { live, startedAt, toggle };
}

export interface HomeTaskOptions {
  onOpen: () => void;
  /** Opens a subtask listed under the row. */
  openSubtask?: (id: string) => void;
  isInProgress?: boolean;
  /** Seconds of the running segment. Left out, the row keeps its own clock. */
  liveSecs?: number;
  /** Hold the row through the completion slide (lists whose query drops done tasks). */
  retain?: boolean;
  /** 'focus' rows can change section or leave the focus list; 'panel' rows only reschedule. */
  moves?: 'focus' | 'top' | 'today' | 'dates';
  completeInResource?: boolean;
}

/**
 * Everything a My Home task can do, whatever it looks like: complete (through
 * the shared gate), time, open, snooze and move. Rows, tiles and the two hero
 * cards render this differently but behave the same.
 */
export function useHomeTask(t: Task, {
  onOpen, isInProgress = false, liveSecs, retain = false, moves = 'today', completeInResource = false,
}: HomeTaskOptions) {
  const updateTask = useUpdateTask(null);
  const focusTask = useFocusTask();
  const { live, startedAt, toggle: toggleTimer } = useHomeTaskTimer(t);
  const setFocusBucket = usePMStore((s) => s.setFocusBucket);
  const ownBucket = usePMStore((s) => s.focusBuckets[t.id]);
  const recurringFocusBuckets = usePMStore((s) => s.recurringFocusBuckets);
  const dismissInProgressTask = usePMStore((s) => s.dismissInProgressTask);
  // An explicit per-instance section wins; a recurring task otherwise inherits
  // its template's section (unless it's in progress today).
  const bucket = ownBucket ?? (isInProgress ? undefined : (t.recurring_parent_id ? recurringFocusBuckets[t.recurring_parent_id] : undefined));
  const markFading = usePMStore((s) => s.markFading);
  const unmarkFading = usePMStore((s) => s.unmarkFading);
  const storeFading = usePMStore((s) => s.fadingTaskIds.has(t.id));
  const [localFading, setLocalFading] = useState(false);
  const fading = retain ? storeFading : localFading;
  const [hidden, setHidden] = useState(false);
  const [panel, setPanel] = useState<'move' | 'snooze' | null>(null);
  const [moveAnchor, setMoveAnchor] = useState<HTMLElement | null>(null);
  // Where the open Move menu points, shown in place of the row's date.
  const [aim, setAim] = useState<string | null>(null);

  // ── time ──
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) { setTick(0); return undefined; }
    const start = startedAt ?? Date.now();
    const update = () => setTick(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [live, startedAt]);
  const loggedSeconds = Math.max(0, t.time_tracked || 0);
  const totalSecs = loggedSeconds + (live ? (liveSecs ?? tick) : 0);
  const time = loggedSeconds > 0 ? (formatTracked(loggedSeconds) || '<1m') : live ? '0m' : '';

  // ── completion ──
  const isDone = isTaskCompleted(t);
  const done = isDone || fading;
  const status = (t as any).status as string | undefined;
  const startFade = useCallback(() => { if (retain) markFading(t.id, status ?? ''); else setLocalFading(true); }, [retain, markFading, t.id, status]);
  const endFade = useCallback(() => { if (retain) unmarkFading(t.id); else setLocalFading(false); }, [retain, unmarkFading, t.id]);
  const completeTask = useCallback((taskId: string, assigneeIds?: string[]) => {
    startFade();
    const payload: Record<string, unknown> = { id: taskId, status: 'done' };
    if (assigneeIds) {
      payload.assignee_ids = assigneeIds;
      if (t.list_id) payload.list_id = t.list_id;
    }
    updateTask.mutateAsync(payload as any).catch(() => { endFade(); setHidden(false); });
  }, [startFade, endFade, t.list_id, updateTask]);
  const gate = useCompletionGate({ onComplete: completeTask });
  const currentUser = useAuthStore((s) => s.user);
  const toggleDone = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (completeInResource) { onOpen(); return; }
    // Re-opening a completed task: flip straight back, no prompt.
    if (isDone) { updateTask.mutate({ id: t.id, status: 'todo' } as any); return; }
    void gate.requestComplete(t, e);
  };
  // Under reduced motion only opacity transitions, so either one ends the fade.
  const onTransitionEnd = (e: React.TransitionEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || !fading) return;
    if (e.propertyName !== 'transform' && e.propertyName !== 'opacity') return;
    setHidden(true);
    if (retain) unmarkFading(t.id);
  };

  // ── moving ──
  const moveTask = useMoveTask();
  const plan = usePMStore((s) => s.focusPlans[t.id]);
  // Recomputed on open, so a page left open overnight offers the right days.
  const dayChoices = useMemo(() => moveDays(), [panel]);
  const inFocus = moves === 'focus';
  const until = usePMStore((s) => s.homeDeferredUntil[t.id]);
  const deferred = deferredPlace(until);
  const place = deferred ?? (inFocus && isInProgress && !bucket ? null : currentPlace(t, bucket, plan, inFocus));
  const pickPlace = (day: MoveDay, slot: MoveSlot | null) => {
    if (!deferred && !slot && !day.timed && place?.key === day.key && place.slot === slot && (day.timed === undefined || !changesWorkDate(t, day))) return;
    const { saved, undo } = moveTask(t, day, slot, { inFocus, isInProgress, datesOnly: moves === 'dates' });
    // A future work date drops the task from the focus list; hide it now and
    // let the refetch unmount it.
    if (inFocus && !slot && day.key !== dayChoices[0].key) setHidden(true);
    // Promise callbacks: the row usually unmounts before the save returns, and
    // `mutate`'s own callbacks don't run for an unmounted component.
    saved.then(
      () => offerHomeUndo(`Moved ${t.title} to ${placeName(day, slot)}`, () => { setHidden(false); undo(); }),
      () => setHidden(false),
    );
  };
  const backToInProgress = () => {
    const before = bucket ?? null;
    setFocusBucket(t.id, null, t.recurring_parent_id ?? undefined);
    offerHomeUndo(`Moved ${t.title} to In progress`, () => setFocusBucket(t.id, before, t.recurring_parent_id ?? undefined));
  };
  const removeFromFocus = () => {
    setFocusBucket(t.id, null, t.recurring_parent_id ?? undefined);
    if (isTaskFocused(t)) focusTask.mutate({ id: t.id, focused: false });
    // A running timer keeps the task visible while it is tracked.
    if (!live) dismissInProgressTask(t.id);
  };
  const moveActions: MoveAction[] = [
    ...(deferred ? [{ label: 'Move back to active list', onPick: () => usePMStore.getState().setHomeDeferredUntil(t.id, null) }] : []),
    ...(inFocus ? [
    ...(isInProgress && bucket ? [{ label: 'Move back to In progress', onPick: backToInProgress }] : []),
    { label: 'Remove from focus list', danger: true, onPick: removeFromFocus },
    ] : []),
  ];

  const days = panel === 'snooze' ? <SnoozeDays task={t} onClose={() => setPanel(null)} /> : null;

  // Portaled to <body>: cards clip their overflow and sliders are transformed,
  // either of which would trap these fixed-position popups.
  const dialogs = (
    <>
      {panel === 'move' && moveAnchor && (t.parent_task_id ? (
        <SubtaskMovePicker task={t} anchor={moveAnchor} onAim={setAim} onClose={() => setPanel(null)} home />
      ) : (
        <MovePicker anchor={moveAnchor} days={dayChoices} current={place} onPick={pickPlace} onAim={setAim}
          onClose={() => setPanel((p) => (p === 'move' ? null : p))} slots={moves !== 'dates'} actions={moveActions} label={`Move ${t.title}`} />
      ))}
      {gate.incomplete && createPortal(
        <IncompleteItemsDialog
          anchorRect={gate.incomplete.rect}
          openSubtasks={gate.incomplete.subtasks}
          openChecklistItems={gate.incomplete.checklist}
          onViewTask={() => { gate.closeIncomplete(); onOpen(); }}
          onClose={gate.closeIncomplete}
        />, document.body)}
      {gate.noAssignee && createPortal(
        <NoAssigneeCompleteDialog
          anchorRect={gate.noAssignee.rect}
          canAssignToMe={!!currentUser?.id}
          onAssignToMe={() => gate.assignToMe(t.id, currentUser?.id)}
          onAssignOther={gate.moveToAssignOther}
          onCompleteAnyway={() => gate.completeAnyway(t.id)}
          onClose={gate.closeNoAssignee}
        />, document.body)}
      {gate.assignAnchor && createPortal(
        <AssigneePicker
          taskId={t.id}
          currentAssigneeIds={[]}
          anchorRect={gate.assignAnchor.rect}
          onChange={(ids) => gate.completeWithAssignees(t.id, ids)}
          onClose={gate.closeAssign}
        />, document.body)}
    </>
  );

  const dates = formatTaskDates(t);
  const returns = deferred && until
    ? `Back ${new Date(until).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
    : null;
  return {
    live, fresh: (live && justStarted(startedAt)) || undefined, toggleTimer, time, totalSecs, sessionTime: live ? formatClock(tick) : '',
    done, isDone, fading, hidden, toggleDone, onTransitionEnd,
    panel, togglePanel: (which: 'move' | 'snooze') => (e: React.MouseEvent) => { e.stopPropagation(); setMoveAnchor(e.currentTarget as HTMLElement); setPanel((p) => (p === which ? null : which)); },
    closePanel: () => setPanel(null),
    days, dialogs,
    when: aim ?? returns ?? (dates.text === 'No dates' ? '' : dates.text), short: aim ?? returns ?? shortWhen(t), late: !aim && !returns && dates.overdue,
    listName: t.list?.name || '', parent: t.parent_task?.title || '',
    completeLabel: completeInResource
      ? `Open ${t.source_kind === 'knowledge' ? 'Knowledge Doc to mark reviewed' : 'SOP to mark complete'}`
      : `${isDone ? 'Reopen' : 'Complete'} ${t.title}`,
    timerLabel: `${live ? 'Stop' : 'Start'} timer for ${t.title}`,
  };
}

export type HomeTaskState = ReturnType<typeof useHomeTask>;

/** Props that make a whole row open its task from pointer or keyboard. */
export function openProps(onOpen: () => void, label: string) {
  return {
    role: 'button' as const, tabIndex: 0, 'aria-label': `Open ${label}`,
    onClick: onOpen,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onOpen();
    },
  };
}
