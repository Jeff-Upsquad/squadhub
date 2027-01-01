import { useHomeTask } from './useHomeTask';
import { MoveButtons } from './HomeTaskRow';
import TaskLocation from '../../../components/pm/TaskLocation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAddTaskToLists, useUpdateTask } from '../../../hooks/useTasks';
import { useReviewTask, type NewTask } from '../../../hooks/useNewTasks';
import { GoalTaskFlag } from '../goals/GoalIntegration';
import TaskRelationshipsButton from '../../../components/pm/TaskRelationshipsButton';
import { useFocusTask } from '../../../hooks/useDayPlanner';
import { isTaskFocused } from '../../../lib/taskGrouping';
import { usePMStore } from '../../../stores/pmStore';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import AssigneePicker from '../pm/AssigneePicker';
import TaskStatusPicker from '../pm/TaskStatusPicker';
import DatePicker from '../pm/DatePicker';
import ListPickerCombobox from '../pm/ListPickerCombobox';
import { useActiveWorkBlockRun } from '../../../hooks/useWorkBlocks';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import TaskTypeDropdown from '../../../components/pm/TaskTypeDropdown';
import type { TaskType } from '@squadhub/shared';
import EstimatePopover from '../../../components/pm/EstimatePopover';
import { formatDuration } from '../../../lib/timeDuration';
import { formatClock, formatTracked } from '../../../lib/formatDuration';

// ---- small display helpers (mirrors DashboardTaskRow's avatar logic) ----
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
function fmtDateCell(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const delta = Math.round((that - today) / 86_400_000);
  let datePart = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  if (delta === 0) datePart = 'Today';
  else if (delta === 1) datePart = 'Tomorrow';
  else if (delta === -1) datePart = 'Yesterday';
  const hasTime = !(d.getHours() === 0 && d.getMinutes() === 0);
  if (!hasTime) return datePart;
  const timePart = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${datePart} · ${timePart}`;
}

// Time-estimate parse/format — mirrors TaskDetailPanel / TaskCreatePanel so the
// "2h 30m" shorthand reads and writes the same everywhere.
const PRIORITIES: { key: string; label: string; color: string }[] = [
  { key: 'emergency', label: 'Emergency', color: '#DC2626' },
  { key: 'urgent', label: 'Urgent', color: '#F97316' },
  { key: 'high', label: 'High', color: '#F59E0B' },
  { key: 'normal', label: 'Normal', color: '#3B82F6' },
  { key: 'low', label: 'Low', color: '#9CA3AF' },
  { key: 'none', label: 'None', color: 'transparent' },
];

// A compact priority menu — no standalone PrioritySelect exists in the app, so this
// mirrors the look of the other anchored popovers (fixed position from a cell rect).
function PriorityMenu({
  anchorRect,
  value,
  onPick,
  onClose,
}: {
  anchorRect: DOMRect | null;
  value: string;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  if (!anchorRect || typeof document === 'undefined') return null;
  const width = 176;
  let left = anchorRect.left;
  if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
  const top = anchorRect.bottom + 4;

  return createPortal(
    <div
      ref={ref}
      className="nt-menu"
      style={{ position: 'fixed', top, left, width, zIndex: 100 }}
    >
      {PRIORITIES.map((p) => (
        <button
          key={p.key}
          type="button"
          className="nt-menu-item"
          data-active={p.key === value || undefined}
          onClick={() => onPick(p.key)}
        >
          <span
            className="nt-pri-dot"
            style={{ background: p.color, borderColor: p.key === 'none' ? 'var(--sh-hair-2)' : p.color }}
          />
          {p.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

type Editor = null | 'assignee' | 'priority' | 'work' | 'start' | 'due' | 'estimate' | 'listmenu' | 'movelist' | 'addlist';

// The List column's two-option menu — "Move list" re-homes the task into another
// list, "Add to another list" multi-homes it (primary list unchanged). Anchored
// to the cell rect and portaled like PriorityMenu so table overflow never clips it.
function ListMenu({
  anchorRect,
  onPick,
  onClose,
}: {
  anchorRect: DOMRect | null;
  onPick: (action: 'move' | 'add') => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  if (!anchorRect || typeof document === 'undefined') return null;
  const width = 208;
  let left = anchorRect.left;
  if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
  const top = anchorRect.bottom + 4;

  const item = (
    action: 'move' | 'add',
    title: string,
    hint: string,
    icon: React.ReactNode,
  ) => (
    <button
      key={action}
      type="button"
      className="nt-menu-item"
      style={{ alignItems: 'flex-start' }}
      onClick={() => onPick(action)}
    >
      <span style={{ marginTop: 1, display: 'inline-flex', color: 'var(--sh-ink-3)' }}>{icon}</span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 13 }}>{title}</span>
        <span style={{ display: 'block', fontSize: 11, color: 'var(--sh-ink-4)', marginTop: 1 }}>{hint}</span>
      </span>
    </button>
  );

  return createPortal(
    <div ref={ref} className="nt-menu" style={{ position: 'fixed', top, left, width, zIndex: 100 }}>
      {item(
        'move',
        'Move list',
        'Move to another list',
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
      )}
      {item(
        'add',
        'Add to another list',
        'Also show in another list',
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14" /></svg>,
      )}
    </div>,
    document.body,
  );
}

export default function NewTaskRow({
  task,
  showReviewed,
  taskTypes: taskTypesProp,
}: {
  task: NewTask;
  showReviewed: boolean;
  taskTypes?: TaskType[] | null;
}) {
  const qc = useQueryClient();
  const updateTask = useUpdateTask(null);
  const reviewTask = useReviewTask();
  const focusTask = useFocusTask();
  const tListId = (task as any).list_id || (task as any).list?.id || undefined;
  const tSpaceId = (task as any).space_id || (task as any).space?.id || undefined;
  const tFolderId = (task as any).folder_id || (task as any).folder?.id || undefined;
  const tTypeId = (task as any).task_type_id as string | undefined;
  const { data: taskTypesFallback } = useTaskTypes({
    listId: tListId,
    includeIds: tTypeId ? [tTypeId] : undefined,
  });
  const taskTypes = taskTypesProp ?? taskTypesFallback;
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const addToLists = useAddTaskToLists(task.id);
  // Opening a task sets activeTaskId → the global TaskDetailPanel renders on top of
  // this popup (which stays mounted underneath). See z-index note in globals.css.
  const setActiveTask = usePMStore((s) => s.setActiveTask);

  const homeTask = useHomeTask(task, { onOpen: () => setActiveTask(task.id) });

  const [editor, setEditor] = useState<Editor>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [fading, setFading] = useState(false);
  const [hidden, setHidden] = useState(false);

  const t = task as any;
  const assignees = (task.assignees || []) as Array<{ id: string; display_name?: string; email?: string }>;
  const assigneeIds = useMemo(() => assignees.map((a) => a.id), [assignees]);
  const priority = (t.priority as string) || 'none';
  const priDef = PRIORITIES.find((p) => p.key === priority);
  const breadcrumb = [t.space?.name, t.folder?.name, t.list?.name].filter(Boolean).join(' / ') || '';
  const listName = (t.list?.name as string | undefined) || '';
  const primaryListId = (t.list_id as string | undefined) || (t.list?.id as string | undefined) || null;
  const taskType = useMemo(() => {
    const joined = (t.task_type as TaskType | undefined) || null;
    if (joined?.id || joined?.name) return joined;
    const typeId = (t.task_type_id as string | null) || null;
    const typeKey = (t.task_type_key as string | null) || (joined as any)?.key || null;
    if (typeId && taskTypes) {
      const found = taskTypes.find((x) => x.id === typeId);
      if (found) return found;
    }
    if (typeKey && taskTypes) {
      const found = taskTypes.find((x) => x.key === typeKey);
      if (found) return found;
    }
    return null;
  }, [t.task_type, t.task_type_id, t.task_type_key, taskTypes]);
  const taskTypeColor = taskType?.color || (t.task_type_color as string | null) || null;
  const taskTypeName = taskType?.name || null;
  const isFocused = isTaskFocused(task);
  const isSubtask = !!t.parent_task_id;

  // Running-timer highlight + live total — mirrors TaskRow / DashboardTaskRow:
  // a per-task parallel timer owned by this row, or an active work-block run
  // on this task. Logged time and the live session are displayed separately.
  const timers = usePMStore((s) => s.timers);
  const { data: activeWB } = useActiveWorkBlockRun();
  const rowTimer = timers.find((x) => x.taskId === task.id) || null;
  const isWBRunForThisTask = !!activeWB && !activeWB.run.ended_at && activeWB.task.id === task.id;
  const isTiming = !!rowTimer || isWBRunForThisTask;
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
  const loggedSeconds = t.time_tracked || 0;
  const trackedText = loggedSeconds > 0 ? (formatTracked(loggedSeconds) || '<1m') : isTiming ? '0m' : null;

  // Optimistically patch both queue caches so a cell updates instantly, then let the
  // server be the source of truth (a refetch may legitimately drop the row — e.g.
  // assigning a task I created hands it off and it leaves my queue).
  const applyEdit = (patch: Record<string, unknown>) => {
    for (const key of [['new-tasks', false], ['new-tasks', true]] as const) {
      qc.setQueryData(key, (old: NewTask[] | undefined) =>
        Array.isArray(old) ? old.map((row) => (row.id === task.id ? { ...row, ...patch } : row)) : old);
    }
    updateTask.mutate({ id: task.id, ...patch } as any, {
      onSettled: () => qc.invalidateQueries({ queryKey: ['new-tasks'] }),
    });
  };

  const openEditor = (kind: Exclude<Editor, null>, e: React.MouseEvent) => {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
    setEditor(kind);
  };
  const closeEditor = () => { setEditor(null); setAnchorRect(null); };

  // Toggle the persistent "focus today" star. useFocusTask patches the day-planner /
  // my-tasks caches but not the new-tasks queue, so patch those here for an instant
  // flip; the mutation persists tasks.focused_at server-side.
  const onToggleFocus = (e: React.MouseEvent) => {
    e.stopPropagation();
    const focused = !isFocused;
    const focused_at = focused ? new Date().toISOString() : null;
    for (const key of [['new-tasks', false], ['new-tasks', true]] as const) {
      qc.setQueryData(key, (old: NewTask[] | undefined) =>
        Array.isArray(old) ? old.map((row) => (row.id === task.id ? { ...row, focused_at } : row)) : old);
    }
    focusTask.mutate({ id: task.id, focused });
  };

  const onToggleReview = () => {
    if (showReviewed) {
      // "Show reviewed" mode: toggle the flag in place, no removal.
      const next = !task.reviewed;
      qc.setQueryData(['new-tasks', true], (old: NewTask[] | undefined) =>
        Array.isArray(old) ? old.map((row) => (row.id === task.id ? { ...row, reviewed: next } : row)) : old);
      reviewTask.mutate({ taskId: task.id, reviewed: next });
      return;
    }
    // Default queue: ticking means "I've reviewed this" → fade out and drop.
    setFading(true);
    reviewTask.mutate(
      { taskId: task.id, reviewed: true },
      { onError: () => { setFading(false); setHidden(false); } },
    );
  };

  const onRowTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.propertyName === 'transform' && fading) setHidden(true);
  };

  if (hidden) return null;

  const checked = showReviewed ? !!task.reviewed : false;

  return (
    <div className="nt-row" data-fading={fading || undefined} data-tracking={isTiming || undefined} onTransitionEnd={onRowTransitionEnd}>
      <div className="nt-row-grid">
      {/* Review */}
      <div className="nt-cell nt-c-review">
        <button
          type="button"
          className="nt-check"
          data-checked={checked || undefined}
          aria-label={checked ? 'Mark as not reviewed' : 'Mark as reviewed'}
          title={checked ? 'Reviewed — click to undo' : 'Mark reviewed'}
          onClick={onToggleReview}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </button>
      </div>

      {/* Task */}
      <div className="nt-cell nt-c-task">
        <div className="nt-task-main">
          <button
            type="button"
            className="nt-focus-star"
            data-active={isFocused || undefined}
            aria-label={isFocused ? 'Focused for today — click to remove' : 'Focus today'}
            title={isFocused ? 'Focused for today — click to remove' : 'Focus today'}
            onClick={onToggleFocus}
          >
            {isFocused ? '★' : '☆'}
          </button>
          <GoalTaskFlag taskId={task.id} />
          <TaskRelationshipsButton task={task as any} />
          <div className="nt-task-text">
            {isSubtask && t.parent_task && (
              <button
                type="button"
                className="lv-parent-ref"
                onClick={(e) => { e.stopPropagation(); setActiveTask(t.parent_task!.id); }}
                title={`Parent task: ${t.parent_task.title}`}
              >
                <span aria-hidden>↳</span>
                <span className="lv-parent-ref-title">{t.parent_task.title}</span>
              </button>
            )}
            <button type="button" className="nt-title" title={`Open "${t.title}"`} onClick={() => setActiveTask(task.id)}>{t.title}</button>
            <TaskLocation task={task} />
            {(isTiming || trackedText) && (
              <div className="nt-timetrack">
                {isTiming && (
                  <span
                    className="nt-live"
                    title="Timer running"
                  >
                    <span className="relative inline-flex h-1.5 w-1.5">
                      <span
                        className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                        style={{ background: '#34d399' }}
                      />
                      <span
                        className="relative inline-flex h-1.5 w-1.5 rounded-full"
                        style={{ background: '#10b981' }}
                      />
                    </span>
                    {formatClock(tickElapsed)}
                  </span>
                )}
                {trackedText && (
                  <span
                    className="nt-tracked"
                    title={`Time logged: ${trackedText}`}
                  >
                    {trackedText}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* List — current home list; menu offers Move list / Add to another list */}
      <div className="nt-cell nt-c-list">
        <button
          type="button"
          className="nt-cellbtn"
          title={breadcrumb ? `List: ${breadcrumb}` : 'Choose list action'}
          onClick={(e) => openEditor('listmenu', e)}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flex: 'none', color: 'var(--sh-ink-4)' }}>
            <path d="M9 11l3 3L22 4" />
            <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" />
          </svg>
          {listName ? (
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{listName}</span>
          ) : (
            <span className="nt-placeholder">List</span>
          )}
        </button>
      </div>

      {/* Assignee */}
      <div className="nt-cell nt-c-assignee">
        <button type="button" className="nt-cellbtn" onClick={(e) => openEditor('assignee', e)}>
          {assignees.length === 0 ? (
            <span className="nt-placeholder">Assign</span>
          ) : (
            <span className="nt-avatars">
              {assignees.slice(0, 3).map((a) => (
                <span
                  key={a.id}
                  className="nt-ava"
                  style={{ background: avatarColor(a.display_name || a.email || a.id) }}
                  title={a.display_name || a.email}
                >
                  {initialOf(a.display_name || a.email)}
                </span>
              ))}
              {assignees.length > 3 && <span className="nt-ava nt-ava-more">+{assignees.length - 3}</span>}
            </span>
          )}
        </button>
      </div>

      {/* Priority */}
      <div className="nt-cell nt-c-priority">
        <button type="button" className="nt-cellbtn" onClick={(e) => openEditor('priority', e)}>
          {priority === 'none' ? (
            <span className="nt-placeholder">Priority</span>
          ) : (
            <>
              <span className="nt-pri-dot" style={{ background: priDef?.color }} />
              <span>{priDef?.label}</span>
            </>
          )}
        </button>
      </div>

      {/* Status (self-contained picker) */}
      <div className="nt-cell nt-c-status">
        <TaskStatusPicker
          value={t.status}
          originalStatus={(t.metadata as any)?.original_status}
          spaceId={tSpaceId}
          folderId={tFolderId}
          listId={tListId}
          onChange={(key) => applyEdit({ status: key })}
          buttonClassName="nt-cellbtn nt-status-btn"
        />
      </div>

      {/* Task type — editable picker right after status */}
      <div className="nt-cell nt-c-type">
        <TaskTypeDropdown
          taskTypes={taskTypes ?? []}
          current={taskType}
          onChange={(nt) => applyEdit({ task_type_id: nt.id, task_type: nt })}
          trigger={
            <span
              className="nt-cellbtn"
              title={taskTypeName ? `Task type: ${taskTypeName}` : 'Set task type'}
            >
              {taskTypeName ? (
                <>
                  {taskTypeColor && (
                    <span className="nt-pri-dot" style={{ background: taskTypeColor }} aria-hidden />
                  )}
                  <span className="nt-type-name">{taskTypeName}</span>
                </>
              ) : (
                <span className="nt-placeholder">Type</span>
              )}
            </span>
          }
        />
      </div>

      {/* Due date — first of the dates: the deadline drives triage urgency */}
      <div className="nt-cell nt-c-date">
        <button type="button" className="nt-cellbtn" title={t.due_date ? `Due: ${fmtDateCell(t.due_date)}` : 'Set due date'} onClick={(e) => openEditor('due', e)}>
          {t.due_date ? <span>{fmtDateCell(t.due_date)}</span> : <span className="nt-placeholder">—</span>}
        </button>
      </div>

      {/* Start date */}
      <div className="nt-cell nt-c-date">
        <button type="button" className="nt-cellbtn" title={t.start_date ? `Start: ${fmtDateCell(t.start_date)}` : 'Set start date'} onClick={(e) => openEditor('start', e)}>
          {t.start_date ? <span>{fmtDateCell(t.start_date)}</span> : <span className="nt-placeholder">—</span>}
        </button>
      </div>

      {/* Work date */}
      <div className="nt-cell nt-c-date">
        <MoveButtons h={homeTask} title={task.title} className="nt-cellbtn nt-move-button" />
        <button type="button" className="nt-cellbtn" title={t.work_date ? `Work: ${fmtDateCell(t.work_date)}` : 'Set work date'} onClick={(e) => openEditor('work', e)}>
          {t.work_date ? <span>{fmtDateCell(t.work_date)}</span> : <span className="nt-placeholder">—</span>}
        </button>
      </div>

      {/* Estimate — last: useful metadata once what/where/who/when is settled */}
      <div className="nt-cell nt-c-estimate">
        <button type="button" className="nt-cellbtn" onClick={(e) => openEditor('estimate', e)}>
          {t.time_estimate ? <span>{formatDuration(t.time_estimate)}</span> : <span className="nt-placeholder">Estimate</span>}
        </button>
      </div>

      </div>

      {homeTask.days}
      {homeTask.dialogs}

      {/* ---- editors (rendered outside the grid so fixed popovers don't shift columns) ---- */}
      {editor === 'assignee' && (
        <AssigneePicker
          taskId={task.id}
          currentAssigneeIds={assigneeIds}
          anchorRect={anchorRect}
          onChange={(ids) => applyEdit({ assignee_ids: ids })}
          onClose={closeEditor}
        />
      )}
      {editor === 'priority' && (
        <PriorityMenu
          anchorRect={anchorRect}
          value={priority}
          onPick={(p) => { applyEdit({ priority: p }); closeEditor(); }}
          onClose={closeEditor}
        />
      )}
      {editor === 'estimate' && (
        <EstimatePopover
          anchorRect={anchorRect}
          value={(t.time_estimate as number | null) ?? null}
          onApply={(mins) => { applyEdit({ time_estimate: mins }); closeEditor(); }}
          onClose={closeEditor}
        />
      )}
      {editor === 'work' && (
        <DatePicker anchorRect={anchorRect} value={t.work_date ?? null} mode="datetime" onChange={(v) => applyEdit({ work_date: v })} onClose={closeEditor} />
      )}
      {editor === 'start' && (
        <DatePicker anchorRect={anchorRect} value={t.start_date ?? null} mode="datetime" onChange={(v) => applyEdit({ start_date: v })} onClose={closeEditor} />
      )}
      {editor === 'due' && (
        <DatePicker anchorRect={anchorRect} value={t.due_date ?? null} mode="datetime" onChange={(v) => applyEdit({ due_date: v })} onClose={closeEditor} />
      )}
      {editor === 'listmenu' && (
        <ListMenu
          anchorRect={anchorRect}
          onPick={(action) => {
            if (!anchorRect) { closeEditor(); return; }
            setEditor(action === 'move' ? 'movelist' : 'addlist');
          }}
          onClose={closeEditor}
        />
      )}
      {editor === 'movelist' && workspaceId && anchorRect && typeof document !== 'undefined' && createPortal(
        <div>
          <ListPickerCombobox
            anchorRect={anchorRect}
            workspaceId={workspaceId}
            selectedListId={primaryListId}
            selectedListName={listName || null}
            initialSpaceId={null}
            open
            onOpenChange={(open) => { if (!open) closeEditor(); }}
            onChange={(newListId) => {
              if (newListId !== primaryListId) applyEdit({ list_id: newListId });
              closeEditor();
            }}
            renderTrigger={() => <span aria-hidden className="block h-0 w-0" />}
          />
        </div>,
        document.body,
      )}
      {editor === 'addlist' && workspaceId && anchorRect && typeof document !== 'undefined' && createPortal(
        <div>
          <ListPickerCombobox
            anchorRect={anchorRect}
            workspaceId={workspaceId}
            selectedListId={null}
            selectedListName={null}
            initialSpaceId={null}
            open
            onOpenChange={(open) => { if (!open) closeEditor(); }}
            onChange={(newListId) => {
              if (newListId === primaryListId) { closeEditor(); return; }
              addToLists.mutate([newListId]);
              closeEditor();
            }}
            renderTrigger={() => <span aria-hidden className="block h-0 w-0" />}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
