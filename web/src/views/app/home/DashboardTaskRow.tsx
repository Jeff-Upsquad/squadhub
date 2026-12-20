import TaskLocation from '../../../components/pm/TaskLocation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '@squadhub/shared';
import { isTaskCompleted, isTaskFocused } from '../../../lib/taskGrouping';
import { usePMStore } from '../../../stores/pmStore';
import { useAuthStore } from '../../../stores/authStore';
import { useUpdateTask } from '../../../hooks/useTasks';
import { useCompletionGate } from '../../../hooks/useCompletionGate';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { useActiveWorkBlockRun, useStopWorkBlockRun } from '../../../hooks/useWorkBlocks';
import { computeSnoozeTargets, useFocusTask } from '../../../hooks/useDayPlanner';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { formatTracked } from '../../../lib/formatDuration';
import { formatTaskDates } from '../pm/taskHelpers';
import { GoalTaskFlag } from '../goals/GoalIntegration';
import TaskRelationshipsButton from '../../../components/pm/TaskRelationshipsButton';
import AssigneePicker from '../pm/AssigneePicker';
import IncompleteItemsDialog from '../pm/IncompleteItemsDialog';
import NoAssigneeCompleteDialog from '../pm/NoAssigneeCompleteDialog';

function hashHue(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}

function avatarColor(seed: string | undefined | null): string {
  if (!seed) return 'oklch(0.6 0.1 260)';
  return `oklch(0.6 0.12 ${hashHue(seed)})`;
}

function initialOf(name: string | undefined | null): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

const PRIORITY_LABEL: Record<string, string | null> = {
  urgent: 'Urgent',
  high: 'High',
  normal: null,
  low: null,
  none: null,
};

export default function DashboardTaskRow({ task, onOpen: openOverride, onAcknowledge, completeInResource = false, showBucketMove = false }: {
  task: Task;
  onOpen?: () => void;
  onAcknowledge?: () => void;
  completeInResource?: boolean;
  // Top Priority rows offer the Evening / Night placement so a task can be
  // deferred to a time of day without leaving the card. The gate then holds
  // it back until that time arrives.
  showBucketMove?: boolean;
}) {
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setPeekTask = usePMStore((s) => s.setPeekTask);
  const updateTask = useUpdateTask(null);
  const isMobile = useIsMobile();
  const [isFadingOut, setIsFadingOut] = useState(false);
  const [isHidden, setIsHidden] = useState(false);

  const isDone = isTaskCompleted(task);
  const displayDone = isDone || isFadingOut;
  const firstAssignee = (task.assignees && task.assignees[0]) || null;
  const seed = firstAssignee?.display_name || firstAssignee?.email || task.id;
  const color = avatarColor(seed);
  const label = initialOf(firstAssignee?.display_name || firstAssignee?.email);
  const priorityLabel = PRIORITY_LABEL[task.priority as string] || null;
  const isSubtask = !!task.parent_task_id;
  const parentTitle = task.parent_task?.title || null;
  // Show work and due dates with explicit labels so a work date is never
  // misread as a due date. Both are shown when both exist.
  const dateDisplay = formatTaskDates(task);
  const whenText = dateDisplay.text;
  const isOverdue = dateDisplay.overdue;

  const onOpen = () => {
    if (openOverride) {
      openOverride();
      return;
    }
    if (isMobile) {
      setActiveTask(task.id);
      return;
    }
    setPeekTask(task.id);
  };

  // Completion writes go through the shared gate so checking off here runs
  // the same subtask/checklist + no-assignee prompts as the list view.
  const completeTask = useCallback((taskId: string, assigneeIds?: string[]) => {
    setIsFadingOut(true);
    const payload: Record<string, unknown> = { id: taskId, status: 'done' };
    if (assigneeIds) {
      payload.assignee_ids = assigneeIds;
      if (task.list_id) payload.list_id = task.list_id;
    }
    updateTask.mutate(
      payload as any,
      { onError: () => { setIsFadingOut(false); setIsHidden(false); } },
    );
  }, [task.id, task.list_id, updateTask]);
  const gate = useCompletionGate({ onComplete: completeTask });
  const currentUser = useAuthStore((s) => s.user);

  const onToggleDone = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (completeInResource) {
      onOpen();
      return;
    }
    // Re-opening a completed task: flip straight back, no prompt.
    if (isDone) {
      updateTask.mutate({ id: task.id, status: 'todo' } as any);
      return;
    }
    void gate.requestComplete(task, e);
  };

  const onRowTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.propertyName === 'transform' && isFadingOut) setIsHidden(true);
  };

  if (isHidden) return null;

  return (
    <>
      <DashboardTaskRowInner
        task={task}
        isDone={isDone}
        displayDone={displayDone}
        firstAssignee={firstAssignee}
        color={color}
        label={label}
        priorityLabel={priorityLabel}
        isSubtask={isSubtask}
        parentTitle={parentTitle}
        whenText={whenText}
        isOverdue={isOverdue}
        onOpen={onOpen}
        onToggleDone={onToggleDone}
        onAcknowledge={onAcknowledge}
        completeInResource={completeInResource}
        onRowTransitionEnd={onRowTransitionEnd}
        isFadingOut={isFadingOut}
        showBucketMove={showBucketMove}
      />
      {/* Portaled to <body>: the slide-over aside is transformed AND
          overflow-hidden, which would otherwise contain + clip these
          fixed-position popups into invisibility (task blocked, no warning). */}
      {gate.incomplete && createPortal(
        <IncompleteItemsDialog
          anchorRect={gate.incomplete.rect}
          openSubtasks={gate.incomplete.subtasks}
          openChecklistItems={gate.incomplete.checklist}
          onViewTask={() => { gate.closeIncomplete(); onOpen(); }}
          onClose={gate.closeIncomplete}
        />,
        document.body,
      )}
      {gate.noAssignee && createPortal(
        <NoAssigneeCompleteDialog
          anchorRect={gate.noAssignee.rect}
          canAssignToMe={!!currentUser?.id}
          onAssignToMe={() => gate.assignToMe(task.id, currentUser?.id)}
          onAssignOther={gate.moveToAssignOther}
          onCompleteAnyway={() => gate.completeAnyway(task.id)}
          onClose={gate.closeNoAssignee}
        />,
        document.body,
      )}
      {gate.assignAnchor && createPortal(
        <AssigneePicker
          taskId={task.id}
          currentAssigneeIds={[]}
          anchorRect={gate.assignAnchor.rect}
          onChange={(ids) => gate.completeWithAssignees(task.id, ids)}
          onClose={gate.closeAssign}
        />,
        document.body,
      )}
    </>
  );
}

function DashboardTaskRowInner({
  task,
  isDone,
  displayDone,
  firstAssignee,
  color,
  label,
  priorityLabel,
  isSubtask,
  parentTitle,
  whenText,
  isOverdue,
  onOpen,
  onToggleDone,
  onAcknowledge,
  completeInResource,
  onRowTransitionEnd,
  isFadingOut,
  showBucketMove = false,
}: {
  task: Task;
  isDone: boolean;
  displayDone: boolean;
  firstAssignee: { display_name?: string; email?: string } | null;
  color: string;
  label: string;
  priorityLabel: string | null;
  isSubtask: boolean;
  parentTitle: string | null;
  whenText: string;
  isOverdue: boolean;
  onOpen: () => void;
  onToggleDone: (e: React.MouseEvent) => void;
  onAcknowledge?: () => void;
  completeInResource: boolean;
  onRowTransitionEnd: (e: React.TransitionEvent<HTMLDivElement>) => void;
  isFadingOut: boolean;
  showBucketMove?: boolean;
}) {
  const updateTask = useUpdateTask(null);
  const { timers, requestStartTimer, stopTimer } = useParallelTimers();
  const isTracking = timers.some((x) => x.taskId === task.id);
  // Work-block tasks are timed via runs, never per-task timers (the timer
  // hook redirects them) — the button below stops the run when active.
  const { data: taskTypes } = useTaskTypes();
  const isWorkBlockTask =
    (task as any).task_type?.key === 'work_block' ||
    (!!(task as any).task_type_id && !!taskTypes?.some((x) => x.id === (task as any).task_type_id && (x as any).key === 'work_block'));
  const { data: activeWB } = useActiveWorkBlockRun();
  const stopWBRun = useStopWorkBlockRun();
  const isWBRunForThisTask = !!activeWB && !activeWB.run.ended_at && activeWB.task.id === task.id;
  const isTiming = isTracking || isWBRunForThisTask;
  // Live tick for the total Time logged chip (same pattern as the PM list
  // rows) so a running timer advances the displayed total without a refetch.
  const rowTimer = timers.find((x) => x.taskId === task.id) || null;
  const [tickElapsed, setTickElapsed] = useState(0);
  useEffect(() => {
    if (!isTiming) { setTickElapsed(0); return; }
    const startMs = rowTimer
      ? (rowTimer.startedAt ?? Date.now())
      : activeWB ? new Date(activeWB.run.started_at).getTime() : Date.now();
    const tick = () => setTickElapsed(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isTiming, rowTimer?.startedAt, activeWB?.run.started_at]);
  const totalTrackedSecs = (task.time_tracked || 0) + (isTiming ? tickElapsed : 0);
  const trackedText = totalTrackedSecs > 0 ? (formatTracked(totalTrackedSecs) || '<1m') : null;
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const moveRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Evening / Night placement — only rendered for the Top Priority card, where
  // deferring a task to a time of day keeps it in this card.
  const setFocusBucket = usePMStore((s) => s.setFocusBucket);
  const ownBucket = usePMStore((s) => s.focusBuckets[task.id]);
  const focusTask = useFocusTask();
  // Tomorrow / This Saturday / Next Monday at local midnight — shared with the
  // Focus list rows so every surface moves dates identically.
  const targets = useMemo(() => computeSnoozeTargets(), []);

  const onTimerClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isWBRunForThisTask && activeWB) {
      try {
        await stopWBRun.mutateAsync({ run_id: activeWB.run.id, task_id: task.id });
      } catch (err) {
        console.error('Failed to stop work-block run:', err);
      }
      return;
    }
    if (isTracking) {
      await stopTimer(task.id);
      return;
    }
    await requestStartTimer({ taskId: task.id, taskTitle: task.title, listId: task.list_id || '', baseTracked: task.time_tracked || 0, isWorkBlock: isWorkBlockTask });
  };

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (menuPos) { setMenuPos(null); return; }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const MENU_W = 210;
    // The Today/Tomorrow/Weekend/Monday rows plus the Evening / Night entries
    // (separator and two rows) when shown.
    const MENU_H = showBucketMove ? 281 : 181;
    const MARGIN = 6;
    const flipUp = rect.bottom + MARGIN + MENU_H > window.innerHeight;
    setMenuPos({
      left: Math.max(8, rect.right - MENU_W),
      top: flipUp ? rect.top - MENU_H - MARGIN : rect.bottom + MARGIN,
    });
  };

  useEffect(() => {
    if (!menuPos) return;
    const onDown = (e: MouseEvent) => {
      const tgt = e.target as Node;
      if (moveRef.current?.contains(tgt) || menuRef.current?.contains(tgt)) return;
      setMenuPos(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuPos(null); };
    const onScroll = () => setMenuPos(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [menuPos]);

  const moveWorkDate = (e: React.MouseEvent, iso: string) => {
    e.stopPropagation();
    setMenuPos(null);
    updateTask.mutate({ id: task.id, work_date: iso } as any);
  };

  // Park the task in the Evening / Night section. The Top Priority gate then
  // holds it back until that time of day, so it drops out of the card now and
  // reappears when its slot comes around. The task is starred so it also
  // lands in the matching Focus list section.
  const moveToBucket = (e: React.MouseEvent, bucket: 'evening' | 'night') => {
    e.stopPropagation();
    setMenuPos(null);
    setFocusBucket(task.id, bucket, task.recurring_parent_id ?? undefined);
    if (!isTaskFocused(task)) focusTask.mutate({ id: task.id, focused: true });
  };

  return (
    <>
    <div
      className="hmp-task"
      data-done={displayDone}
      data-fading={isFadingOut}
      data-subtask={isSubtask || undefined}
      data-tracking={isTiming || undefined}
      onClick={onOpen}
      onTransitionEnd={onRowTransitionEnd}
      role="button"
      aria-label={onAcknowledge ? `Open ${task.title}` : undefined}
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
      style={isSubtask ? { paddingLeft: 24 } : undefined}
    >
      <div
        className="checkbox"
        data-done={displayDone}
        data-celebrating={isFadingOut}
        role="button"
        aria-label={completeInResource
          ? `Open ${task.source_kind === 'knowledge' ? 'Knowledge Doc to mark reviewed' : 'SOP to mark complete'}`
          : isDone ? 'Mark incomplete' : 'Mark complete'}
        onClick={onToggleDone}
      />
      <div className="body">
        <div className="title" style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {isSubtask && <span style={{ color: 'var(--sh-ink-4)', marginRight: 4, flex: 'none' }}>↳</span>}
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{task.title}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, flex: 'none' }}>
            <GoalTaskFlag taskId={task.id} size={14} />
            <TaskRelationshipsButton task={task} />
          </span>
          <TaskLocation task={task} />
        </div>
        <div className="meta">
          {isSubtask && parentTitle && <span>From: {parentTitle}</span>}
          <span className="when" data-overdue={isOverdue || undefined}>{whenText}</span>
          {trackedText && (
            <span
              className="hm-tracked"
              data-live={isTiming || undefined}
              title={isTiming ? `Time logged ${trackedText} · timer running` : `Time logged ${trackedText} total`}
            >
              {trackedText}
            </span>
          )}
          {priorityLabel && (
            <span className="pri" data-urgent={task.priority === 'urgent' || undefined}>{priorityLabel}</span>
          )}

        </div>
      </div>
      {onAcknowledge && (
        <button
          type="button"
          className="hmp-review-btn"
          aria-label={`Reviewed: ${task.title}`}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onAcknowledge(); }}
        >
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="m5 12 4 4L19 6" />
          </svg>
          Reviewed
        </button>
      )}
      <button
        type="button"
        className="hmp-timer-btn"
        data-active={isTiming || undefined}
        aria-label={isTiming ? 'Stop timer' : 'Start timer'}
        title={isTiming ? 'Stop timer' : 'Start timer'}
        onClick={onTimerClick}
      >
        {isTiming ? (
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6" y="6" width="12" height="12" rx="2" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="9.5" y1="2.5" x2="14.5" y2="2.5" />
            <line x1="12" y1="2.5" x2="12" y2="5" />
            <circle cx="12" cy="14" r="7.5" />
            <line x1="12" y1="14" x2="14.5" y2="11.5" />
          </svg>
        )}
      </button>
      <div className="hmp-move" ref={moveRef}>
        <button
          type="button"
          className="hmp-move-btn"
          data-open={menuPos ? true : undefined}
          aria-label="Move work date"
          aria-haspopup="menu"
          aria-expanded={!!menuPos}
          title="Move work date"
          onClick={openMenu}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
      <div className="hm-ava" style={{ background: color }} title={firstAssignee?.display_name || firstAssignee?.email || 'Unassigned'}>
        {label}
      </div>
      <svg className="open-ind" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m9 18 6-6-6-6" />
      </svg>
    </div>
    {menuPos && createPortal(
      <div
        ref={menuRef}
        className="hm-bucket-menu"
        role="menu"
        style={{ left: menuPos.left, top: menuPos.top }}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, targets.today.iso)}>
          <span>Today</span>
          <span className="dim">{targets.today.date}</span>
        </button>
        <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, targets.tomorrow.iso)}>
          <span>To tomorrow</span>
          <span className="dim">{targets.tomorrow.date}</span>
        </button>
        <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, targets.saturday.iso)}>
          <span>This weekend</span>
          <span className="dim">{targets.saturday.date}</span>
        </button>
        <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, targets.nextMonday.iso)}>
          <span>Next week</span>
          <span className="dim">{targets.nextMonday.date}</span>
        </button>
        {showBucketMove && (
          <>
            <div className="hm-bucket-menu-sep" role="separator" />
            <button type="button" role="menuitem" className="hm-bucket-menu-item" data-active={ownBucket === 'evening'} onClick={(e) => moveToBucket(e, 'evening')}>
              <span>Evening</span>
              <span className="dim">after 3 PM</span>
            </button>
            <button type="button" role="menuitem" className="hm-bucket-menu-item" data-active={ownBucket === 'night'} onClick={(e) => moveToBucket(e, 'night')}>
              <span>Night</span>
              <span className="dim">after 7 PM</span>
            </button>
          </>
        )}
      </div>,
      document.body,
    )}
    </>
  );
}
