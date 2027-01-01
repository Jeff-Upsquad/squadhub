import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePMStore, type ListGroupBy } from '../stores/pmStore';
import { useAuthStore } from '../stores/authStore';
import { useTabsStore } from '../stores/tabsStore';
import { buildHomeSnapshot } from '../lib/tabSnapshots';
import { usePersonalList, useTasks, useUpdateTask } from '../hooks/useTasks';
import { useTaskWorkflowCatalog } from '../hooks/useTaskWorkflowCatalog';
import { groupTasksByStage, statusesFromCatalog } from '../lib/stageWorkflow';
import { useTaskTypes } from '../hooks/useTaskTypes';
import { useCompletionGate } from '../hooks/useCompletionGate';
import { useListViews } from '../hooks/useListViews';
import {
  LIST_GROUP_BY_OPTIONS,
  SORT_BY_OPTIONS,
  buildFocusTodayGroup,
  filterWithSubtasks,
  groupTasks as groupTasksGeneric,
  isTaskCompleted,
  isTaskFocused,
  nestSubtasks,
  partitionByCompletion,
  sortByCreationOrder,
  sortTasks,
  type SortBy,
} from '../lib/taskGrouping';
import { EMPTY_FILTER, filterTasks, type TaskFilterState } from '../lib/filters';
import { formatWhen, shortWhen } from '../views/app/pm/taskHelpers';
import AssigneePicker from '../views/app/pm/AssigneePicker';
import type { SpaceStatus, Task } from '@squadhub/shared';
import { flag, PRIORITY, QIcon } from './qx';
import RailCard from './qx/RailCard';
import '../styles/screens/rail-tasks.css';

/**
 * Floating "My Tasks" quick-view — opened by hovering the rail's tasks button.
 * Mirrors the My Tasks section (the private personal list rendered through the
 * same grouping/sorting pipeline as ListPage/ListView): group + sort come from
 * the list's active saved view, falling back to status/manual exactly like the
 * section does. Clicking a row opens it in a new tab backed by the My Tasks
 * view and closes the panel.
 */

const MAX_ROWS_PER_GROUP = 7;

/** "By status, in your own order": how the card is arranged, same as the page. */
function arrangement(groupBy: ListGroupBy, sortBy: SortBy): string {
  const name = (options: { value: string; label: string }[], value: string) =>
    (options.find((o) => o.value === value)?.label ?? value).toLowerCase();
  const group = groupBy === 'none' ? 'All together' : groupBy === 'status' ? 'By status' : `By ${name(LIST_GROUP_BY_OPTIONS, groupBy)}`;
  return `${group}, ${sortBy === 'manual' ? 'in your own order' : `sorted by ${name(SORT_BY_OPTIONS, sortBy)}`}`;
}

/** The date that matters most: the due date, else the work date. */
function dateOf(task: Task): { text: string; late: boolean } | null {
  const date = task.due_date || task.work_date;
  if (!date) return null;
  const when = formatWhen(date);
  return { text: shortWhen(when.text), late: when.state === 'overdue' && !isTaskCompleted(task) };
}

function PreviewRow({ task, listId, onOpen, onGateOpenChange }: {
  task: Task;
  listId: string;
  onOpen: (t: Task) => void;
  /** Told while this row is asking something. */
  onGateOpenChange: (open: boolean) => void;
}) {
  const updateTask = useUpdateTask(listId);
  const done = isTaskCompleted(task);
  const date = dateOf(task);
  const pri = PRIORITY[task.priority || 'none'];
  // Same completion gate as every other checkbox surface (subtask/checklist
  // block + no-assignee prompt) instead of a direct status write.
  const gate = useCompletionGate({
    onComplete: (taskId, assigneeIds) => {
      const payload: Record<string, unknown> = { id: taskId, status: 'done' };
      if (assigneeIds) {
        payload.assignee_ids = assigneeIds;
        if (listId) payload.list_id = listId;
      }
      updateTask.mutate(payload as any);
    },
  });
  const currentUser = useAuthStore((s) => s.user);

  // The people picker is portaled out of this card, so the card stops being the
  // hovered element the moment it covers the cursor. Tell the card while any
  // question is open so it stays until the user decides.
  const gateOpen = !!(gate.incomplete || gate.noAssignee || gate.assignAnchor);
  useEffect(() => {
    if (!gateOpen) return;
    onGateOpenChange(true);
    return () => onGateOpenChange(false);
  }, [gateOpen, onGateOpenChange]);

  const label = done ? 'Mark as not done' : 'Mark as done';
  return (
    <>
      <div className="zr" data-d={flag(done)} role="button" tabIndex={0} title="Open task" onClick={() => onOpen(task)}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(task); }}>
        <button
          type="button" className="zcb" data-on={flag(done)} aria-label={label} title={label}
          onClick={(e) => {
            e.stopPropagation();
            if (done) updateTask.mutate({ id: task.id, status: 'todo' });
            else void gate.requestComplete(task, e);
          }}
        >
          <QIcon n="check" s={13} w={3} />
        </button>
        <a><b className="el">{task.title}</b></a>
        {pri && <em><u style={{ background: pri.color }} />{pri.label}</em>}
        <span className="du" data-l={flag(date?.late)}>{date?.text}</span>
      </div>
      {gate.incomplete && (
        <div className="gt" role="alertdialog">
          <b>{openItemsLine(gate.incomplete.subtasks, gate.incomplete.checklist)}</b>
          <p>Finish them first, then mark this task as done.</p>
          <div>
            <button type="button" className="pi k" onClick={() => { gate.closeIncomplete(); onOpen(task); }}>View task</button>
            <button type="button" className="pi" onClick={gate.closeIncomplete}>Close</button>
          </div>
        </div>
      )}
      {gate.noAssignee && (
        <div className="gt" role="alertdialog">
          <b>No one is on this task</b>
          <p>Who should get the credit for it?</p>
          <div>
            {currentUser?.id && <button type="button" className="pi k" onClick={() => gate.assignToMe(task.id, currentUser.id)}>Assign to me</button>}
            <button type="button" className="pi" onClick={gate.moveToAssignOther}>Someone else</button>
            <button type="button" className="pi" onClick={() => gate.completeAnyway(task.id)}>Complete anyway</button>
          </div>
        </div>
      )}
      {/* Portaled to <body> so nothing between the row and the window can clip it. */}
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

function openItemsLine(subtasks: number, items: number): string {
  const parts: string[] = [];
  if (subtasks) parts.push(`${subtasks} ${subtasks === 1 ? 'subtask' : 'subtasks'}`);
  if (items) parts.push(`${items} checklist ${items === 1 ? 'item' : 'items'}`);
  return `${parts.join(' and ')} still open`;
}

export default function TasksPreviewPanel({ onClose, onHoverEnter, onHoverLeave, onOpenSection }: {
  onClose: () => void;
  /** Kept open while the pointer moves from the rail icon into the panel. */
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
  /** Navigate to the full My Tasks section. */
  onOpenSection: () => void;
}) {
  const fadingTaskIds = usePMStore((s) => s.fadingTaskIds);
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const myTasksOnly = usePMStore((s) => s.myTasksOnly);
  const focusTodayScope = usePMStore((s) => s.focusTodayScope);
  const currentUserId = useAuthStore((s) => s.user?.id);
  // Finished groups start closed; a click on the heading flips any group.
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});

  // Hover-close guard while a row is asking something (see PreviewRow), so the
  // 260ms close timer cannot take the question away mid-decision.
  const openGateCount = useRef(0);
  const pointerInside = useRef(false);
  const [gatePopupOpen, setGatePopupOpen] = useState(false);
  const handleGateOpenChange = useCallback((open: boolean) => {
    openGateCount.current = Math.max(0, openGateCount.current + (open ? 1 : -1));
    const any = openGateCount.current > 0;
    setGatePopupOpen(any);
    // Opening cancels a close already armed; the last one closing re-arms it
    // only if the pointer really left (a pointerenter fires and cancels this
    // again when removing the popup puts the panel back under the cursor).
    if (any) onHoverEnter?.();
    else if (!pointerInside.current) onHoverLeave?.();
  }, [onHoverEnter, onHoverLeave]);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  const { data: personal } = usePersonalList();
  const listId = personal?.list.id ?? null;
  const spaceId = personal?.space.id ?? null;

  // Same saved-view resolution as ListPage: last-opened tab, else default, else first.
  const { data: views = [] } = useListViews(listId);
  const activeViewIdByList = usePMStore((s) => s.activeViewIdByList);
  const activeView = useMemo(() => {
    if (!views.length) return null;
    const savedId = listId ? activeViewIdByList[listId] : null;
    return views.find((v) => v.id === savedId) || views.find((v) => v.is_default) || views[0];
  }, [views, activeViewIdByList, listId]);

  const groupBy = (activeView?.config?.groupBy ?? 'status') as ListGroupBy;
  const sortBy = (activeView?.config?.sortBy ?? 'manual') as SortBy;
  const filters = (activeView?.config?.filters ?? EMPTY_FILTER) as TaskFilterState;
  // Same stages as the page.
  const { defs } = useTaskWorkflowCatalog({ spaceId, listId });
  const statuses: SpaceStatus[] = useMemo(() => statusesFromCatalog(defs, spaceId || ''), [defs, spaceId]);

  // Same fetch + nesting as ListView.
  const { data: flatTasks, isLoading } = useTasks(listId, { includeSubtasks: true });
  const { data: taskTypes } = useTaskTypes();
  const tasks = useMemo(() => nestSubtasks(flatTasks ?? []), [flatTasks]);

  // Same per-list ephemeral toggles the section uses.
  const listScopeKey = listId ? `list:${listId}` : '';
  const focusToday = !!(listScopeKey && focusTodayScope[listScopeKey]);

  // Same filter + sort pipeline as ListView (subtask-aware, no search box here).
  const filteredTasks = useMemo(() => {
    const matches = (t: Task): boolean => {
      if (filterTasks([t], filters, tz).length === 0) return false;
      if (myTasksOnly) {
        if (!currentUserId) return false;
        const assignees = (t.assignees || []) as { id: string }[];
        if (!assignees.some((a) => a.id === currentUserId)) return false;
      }
      if (focusToday && !isTaskFocused(t)) return false;
      return true;
    };
    let arr = filterWithSubtasks(tasks, matches);
    arr = sortBy !== 'manual' ? sortTasks(arr, sortBy) : sortByCreationOrder(arr);
    return arr;
  }, [tasks, filters, myTasksOnly, currentUserId, tz, focusToday, sortBy]);

  const { open: openTasks, completed: completedTasks } = useMemo(
    () => partitionByCompletion(filteredTasks, fadingTaskIds),
    [filteredTasks, fadingTaskIds],
  );

  const focusGroup = useMemo(() => {
    if (focusToday) return null;
    return buildFocusTodayGroup(openTasks, sortBy);
  }, [openTasks, focusToday, sortBy]);

  const focusDone = completedTasks.filter(isTaskFocused).length;

  const statusGroups = useMemo(() => {
    if (groupBy !== 'status') return null;
    const byStage = groupTasksByStage(filteredTasks, statuses, fadingTaskIds);
    return sortBy === 'manual' ? byStage : byStage.map((g) => ({ ...g, tasks: sortTasks(g.tasks, sortBy) }));
  }, [filteredTasks, statuses, groupBy, fadingTaskIds, sortBy]);

  const genericGroups = useMemo(() => {
    if (groupBy === 'status' || groupBy === 'none') return null;
    return groupTasksGeneric(openTasks, groupBy, tz, fadingTaskIds, taskTypes).filter((g) => g.tasks.length > 0);
  }, [openTasks, groupBy, tz, fadingTaskIds, taskTypes]);

  const openTask = (t: Task) => {
    // Same as the inbox panel: back the detail overlay with a My Tasks tab so
    // closing it lands somewhere sensible, preserving the current tab.
    useTabsStore.getState().openInNewTab(buildHomeSnapshot('my-tasks'));
    setActiveTask(t.id);
    onClose();
  };

  const groups = useMemo(() => {
    const list: { key: string; label: string; tasks: Task[]; closed?: boolean }[] = statusGroups
      ? statusGroups.map(({ status, tasks: rows }) => ({ key: status.id, label: status.name, tasks: rows, closed: rows.every(isTaskCompleted) }))
      : [
        ...(groupBy === 'none'
          ? [{ key: 'all', label: 'All tasks', tasks: openTasks }]
          : (genericGroups ?? []).map((g) => ({ key: g.key, label: g.label, tasks: g.tasks }))),
        { key: 'completed', label: 'Completed', tasks: completedTasks, closed: true },
      ];
    // Focused tasks are already in the card at the top.
    const inFocus = new Set(focusGroup?.tasks.map((t) => t.id));
    return list
      .map((g) => ({ ...g, tasks: g.tasks.filter((t) => !inFocus.has(t.id)) }))
      .filter((g) => g.tasks.length > 0);
  }, [statusGroups, genericGroups, groupBy, openTasks, completedTasks, focusGroup]);

  const renderRows = (rows: Task[]) => (
    <>
      {rows.slice(0, MAX_ROWS_PER_GROUP).map((t) => (
        <PreviewRow key={t.id} task={t} listId={listId!} onOpen={openTask} onGateOpenChange={handleGateOpenChange} />
      ))}
      {rows.length > MAX_ROWS_PER_GROUP && (
        <button type="button" className="mr" onClick={onOpenSection}>{rows.length - MAX_ROWS_PER_GROUP} more, open My Tasks</button>
      )}
    </>
  );

  return (
    <RailCard
      title="My Tasks" count={openTasks.length} look="qx-rtk" onClose={onClose}
      onPointerEnter={() => { pointerInside.current = true; onHoverEnter?.(); }}
      onPointerLeave={() => { pointerInside.current = false; if (!gatePopupOpen) onHoverLeave?.(); }}
      actions={[{ icon: 'open', label: 'Open My Tasks', onClick: onOpenSection }]}
    >
      <p className="zs1">{arrangement(groupBy, sortBy)}</p>
      <div className="zb sc">
        {focusGroup && (
          <section className="zg1 zw">
            <header>Focus today<strong>{focusDone}<i>/{focusDone + focusGroup.tasks.length}</i></strong></header>
            {renderRows(focusGroup.tasks)}
          </section>
        )}
        {groups.map((g) => {
          const open = flipped[g.key] ? !!g.closed : !g.closed;
          const toggle = () => setFlipped((f) => ({ ...f, [g.key]: !f[g.key] }));
          return (
            <section key={g.key} className="zg1">
              <header role="button" tabIndex={0} aria-expanded={open} onClick={toggle} onKeyDown={(e) => { if (e.key === 'Enter') toggle(); }}>
                {g.label}<i>{g.tasks.length}</i>{!open && <QIcon n="right" s={15} w={2.2} />}
              </header>
              {open && renderRows(g.tasks)}
            </section>
          );
        })}
        {!focusGroup && groups.length === 0 && (
          <div className="zn">{isLoading && !flatTasks ? 'Loading…' : <><b>No tasks yet</b>Tasks you add to My Tasks show up here.</>}</div>
        )}
      </div>
    </RailCard>
  );
}
