import { justStarted } from '../../../hooks/justStarted';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '@squadhub/shared';
import { useUpdateTask } from '../../../hooks/useTasks';
import { useCompletionGate } from '../../../hooks/useCompletionGate';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { useActiveWorkBlockRun, useStopWorkBlockRun } from '../../../hooks/useWorkBlocks';
import { computeSnoozeTargets, useFocusTask } from '../../../hooks/useDayPlanner';
import { usePMStore, type FocusBucket } from '../../../stores/pmStore';
import { useAuthStore } from '../../../stores/authStore';
import { formatClock, formatTracked } from '../../../lib/formatDuration';
import { isTaskCompleted, isTaskFocused } from '../../../lib/taskGrouping';
import { formatTaskDates } from '../pm/taskHelpers';
import AssigneePicker from '../pm/AssigneePicker';
import IncompleteItemsDialog from '../pm/IncompleteItemsDialog';
import NoAssigneeCompleteDialog from '../pm/NoAssigneeCompleteDialog';
import { SnoozeDays, DayTiles, type DayTile } from './HomeDays';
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
  onOpen, isInProgress = false, liveSecs, retain = false, moves = 'dates', completeInResource = false,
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

  // ── time ──
  const ownClock = liveSecs === undefined;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!ownClock || !live) { setTick(0); return undefined; }
    const start = startedAt ?? Date.now();
    const update = () => setTick(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [ownClock, live, startedAt]);
  const totalSecs = Math.max(0, (t.time_tracked || 0) + (live ? (ownClock ? tick : liveSecs ?? 0) : 0));
  const time = live ? formatClock(totalSecs) : totalSecs > 0 ? formatTracked(totalSecs) || '<1m' : '';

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
  const targets = useMemo(() => computeSnoozeTargets(), []);
  const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const moveToBucket = (next: FocusBucket | null, name: string) => {
    const before = bucket ?? null;
    // Recurring tasks also store the section on their template, so future
    // copies inherit it and it survives the midnight rollover.
    setFocusBucket(t.id, next, t.recurring_parent_id ?? undefined);
    if (moves !== 'focus' && next && !isTaskFocused(t)) focusTask.mutate({ id: t.id, focused: true });
    setPanel(null);
    offerHomeUndo(`Moved ${t.title} to ${name}`, () => setFocusBucket(t.id, before, t.recurring_parent_id ?? undefined));
  };
  const moveToDate = (iso: string, name: string) => {
    const inFocus = moves === 'focus';
    const before = { work_date: t.work_date ?? null, focused_at: t.focused_at ?? null };
    setPanel(null);
    if (inFocus) {
      if (bucket) setFocusBucket(t.id, null);
      // A future work date drops the task from the focus list; hide it now and
      // let the refetch unmount it.
      if (iso !== targets.today.iso) setHidden(true);
    }
    // Promise callbacks: the row usually unmounts before the save returns, and
    // `mutate`'s own callbacks don't run for an unmounted component.
    updateTask
      .mutateAsync({ id: t.id, work_date: iso, ...(inFocus ? { focused_at: t.focused_at ?? new Date().toISOString() } : {}) } as any)
      .then(
        () => offerHomeUndo(`Moved ${t.title} to ${name}`, () => {
          setHidden(false);
          if (inFocus && ownBucket) setFocusBucket(t.id, ownBucket);
          updateTask.mutate({ id: t.id, work_date: before.work_date, ...(inFocus ? { focused_at: before.focused_at } : {}) } as any);
        }),
        () => setHidden(false),
      );
  };
  const removeFromFocus = () => {
    setPanel(null);
    setFocusBucket(t.id, null, t.recurring_parent_id ?? undefined);
    if (isTaskFocused(t)) focusTask.mutate({ id: t.id, focused: false });
    // A running timer keeps the task visible while it is tracked.
    if (!live) dismissInProgressTask(t.id);
  };
  const dateTiles: DayTile[] = [
    { label: 'Today', dim: dateLabel(targets.today.iso), onPick: () => moveToDate(targets.today.iso, 'today') },
    { label: 'Tomorrow', dim: dateLabel(targets.tomorrow.iso), onPick: () => moveToDate(targets.tomorrow.iso, 'tomorrow') },
    { label: 'Weekend', dim: dateLabel(targets.saturday.iso), onPick: () => moveToDate(targets.saturday.iso, 'the weekend') },
    { label: 'Next week', dim: dateLabel(targets.nextMonday.iso), onPick: () => moveToDate(targets.nextMonday.iso, 'next week') },
  ];
  const laterTiles: DayTile[] = [
    { label: 'Evening', dim: 'after 3 PM', active: bucket === 'evening', onPick: () => moveToBucket('evening', 'Evening') },
    { label: 'Night', dim: 'after 7 PM', active: bucket === 'night', onPick: () => moveToBucket('night', 'Night') },
  ];
  const moveTiles: DayTile[] = moves === 'dates' ? dateTiles
    : moves !== 'focus' ? [...dateTiles, ...laterTiles]
    : [
      ...(isInProgress && bucket ? [{ label: 'In progress', dim: 'section', onPick: () => moveToBucket(null, 'In progress') }] : []),
      ...(isInProgress && bucket !== 'focus' ? [{ label: 'Focus list', dim: 'section', onPick: () => moveToBucket('focus', 'Focus list') }] : []),
      ...(!isInProgress && (bucket === 'evening' || bucket === 'night') ? [{ label: 'Focus list', dim: 'section', onPick: () => moveToBucket(null, 'Focus list') }] : []),
      ...laterTiles.filter((tile) => !tile.active),
      ...dateTiles,
      { label: 'Remove', dim: 'from focus list', onPick: removeFromFocus },
    ];

  const days = panel === 'move'
    ? <DayTiles tiles={moveTiles} label={`Move ${t.title}`} />
    : panel === 'snooze' ? <SnoozeDays task={t} onClose={() => setPanel(null)} /> : null;

  // Portaled to <body>: cards clip their overflow and sliders are transformed,
  // either of which would trap these fixed-position popups.
  const dialogs = (
    <>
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
  return {
    live, fresh: (live && justStarted(startedAt)) || undefined, toggleTimer, time, totalSecs,
    done, isDone, fading, hidden, toggleDone, onTransitionEnd,
    panel, togglePanel: (which: 'move' | 'snooze') => (e: React.MouseEvent) => { e.stopPropagation(); setPanel((p) => (p === which ? null : which)); },
    closePanel: () => setPanel(null),
    days, dialogs,
    when: dates.text === 'No dates' ? '' : dates.text, short: shortWhen(t), late: dates.overdue,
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
