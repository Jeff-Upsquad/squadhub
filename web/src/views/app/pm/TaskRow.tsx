import TaskLocation from '../../../components/pm/TaskLocation';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Task, SpaceStatus, TaskPriority, TaskChecklist } from '@squadhub/shared';
import api from '../../../services/api';
import { usePMStore } from '../../../stores/pmStore';
import { useAuthStore } from '../../../stores/authStore';
import { useUpdateTask } from '../../../hooks/useTasks';
import { useFocusTask } from '../../../hooks/useDayPlanner';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { useActiveWorkBlockRun, useStopWorkBlockRun, useRecordWorkBlockCompletion } from '../../../hooks/useWorkBlocks';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useActiveGroupRun, useRecordGroupRunCompletion } from '../../../hooks/useGroupRuns';
import { isTaskFocused, isTaskCompleted } from '../../../lib/taskGrouping';
import { hasFutureWorkDate, overviewDay } from '../../../lib/taskOverviewTiles';
import { formatTracked } from '../../../lib/formatDuration';
import { avatarColor, initialOf, formatWhen, nextQuickDate, statusIsComplete } from './taskHelpers';
import AssigneePicker from './AssigneePicker';
import NoAssigneeCompleteDialog from './NoAssigneeCompleteDialog';
import IncompleteItemsDialog from './IncompleteItemsDialog';
import DatePicker from './DatePicker';
import LabelPicker from './LabelPicker';
import PriorityPicker, { PRIORITY_META } from './PriorityPicker';
import StatusPicker from './StatusPicker';
import EstimatePopover from '../../../components/pm/EstimatePopover';
import LogTimePopover from '../../../components/pm/LogTimePopover';
import TaskTypeDropdown from '../../../components/pm/TaskTypeDropdown';
import { formatDuration } from '../../../lib/timeDuration';
import SopBreachReportModal from '../../../components/sop/SopBreachReportModal';
import SopFlagDetailModal from '../../../components/sop/SopFlagDetailModal';
import { GoalTaskFlag } from '../goals/GoalIntegration';
import { useGoalsUI } from '../goals/goalsStore';
import GoalIcon from '../goals/GoalIcons';
import FocusStarButton from '../../../components/pm/FocusStarButton';
import TaskRelationshipsButton from '../../../components/pm/TaskRelationshipsButton';
import { TaskSnoozeButton } from './TaskSnooze';
import { getTaskStatusDef, type ListViewColumnId } from '@squadhub/shared';
import { DEFAULT_VISIBLE_IDS, gridTemplateFor } from '../../../lib/columns';
import { isPlaceholderStatus } from '../../../lib/stageWorkflow';

const DEFAULT_VISIBLE_COLUMNS: ListViewColumnId[] = DEFAULT_VISIBLE_IDS;

function fmtClock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  return `${m}:${String(s).padStart(2,'0')}`;
}

export default function TaskRow({
  task,
  statuses,
  onStatusChange: _onStatusChange,
  depth = 0,
  canEdit = true,
  listId,
  dimmed = false,
  columns,
}: {
  task: Task;
  statuses: SpaceStatus[];
  onStatusChange: (taskId: string, statusId: string) => void;
  depth?: number;
  canEdit?: boolean;
  listId: string;
  /** Render faded — used for focused tasks that also appear in the Focus Today banner above. */
  dimmed?: boolean;
  /** Visible field columns in display order. Defaults to priority → assignee → work → due. */
  columns?: ListViewColumnId[];
}) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const futureWork = task.work_date && hasFutureWorkDate(task, timeZone, overviewDay(new Date().toISOString(), timeZone)!);
  const { activeTaskId, setActiveTask, selectedTasks, toggleTaskSelection, fadingTaskIds, markFading, unmarkFading, timers } = usePMStore();
  const focusTask = useFocusTask();
  const { data: activeWB } = useActiveWorkBlockRun();
  const stopWBRun = useStopWorkBlockRun();
  const { requestStartTimer, stopTimer } = useParallelTimers();
  // Per-row timer indicator: live ticking elapsed for whichever timer this row
  // owns (a running parallel per-task timer OR a work-block run on this task).
  // Updates once per second only when a relevant timer is active.
  const rowTimer = timers.find((t) => t.taskId === task.id) || null;
  const isPerTaskTimer = !!rowTimer;
  const isWorkBlockRun = activeWB?.task.id === task.id && !activeWB?.run.ended_at;
  const isTiming = isPerTaskTimer || isWorkBlockRun;
  const [tickElapsed, setTickElapsed] = useState(0);
  useEffect(() => {
    if (!isTiming) { setTickElapsed(0); return; }
    const startMs = isPerTaskTimer
      ? (rowTimer?.startedAt ?? Date.now())
      : new Date(activeWB!.run.started_at).getTime();
    const tick = () => setTickElapsed(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isTiming, isPerTaskTimer, rowTimer?.startedAt, activeWB?.run.started_at]);
  const isFocused = isTaskFocused(task);
  const effectiveListId = listId || (task as any).list_id || task.list?.id || null;
  const updateTask = useUpdateTask(effectiveListId);
  const currentTypeId = task?.task_type_id || undefined;
  const { data: taskTypesList } = useTaskTypes({
    listId: effectiveListId || undefined,
    includeIds: currentTypeId ? [currentTypeId] : undefined,
  });
  const resolvedTaskType = (task as any).task_type
    || taskTypesList?.find((t) => t.id === task.task_type_id)
    || null;
  const isWorkBlock = resolvedTaskType?.key === 'work_block';
  const [expanded, setExpanded] = useState(false);

  // Time tracked on this task: baseline seconds from task.time_tracked plus
  // live elapsed time if currently being timed.
  const totalTrackedSeconds = (task.time_tracked || 0) + (isTiming ? tickElapsed : 0);
  const trackedText = totalTrackedSeconds > 0 ? (formatTracked(totalTrackedSeconds) || '<1m') : null;

  const onTimerClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isWorkBlockRun && activeWB) {
      try {
        await stopWBRun.mutateAsync({ run_id: activeWB.run.id, task_id: task.id });
      } catch (err) {
        console.error('Failed to stop work-block run:', err);
      }
      return;
    }
    if (isPerTaskTimer) {
      await stopTimer(task.id);
      return;
    }
    await requestStartTimer({
      taskId: task.id,
      taskTitle: task.title,
      listId: effectiveListId || '',
      baseTracked: task.time_tracked || 0,
      isWorkBlock,
    });
  };

  // Track in-flight quick-date values so rapid clicks read the most recent sent
  // value rather than the stale React Query cache. Cleared when the cache
  // updates (task.work_date / task.due_date change reference).
  const pendingDates = useRef<{ work?: string | null; due?: string | null }>({});
  useEffect(() => { pendingDates.current.work = undefined; }, [task.work_date]);
  useEffect(() => { pendingDates.current.due = undefined; }, [task.due_date]);

  // Inline picker anchors — null = closed, DOMRect = open & positioned
  const [assigneeAnchor, setAssigneeAnchor] = useState<DOMRect | null>(null);
  const [priorityAnchor, setPriorityAnchor] = useState<DOMRect | null>(null);
  const [workDateAnchor, setWorkDateAnchor] = useState<DOMRect | null>(null);
  const [dueDateAnchor, setDueDateAnchor] = useState<DOMRect | null>(null);
  const [startDateAnchor, setStartDateAnchor] = useState<DOMRect | null>(null);
  const [labelAnchor, setLabelAnchor] = useState<DOMRect | null>(null);
  const [estimateAnchor, setEstimateAnchor] = useState<DOMRect | null>(null);
  const [logTimeAnchor, setLogTimeAnchor] = useState<DOMRect | null>(null);
  const [statusAnchor, setStatusAnchor] = useState<DOMRect | null>(null);

  // Completion-time "no assignee" prompt. Both anchored to the checkbox.
  // `noAssigneePrompt` shows the choose-what-to-do popover; `assignCompleteAnchor`
  // shows the people picker for the "assign to someone else" path.
  const [noAssigneePrompt, setNoAssigneePrompt] = useState<DOMRect | null>(null);
  const [assignCompleteAnchor, setAssignCompleteAnchor] = useState<DOMRect | null>(null);
  // Completion gate — set when a check-off is blocked because the task still
  // has open subtasks / unchecked checklist items. Blocking: no complete-anyway.
  const [incompletePrompt, setIncompletePrompt] = useState<{ rect: DOMRect; subtasks: number; checklist: number } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [flagDetail, setFlagDetail] = useState<any>(null);
  const [moreAnchor, setMoreAnchor] = useState<DOMRect | null>(null);
  const currentUser = useAuthStore((s) => s.user);
  const qc = useQueryClient();

  const hasSubtasks = !!(task.subtasks && task.subtasks.length > 0);
  const isActive = activeTaskId === task.id;
  const isSelected = selectedTasks.includes(task.id);

  const statusCategory = (task as any).status as string | undefined;
  const isDone = isTaskCompleted(task);
  const isFading = fadingTaskIds.has(task.id);
  const displayDone = isDone || isFading;
  const priority = (task.priority || 'none') as TaskPriority;
  const priorityMeta = PRIORITY_META[priority];
  const workWhen = formatWhen(task.work_date);
  const dueWhen = formatWhen(task.due_date);
  const assignees = task.assignees || [];
  const tags = ((task as any).tags || []) as { id: string; name: string; color?: string | null }[];
  const visibleTags = tags.slice(0, 2);
  const overflowTags = tags.length - visibleTags.length;
  // Two-line rows (title + location breadcrumb) align their cells to the
  // title line (see .lv-row--loc in globals.css) — drives the class below.
  const hasLocation = !!(task.space?.name || task.folder?.name || task.list?.name);

  const recordCompletion = useRecordWorkBlockCompletion();
  const { data: activeGroupRun } = useActiveGroupRun();
  const recordGroupCompletion = useRecordGroupRunCompletion();

  // Mark this task done, optionally assigning people in the same write. Handles
  // the fade animation snapshot and the active work-block completion log.
  const completeTask = (assigneeIds?: string[]) => {
    // Snapshot the pre-fade status so status-grouping pipelines keep the row
    // in this bucket while the slide animation plays — see pmStore.ts and
    // groupTasksByStatus / groupByStatus for the read side.
    markFading(task.id, statusCategory ?? '');
    // If a work-block run is active for the caller (and this task isn't
    // itself the work block), log this completion against the run. Same
    // hook the detail panel uses — idempotent on the server.
    if (activeWB && activeWB.task.id !== task.id) {
      recordCompletion.mutate({ run_id: activeWB.run.id, completed_task_id: task.id });
    }
    // Same idea for an active group-run session — any task finished while the
    // group's focus session is running is auto-logged against that run.
    if (activeGroupRun?.run && !activeGroupRun.run.ended_at) {
      recordGroupCompletion.mutate({ run_id: activeGroupRun.run.id, completed_task_id: task.id });
    }
    const payload: Record<string, unknown> = { id: task.id, status: 'done' };
    if (assigneeIds) {
      payload.assignee_ids = assigneeIds;
      payload.list_id = effectiveListId || undefined;
    }
    updateTask.mutate(payload as any, { onError: () => { unmarkFading(task.id); } });
  };

  const handleGlyphClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canEdit) return;
    // Re-opening a completed task: flip straight back to todo, no prompt.
    if (isDone) {
      updateTask.mutate({ id: task.id, status: 'todo' } as any);
      return;
    }
    // Capture the anchor now — e.currentTarget is gone after the await below.
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // Show the no-assignee choice immediately. The completion safety check
    // below still runs, but waiting for the task + checklist requests before
    // mounting this popover made a simple checkbox click feel laggy.
    const needsAssigneePrompt = assignees.length === 0;
    if (needsAssigneePrompt) setNoAssigneePrompt(rect);
    // Completion gate: a task with open subtasks or unchecked checklist items
    // can't be completed. List rows don't carry that data, so fetch it at
    // click time (cached under the same keys the detail panel uses). Fails
    // open on fetch errors — the server enforces the same rule as a backstop.
    try {
      const [detail, checklists] = await Promise.all([
        qc.fetchQuery<Task>({
          queryKey: ['task', task.id],
          queryFn: async () => (await api.get(`/pm/tasks/${task.id}`)).data.data,
          staleTime: 10_000,
        }),
        qc.fetchQuery<TaskChecklist[]>({
          queryKey: ['checklists', task.id],
          queryFn: async () => (await api.get(`/pm/tasks/${task.id}/checklists`)).data.data,
          staleTime: 10_000,
        }),
      ]);
      const openSubtasks = (detail?.subtasks || [])
        .filter((s) => !statusIsComplete((s as any).status as string | undefined, statuses)).length;
      const openChecklist = (checklists || [])
        .flatMap((c) => c.items || [])
        .filter((i) => !i.is_done).length;
      if (openSubtasks > 0 || openChecklist > 0) {
        // If the fast no-assignee prompt was already shown, replace it with
        // the more important blocking explanation once the check completes.
        setNoAssigneePrompt(null);
        setIncompletePrompt({ rect, subtasks: openSubtasks, checklist: openChecklist });
        return;
      }
    } catch { /* fail open — the server-side gate still blocks */ }
    // Completing a task with nobody assigned: ask first (assign to me / someone
    // else / complete as-is) instead of silently closing it unassigned.
    if (needsAssigneePrompt) {
      // Usually already mounted above; keep this as a fallback in case the
      // prompt was dismissed while the async validation was in flight.
      setNoAssigneePrompt(rect);
      return;
    }
    completeTask();
  };

  const handleRowTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.propertyName === 'transform' && isFading) {
      unmarkFading(task.id);
    }
  };

  const openPicker = (
    e: React.MouseEvent,
    setter: (r: DOMRect | null) => void,
  ) => {
    e.stopPropagation();
    if (!canEdit) return;
    setter((e.currentTarget as HTMLElement).getBoundingClientRect());
  };

  const dueValueClass =
    dueWhen.state === 'overdue'
      ? 'lv-cell-value lv-due--overdue'
      : dueWhen.state === 'today'
        ? 'lv-cell-value lv-due--today'
        : 'lv-cell-value';

  const visibleColumns: ListViewColumnId[] = columns ?? DEFAULT_VISIBLE_COLUMNS;
  const rowGridStyle: CSSProperties = {
    gridTemplateColumns: gridTemplateFor(visibleColumns),
    ...(depth > 0 ? { paddingLeft: 20 + depth * 22 } : null),
  };

  const renderPriorityCell = () => (
    <div
      className="lv-cell lv-cell--priority"
      data-empty={priority === 'none'}
      onClick={canEdit ? (e) => openPicker(e, setPriorityAnchor) : undefined}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Change priority' : undefined}
    >
      {priority === 'none' ? (
        <span className="lv-cell-value">—</span>
      ) : (
        <span className="lv-pri">
          <span className="lv-pri-dot" style={{ background: priorityMeta.color }} />
          <span className="lv-pri-label">{priorityMeta.label}</span>
        </span>
      )}
    </div>
  );

  const renderAssigneeCell = () => (
    <div
      className="lv-cell lv-cell--assignee"
      data-empty={assignees.length === 0}
      onClick={canEdit ? (e) => openPicker(e, setAssigneeAnchor) : undefined}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Change assignees' : undefined}
    >
      {assignees.length > 0 ? (
        <span className="av-stack" aria-label={`${assignees.length} assignee${assignees.length === 1 ? '' : 's'}`}>
          {assignees.slice(0, 2).map((u) => (
            <span
              key={u.id}
              className="lv-ava"
              style={{ background: avatarColor(u.id || u.email) }}
              title={u.display_name || u.email}
            >
              {initialOf(u.display_name || u.email)}
            </span>
          ))}
          {assignees.length > 2 && (
            <span className="av-more" title={`${assignees.length - 2} more`}>+{assignees.length - 2}</span>
          )}
        </span>
      ) : (
        <span className="lv-ava lv-ava--empty" title="Unassigned">–</span>
      )}
    </div>
  );

  const renderWorkDateCell = () => (
    <div
      className="lv-cell lv-cell--date"
      data-empty={!task.work_date}
      onClick={canEdit ? (e) => openPicker(e, setWorkDateAnchor) : undefined}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Set work date' : undefined}
    >
      <span className="lv-cell-value lv-date-text">
        {task.work_date ? workWhen.text : '—'}
      </span>
      {canEdit && (
        <button
          type="button"
          className="lv-date-today-btn"
          onClick={(e) => {
            e.stopPropagation();
            const cur = pendingDates.current.work !== undefined ? pendingDates.current.work : task.work_date;
            const next = nextQuickDate(cur);
            pendingDates.current.work = next;
            updateTask.mutate({ id: task.id, work_date: next } as any);
          }}
          aria-label="Set work date to today / tomorrow"
          title="Click: today · Click again: tomorrow"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        </button>
      )}
    </div>
  );

  const renderDueDateCell = () => (
    <div
      className="lv-cell lv-cell--date"
      data-empty={!task.due_date}
      onClick={canEdit ? (e) => openPicker(e, setDueDateAnchor) : undefined}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Set due date' : undefined}
    >
      <span className={`${dueValueClass} lv-date-text`}>
        {task.due_date ? dueWhen.text : '—'}
      </span>
      {canEdit && (
        <button
          type="button"
          className="lv-date-today-btn"
          onClick={(e) => {
            e.stopPropagation();
            const cur = pendingDates.current.due !== undefined ? pendingDates.current.due : task.due_date;
            const next = nextQuickDate(cur);
            pendingDates.current.due = next;
            updateTask.mutate({ id: task.id, due_date: next } as any);
          }}
          aria-label="Set due date to today / tomorrow"
          title="Click: today · Click again: tomorrow"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        </button>
      )}
    </div>
  );

  const renderColumnCell = (id: ListViewColumnId) => {
    switch (id) {
      case 'status': return renderStatusCell();
      case 'priority': return renderPriorityCell();
      case 'assignee': return renderAssigneeCell();
      case 'labels': return renderLabelsCell();
      case 'type': return renderTypeCell();
      case 'startDate': return renderStartDateCell();
      case 'workDate': return renderWorkDateCell();
      case 'dueDate': return renderDueDateCell();
      case 'estimate': return renderEstimateCell();
      case 'tracked': return renderTrackedCell();
      case 'taskId': return renderIdCell();
      case 'createdBy': return renderCreatedByCell();
      case 'latestComment': return renderLatestCommentCell();
      case 'comments': return renderCommentsCell();
      case 'dateCreated': return renderDateCreatedCell();
      case 'dateCompleted': return renderDateCompletedCell();
      default: return null;
    }
  };

  const currentStatus: SpaceStatus | null =
    statuses.find((s) => s.name === statusCategory || s.id === (task as any).status_id) ?? null;
  const startWhen = formatWhen(task.start_date);

  const startRowTimer = () =>
    requestStartTimer({
      taskId: task.id,
      taskTitle: task.title,
      listId: effectiveListId || '',
      baseTracked: task.time_tracked || 0,
      isWorkBlock,
    });
  const stopRowTimer = async () => {
    if (isWorkBlockRun && activeWB) {
      try {
        await stopWBRun.mutateAsync({ run_id: activeWB.run.id, task_id: task.id });
      } catch (err) {
        console.error('Failed to stop work-block run:', err);
      }
      return;
    }
    await stopTimer(task.id);
  };

  const renderStatusCell = () => {
    const catalogDef = !currentStatus ? getTaskStatusDef(statusCategory) : null;
    const statusLabel = currentStatus?.name ?? catalogDef?.label ?? null;
    const statusColor = currentStatus?.color ?? catalogDef?.color ?? '#6b7280';
    const originalStatus = (task as any)?.metadata?.original_status;
    // Placeholder ("current status") stages park a task: the original stage
    // is what matters, so it leads and the placeholder trails, muted.
    const isParked = isPlaceholderStatus(statuses, statusCategory)
      || (!!statusLabel && statusLabel.toUpperCase().includes('WAITING') && statusLabel.toUpperCase().includes('DEPEND'));
    const origDef = originalStatus
      ? (statuses.find((s) => s.name === originalStatus || s.id === originalStatus) || getTaskStatusDef(originalStatus))
      : null;
    const origLabel = (origDef as any)?.name || (origDef as any)?.label || originalStatus || null;
    const origColor = origDef?.color || '#6b7280';
    const showParked = isParked && !!origLabel;

    return (
      <div
        className="lv-cell lv-cell--status relative"
        data-empty={!statusLabel}
        onClick={canEdit ? (e) => openPicker(e, setStatusAnchor) : undefined}
        style={{ cursor: canEdit ? 'pointer' : 'default' }}
        title={canEdit ? (showParked ? `${origLabel} · currently ${statusLabel}` : 'Change status') : undefined}
      >
        {statusLabel ? (
          <span className="lv-pri flex items-center gap-1.5">
            <span className="lv-pri-dot" style={{ background: showParked ? origColor : statusColor }} />
            <span className="lv-pri-label">{showParked ? origLabel : statusLabel}</span>
            {showParked && (
              <span className="sw-parked-chip" title={`Current status: ${statusLabel}`}>
                <span className="sw-parked-dot" style={{ background: statusColor }} />
                <span className="truncate max-w-[90px]">{statusLabel}</span>
              </span>
            )}
          </span>
        ) : (
          <span className="lv-cell-value">—</span>
        )}
      </div>
    );
  };

  const renderLabelsCell = () => (
    <div
      className="lv-cell lv-cell--labels"
      data-empty={tags.length === 0}
      onClick={canEdit ? (e) => openPicker(e, setLabelAnchor) : undefined}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Edit labels' : undefined}
    >
      {tags.length > 0 ? (
        <span className="flex min-w-0 items-center gap-1">
          {visibleTags.slice(0, 1).map((t) => (
            <span
              key={t.id}
              className="inline-flex max-w-[80px] shrink-0 items-center gap-1 truncate rounded-full px-1.5 py-px text-[10px] font-medium leading-4"
              style={{
                background: `${t.color || '#6b7280'}1a`,
                color: t.color || '#6b7280',
                border: `1px solid ${t.color || '#6b7280'}33`,
              }}
              title={t.name}
            >
              <span className="truncate">{t.name}</span>
            </span>
          ))}
          {tags.length > 1 && (
            <span
              className="shrink-0 rounded-full bg-[var(--sh-hair-3)] px-1.5 py-px text-[10px] font-medium leading-4 text-[color:var(--sh-ink-3)]"
              title={tags.map((t) => t.name).join(', ')}
            >
              +{tags.length - 1}
            </span>
          )}
        </span>
      ) : (
        <span className="lv-cell-value">—</span>
      )}
    </div>
  );

  const renderTypeCell = () => (
    <div
      className="lv-cell lv-cell--type"
      data-empty={!resolvedTaskType}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Change type' : undefined}
      onClick={(e) => e.stopPropagation()}
    >
      {taskTypesList ? (
        <TaskTypeDropdown
          taskTypes={taskTypesList}
          value={task.task_type_id}
          canEdit={canEdit}
          onChange={(t) => updateTask.mutate({ id: task.id, task_type_id: t.id } as any)}
          trigger={
            resolvedTaskType ? (
              <span className="lv-pri">
                <span className="lv-pri-dot" style={{ background: resolvedTaskType.color || 'var(--sh-ink-4)' }} />
                <span className="lv-pri-label">{resolvedTaskType.name}</span>
              </span>
            ) : (
              <span className="lv-cell-value">—</span>
            )
          }
        />
      ) : (
        <span className="lv-cell-value">—</span>
      )}
    </div>
  );

  const renderStartDateCell = () => (
    <div
      className="lv-cell lv-cell--date"
      data-empty={!task.start_date}
      onClick={canEdit ? (e) => openPicker(e, setStartDateAnchor) : undefined}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Set start date' : undefined}
    >
      <span className="lv-cell-value lv-date-text">
        {task.start_date ? startWhen.text : '—'}
      </span>
    </div>
  );

  const renderEstimateCell = () => (
    <div
      className="lv-cell lv-cell--estimate"
      data-empty={!task.time_estimate}
      onClick={canEdit ? (e) => openPicker(e, setEstimateAnchor) : undefined}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      title={canEdit ? 'Set estimate' : undefined}
    >
      <span className="lv-cell-value">
        {task.time_estimate ? formatDuration(task.time_estimate) : '—'}
      </span>
    </div>
  );

  const renderTrackedCell = () => (
    <div
      className="lv-cell lv-cell--tracked"
      data-empty={!totalTrackedSeconds}
      onClick={(e) => openPicker(e, setLogTimeAnchor)}
      style={{ cursor: 'pointer' }}
      title="View / log time"
    >
      <span className="lv-cell-value" data-live={isTiming || undefined}>
        {trackedText ?? '—'}
      </span>
    </div>
  );

  const renderIdCell = () => (
    <div
      className="lv-cell lv-cell--id"
      title={task.display_number != null ? `Task SQ-${String(task.display_number).padStart(3, '0')}` : undefined}
    >
      <span className="lv-cell-value lv-id-text">
        {task.display_number != null ? `SQ-${String(task.display_number).padStart(3, '0')}` : '—'}
      </span>
    </div>
  );

  const formatDay = (iso: string | null | undefined): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
  };

  const renderCreatedByCell = () => {
    const creator = (task as any).creator as { id?: string; display_name?: string | null; email?: string | null } | null | undefined;
    const name = creator?.display_name || creator?.email || null;
    return (
      <div className="lv-cell lv-cell--creator" data-empty={!name} title={name ?? 'Unknown creator'}>
        {name ? (
          <span
            className="lv-ava"
            style={{ background: avatarColor(creator?.id || creator?.email || name) }}
          >
            {initialOf(name)}
          </span>
        ) : (
          <span className="lv-cell-value">—</span>
        )}
      </div>
    );
  };

  const openTaskDetail = (e: React.MouseEvent) => {
    e.stopPropagation();
    setActiveTask(task.id);
  };

  const renderLatestCommentCell = () => {
    const lc = (task as any).latest_comment as { content?: string; created_at?: string; user?: { display_name?: string | null } | null } | null | undefined;
    const text = lc?.content?.trim() || '';
    const author = lc?.user?.display_name || null;
    return (
      <div
        className="lv-cell lv-cell--comment"
        data-empty={!text}
        onClick={text ? openTaskDetail : undefined}
        style={{ cursor: text ? 'pointer' : 'default' }}
        title={text ? `${author ? `${author} · ` : ''}${formatDay(lc?.created_at)}\n${lc?.content}` : 'No comments yet'}
      >
        <span className="lv-cell-value lv-comment-text">
          {text || '—'}
        </span>
      </div>
    );
  };

  const renderCommentsCell = () => {
    const count = (task as any).comment_count as number | undefined;
    return (
      <div
        className="lv-cell lv-cell--comments"
        data-empty={!count}
        onClick={count ? openTaskDetail : undefined}
        style={{ cursor: count ? 'pointer' : 'default' }}
        title={count ? `View ${count} comment${count === 1 ? '' : 's'}` : 'No comments yet'}
      >
        <span className="lv-comment-count">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span className="lv-cell-value">{count || '—'}</span>
        </span>
      </div>
    );
  };

  const renderDateCreatedCell = () => (
    <div className="lv-cell lv-cell--date" title={task.created_at ? `Created ${formatDay(task.created_at)}` : undefined}>
      <span className="lv-cell-value lv-date-text">
        {formatDay(task.created_at) || '—'}
      </span>
    </div>
  );

  const renderDateCompletedCell = () => {
    const doneAt = isDone ? formatDay((task as any).last_status_change_at) : '';
    return (
      <div className="lv-cell lv-cell--date" data-empty={!doneAt} title={doneAt ? `Completed ${doneAt}` : undefined}>
        <span className="lv-cell-value lv-date-text">
          {doneAt || '—'}
        </span>
      </div>
    );
  };

  return (
    <>
      <div
        draggable={canEdit}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setActiveTask(task.id);
          }
        }}
        onDragStart={canEdit ? (e) => {
          e.dataTransfer.setData('text/plain', task.id);
          e.dataTransfer.effectAllowed = 'move';
        } : undefined}
        onClick={(e) => {
          if (canEdit && (selectedTasks.length > 0 || e.metaKey || e.ctrlKey || e.shiftKey)) {
            toggleTaskSelection(task.id);
            return;
          }
          setActiveTask(task.id);
        }}
        onTransitionEnd={handleRowTransitionEnd}
        className={`lv-row${hasLocation ? ' lv-row--loc' : ''}`}
        data-active={isActive}
        data-selected={isSelected}
        data-done={displayDone}
        data-fading={isFading}
        data-dimmed={dimmed || futureWork || undefined}
        data-type={isWorkBlock ? 'work_block' : undefined}
        data-tracking={isTiming || undefined}
        data-depth={depth > 0 ? depth : undefined}
        style={rowGridStyle}
      >
        {/* Checkbox — toggles done */}
        <button
          type="button"
          onClick={selectedTasks.length > 0 && canEdit ? (e) => { e.stopPropagation(); toggleTaskSelection(task.id); } : handleGlyphClick}
          className="lv-glyph"
          data-done={selectedTasks.length > 0 ? isSelected : displayDone}
          aria-pressed={selectedTasks.length > 0 ? isSelected : undefined}
          data-celebrating={isFading}
          disabled={!canEdit}
          aria-label={selectedTasks.length > 0 ? (isSelected ? 'Deselect task' : 'Select task') : isDone ? 'Mark incomplete' : 'Mark complete'}
        />

        {/* Task title and primary location */}
        <div className="min-w-0">
          {/* Parent task reference — shown only for subtasks rendered at the top
              level (depth 0); nested subtask rows already sit under their parent
              so the breadcrumb would be redundant. Clicking opens the parent. */}
          {depth === 0 && task.parent_task && (
            <button
              type="button"
              className="lv-parent-ref"
              onClick={(e) => { e.stopPropagation(); setActiveTask(task.parent_task!.id); }}
              title={`Parent task: ${task.parent_task.title}`}
            >
              <span aria-hidden>↳</span>
              <span className="lv-parent-ref-title">{task.parent_task.title}</span>
            </button>
          )}
          <div className="flex items-center gap-1.5 min-w-0">
            {hasSubtasks && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setExpanded(v => !v); }}
                className="shrink-0 p-1 -m-1 rounded text-[color:var(--sh-ink-4)] hover:text-[color:var(--sh-ink)] hover:bg-[var(--sh-hair-3)] transition flex items-center justify-center"
                aria-label={expanded ? 'Collapse subtasks' : 'Expand subtasks'}
                title={expanded ? 'Collapse subtasks' : `Subtasks · ${task.subtasks!.filter(isTaskCompleted).length}/${task.subtasks!.length} done (click to toggle)`}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  style={{ transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .18s' }}
                >
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </button>
            )}
            {isWorkBlock && (
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke={resolvedTaskType?.color || '#8b5cf6'}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-label="Time block"
                style={{ flexShrink: 0 }}
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
            )}
            {(resolvedTaskType?.key === 'course' || resolvedTaskType?.key === 'meeting') && (
              <span
                aria-label={resolvedTaskType.name}
                title={resolvedTaskType.name}
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: resolvedTaskType.color || 'var(--sh-ink-4)',
                  flexShrink: 0,
                  display: 'inline-block',
                }}
              />
            )}
            <span className="lv-title">{task.title}</span>
            {hasSubtasks && (
              <span
                onClick={(e) => { e.stopPropagation(); setExpanded(v => !v); }}
                className="shrink-0 text-[10.5px] font-semibold tabular-nums text-[color:var(--sh-ink-4)] hover:text-[color:var(--sh-ink)] cursor-pointer rounded-full px-1.5 py-0.5 bg-[var(--sh-hair-3)] hover:bg-[var(--sh-hair-2)] transition"
                title={`${task.subtasks!.filter(isTaskCompleted).length} of ${task.subtasks!.length} subtasks done · click to ${expanded ? 'collapse' : 'expand'}`}
              >
                {task.subtasks!.filter(isTaskCompleted).length}/{task.subtasks!.length}
              </span>
            )}
            {task.recurring_parent_id && (
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#a855f7"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-label="Recurring task"
                style={{ flexShrink: 0 }}
              >
                <title>Recurring task — spawned by a routine</title>
                <path d="m17 2 4 4-4 4" />
                <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                <path d="m7 22-4-4 4-4" />
                <path d="M21 13v1a4 4 0 0 1-4 4H3" />
              </svg>
            )}
            {isTiming && (
              <span
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums shrink-0"
                style={{
                  background: isWorkBlockRun
                    ? 'color-mix(in oklch, #8b5cf6 18%, transparent)'
                    : 'rgba(16, 185, 129, 0.15)',
                  color: isWorkBlockRun ? '#7c3aed' : '#047857',
                }}
                title={isWorkBlockRun ? 'Time-block run in progress' : 'Timer running'}
              >
                <span className="relative inline-flex h-1.5 w-1.5">
                  <span
                    className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                    style={{ background: isWorkBlockRun ? '#a78bfa' : '#34d399' }}
                  />
                  <span
                    className="relative inline-flex h-1.5 w-1.5 rounded-full"
                    style={{ background: isWorkBlockRun ? '#8b5cf6' : '#10b981' }}
                  />
                </span>
                {fmtClock(tickElapsed)}
              </span>
            )}
            {trackedText && (
              <span
                className="lv-tracked"
                data-live={isTiming || undefined}
                title={isTiming ? `Tracked: ${trackedText} (timer active)` : `Tracked: ${trackedText}`}
              >
                {trackedText}
              </span>
            )}
            <FocusStarButton
              active={isFocused}
              variant="list"
              className="lv-focus-star"
              stopPropagation
              onToggle={(focused) => focusTask.mutate({ id: task.id, focused })}
            />
            <GoalTaskFlag taskId={task.id} />
            <TaskRelationshipsButton task={task} canEdit={canEdit} />
            {canEdit && !isDone && <TaskSnoozeButton task={task} className="lv-timer-btn task-snooze-row-button" />}
            {canEdit && (
              <button
                type="button"
                className="lv-timer-btn"
                data-active={isTiming || undefined}
                aria-label={isTiming ? 'Stop timer' : 'Start timer'}
                title={isTiming ? 'Stop timer' : 'Start timer'}
                onClick={onTimerClick}
              >
                {isTiming ? (
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="9.5" y1="2.5" x2="14.5" y2="2.5" />
                    <line x1="12" y1="2.5" x2="12" y2="5" />
                    <circle cx="12" cy="14" r="7.5" />
                    <line x1="12" y1="14" x2="14.5" y2="11.5" />
                  </svg>
                )}
              </button>
            )}
            {visibleTags.map((t) => (
              <span
                key={t.id}
                className="inline-flex max-w-[110px] shrink-0 items-center gap-1 truncate rounded-full px-1.5 py-px text-[10px] font-medium leading-4"
                style={{
                  background: `${t.color || '#6b7280'}1a`,
                  color: t.color || '#6b7280',
                  border: `1px solid ${t.color || '#6b7280'}33`,
                }}
                title={t.name}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: t.color || '#6b7280' }}
                  aria-hidden
                />
                <span className="truncate">{t.name}</span>
              </span>
            ))}
            {overflowTags > 0 && (
              <span
                className="shrink-0 rounded-full bg-[var(--sh-hair-3)] px-1.5 py-px text-[10px] font-medium leading-4 text-[color:var(--sh-ink-3)]"
                title={tags.slice(2).map((t) => t.name).join(', ')}
              >
                +{overflowTags}
              </span>
            )}
          </div>
          <TaskLocation task={task} />
        </div>

        {/* Field columns — order + visibility controlled per view (Fields menu) */}
        {visibleColumns.map((id) => (
          <span key={id} style={{ display: 'contents' }}>{renderColumnCell(id)}</span>
        ))}

        {/* More button (6th column) */}
        <div className="lv-cell--more relative">
          <button
            type="button"
            className="lv-more-btn"
            onClick={(e) => { e.stopPropagation(); setMoreAnchor((e.currentTarget as HTMLElement).getBoundingClientRect()); setMoreOpen((v) => !v); }}
            aria-label="More actions"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="1" />
              <circle cx="19" cy="12" r="1" />
              <circle cx="5" cy="12" r="1" />
            </svg>
          </button>
          {moreOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMoreOpen(false)} />
              <div className="sh-float absolute right-0 top-full z-20 mt-1 w-48 overflow-hidden rounded-lg border bg-[var(--surface)] shadow-lg" style={{ borderColor: 'var(--sh-hair)' }}>
                <button
                  onClick={(e) => { e.stopPropagation(); setMoreOpen(false); useGoalsUI.getState().pickGoalFor(task.id); }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] text-[var(--sh-ink)] hover:bg-[var(--sh-hair-3)]"
                >
                  <GoalIcon name="flag" size={13} /> Add to a goal
                </button>
                <button
                  onClick={() => { setMoreOpen(false); setShowReport(true); }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] text-[var(--sh-ink)] hover:bg-[var(--sh-hair-3)]"
                >
                  <span className="text-[11px]">🚩</span> Report SOP breach
                </button>
                <div className="border-t border-[var(--sh-hair)] px-3 py-1 text-[10px] text-[var(--sh-ink-3)]">Task: {task.title.slice(0, 30)}</div>
              </div>
            </>
          )}
        </div>
      </div>

      {expanded && hasSubtasks && task.subtasks!.map((sub) => (
        <TaskRow
          key={sub.id}
          task={sub}
          statuses={statuses}
          onStatusChange={_onStatusChange}
          depth={depth + 1}
          canEdit={canEdit}
          listId={listId || (sub as any).list_id || sub.list?.id || ''}
          columns={visibleColumns}
        />
      ))}

      {assigneeAnchor && (
        <AssigneePicker
          taskId={task.id}
          currentAssigneeIds={assignees.map(u => u.id)}
          anchorRect={assigneeAnchor}
          onChange={(ids) => updateTask.mutate({ id: task.id, assignee_ids: ids, list_id: effectiveListId || undefined } as any)}
          onClose={() => setAssigneeAnchor(null)}
        />
      )}

      {incompletePrompt && (
        <IncompleteItemsDialog
          anchorRect={incompletePrompt.rect}
          openSubtasks={incompletePrompt.subtasks}
          openChecklistItems={incompletePrompt.checklist}
          onViewTask={() => {
            setIncompletePrompt(null);
            setActiveTask(task.id);
          }}
          onClose={() => setIncompletePrompt(null)}
        />
      )}

      {noAssigneePrompt && (
        <NoAssigneeCompleteDialog
          anchorRect={noAssigneePrompt}
          canAssignToMe={!!currentUser?.id}
          onAssignToMe={() => {
            if (currentUser?.id) completeTask([currentUser.id]);
            else completeTask();
            setNoAssigneePrompt(null);
          }}
          onAssignOther={() => {
            setAssignCompleteAnchor(noAssigneePrompt);
            setNoAssigneePrompt(null);
          }}
          onCompleteAnyway={() => {
            completeTask();
            setNoAssigneePrompt(null);
          }}
          onClose={() => setNoAssigneePrompt(null)}
        />
      )}

      {assignCompleteAnchor && (
        <AssigneePicker
          taskId={task.id}
          currentAssigneeIds={[]}
          anchorRect={assignCompleteAnchor}
          onChange={(ids) => {
            // Picking someone assigns them and completes in one write. An empty
            // selection (Unassign all) just completes unassigned.
            completeTask(ids);
            setAssignCompleteAnchor(null);
          }}
          onClose={() => setAssignCompleteAnchor(null)}
        />
      )}

      {statusAnchor && (
        <StatusPicker
          anchorRect={statusAnchor}
          statuses={statuses}
          currentStatus={currentStatus?.name ?? getTaskStatusDef(statusCategory)?.label ?? statusCategory}
          onChange={(statusName) => {
            updateTask.mutate({ id: task.id, status: statusName } as any);
          }}
          onClose={() => setStatusAnchor(null)}
        />
      )}

      {priorityAnchor && (
        <PriorityPicker
          anchorRect={priorityAnchor}
          value={priority}
          taskTitle={task.title}
          onChange={(p) => updateTask.mutate({ id: task.id, priority: p, list_id: effectiveListId || undefined } as any)}
          onClose={() => setPriorityAnchor(null)}
        />
      )}

      {workDateAnchor && (
        <DatePicker
          anchorRect={workDateAnchor}
          value={task.work_date}
          mode="datetime"
          onChange={(next) => updateTask.mutate({ id: task.id, work_date: next, list_id: effectiveListId || undefined } as any)}
          onClose={() => setWorkDateAnchor(null)}
        />
      )}

      {dueDateAnchor && (
        <DatePicker
          anchorRect={dueDateAnchor}
          value={task.due_date}
          mode="datetime"
          onChange={(next) => updateTask.mutate({ id: task.id, due_date: next, list_id: effectiveListId || undefined } as any)}
          onClose={() => setDueDateAnchor(null)}
        />
      )}

      {startDateAnchor && (
        <DatePicker
          anchorRect={startDateAnchor}
          value={task.start_date}
          mode="datetime"
          onChange={(next) => updateTask.mutate({ id: task.id, start_date: next, list_id: effectiveListId || undefined } as any)}
          onClose={() => setStartDateAnchor(null)}
        />
      )}

      {labelAnchor && (
        <LabelPicker
          taskId={task.id}
          attachedTagIds={(tags || []).map((t) => t.id)}
          anchorRect={labelAnchor}
          onClose={() => setLabelAnchor(null)}
        />
      )}

      {estimateAnchor && (
        <EstimatePopover
          anchorRect={estimateAnchor}
          value={task.time_estimate ?? null}
          onApply={(mins) => updateTask.mutate({ id: task.id, time_estimate: mins } as any)}
          onClose={() => setEstimateAnchor(null)}
        />
      )}

      {logTimeAnchor && (
        <LogTimePopover
          anchorRect={logTimeAnchor}
          taskId={task.id}
          totalSeconds={task.time_tracked || 0}
          estimateMinutes={task.time_estimate ?? null}
          currentUserId={currentUser?.id ?? null}
          canLog={canEdit}
          isRunning={isTiming}
          runningSeconds={tickElapsed}
          onStartTimer={canEdit ? () => void startRowTimer() : undefined}
          onStopTimer={canEdit ? () => void stopRowTimer() : undefined}
          onClose={() => setLogTimeAnchor(null)}
        />
      )}

      {showReport && (
        <SopBreachReportModal
          targetUserId={assignees[0]?.id || (task as any).created_by || currentUser?.id || ''}
          targetUserName={assignees[0]?.display_name || assignees[0]?.email || 'assignee'}
          sourceKind="task"
          sourceId={task.id}
          taskId={task.id}
          listId={effectiveListId}
          onClose={() => setShowReport(false)}
          onReported={(detail) => setFlagDetail(detail)}
        />
      )}
      {flagDetail && <SopFlagDetailModal detail={flagDetail} onClose={() => setFlagDetail(null)} />}
    </>
  );
}
