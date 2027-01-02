import { SubtaskMoveButton } from '../home/SubtaskMovePicker';
import { showToast } from '../../../components/Toast';
import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from 'react';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { usePMStore } from '../../../stores/pmStore';
import { useDeepLinkStore } from '../../../lib/deepLinks';
import { isPlaceholderStatus } from '../../../lib/stageWorkflow';
import { useTask, useUpdateTask, useDeleteTask, useTaskComments, useAddComment, useCreateTask, useTaskLists, useAddTaskToLists, useRemoveTaskFromList, useTaskActivity, useDispatchBuild } from '../../../hooks/useTasks';
import { useClearTaskNotifications } from '../../../hooks/useClearTaskNotifications';
import { useFocusTask } from '../../../hooks/useDayPlanner';
import { isTaskFocused } from '../../../lib/taskGrouping';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import { useAuthStore } from '../../../stores/authStore';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import TaskTypeDropdown from '../../../components/pm/TaskTypeDropdown';
import {
  useChecklists,
  useCreateChecklist,
  useDeleteChecklist,
  useCreateChecklistItem,
  useUpdateChecklistItem,
  useDeleteChecklistItem,
} from '../../../hooks/useChecklists';
import api from '../../../services/api';
import type { Task, TaskChecklist, SpaceStatus, TaskType, TaskTypeField, TaskMetadata, TaskPriority, TaskStatusKey, TaskRecurrence } from '@squadhub/shared';
import { getTaskStatusDef, describeTaskRecurrence, CLIENT_SOURCE_LABELS, WORKSPACE_STAGES, type TaskClientSource } from '@squadhub/shared';
import AssigneePicker from './AssigneePicker';
import NoAssigneeCompleteDialog from './NoAssigneeCompleteDialog';
import IncompleteItemsDialog from './IncompleteItemsDialog';
import DatePicker from './DatePicker';
import RepeatPicker from './RepeatPicker';
import { groupDesignFields, statusIsComplete } from './taskHelpers';
import EmergencyConfirm from './EmergencyConfirm';
import StageStatusRow from './StageStatusRow';
import { useTaskWorkflowCatalog, findTaskStatusDef } from '../../../hooks/useTaskWorkflowCatalog';
import ListPickerCombobox from './ListPickerCombobox';
import LabelPicker from './LabelPicker';
import { useDetachLabel } from '../../../hooks/useLabels';
import TaskAttachments, { type TaskAttachmentsHandle } from './TaskAttachments';
import { useTaskAttachments } from '../../../hooks/useTaskAttachments';
import { usePanelFileDrop } from './usePanelFileDrop';
import { linkifyText } from '../../../lib/linkify';
import { URL_PATTERN, splitTrailingPunct, toHref } from '../../../lib/urlPattern';
import { openExternalUrl } from '../../../lib/openExternal';
import SopBreachReportModal from '../../../components/sop/SopBreachReportModal';
import SopFlagDetailModal from '../../../components/sop/SopFlagDetailModal';
import WorkBlockSections from './WorkBlockSections';
import {
  useStartWorkBlockRun,
  useStopWorkBlockRun,
  useActiveWorkBlockRun,
  useRecordWorkBlockCompletion,
  useOpenWorkBlockTaskTime,
  useUpsertWorkBlockConfig,
} from '../../../hooks/useWorkBlocks';
import { useFolder } from '../../../hooks/useFolderTasks';
import { isDesignStatusListName } from '../../../lib/designSpaceLists';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useLearningStore } from '../../../stores/learningStore';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { GoalTaskFlag } from '../goals/GoalIntegration';
import { useGoalsUI } from '../goals/goalsStore';
import FocusStarButton from '../../../components/pm/FocusStarButton';
import EstimatePopover from '../../../components/pm/EstimatePopover';
import RecurrenceDurationConfirm from '../../../components/pm/RecurrenceDurationConfirm';
import LogTimePopover from '../../../components/pm/LogTimePopover';
import { formatDuration } from '../../../lib/timeDuration';
import { justStarted } from '../../../hooks/justStarted';
import { formatClock } from '../../../lib/formatDuration';
import AddEntrySplitButton from './AddEntrySplitButton';
import TaskDetailMoreMenu from './TaskDetailMoreMenu';
import { TaskSnoozeButton } from './TaskSnooze';
import TaskRelationshipsModal from '../../../components/pm/TaskRelationshipsModal';
import { avatarColor, initialOf } from './taskPeople';
import TaskPanelComments from './TaskPanelComments';
import { useSwipeBack } from '../../../hooks/useSwipeBack';
import { PanelIcon, PanelSection } from './taskPanelUi';
import SubtaskRow, { Equaliser, SubtaskTotalTime, type PanelSubtask, type RowPopup } from './SubtaskRow';
import { isClosedStatus, subtaskCode, subtaskPosition, subtaskSectionsOf } from '../../../lib/subtasks';
import { useTaskSnoozes } from '../../../hooks/useTaskSnoozes';

// Build-agent ⚡ "Build now" button — PAUSED (user instruction, 2026-10-18).
// Flip to true to re-show it in both panel headers. The server-side agent
// API and SOP stay in place but dormant while this is false.
const BUILD_AGENT_UI_ENABLED = false;

function formatTracked(seconds: number | null | undefined): string {
  if (!seconds) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  if (m) return `${m}m`;
  return `${s}s`;
}

function formatCreatedAt(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const date = d.toLocaleDateString([], sameYear
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${date} · ${time}`;
}

const PRIORITY_LABEL: Record<TaskPriority, string | null> = {
  emergency: 'EMG',
  top: 'TOP',
  urgent: 'P0',
  high: 'P1',
  normal: 'P2',
  low: 'P3',
  none: null,
};

const PRIORITY_NAME: Record<TaskPriority, string> = {
  emergency: 'Emergency',
  top: 'Top Priority',
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
  none: 'None',
};

function formatDueRelative(iso: string | null | undefined): { text: string; accent: boolean } {
  if (!iso) return { text: 'No due date', accent: false };
  // Date-only strings ("YYYY-MM-DD") must be parsed as LOCAL dates — otherwise
  // new Date(...) interprets them as UTC midnight and shifts them by the local
  // timezone offset (e.g. in IST they render as 05:30 the same day).
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const d = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(iso);
  const isDateOnly = !!dateOnlyMatch;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const delta = Math.round((that - today) / 86_400_000);
  const hasTime = !isDateOnly && !(d.getHours() === 0 && d.getMinutes() === 0);
  const time = hasTime
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })
    : '';
  let prefix = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  if (delta === 0) prefix = 'Today';
  else if (delta === 1) prefix = 'Tomorrow';
  else if (delta === -1) prefix = 'Yesterday';
  const text = time ? `${prefix} · ${time}` : prefix;
  return { text, accent: delta <= 0 };
}

/** A date as the desktop panel shows it: the day, and how far off it is. A range
 *  is only late once its `end` has passed. */
function dateFact(iso: string | null | undefined, done = false, end?: string | null): { main: string; sub: string; late: boolean } {
  if (!iso) return { main: '', sub: '', late: false };
  const day = (v: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v);
    return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  };
  const delta = day(iso);
  const [label, time = ''] = formatDueRelative(iso).text.split(' · ');
  const past = end ? day(end) : delta;
  if (past < 0) return { main: label, sub: done ? '' : `${-past} day${past === -1 ? '' : 's'} late`, late: !done };
  return { main: label, sub: delta > 1 ? `in ${delta} days` : delta >= 0 ? time : '', late: false };
}

// ── Activity feed rendering ────────────────────────────────────────────────
const ACTIVITY_FIELD_LABEL: Record<string, string> = {
  due_date: 'due date', work_date: 'work start date', start_date: 'start date',
};

function fmtEstimate(m: unknown): string {
  if (m == null) return 'none';
  const mins = Number(m);
  if (!Number.isFinite(mins)) return String(m);
  const h = Math.floor(mins / 60);
  const min = mins % 60;
  return h ? (min ? `${h}h ${min}m` : `${h}h`) : `${min}m`;
}

// time_tracked ("Logged") is stored in SECONDS, unlike time_estimate (minutes).
function fmtSeconds(s: unknown): string {
  const secs = Number(s);
  if (!Number.isFinite(secs) || secs <= 0) return 'none';
  const totalMin = Math.round(secs / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

function fmtDateValue(v: unknown): string {
  if (!v) return 'none';
  const { text } = formatDueRelative(String(v));
  return text;
}

// Entity events carry {id, name} (assignee/label/list/type) or {id, title}
// (subtask), or {name} (attachment). Pull a display string from any of them.
function entityName(v: unknown): string {
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return (o.name as string) || (o.title as string) || '—';
  }
  return v == null ? 'none' : String(v);
}

// Checklist payloads carry {id, title} (checklist) or {id, content} (item).
function checklistName(v: unknown): string {
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return (o.title as string) || (o.content as string) || (o.name as string) || '—';
  }
  return v == null ? 'none' : String(v);
}

// Virtual time_logged payload folded in by GET /pm/tasks/:id/activity:
// {duration_seconds, started_at, stopped_at, source, note, edited}.
function fmtClock(v: unknown): string {
  if (!v) return '';
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function timeSourceLabel(s: unknown): string {
  if (s === 'manual') return 'manually';
  if (s === 'work_block') return 'via time block';
  return 'via timer';
}

type ActivityForRender = {
  event_type: string;
  field: string | null;
  old_value: unknown;
  new_value: unknown;
  user: { display_name: string | null; email: string | null } | null;
};

// Map one activity entry to a feed icon + sentence. Bold actor + the changed value.
function renderActivity(e: ActivityForRender): { icon: string; body: React.ReactNode } {
  const actor = <b>{e.user?.display_name || e.user?.email || 'Someone'}</b>;
  const dim = (s: React.ReactNode) => <span className="text-[color:var(--sh-ink-3)]">{s}</span>;
  const line = (verb: React.ReactNode, val?: React.ReactNode): React.ReactNode => (
    <>{actor} {dim(verb)}{val != null ? <> <b>{val}</b></> : null}</>
  );

  switch (e.event_type) {
    case 'created': return { icon: '○', body: line('created the task') };
    case 'comment': return { icon: '○', body: line('commented') };
    case 'subtask_added': return { icon: '◇', body: line('added subtask', entityName(e.new_value)) };
    case 'assignee_added': return {
      icon: '◉',
      body: (e.new_value as { source?: string } | null)?.source === 'time_tracked'
        ? line('was added as an assignee from time tracked')
        : line('assigned', entityName(e.new_value)),
    };
    case 'assignee_removed': return { icon: '◎', body: line('unassigned', entityName(e.old_value)) };
    case 'label_added': return { icon: '◆', body: line('added label', entityName(e.new_value)) };
    case 'label_removed': return { icon: '◇', body: line('removed label', entityName(e.old_value)) };
    case 'attachment_added': return { icon: '▣', body: line('attached', entityName(e.new_value)) };
    case 'moved': return { icon: '→', body: line('moved to', entityName(e.new_value)) };
    case 'subtask_removed': return { icon: '◇', body: line('removed subtask', entityName(e.old_value)) };
    case 'subtask_completed': return { icon: '✓', body: line('completed subtask', entityName(e.new_value)) };
    case 'subtask_reopened': return { icon: '◇', body: line('reopened subtask', entityName(e.new_value)) };
    case 'list_link_added': return { icon: '→', body: line('added to list', entityName(e.new_value)) };
    case 'list_link_removed': return { icon: '←', body: line('removed from list', entityName(e.old_value)) };
    case 'attachment_removed': return { icon: '▢', body: line('removed attachment', entityName(e.old_value)) };
    case 'comment_deleted': return { icon: '○', body: line('deleted a comment') };
    case 'focus_set': return { icon: '★', body: line('focused this task') };
    case 'focus_cleared': return { icon: '☆', body: line('removed focus') };
    case 'snooze_set': return { icon: '◔', body: line('snoozed this task') };
    case 'snooze_cleared': return { icon: '○', body: line('cleared snooze') };
    case 'reviewed': return { icon: '✓', body: line('marked as reviewed') };
    case 'unreviewed': return { icon: '○', body: line('marked as not reviewed') };
    case 'checklist_added': return { icon: '☑', body: line('added checklist', checklistName(e.new_value)) };
    case 'checklist_renamed': return {
      icon: '☑',
      body: <>{actor} {dim('renamed checklist')} <b>{checklistName(e.old_value)}</b> {dim('to')} <b>{checklistName(e.new_value)}</b></>,
    };
    case 'checklist_removed': return { icon: '☑', body: line('removed checklist', checklistName(e.old_value)) };
    case 'checklist_item_added': return { icon: '＋', body: line('added checklist item', checklistName(e.new_value)) };
    case 'checklist_item_completed': return { icon: '✓', body: line('checked off', checklistName(e.new_value)) };
    case 'checklist_item_reopened': return { icon: '○', body: line('reopened', checklistName(e.new_value)) };
    case 'checklist_item_renamed': return {
      icon: '○',
      body: <>{actor} {dim('renamed checklist item')} <b>{checklistName(e.old_value)}</b> {dim('to')} <b>{checklistName(e.new_value)}</b></>,
    };
    case 'checklist_item_updated': return { icon: '○', body: line('updated checklist item', checklistName(e.new_value)) };
    case 'checklist_item_removed': return { icon: '－', body: line('removed checklist item', checklistName(e.old_value)) };
    case 'time_logged': {
      const v = (e.new_value || {}) as {
        duration_seconds?: number; started_at?: string; stopped_at?: string;
        source?: string; note?: string | null; edited?: boolean;
      };
      const dur = fmtSeconds(v.duration_seconds);
      const start = fmtClock(v.started_at);
      const stop = fmtClock(v.stopped_at);
      const sameDay = v.started_at && v.stopped_at
        ? new Date(v.started_at).toDateString() === new Date(v.stopped_at).toDateString()
        : true;
      // Manual total edits store started_at == stopped_at; show just the total.
      const range = start && stop && v.started_at !== v.stopped_at
        ? (sameDay ? `${start}–${stop}` : `${start} → ${stop}`)
        : '';
      const via = timeSourceLabel(v.source);
      const edited = v.edited ? ' (edited)' : '';
      const detail = [range, via].filter(Boolean).join(' · ') + edited;
      const note = v.note ? ` — “${v.note}”` : '';
      return {
        icon: '◷',
        body: (
          <>{actor} {dim('logged')} <b>{dur}</b>{detail ? <> {dim(`(${detail})`)}</> : null}{note ? <span className="text-[color:var(--sh-ink-3)]">{note}</span> : null}</>
        ),
      };
    }
    case 'time_removed': {
      const v = (e.old_value || {}) as { duration_seconds?: number; started_at?: string; source?: string };
      const dur = fmtSeconds(v.duration_seconds);
      return { icon: '◷', body: line(`removed ${dur} of logged time`) };
    }
    case 'field_change': {
      const f = e.field || '';
      if (f === 'status') return { icon: '●', body: line('set status to', String(e.new_value ?? 'none')) };
      if (f === 'priority') {
        const key = (e.new_value ?? 'none') as TaskPriority;
        return { icon: '◆', body: line('changed priority to', PRIORITY_LABEL[key] || String(key)) };
      }
      if (f === 'title') return { icon: '○', body: line('renamed to', String(e.new_value ?? '')) };
      if (f === 'description') return { icon: '○', body: line('updated the description') };
      if (f === 'task_type_id') return { icon: '○', body: line('changed task type to', entityName(e.new_value)) };
      if (f === 'time_estimate') return { icon: '○', body: line('set estimate to', fmtEstimate(e.new_value)) };
      if (f === 'time_tracked') return { icon: '○', body: line('set logged time to', fmtSeconds(e.new_value)) };
      if (f === 'recurrence') return e.new_value == null
        ? { icon: '○', body: line('removed recurrence') }
        : { icon: '↻', body: line('set the task to repeat') };
      if (f === 'metadata') return { icon: '○', body: line('updated details') };
      if (f in ACTIVITY_FIELD_LABEL) {
        const label = ACTIVITY_FIELD_LABEL[f];
        return e.new_value == null
          ? { icon: '○', body: line(`cleared ${label}`) }
          : { icon: '○', body: line(`set ${label} to`, fmtDateValue(e.new_value)) };
      }
      return { icon: '○', body: line(`changed ${f}`) };
    }
    default: return { icon: '○', body: line('updated the task') };
  }
}

export type EmbeddedTaskPanel = {
  onExpand: () => void;
  onComment: () => void;
  reminder?: ReactNode;
};

export default function TaskDetailPanel({
  statuses,
  listId,
  canEdit = true,
  spaceName,
  spaceColor,
  spaceId,
  folderId,
  folderName,
  listName,
  taskIdOverride,
  isPeek = false,
  depth = 0,
  parentId,
  closing = false,
  embedded,
}: {
  statuses: SpaceStatus[];
  listId: string;
  canEdit?: boolean;
  spaceName?: string;
  spaceColor?: string | null;
  spaceId?: string | null;
  folderId?: string | null;
  folderName?: string | null;
  listName?: string | null;
  /** When set, this panel renders the given task instead of the global active task.
   *  Used by the side-by-side peek so a second panel can coexist with the main one. */
  taskIdOverride?: string | null;
  /** When true, the panel positions itself on the left, marks itself with
   *  data-peek="true" for CSS, and routes close + subtask-open through the
   *  peek slot rather than the global active slot. */
  isPeek?: boolean;
  /** 0 is the main panel. A subtask opened from it stacks on top at 1, and so on. */
  depth?: number;
  /** The task this subtask slider was opened from. */
  parentId?: string;
  /** Sliding out: still on screen, no longer interactive. */
  closing?: boolean;
  embedded?: EmbeddedTaskPanel;
}) {
  const pmStore = usePMStore();
  const { activeTaskId, timers, timerSegmentStart } = pmStore;
  const focusTask = useFocusTask();
  // effectiveTaskId — primary uses the global activeTaskId; peek uses the override.
  const effectiveTaskId = taskIdOverride ?? activeTaskId;
  // Opening a task's panel counts as reading its notifications (the task
  // equivalent of ChatPanel clearing a conversation it has on screen). The
  // hover peek is a preview, not a deliberate open, so it stays excluded.
  const clearTaskNotifications = useClearTaskNotifications(isPeek || embedded ? null : effectiveTaskId);
  // Close routes: peek closes peekTaskId, primary closes activeTaskId. Opening
  // a subtask from inside a peek opens it into the peek slot (replacing the
  // current peek task) — that matches the user's mental model of "this side
  // is for drilling in without losing the host on the other side."
  // A subtask slider closes back to the panel under it; anything else that
  // opens a task from one replaces the whole stack.
  const { openSubtask: stackSubtask, backToDepth } = pmStore;
  const openTask = isPeek ? pmStore.setPeekTask : pmStore.setActiveTask;
  const setActiveTask = useCallback((id: string | null) => {
    if (id === null && depth > 0) backToDepth(depth - 1);
    else if (id !== null || !embedded) openTask(id);
  }, [depth, backToDepth, openTask, embedded]);
  const isMobile = useIsMobile();
  const openSubtask = (id: string) => (isPeek || embedded ? openTask(id) : stackSubtask(depth, id));
  const covered = embedded ? !!activeTaskId : !isPeek && pmStore.subtaskTrail.length > depth;
  const { data: parentTask } = useTask(depth > 0 ? parentId ?? null : null);
  const [subtaskPopup, setSubtaskPopup] = useState<{ id: string; kind: RowPopup } | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  // Keyboard focus follows the stack: into a slider as it opens, and back to
  // the subtask's row when it closes.
  useEffect(() => { if (depth > 0) panelRef.current?.focus({ preventScroll: true }); }, [depth]);
  const coveredBy = useRef<string | null>(null);
  useEffect(() => {
    if (covered) { coveredBy.current = pmStore.subtaskTrail[depth]; return; }
    if (!coveredBy.current) return;
    panelRef.current?.querySelector<HTMLElement>(`[data-subtask="${coveredBy.current}"]`)?.focus({ preventScroll: true });
    coveredBy.current = null;
  }, [covered, depth, pmStore.subtaskTrail]);
  const { data: task, isLoading } = useTask(effectiveTaskId);
  useTaskSnoozes(task?.subtasks); // redraws when a snoozed subtask is back
  const isFocused = task ? isTaskFocused(task) : false;
  const { data: comments } = useTaskComments(effectiveTaskId);
  const { data: activityFeed, isFetched: activityReady } = useTaskActivity(effectiveTaskId);
  // "Open comment" deep link: once this task's thread loads (activity too, so
  // nothing lands above the target afterwards), scroll to the
  // target and keep it highlighted until another task/comment is opened.
  const pendingCommentId = useDeepLinkStore((s) => s.pendingCommentId);
  const [highlightCommentId, setHighlightCommentId] = useState<string | null>(null);
  // Declared first so, when a cached task opens with the target, the reset
  // runs before the effect below sets the new highlight.
  useEffect(() => { setHighlightCommentId(null); }, [effectiveTaskId]);
  useEffect(() => {
    if (!pendingCommentId || !activityReady || !comments?.some((c) => c.id === pendingCommentId)) return;
    const id = pendingCommentId;
    useDeepLinkStore.getState().setPendingComment(null);
    setHighlightCommentId(id);
    requestAnimationFrame(() => {
      document.querySelector(`[data-comment-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }, [pendingCommentId, comments, activityReady]);

  const resolvedSpaceId = spaceId || (task as any)?.space_id || undefined;
  const resolvedFolderId = folderId || (task as any)?.folder_id || undefined;
  const resolvedListId = listId || (task as any)?.list_id || undefined;
  const currentTypeId = task?.task_type_id || undefined;
  const { defs: taskCatalog, group: catalogGroup, assignment: catalogAssignment } = useTaskWorkflowCatalog({
    spaceId: resolvedSpaceId,
    folderId: resolvedFolderId,
    listId: resolvedListId,
  });
  const { data: taskTypes } = useTaskTypes({
    spaceId: resolvedSpaceId,
    folderId: resolvedFolderId,
    listId: resolvedListId,
    includeIds: currentTypeId ? [currentTypeId] : undefined,
  });
  const { data: checklists } = useChecklists(effectiveTaskId);
  const updateTask = useUpdateTask(listId);
  const detachLabel = useDetachLabel(effectiveTaskId ?? '');
  // Multi-homing: every list this task lives in (primary + added), plus the
  // mutations to add/remove the added ones. taskLists[0] is the primary list.
  const { data: taskLists } = useTaskLists(effectiveTaskId);
  const addToLists = useAddTaskToLists(effectiveTaskId);
  const removeFromList = useRemoveTaskFromList(effectiveTaskId);
  const secondaryLists = (taskLists || []).filter((p) => !p.is_primary);

  const attachmentsRef = useRef<TaskAttachmentsHandle>(null);
  const swipeBack = useSwipeBack(() => setActiveTask(null), isMobile);
  const { dragActive: panelDragActive, panelHandlers } = usePanelFileDrop((files) => {
    attachmentsRef.current?.addFiles(files);
  });

  // Track in-flight quick-date values so rapid clicks read the most recent
  // sent value rather than the stale React Query cache.
  const pendingDates = useRef<{ start?: string | null; due?: string | null }>({});
  useEffect(() => { pendingDates.current.start = undefined; }, [task?.start_date]);
  useEffect(() => { pendingDates.current.due = undefined; }, [task?.due_date]);
  const deleteTask = useDeleteTask(listId);
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const currentUser = useAuthStore((s) => s.user);
  const createTask = useCreateTask(listId);
  const addComment = useAddComment(effectiveTaskId);
  const createChecklist = useCreateChecklist(effectiveTaskId);
  const deleteChecklist = useDeleteChecklist(effectiveTaskId);
  const createChecklistItem = useCreateChecklistItem(effectiveTaskId);
  const updateChecklistItem = useUpdateChecklistItem(effectiveTaskId);
  const deleteChecklistItem = useDeleteChecklistItem(effectiveTaskId);
  const qc = useQueryClient();
  const setLearningTarget = useLearningStore((s) => s.setLearningTarget);
  const openLearning = async () => {
    if (!task) return;
    const res = await api.get(`/lms/task-target?task_id=${task.id}`);
    const target = res.data.data as { item_id: string; lesson_id: string | null; section_anchor: string | null };
    setLearningTarget({ itemId: target.item_id, lessonId: target.lesson_id, sectionAnchor: target.section_anchor });
    openTask(null);
    window.dispatchEvent(new CustomEvent('squadhub:open-resource'));
  };

  // Read-only "Elapsed (idle)" for design/video spaces: the task's folder's
  // elapsed time for today (a per-space/day figure, written by the elapsed-time
  // cron). Folders with no elapsed time — e.g. non-design spaces — return 0 and
  // the row is hidden, so this stays invisible everywhere it doesn't apply.
  const elapsedTodayISO = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const { data: elapsedTodaySeconds = 0 } = useQuery({
    queryKey: ['folder-elapsed-today', folderId, elapsedTodayISO],
    queryFn: async () => {
      try {
        const r = await api.get(
          `/pm/folders/${folderId}/time-summary?from=${elapsedTodayISO}&to=${elapsedTodayISO}`,
        );
        const rows = (r.data.data || []) as { date: string; elapsed_seconds?: number }[];
        return rows.reduce((s, x) => s + (x.elapsed_seconds || 0), 0);
      } catch {
        return 0;
      }
    },
    enabled: !!folderId,
    staleTime: 60_000,
  });

  const [editing, setEditing] = useState<'title' | 'description' | null>(null);
  const [editValue, setEditValue] = useState('');
  // Auto-growing edit boxes: title was a single-line <input> so long names
  // were truncated while editing; description had a fixed rows={6}. Both now
  // use textareas that expand to fit their full content.
  const titleEditRef = useRef<HTMLTextAreaElement | null>(null);
  const attachTitleEditor = useCallback((editor: HTMLTextAreaElement | null) => {
    titleEditRef.current = editor;
    if (!editor) return;
    editor.focus();
    const end = editor.value.length;
    editor.setSelectionRange(end, end);
  }, []);
  const descEditRef = useRef<HTMLTextAreaElement | null>(null);
  const autoGrow = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useEffect(() => {
    if (editing === 'title') autoGrow(titleEditRef.current);
    else if (editing === 'description') autoGrow(descEditRef.current);
  }, [editing, editValue, autoGrow]);
  // Two-step task-title links (detail title only): a title that contains a URL
  // renders its links inert until armed. First click on a link arms (reveals
  // the Edit option + hint, no navigation); second click opens the link.
  // Disarms on task change, click elsewhere, or Escape.
  const [titleLinksArmed, setTitleLinksArmed] = useState(false);
  const titleWrapRef = useRef<HTMLDivElement | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentMentions, setCommentMentions] = useState<string[]>([]);
  const [estimateAnchor, setEstimateAnchor] = useState<DOMRect | null>(null);
  const [recurConfirm, setRecurConfirm] = useState<{ anchor: DOMRect | null; minutes: number | null } | null>(null);
  const [logTimeAnchor, setLogTimeAnchor] = useState<DOMRect | null>(null);
  const [timerElapsed, setTimerElapsed] = useState(0);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  // The desktop panel clamps long descriptions; measured so "Show more" only
  // appears when something is hidden.
  const descRef = useRef<HTMLSpanElement | null>(null);
  const [descOpen, setDescOpen] = useState(false);
  const [descLong, setDescLong] = useState(false);
  useEffect(() => { setDescOpen(false); }, [effectiveTaskId]);
  useEffect(() => {
    const el = descRef.current;
    if (!task?.description) setDescLong(false);
    else if (el && !descOpen) setDescLong(el.scrollHeight > el.clientHeight + 2);
  }, [task?.description, editing, descOpen, isMobile]);

  // "Build now" — dispatches the task into the build-agent pipeline
  // (workflows/agent-build.md). Flashes the bolt green for a few seconds so
  // the click has visible feedback beyond the status flip to READY TO CODE.
  const dispatchBuild = useDispatchBuild(effectiveTaskId, listId);
  const [dispatchFlash, setDispatchFlash] = useState(false);
  const handleDispatchBuild = () => {
    if (!effectiveTaskId) return;
    dispatchBuild.mutate(undefined, {
      onSuccess: () => {
        setDispatchFlash(true);
        window.setTimeout(() => setDispatchFlash(false), 4000);
      },
    });
  };
  const [movePickerOpen, setMovePickerOpen] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  // Desktop collapsibles — the Details card and each body section.
  const [detailsCollapsed, setDetailsCollapsed] = useState(false);
  const [collapsedSecs, setCollapsedSecs] = useState<Record<string, boolean>>({});
  const toggleSec = (key: string) => setCollapsedSecs((prev) => ({ ...prev, [key]: !prev[key] }));
  const secOpen = (key: string) => !collapsedSecs[key];
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [priorityMenuOpen, setPriorityMenuOpen] = useState(false);
  const [priorityAnchor, setPriorityAnchor] = useState<DOMRect | null>(null);
  const [pendingEmergency, setPendingEmergency] = useState(false);
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
  const [assigneeAnchorRect, setAssigneeAnchorRect] = useState<DOMRect | null>(null);
  const [labelPickerOpen, setLabelPickerOpen] = useState(false);
  const [labelAnchorRect, setLabelAnchorRect] = useState<DOMRect | null>(null);
  const [workDateOpen, setWorkDateOpen] = useState(false);
  const [workEndDateOpen, setWorkEndDateOpen] = useState(false);
  const [workEndDateAnchor, setWorkEndDateAnchor] = useState<DOMRect | null>(null);
  const [workDateAnchor, setWorkDateAnchor] = useState<DOMRect | null>(null);
  const [startDateOpen, setStartDateOpen] = useState(false);
  const [startDateAnchor, setStartDateAnchor] = useState<DOMRect | null>(null);
  const [dueDateOpen, setDueDateOpen] = useState(false);
  const [dueDateAnchor, setDueDateAnchor] = useState<DOMRect | null>(null);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [repeatAnchor, setRepeatAnchor] = useState<DOMRect | null>(null);
  const [newItemDrafts, setNewItemDrafts] = useState<Record<string, string>>({});
  const [newChecklistTitle, setNewChecklistTitle] = useState<string | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState<string | null>(null);
  const [newSubtaskSectionTitle, setNewSubtaskSectionTitle] = useState<string | null>(null);
  const [newSubtaskSectionId, setNewSubtaskSectionId] = useState<string | null>(null);
  const [checklistFocusId, setChecklistFocusId] = useState<string | null>(null);
  const checklistInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const subtaskInputRef = useRef<HTMLInputElement | null>(null);
  const justOpenedSubtaskRef = useRef(false);
  const subtaskSectionInputRef = useRef<HTMLInputElement | null>(null);
  const justOpenedSubtaskSectionRef = useRef(false);
  const checklistTitleInputRef = useRef<HTMLInputElement | null>(null);
  const justOpenedChecklistTitleRef = useRef(false);
  const [mainCelebrating, setMainCelebrating] = useState(false);
  const [celebratingSubtaskId, setCelebratingSubtaskId] = useState<string | null>(null);
  // Completion-time prompts. `subtaskId` set = the prompt targets a subtask row
  // checkbox instead of the main task's status control.
  const [noAssigneePrompt, setNoAssigneePrompt] = useState<{ rect: DOMRect; subtaskId?: string } | null>(null);
  const [assignCompleteAnchor, setAssignCompleteAnchor] = useState<{ rect: DOMRect; subtaskId?: string } | null>(null);
  // Completion gate — set when a check-off is blocked because the task still
  // has open subtasks / unchecked checklist items. Blocking: no complete-anyway.
  const [incompletePrompt, setIncompletePrompt] = useState<{ rect: DOMRect; subtasks: number; checklist: number; subtaskId?: string } | null>(null);
  const [showReport, setShowReport] = useState(false);
  const [relationshipsOpen, setRelationshipsOpen] = useState(false);
  const [flagDetail, setFlagDetail] = useState<any>(null);

  useEffect(() => {
    if (!effectiveTaskId) return;
    setNewSubtaskTitle(null);
    setNewSubtaskSectionTitle(null);
    setNewSubtaskSectionId(null);
    setNewChecklistTitle(null);
    setChecklistFocusId(null);
    setSubtaskPopup(null);
  }, [effectiveTaskId]);

  useEffect(() => {
    if (!checklistFocusId) return undefined;
    const id = window.requestAnimationFrame(() => {
      const input = checklistInputRefs.current[checklistFocusId];
      if (input) {
        input.focus();
        input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        setChecklistFocusId(null);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [checklistFocusId, checklists]);

  useEffect(() => {
    if (newSubtaskTitle !== null) {
      const frame = window.requestAnimationFrame(() => {
        subtaskInputRef.current?.focus();
        subtaskInputRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      const timer = window.setTimeout(() => {
        justOpenedSubtaskRef.current = false;
      }, 200);
      return () => {
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
      };
    }
    justOpenedSubtaskRef.current = false;
  }, [newSubtaskTitle !== null]);

  useEffect(() => {
    if (newSubtaskSectionTitle !== null) {
      const frame = window.requestAnimationFrame(() => {
        subtaskSectionInputRef.current?.focus();
        subtaskSectionInputRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      const timer = window.setTimeout(() => {
        justOpenedSubtaskSectionRef.current = false;
      }, 200);
      return () => {
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
      };
    }
    justOpenedSubtaskSectionRef.current = false;
  }, [newSubtaskSectionTitle !== null]);

  useEffect(() => {
    if (newChecklistTitle !== null) {
      const frame = window.requestAnimationFrame(() => {
        checklistTitleInputRef.current?.focus();
        checklistTitleInputRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      const timer = window.setTimeout(() => {
        justOpenedChecklistTitleRef.current = false;
      }, 200);
      return () => {
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
      };
    }
    justOpenedChecklistTitleRef.current = false;
  }, [newChecklistTitle !== null]);

  // Escape first closes whatever is open on top of the panel. Returns false
  // when nothing was.
  const closeTopPopup = useRef((): boolean => false);
  closeTopPopup.current = () => {
    if (document.querySelector('.td-entry-split-menu')) return true; // closes itself
    const popups: [boolean, () => void][] = [
      [moreMenuOpen, () => setMoreMenuOpen(false)],
      [movePickerOpen, () => setMovePickerOpen(false)],
      [addPickerOpen, () => setAddPickerOpen(false)],
      [priorityMenuOpen, () => setPriorityMenuOpen(false)],
      [assigneePickerOpen, () => setAssigneePickerOpen(false)],
      [labelPickerOpen, () => setLabelPickerOpen(false)],
      [workDateOpen, () => setWorkDateOpen(false)],
      [workEndDateOpen, () => setWorkEndDateOpen(false)],
      [startDateOpen, () => setStartDateOpen(false)],
      [dueDateOpen, () => setDueDateOpen(false)],
      [repeatOpen, () => setRepeatOpen(false)],
      [relationshipsOpen, () => setRelationshipsOpen(false)],
      [!!estimateAnchor, () => setEstimateAnchor(null)],
      [!!logTimeAnchor, () => setLogTimeAnchor(null)],
    ];
    const open = popups.filter(([isOpen]) => isOpen);
    open.forEach(([, close]) => close());
    return open.length > 0;
  };
  useEffect(() => {
    if (!effectiveTaskId || covered || closing) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      // The delete confirmation owns Escape while open: cancel it, keep the panel.
      if (showDeleteModal) {
        e.preventDefault();
        if (!deleteTask.isPending) setShowDeleteModal(false);
        return;
      }
      // Armed title links disarm first — Escape resets to safe, doesn't close.
      if (titleLinksArmed) {
        e.preventDefault();
        setTitleLinksArmed(false);
        return;
      }
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      if (embedded) {
        if (closeTopPopup.current()) e.preventDefault();
        return;
      }
      // Keep the desktop webview from also performing its default Escape action.
      e.preventDefault();
      if (e.repeat) return;
      if (closeTopPopup.current()) return;
      setActiveTask(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [effectiveTaskId, covered, closing, embedded, setActiveTask, titleLinksArmed, showDeleteModal, deleteTask.isPending]);

  // Cmd/Ctrl+Shift+D — open the delete confirmation for the open task; Enter
  // inside the dialog confirms, so deleting is fully keyboard-driven. Peek
  // panels are hover previews, so keyboard deletion stays with the primary
  // panel and only one confirmation is ever shown at a time.
  useEffect(() => {
    if (!effectiveTaskId || isPeek || covered) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'd') return;
      if (!canEdit || !task || showDeleteModal) return;
      if (document.querySelector('[data-delete-confirm]')) return;
      // Never fire while typing in a field — mirrors the Escape guard above.
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      if (embedded && !panelRef.current?.contains(el)) return;
      e.preventDefault();
      setShowDeleteModal(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [effectiveTaskId, isPeek, covered, canEdit, task, showDeleteModal, embedded]);

  // Disarm title links when switching tasks.
  useEffect(() => {
    setTitleLinksArmed(false);
  }, [effectiveTaskId]);

  // Disarm title links on click elsewhere.
  useEffect(() => {
    if (!titleLinksArmed) return undefined;
    const onDown = (e: MouseEvent) => {
      if (titleWrapRef.current && !titleWrapRef.current.contains(e.target as Node)) {
        setTitleLinksArmed(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [titleLinksArmed]);

  const currentType = useMemo<TaskType | null>(() => {
    if (!task || !taskTypes) return null;
    return taskTypes.find((t) => t.id === (task as any).task_type_id) || null;
  }, [task, taskTypes]);

  // Type shown in the read-only "Type" row. A spawned routine instance reads as
  // "Routine" regardless of its underlying type (which stays intact so its
  // status keeps resolving correctly) — see taskMirror notes.
  const displayType = useMemo<TaskType | null>(() => {
    if (task?.recurring_parent_id && taskTypes) {
      return taskTypes.find((t) => t.key === 'routine') || currentType;
    }
    return currentType;
  }, [task, taskTypes, currentType]);

  const customFields: TaskTypeField[] = currentType?.fields || [];
  const customValues = ((task?.metadata as TaskMetadata | undefined)?.custom || {}) as Record<string, unknown>;

  const { data: folderData } = useFolder(folderId ?? null);
  const isTemplateSpace = !!folderData?.client_space_template_id;
  const isSpecializedType = currentType?.key === 'design_task' || currentType?.key === 'video_edit_task';
  const isDesignStatusList = isDesignStatusListName(listName || '');
  const isSystemManagedTask = !!task?.source_kind || !!task?.recurring_parent_id;

  // Task type changing is enabled in normal lists, but not in spaces (template spaces / design & video spaces)
  const canChangeType = !!canEdit && !isTemplateSpace && !isSpecializedType && !isDesignStatusList && !isSystemManagedTask;

  const selectableTypes = useMemo(() => {
    if (!taskTypes) return [];
    return taskTypes.filter((t) => t.is_enabled !== false);
  }, [taskTypes]);

  const upsertWb = useUpsertWorkBlockConfig();

  const handleTypeChange = async (newType: TaskType) => {
    if (!task || newType.id === (task as any).task_type_id) return;

    try {
      await updateTask.mutateAsync({ id: task.id, task_type_id: newType.id } as any);

      // If transitioning to work_block, initialize default work block config if none exists
      if (newType.key === 'work_block') {
        try {
          await upsertWb.mutateAsync({
            task_id: task.id,
            config: {
              start_minute: 9 * 60,
              end_minute: 10 * 60,
              recurrence: { kind: 'none' },
            },
          });
          qc.invalidateQueries({ queryKey: ['work-block', task.id] });
          qc.invalidateQueries({ queryKey: ['day-plans'] });
        } catch (err) {
          console.warn('Could not auto-create work block schedule:', err);
        }
      }
    } catch (err) {
      console.error('Failed to change task type:', err);
      showToast('Failed to change task type');
    }
  };

  function updateCustomField(key: string, value: unknown) {
    if (!task) return;
    const nextCustom = { ...customValues, [key]: value };
    const nextMetadata: TaskMetadata = { ...(task.metadata || {}), custom: nextCustom };
    updateTask.mutate({ id: task.id, metadata: nextMetadata });
  }

  // /pm/tasks/:id doesn't hydrate the task_type join — resolve via the cached
  // useTaskTypes() list (already loaded for the type picker) so the work-block
  // branch fires when expected.
  const isWorkBlock =
    task?.task_type?.key === 'work_block' ||
    (!!task?.task_type_id && taskTypes?.some((t) => t.id === task.task_type_id && t.key === 'work_block')) ||
    false;
  const startWorkBlockRun = useStartWorkBlockRun();
  const stopWorkBlockRun = useStopWorkBlockRun();
  const activeWorkBlock = useActiveWorkBlockRun();
  const recordCompletion = useRecordWorkBlockCompletion();
  const openTaskTime = useOpenWorkBlockTaskTime();
  // Parallel per-task timers — start (with the conflict dialog gate), stop, and
  // the segment-share flush + work-block/group-run bracketing all live in here.
  const { requestStartTimer, stopTimer: stopParallelTimer } = useParallelTimers();

  // Two independent "is running for this task?" predicates: the per-task
  // timer (regular tasks) and the work-block run (work-block tasks). They
  // never overlap on the *same* task, but a regular task's timer can run
  // alongside a work-block run on a different task — that's the whole point.
  const isTimerForThisTask = !isWorkBlock && timers.some((t) => t.taskId === effectiveTaskId);
  const isWorkBlockRunForThisTask =
    isWorkBlock && activeWorkBlock.data?.task.id === effectiveTaskId && !activeWorkBlock.data?.run.ended_at;
  const isAnyRunningForThisTask = isTimerForThisTask || isWorkBlockRunForThisTask;

  useEffect(() => {
    if (isTimerForThisTask && timers.length && timerSegmentStart != null) {
      // Live add-on for a running task = its equal split of the CURRENT
      // segment. Earlier segments are already flushed into task.time_tracked,
      // which every display adds this to.
      const tick = () =>
        setTimerElapsed(Math.max(0, Math.floor((Date.now() - timerSegmentStart) / 1000 / timers.length)));
      tick();
      const id = setInterval(tick, 1000);
      return () => clearInterval(id);
    }
    if (isWorkBlockRunForThisTask && activeWorkBlock.data) {
      const startMs = new Date(activeWorkBlock.data.run.started_at).getTime();
      const tick = () => setTimerElapsed(Math.floor((Date.now() - startMs) / 1000));
      tick();
      const id = setInterval(tick, 1000);
      return () => clearInterval(id);
    }
    setTimerElapsed(0);
    return undefined;
  }, [isTimerForThisTask, timers, timerSegmentStart, isWorkBlockRunForThisTask, activeWorkBlock.data]);

  const handleStartTimer = async () => {
    if (!task) return;

    // ---- Work-block path: only manage the work-block run, leave the
    // per-task timers alone so the user can still run them on regular tasks
    // at the same time.
    if (isWorkBlock) {
      try {
        const run = await startWorkBlockRun.mutateAsync({ task_id: task.id });
        // Any per-task timers already running on regular tasks get their
        // overlap logged immediately so the work block shows them from second 0.
        for (const t of timers) {
          if (t.taskId !== task.id) openTaskTime.mutate({ run_id: run.id, task_id: t.taskId });
        }
      } catch (err) { console.error('Failed to start work-block run:', err); }
      return;
    }

    // ---- Regular-task path: nothing running → starts the primary timer;
    // otherwise the global conflict dialog offers to add this as a secondary.
    await requestStartTimer({ taskId: task.id, taskTitle: task.title, listId, baseTracked: task.time_tracked || 0 });
  };

  const handleStopTimer = async () => {
    if (!task) return;

    // ---- Work-block path: close the run; the server auto-closes any
    // open task-time rows so we don't have to enumerate them client-side.
    if (isWorkBlock) {
      const active = activeWorkBlock.data;
      if (active && active.task.id === task.id) {
        try { await stopWorkBlockRun.mutateAsync({ run_id: active.run.id, task_id: task.id }); }
        catch (err) { console.error('Failed to stop work-block run:', err); }
      }
      return;
    }

    // ---- Regular-task path: stop just this task's timer — any others keep
    // running. The hook logs each running task's share of the closed segment.
    await stopParallelTimer(task.id);
  };

  if (!effectiveTaskId) return null;

  const taskStatusCategory = task ? (task as any).status as string | undefined : undefined;
  const catalogDef = findTaskStatusDef(taskCatalog, taskStatusCategory) || getTaskStatusDef(taskStatusCategory);
  // All tasks follow the workspace stage workflow from Notion.
  const isStageList = true;
  const isTaskType = true;
  const isDone = catalogDef?.category === 'closed' || taskStatusCategory === 'done' || taskStatusCategory === 'closed' || taskStatusCategory === 'cancelled';

  // Normalize legacy status for design/video tasks when the drawer opens
  useEffect(() => {
    if (!task || isTaskType || !statuses.length || !taskStatusCategory) return;
    if (statuses.some((s) => s.name === taskStatusCategory)) return;
    const legacyCategory: Record<string, string> = { todo: 'todo', active: 'active', done: 'done', closed: 'closed' };
    const cat = legacyCategory[taskStatusCategory];
    if (!cat) return;
    const target = statuses.find((s) => s.category === cat);
    if (target && target.name !== taskStatusCategory) {
      updateTask.mutate({ id: task.id, status: target.name } as any);
    }
  }, [task?.id, isTaskType, statuses, taskStatusCategory]);

  const handleSave = (field: 'title' | 'description') => {
    if (!task) return;
    if (field === 'title' && editValue.trim()) {
      updateTask.mutate({ id: task.id, title: editValue.trim() });
    } else if (field === 'description') {
      updateTask.mutate({ id: task.id, description: editValue.trim() || null });
    }
    setEditing(null);
  };

  const handleDelete = () => {
    if (!task) return;
    setShowDeleteModal(true);
  };

  const handleConfirmDelete = () => {
    if (!task) return;
    deleteTask.mutate(task.id, {
      onSuccess: () => {
        setShowDeleteModal(false);
        setActiveTask(null);
      },
    });
  };

  // While the delete confirmation is open, Enter confirms and Escape cancels.
  // Focused modal buttons keep native activation, so clicking still works and
  // Enter on a focused button never double-fires. Peek panels are hover
  // previews — their dialog stays mouse/touch-only.
  useEffect(() => {
    if (!showDeleteModal || isPeek) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!deleteTask.isPending) setShowDeleteModal(false);
        return;
      }
      if (e.key !== 'Enter' || !task || deleteTask.isPending) return;
      if ((e.target as HTMLElement | null)?.tagName === 'BUTTON') return;
      e.preventDefault();
      handleConfirmDelete();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showDeleteModal, isPeek, task, deleteTask.isPending, handleConfirmDelete]);

  const handleAddComment = () => {
    if (!commentText.trim()) return;
    embedded?.onComment();
    addComment.mutate(
      { content: commentText.trim(), mentions: commentMentions },
      { onSuccess: () => {
        setCommentText('');
        setCommentMentions([]);
        if (embedded && effectiveTaskId) clearTaskNotifications(effectiveTaskId);
      } },
    );
  };

  // Apply the closing transition: fire the celebration, log against an active
  // work-block run, and write the done status — optionally assigning people in
  // the same write (used by the no-assignee prompt's "assign & complete").
  const completeToDone = (assigneeIds?: string[]) => {
    if (!task) return;
    let next: string;
    if (!isTaskType && statuses.length > 0) {
      next = statuses.find((s) => s.category === 'closed')?.name || statuses.find((s) => s.category === 'done')?.name || statuses[statuses.length - 1].name;
    } else {
      next = 'closed';
    }
    setMainCelebrating(true);
    setTimeout(() => setMainCelebrating(false), 650);
    const active = activeWorkBlock.data;
    if (active && active.task.id !== task.id) {
      recordCompletion.mutate({ run_id: active.run.id, completed_task_id: task.id });
    }
    const payload: Record<string, unknown> = { id: task.id, status: next };
    if (assigneeIds) payload.assignee_ids = assigneeIds;
    updateTask.mutate(payload as any);
  };

  const handleToggleDone = (e?: React.MouseEvent) => {
    if (!task || !canEdit) return;
    // Re-opening a completed task: flip straight back, no prompt.
    if (isDone) {
      let next: string;
      if (!isTaskType && statuses.length > 0) {
        next = statuses.find((s) => s.category === 'todo')?.name || statuses[0].name;
      } else {
        next = 'open';
      }
      updateTask.mutate({ id: task.id, status: next } as any);
      return;
    }
    // Completion gate: every subtask and checklist item must be complete
    // before the task itself can close. Blocking — unlike the assignee
    // prompt below there is no complete-anyway. Mirrors TaskRow.
    const openSubs = (task.subtasks || [])
      .filter((s) => !statusIsComplete((s as any).status as string | undefined, statuses)).length;
    const openItems = (checklists || [])
      .flatMap((c) => c.items || [])
      .filter((i) => !i.is_done).length;
    if ((openSubs > 0 || openItems > 0) && e) {
      setIncompletePrompt({
        rect: (e.currentTarget as HTMLElement).getBoundingClientRect(),
        subtasks: openSubs,
        checklist: openItems,
      });
      return;
    }
    // Completing with nobody assigned: ask first (assign to me / someone else /
    // complete as-is) instead of silently closing it unassigned. Mirrors the
    // list-view checkbox in TaskRow.
    if ((task.assignees || []).length === 0 && e) {
      setNoAssigneePrompt({ rect: (e.currentTarget as HTMLElement).getBoundingClientRect() });
      return;
    }
    completeToDone();
  };

  // Mark a subtask row done, optionally assigning people in the same write —
  // the subtask counterpart of completeToDone, used by the checkbox and the
  // no-assignee prompt's assign-&-complete paths.
  const completeSubtask = (subtaskId: string, assigneeIds?: string[]) => {
    setCelebratingSubtaskId(subtaskId);
    setTimeout(() => {
      setCelebratingSubtaskId((curr) => (curr === subtaskId ? null : curr));
    }, 650);
    const payload: Record<string, unknown> = { id: subtaskId, status: 'done' };
    if (assigneeIds) payload.assignee_ids = assigneeIds;
    updateTask.mutate(payload as any);
  };

  // Subtask checkbox — same gates as the main task and TaskRow: open
  // subtasks/checklist items block, then no-assignee prompts. The row only
  // carries shallow data, so fetch the subtask's own detail at click time
  // (cached under the same keys its detail panel uses). Fails open on fetch
  // errors — the server enforces the same rule as a backstop.
  const handleSubtaskToggle = async (st: any, e: React.MouseEvent) => {
    if (!canEdit) return;
    const stDone = st.status === 'done' || st.status === 'closed' || st.status === 'cancelled';
    // Re-opening a completed subtask: flip straight back, no prompt.
    if (stDone) {
      updateTask.mutate({ id: st.id, status: 'todo' } as any);
      return;
    }
    // Capture the anchor now — e.currentTarget is gone after the await below.
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    try {
      const [detail, subChecklists] = await Promise.all([
        qc.fetchQuery<Task>({
          queryKey: ['task', st.id],
          queryFn: async () => (await api.get(`/pm/tasks/${st.id}`)).data.data,
          staleTime: 10_000,
        }),
        qc.fetchQuery<TaskChecklist[]>({
          queryKey: ['checklists', st.id],
          queryFn: async () => (await api.get(`/pm/tasks/${st.id}/checklists`)).data.data,
          staleTime: 10_000,
        }),
      ]);
      const openSubs = (detail?.subtasks || [])
        .filter((s) => !statusIsComplete((s as any).status as string | undefined, statuses)).length;
      const openItems = (subChecklists || [])
        .flatMap((c) => c.items || [])
        .filter((i) => !i.is_done).length;
      if (openSubs > 0 || openItems > 0) {
        setIncompletePrompt({ rect, subtasks: openSubs, checklist: openItems, subtaskId: st.id });
        return;
      }
    } catch { /* fail open — the server-side gate still blocks */ }
    if ((st.assignees || []).length === 0) {
      setNoAssigneePrompt({ rect, subtaskId: st.id });
      return;
    }
    completeSubtask(st.id);
  };

  const addSubtask = (rawTitle: string, keepInputOpen: boolean) => {
    if (!task) return;
    const val = rawTitle.trim();
    if (!val) {
      setNewSubtaskTitle(null);
      return;
    }
    const tempId = `temp-${Date.now()}`;
    qc.setQueryData(['task', task.id], (prev: any) => {
      if (!prev) return prev;
      const nextSubtasks = [...(prev.subtasks || []), {
        id: tempId,
        title: val,
        status: 'todo',
        metadata: newSubtaskSectionId ? { subtask_section_id: newSubtaskSectionId } : {},
        _optimistic: true,
      }];
      return { ...prev, subtasks: nextSubtasks };
    });
    setNewSubtaskTitle(keepInputOpen ? '' : null);
    createTask.mutate(
      {
        title: val,
        parent_task_id: task.id,
        list_id: task.list_id,
        ...(newSubtaskSectionId ? { metadata: { subtask_section_id: newSubtaskSectionId } } : {}),
      },
      {
        onError: () => {
          qc.setQueryData(['task', task.id], (prev: any) => {
            if (!prev) return prev;
            return { ...prev, subtasks: (prev.subtasks || []).filter((s: any) => s.id !== tempId) };
          });
        },
      }
    );
  };

  const addSubtaskSection = (rawTitle: string) => {
    if (!task) return;
    const title = rawTitle.trim();
    if (!title) {
      setNewSubtaskSectionTitle(null);
      return;
    }
    const id = `subtask-section-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const current = Array.isArray(task.metadata?.subtask_sections)
      ? task.metadata.subtask_sections.filter((section): section is { id: string; title: string } => (
          !!section && typeof section === 'object'
          && typeof (section as { id?: unknown }).id === 'string'
          && typeof (section as { title?: unknown }).title === 'string'
        ))
      : [];
    updateTask.mutate({
      id: task.id,
      metadata: { ...(task.metadata || {}), subtask_sections: [...current, { id, title }] },
    });
    setNewSubtaskSectionTitle(null);
    setNewSubtaskSectionId(id);
    setNewSubtaskTitle('');
  };

  const startSubtask = (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    setCollapsedSecs((prev) => ({ ...prev, subtasks: false }));
    const rawSections = task?.metadata?.subtask_sections;
    const lastSection = Array.isArray(rawSections) ? rawSections.at(-1) : null;
    setNewSubtaskSectionId(
      lastSection && typeof lastSection === 'object' && typeof (lastSection as { id?: unknown }).id === 'string'
        ? (lastSection as { id: string }).id
        : null,
    );
    justOpenedSubtaskRef.current = true;
    setNewSubtaskTitle('');
  };

  const startChecklistItem = (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    setCollapsedSecs((prev) => ({ ...prev, checklist: false }));
    const existing = checklists?.at(-1);
    if (existing) {
      setChecklistFocusId(existing.id);
      return;
    }
    const tempId = `temp-cl-${Date.now()}`;
    setChecklistFocusId(tempId);
    createChecklist.mutate({ title: 'Checklist', id: tempId }, {
      onSuccess: (created) => {
        setNewItemDrafts((prev) => {
          if (prev[tempId]) {
            const { [tempId]: draftVal, ...rest } = prev;
            return { ...rest, [created.id]: draftVal };
          }
          return prev;
        });
      },
    });
  };

  const submitNewChecklistTitle = (rawTitle: string) => {
    const t = rawTitle.trim();
    if (t) {
      const tempId = `temp-cl-${Date.now()}`;
      setNewChecklistTitle(null);
      setChecklistFocusId(tempId);
      createChecklist.mutate({ title: t, id: tempId }, {
        onSuccess: (created) => {
          setNewItemDrafts((prev) => {
            if (prev[tempId]) {
              const { [tempId]: draftVal, ...rest } = prev;
              return { ...rest, [created.id]: draftVal };
            }
            return prev;
          });
        },
      });
    } else {
      setNewChecklistTitle(null);
    }
  };

  const handleCopyLink = async () => {
    if (!task) return;
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${window.location.pathname}?task=${task.id}`
      );
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1400);
    } catch { /* noop */ }
  };

  // Breadcrumb navigation — clicking a path segment navigates the underlying
  // view to that space / folder / list and closes this task panel. Mirrors the
  // SpaceTree click handlers (set the PM store selection; MainLayout's effects
  // switch the section/view to show it).
  const goToSpace = () => {
    if (!spaceId) return;
    pmStore.setActiveSpace(spaceId);
    pmStore.setActiveSpacePage(spaceId);
    openTask(null);
  };
  const goToFolder = () => {
    if (!spaceId || !folderId) return;
    pmStore.setActiveSpace(spaceId);
    pmStore.setActiveFolder(folderId);
    openTask(null);
  };
  const goToList = () => {
    if (spaceId) pmStore.setActiveSpace(spaceId);
    pmStore.setActiveList(listId);
    openTask(null);
  };

  // Same navigation as the primary breadcrumb, but driven by an explicit path —
  // used by the "Also in" secondary-list chips, which carry their own ids.
  const goToPathSpace = (p: { space_id: string | null }) => {
    if (!p.space_id) return;
    pmStore.setActiveSpace(p.space_id);
    pmStore.setActiveSpacePage(p.space_id);
    openTask(null);
  };
  const goToPathFolder = (p: { space_id: string | null; folder_id: string | null }) => {
    if (!p.space_id || !p.folder_id) return;
    pmStore.setActiveSpace(p.space_id);
    pmStore.setActiveFolder(p.folder_id);
    openTask(null);
  };
  const goToPathList = (p: { space_id: string | null; list_id: string }) => {
    if (p.space_id) pmStore.setActiveSpace(p.space_id);
    pmStore.setActiveList(p.list_id);
    openTask(null);
  };

  const assignees = task?.assignees || [];
  const due = formatDueRelative(task?.due_date);
  const { data: attachmentsData = [], refetch: refetchAttachments } = useTaskAttachments(task?.id || null);
  const audioAttachments = attachmentsData.filter((a) => a.mime_type?.startsWith('audio/'));
  const nonAudioAttachments = attachmentsData.filter((a) => !a.mime_type?.startsWith('audio/'));
  const attachmentCount = nonAudioAttachments.length;
  const subtasks = task?.subtasks || [];
  const subtaskSections = subtaskSectionsOf(task);
  const subtaskSectionIds = new Set(subtaskSections.map((section) => section.id));
  const subtaskDone = subtasks.filter((s: any) => s.status === 'done' || s.status === 'closed' || s.status === 'cancelled').length;
  const checklistItems = (checklists || []).flatMap((c) => c.items || []);
  const checklistDone = checklistItems.filter((i) => i.is_done).length;
  // ── The panel (desktop slider; full screen on phones) ────────────────────────────────────────────────────────
  const anchorOf = (e: React.MouseEvent) => (e.currentTarget as HTMLElement).getBoundingClientRect();
  const startEditing = (field: 'title' | 'description') => {
    if (!task || !canEdit) return;
    setEditing(field);
    setEditValue(task[field] || '');
  };
  const chevronDown = <PanelIcon d="m6 9 6 6 6-6" size={13} weight={2.2} />;
  const crumbArrow = <PanelIcon d="m9 6 6 6-6 6" size={11} />;

  // Two-step title links: plain titles keep click-to-edit; titles containing a
  // URL render links inert until armed (1st click arms + reveals Edit, 2nd
  // click opens via openExternalUrl).
  const titleSegments = (title: string): ReactNode[] | null => {
    const matches = [...title.matchAll(new RegExp(URL_PATTERN, 'gi'))];
    if (!matches.length) return null;
    const segs: ReactNode[] = [];
    let last = 0;
    const plain = (text: string) => {
      if (text) segs.push(<span key={`t${segs.length}`} onClick={() => startEditing('title')}>{text}</span>);
    };
    for (const m of matches) {
      const start = m.index ?? 0;
      plain(title.slice(last, start));
      const { url, tail } = splitTrailingPunct(m[0]);
      const href = toHref(url);
      segs.push(
        <a
          key={`l${segs.length}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          data-armed={titleLinksArmed || undefined}
          title={titleLinksArmed ? `Open link: ${href}` : 'Click once to enable this link, again to open'}
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            if (titleLinksArmed) openExternalUrl(href);
            else setTitleLinksArmed(true);
          }}
        >
          {url}
        </a>,
      );
      if (tail) segs.push(<span key={`p${segs.length}`}>{tail}</span>);
      last = start + m[0].length;
    }
    plain(title.slice(last));
    return segs;
  };

  const runOf = (id: string) => {
    const active = activeWorkBlock.data;
    return active && active.task.id === id && !active.run.ended_at ? active.run : null;
  };
  // A time block runs as a block, never as a plain timer.
  const toggleSubtaskTimer = async (st: PanelSubtask) => {
    const run = runOf(st.id);
    if (run) {
      try { await stopWorkBlockRun.mutateAsync({ run_id: run.id, task_id: st.id }); }
      catch (err) { console.error('Failed to stop work-block run:', err); }
      return;
    }
    if (timers.some((t) => t.taskId === st.id)) { await stopParallelTimer(st.id); return; }
    await requestStartTimer({
      taskId: st.id, taskTitle: st.title, listId: st.list_id || listId, baseTracked: st.time_tracked || 0,
      isWorkBlock: st.task_type_key === 'work_block',
    });
  };
  const updateSubtask = (st: PanelSubtask, patch: { assignee_ids?: string[]; due_date?: string | null; work_date?: string | null }) => {
    const end = st.metadata?.work_end_date as string | null | undefined;
    if (patch.work_date && end && Date.parse(patch.work_date) > Date.parse(end)) {
      showToast('Work start date must be on or before work end date');
      return;
    }
    // Same as this panel's own work date: planning a day also adds it to Focus.
    updateTask.mutate({ id: st.id, ...patch, ...(patch.work_date && !st.focused_at ? { focused_at: new Date().toISOString() } : {}) } as any);
  };
  const renderPanelSubtask = (st: PanelSubtask) => (
    <SubtaskRow
      key={st.id}
      subtask={st}
      done={isClosedStatus(st.status) || celebratingSubtaskId === st.id}
      canEdit={!!canEdit}
      runStartedAt={runOf(st.id)?.started_at ?? null}
      popup={subtaskPopup?.id === st.id ? subtaskPopup.kind : null}
      onPopup={(kind) => setSubtaskPopup(kind && { id: st.id, kind })}
      onToggle={(e) => void handleSubtaskToggle(st, e)}
      onOpen={() => { setSubtaskPopup(null); openSubtask(st.id); }}
      onTimer={() => void toggleSubtaskTimer(st)}
      onUpdate={(patch) => updateSubtask(st, patch)}
    />
  );

  const startedAt = isWorkBlockRunForThisTask
    ? new Date(activeWorkBlock.data!.run.started_at).getTime()
    : timers.find((t) => t.taskId === task?.id)?.startedAt;
  const isFresh = (isAnyRunningForThisTask && justStarted(startedAt)) || undefined;
  const timeSoFar = (task?.time_tracked || 0) + (isAnyRunningForThisTask ? timerElapsed : 0);
  const dueFact = dateFact(task?.due_date, isDone);
  const workEnd = task?.metadata?.work_end_date as string | null | undefined;
  const workFact = dateFact(task?.work_date, isDone, workEnd);
  const titleParts = task ? titleSegments(task.title) : null;
  const hasPlace = !!task?.parent_task || secondaryLists.length > 0;

  const siblings = depth > 0 && effectiveTaskId ? subtaskPosition(parentTask, effectiveTaskId) : null;
  const subtaskMove = task && canEdit && (depth > 0 || task.parent_task_id) && <SubtaskMoveButton key={task.id} task={task} className="tx-ib" />;
  const backTitle = depth > 1 ? 'Back to the parent subtask' : depth ? 'Back to the main task' : 'Close';

  // "+" links the task into another list, the arrow moves it. Both pickers also
  // open from the ⋮ menu and hang from these buttons (phones only have the menu).
  const listPickers = spaceName && workspaceId && canEdit && (
  <span className="tx-lists">
    <ListPickerCombobox
      workspaceId={workspaceId}
      selectedListId={null}
      selectedListName={null}
      initialSpaceId={spaceId ?? null}
      open={addPickerOpen}
      onOpenChange={setAddPickerOpen}
      onChange={(newListId) => {
        if (!task || newListId === listId) return; // already its primary list
        if (secondaryLists.some((p) => p.list_id === newListId)) return; // already added
        addToLists.mutate([newListId]);
      }}
      renderTrigger={({ toggle }) => (
        <button type="button" className="tx-ib" hidden={depth > 0} onClick={toggle} title="Add to another list" aria-label="Add to another list"><PanelIcon d="M12 5v14M5 12h14" /></button>
      )}
    />
    <ListPickerCombobox
      workspaceId={workspaceId}
      selectedListId={listId}
      selectedListName={listName ?? null}
      initialSpaceId={spaceId ?? null}
      open={movePickerOpen}
      onOpenChange={setMovePickerOpen}
      onChange={(newListId) => {
        if (task && newListId !== listId) updateTask.mutate({ id: task.id, list_id: newListId });
      }}
      renderTrigger={({ toggle }) => (
        <button type="button" className="tx-ib" hidden={depth > 0 || !!task?.parent_task_id} onClick={toggle} title="Move to another list" aria-label="Move to another list"><PanelIcon d="M13 4H6.5A2.5 2.5 0 004 6.5v11A2.5 2.5 0 006.5 20H13M9.5 12H20M16.5 8.5 20 12l-3.5 3.5" weight={1.8} /></button>
      )}
    />
  </span>
);
  const moreMenu = (
    <TaskDetailMoreMenu
      open={moreMenuOpen}
      onClose={() => setMoreMenuOpen(false)}
      canEdit={canEdit}
      workspaceId={workspaceId}
      taskId={task?.id}
      onMoveToList={() => setMovePickerOpen(true)}
      onAddToList={() => setAddPickerOpen(true)}
      onDelete={handleDelete}
      onAddToGoal={() => task && useGoalsUI.getState().pickGoalFor(task.id)}
      onRelationships={() => setRelationshipsOpen(true)}
      onReportSop={() => setShowReport(true)}
      onCopyLink={isMobile ? handleCopyLink : undefined}
      onBuildNow={isMobile && BUILD_AGENT_UI_ENABLED && canEdit && !isDone ? handleDispatchBuild : undefined}
    />
  );
  const timerButton = task && canEdit && (isAnyRunningForThisTask ? (
  <button type="button" className="tx-bt tx-y t-num" data-fresh={isFresh} title="Stop timer" aria-label="Stop timer" onClick={handleStopTimer}>
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="5" y="5" width="14" height="14" rx="3" /></svg>
    {/* A time block shows this run; a task shows everything logged so far. */}
    {!isMobile && 'Stop · '}{formatClock(isWorkBlockRunForThisTask ? timerElapsed : timeSoFar)}
  </button>
) : (
  <button type="button" className="tx-bt tx-s" aria-label="Start timer" onClick={handleStartTimer}>
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.6c0-1.2 1.3-1.9 2.3-1.3l11 7.4c.9.6.9 2 0 2.6l-11 7.4c-1 .6-2.3-.1-2.3-1.3z" /></svg>
    {!isMobile ? 'Start timer' : task.time_tracked ? 'Resume' : 'Start'}
  </button>
));


  const renderPanel = () => (
    <aside
      onClick={(e) => e.stopPropagation()}
      {...(canEdit && task ? panelHandlers : {})}
      {...swipeBack}
      ref={panelRef}
      data-phone={isMobile || undefined}
      className={embedded ? "tdx tdx-embedded" : "slide-panel tdx"}
      aria-label={depth ? 'Subtask' : 'Task'}
      data-peek={isPeek ? 'true' : undefined}
      data-depth={depth || undefined}
      tabIndex={depth ? -1 : undefined}
      inert={covered}
      // The resting transform keeps fixed-position children anchored to the
      // panel; under a subtask it steps back a little.
      style={{ transform: covered && !embedded ? (isMobile ? 'translateX(-22%)' : 'translateX(-17px)') : 'translateX(0)', '--depth': depth } as React.CSSProperties}
    >
      {panelDragActive && canEdit && task && <div aria-hidden className="tx-drop">Drop files to attach</div>}

      {isMobile ? (
        <header className="tx-hd">
          <button type="button" className="tx-ib" aria-label="Back" onClick={() => setActiveTask(null)}><PanelIcon d="m15 5-7 7 7 7" size={23} weight={2} /></button>
          <span className="tx-crumb">{task?.parent_task ? 'Subtask' : listName || 'Task'}</span>
          {listPickers}
          <div className="tx-tb" role="toolbar" aria-label="Task actions">
            {task && <FocusStarButton active={isFocused} variant="panel" className="tx-ib" onToggle={(focused) => focusTask.mutate({ id: task.id, focused })} />}
            {subtaskMove}
            {task && canEdit && !isDone && <TaskSnoozeButton task={task} className="tx-ib" />}
            <div className="relative">
              <button type="button" className="tx-ib" aria-label="More actions" aria-haspopup="menu" aria-expanded={moreMenuOpen} onClick={() => setMoreMenuOpen((v) => !v)}>
                <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
              </button>
              {moreMenu}
            </div>
          </div>
        </header>
      ) : (
      <header className="tx-hd">
        {embedded ? (
          <button type="button" className="tx-ib" title="Open full task" aria-label="Open full task" onClick={embedded.onExpand}>
            <PanelIcon d="M7 17 17 7M7 7h10v10" size={17} />
          </button>
        ) : (
          <button type="button" className="tx-ib" title={backTitle} aria-label={backTitle} onClick={() => setActiveTask(null)}>
            <PanelIcon d="M13 17l5-5-5-5M6 17l5-5-5-5" size={17} />
          </button>
        )}
        {depth > 0 && (
          <nav className="tx-cr" aria-label="Where this subtask lives">
            <button type="button" className="tx-up" title={`${backTitle}: ${parentTask?.title ?? ''}`} onClick={() => setActiveTask(null)}>{parentTask?.title}</button>
            {crumbArrow}
            <span className="tx-here" data-code>{subtaskCode(task?.display_number) || 'Subtask'}</span>
          </nav>
        )}
        {siblings && siblings.total > 1 && (
          <span className="tx-nx">
            <button type="button" className="tx-ib" title="Previous subtask" aria-label="Previous subtask" onClick={() => stackSubtask(depth - 1, siblings.prev)}><PanelIcon d="m6 15 6-6 6 6" /></button>
            <span className="t-num">{siblings.index} of {siblings.total}</span>
            <button type="button" className="tx-ib" title="Next subtask" aria-label="Next subtask" onClick={() => stackSubtask(depth - 1, siblings.next)}><PanelIcon d="m6 9 6 6 6-6" /></button>
          </span>
        )}
        {spaceName && !depth && (
          <nav className="tx-cr" aria-label="Where this task lives">
            <button type="button" onClick={goToSpace} title={`Go to ${spaceName}`}>
              <span className="tx-em" style={{ background: spaceColor || 'var(--solid)', color: spaceColor ? undefined : 'var(--onsolid)' }}>{initialOf(spaceName)[0]}</span>
              {spaceName}
            </button>
            {folderName && <>{crumbArrow}<button type="button" onClick={goToFolder} title={`Go to ${folderName}`}>{folderName}</button></>}
            {listName && <>{crumbArrow}<button type="button" className="tx-here" onClick={goToList} title={`Go to ${listName}`}>{listName}</button></>}
          </nav>
        )}
        {listPickers}
        <span className="tx-gap" />
        <div className="tx-tb" role="toolbar" aria-label="Task actions">
          {task && (
            <>
              <FocusStarButton active={isFocused} variant="panel" className="tx-ib" tip onToggle={(focused) => focusTask.mutate({ id: task.id, focused })} />
              <GoalTaskFlag taskId={task.id} size={18} className="tx-ib" tip />
              {subtaskMove}
              {canEdit && !isDone && <TaskSnoozeButton task={task} className="tx-ib" tip />}
              {BUILD_AGENT_UI_ENABLED && canEdit && !isDone && (
                <button type="button" className="tx-ib" onClick={handleDispatchBuild} disabled={dispatchBuild.isPending} data-c={dispatchFlash || undefined} data-tip={dispatchFlash ? 'Sent to the build agent' : 'Build now'} aria-label="Build now">
                  <PanelIcon d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" size={18} weight={1.7} />
                </button>
              )}
              <i />
              <button type="button" className="tx-ib" data-tip="Relationships" aria-label="Relationships" onClick={() => setRelationshipsOpen(true)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="6" cy="17.5" r="2.75" /><circle cx="18" cy="6.5" r="2.75" /><path d="M8.75 17.5H10a2.5 2.5 0 0 0 2.5-2.5V9A2.5 2.5 0 0 1 15 6.5h.25" /></svg>
              </button>
            </>
          )}
          <button type="button" className="tx-ib" data-c={linkCopied || undefined} data-tip={linkCopied ? 'Link copied' : 'Copy link'} aria-label={linkCopied ? 'Link copied' : 'Copy link'} onClick={handleCopyLink}>
            {linkCopied
              ? <PanelIcon d="m5 12.5 4.5 4.5L19 7" size={18} weight={2.2} />
              : <PanelIcon d="M9.5 7.75H7.25a4.25 4.25 0 0 0 0 8.5H9.5M14.5 7.75h2.25a4.25 4.25 0 0 1 0 8.5H14.5M9 12h6" size={18} weight={1.6} />}
          </button>
          <i />
          <div className="relative">
            <button type="button" className="tx-ib" title="More actions" aria-label="More actions" aria-haspopup="menu" aria-expanded={moreMenuOpen} onClick={() => setMoreMenuOpen((v) => !v)}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="12" cy="5" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="12" cy="19" r="1.7" /></svg>
            </button>
            {moreMenu}
          </div>
        </div>
        {timerButton}
      </header>
      )}

      {task && !isDone && embedded?.reminder}
      {(!task || isLoading) ? <p className="tx-none">Loading…</p> : (
        <div className="tx-body">
          <div className="tx-scr tx-main">
            <div className="tx-hw">
              {(hasPlace || (isMobile && spaceName)) && (
                <>
                  <span className="tx-ln" aria-hidden />
                  <div className="tx-cx">
                    {task.parent_task && (
                      <button type="button" className="tx-pa" title={`Open parent task: ${task.parent_task.title}`} onClick={() => (task.parent_task!.id === parentId ? setActiveTask(null) : openTask(task.parent_task!.id))}>
                        <span>{isMobile ? 'Part of' : 'Subtask of'}</span><b>{task.parent_task.title}</b><PanelIcon d="m9 6 6 6-6 6" size={12} weight={2.2} />
                      </button>
                    )}
                    {isMobile && spaceName && (
                      <button type="button" className="tx-pa tx-home" title={listName ? `Go to ${listName}` : undefined} onClick={goToList}>
                        <i className="tx-em" style={{ background: spaceColor || 'var(--solid)', color: spaceColor ? undefined : 'var(--onsolid)' }}>{initialOf(spaceName)[0]}</i>
                        <span className="tx-ell">{[spaceName, folderName, listName].filter(Boolean).join(' › ')}</span>
                      </button>
                    )}
                    {secondaryLists.map((p, i) => (
                      <span key={p.list_id} className="tx-al" data-first={(!task.parent_task && i === 0) || undefined}>
                        {i === 0 && <span>Also in</span>}
                        <span className="tx-path">
                          {p.space_name && (
                            <button type="button" className="tx-pa" title={`Go to ${p.space_name}`} onClick={() => goToPathSpace(p)}>
                              <i className="tx-em" style={{ background: p.space_color || 'var(--solid)', color: p.space_color ? undefined : 'var(--onsolid)' }}>{initialOf(p.space_name)[0]}</i>{p.space_name}
                            </button>
                          )}
                          {p.folder_name && <>{crumbArrow}<button type="button" className="tx-pa" title={`Go to ${p.folder_name}`} onClick={() => goToPathFolder(p)}>{p.folder_name}</button></>}
                          {crumbArrow}
                          <button type="button" className="tx-pa" title={`Go to ${p.list_name}`} onClick={() => goToPathList(p)}><b>{p.list_name}</b></button>
                          {canEdit && (
                            <button type="button" className="tx-ib" title="Remove from this list" aria-label={`Remove from ${p.list_name}`} onClick={() => removeFromList.mutate(p.list_id)}><PanelIcon d="M18 6L6 18M6 6l12 12" size={12} weight={2.2} /></button>
                          )}
                        </span>
                      </span>
                    ))}
                  </div>
                </>
              )}
              <button type="button" className="tx-tk" title={isDone ? 'Reopen' : 'Complete'} aria-label={isDone ? 'Mark incomplete' : 'Mark complete'} disabled={!canEdit} onClick={handleToggleDone}>
                <span className="tx-ok" data-done={isDone || mainCelebrating || undefined}><PanelIcon d="m5 12.5 4.5 4.5L19 7" size={16} weight={2.6} /></span>
              </button>
              <div className="tx-name">
                {editing === 'title' ? (
                  <textarea
                    ref={attachTitleEditor}
                    rows={1}
                    className="tx-ed tx-tt"
                    aria-label="Task name"
                    value={editValue}
                    onChange={(e) => { setEditValue(e.target.value); autoGrow(e.target); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSave('title'); }
                      if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); }
                    }}
                    onBlur={() => handleSave('title')}
                  />
                ) : titleParts ? (
                  <div ref={titleWrapRef}>
                    <h2 className="tx-ed tx-tt" data-done={isDone || undefined}>{titleParts}</h2>
                    <p className="tx-hint">
                      {titleLinksArmed ? 'Link ready: click it again to open. Click elsewhere or Esc to cancel.' : 'Title contains a link: click it once to enable, again to open.'}
                      {titleLinksArmed && canEdit && <button type="button" className="tx-ch" onClick={() => startEditing('title')}>Edit title</button>}
                    </p>
                  </div>
                ) : (
                  <h2><button type="button" className="tx-ed tx-tt" title={canEdit ? 'Click to edit the name' : undefined} disabled={!canEdit} data-done={isDone || undefined} onClick={() => startEditing('title')}>{task.title}</button></h2>
                )}
                {editing === 'description' ? (
                  <textarea
                    ref={descEditRef}
                    autoFocus
                    rows={4}
                    className="tx-ed tx-dd"
                    aria-label="Description"
                    placeholder="Add a description"
                    value={editValue}
                    onChange={(e) => { setEditValue(e.target.value); autoGrow(e.target); }}
                    onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }}
                    onBlur={() => handleSave('description')}
                  />
                ) : (canEdit || task.description) && (
                  // Not a <button>: the text can hold links of its own.
                  <div
                    className="tx-ed tx-dd"
                    role={canEdit ? 'button' : undefined}
                    tabIndex={canEdit ? 0 : undefined}
                    title={canEdit ? 'Click to edit the description' : undefined}
                    onClick={() => startEditing('description')}
                    onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); startEditing('description'); } }}
                  >
                    {task.description ? <span className={descOpen ? 'tx-ds tx-all' : 'tx-ds'} ref={descRef}>{linkifyText(task.description)}</span> : 'Add a description'}
                  </div>
                )}
                {editing !== 'description' && descLong && (
                  <button type="button" className="tx-more" onClick={() => setDescOpen((v) => !v)}>{descOpen ? 'Show less' : 'Show more'}</button>
                )}
              </div>
            </div>

            <div className="tx-card tx-mt tx-fx" data-live={isAnyRunningForThisTask || undefined}>
              <div className="tx-f1" data-fresh={isFresh}>
                <div className="tx-l">Time logged{isAnyRunningForThisTask && <Equaliser />}</div>
                {/* Opens for everyone; the popover itself is read-only below member access. */}
                <button type="button" className="tx-b t-num" title="Time logged" onClick={(e) => setLogTimeAnchor(anchorOf(e))}>
                  {isAnyRunningForThisTask ? formatClock(timeSoFar) : formatTracked(task.time_tracked) || <span className="tx-mut">Add time</span>}
                </button>
                <button type="button" className="tx-s" title="Change estimate" disabled={!canEdit} onClick={(e) => setEstimateAnchor(anchorOf(e))}>
                  {task.time_estimate ? `of ${formatDuration(task.time_estimate)}` : canEdit && 'Estimate'}
                </button>
              </div>
              <div>
                <div className="tx-l">Due
                  <button type="button" title={task.start_date ? 'Change start date' : 'Set start date'} disabled={!canEdit} onClick={(e) => { setStartDateAnchor(anchorOf(e)); setStartDateOpen((v) => !v); }}>
                    {task.start_date ? `from ${dateFact(task.start_date).main}` : canEdit && 'Add start'}
                  </button>
                </div>
                <button type="button" className="tx-b" data-late={dueFact.late || undefined} title={task.due_date ? `Due ${due.text}` : 'Set due date'} disabled={!canEdit} onClick={(e) => { setDueDateAnchor(anchorOf(e)); setDueDateOpen((v) => !v); }}>
                  {dueFact.main || <span className="tx-mut">{canEdit ? 'Set date' : 'None'}</span>}
                </button>
                {dueFact.sub && <span className="tx-s">{dueFact.sub}</span>}
              </div>
              <div>
                <div className="tx-l">Work date
                  <button type="button" title={workEnd ? 'Change work end date' : 'Set work end date'} disabled={!canEdit} onClick={(e) => { setWorkEndDateAnchor(anchorOf(e)); setWorkEndDateOpen((v) => !v); }}>
                    {workEnd ? `to ${dateFact(workEnd).main}` : canEdit && 'Add end'}
                  </button>
                </div>
                <button type="button" className="tx-b" data-late={workFact.late || undefined} title={task.work_date ? 'Change work date' : 'Set work date'} disabled={!canEdit} onClick={(e) => { setWorkDateAnchor(anchorOf(e)); setWorkDateOpen((v) => !v); }}>
                  {workFact.main || <span className="tx-mut">{canEdit ? 'Set date' : 'None'}</span>}
                </button>
                {workFact.sub && <span className="tx-s">{workFact.sub}</span>}
              </div>
              <div>
                <div className="tx-l">Priority</div>
                <button type="button" className="tx-b tx-pri" data-late={task.priority === 'emergency' || undefined} disabled={!canEdit} title="Change priority" onClick={(e) => { setPriorityAnchor(anchorOf(e)); setPriorityMenuOpen((v) => !v); }}>
                  {task.priority && task.priority !== 'none' ? PRIORITY_NAME[task.priority as TaskPriority].replace(' Priority', '') : <span className="tx-mut">None</span>}
                  {canEdit && <span className="tx-mut">{chevronDown}</span>}
                </button>
              </div>
            </div>

            <StageStatusRow
              defs={taskCatalog}
              value={taskStatusCategory || null}
              originalStatus={(task.metadata as any)?.original_status}
              canEdit={canEdit}
              groupName={catalogGroup?.name}
              onChange={(key: TaskStatusKey) => updateTask.mutate({ id: task.id, status: key } as any)}
            />

            {/* One mounted card whether or not there are files, so uploads in
                flight survive the first one landing; CSS order moves it to the
                end while it is empty. */}
            <PanelSection title="Files" compact count={attachmentCount || 'None yet'} order={attachmentCount ? (isMobile ? 4 : undefined) : 9} open={secOpen('files')} onToggle={isMobile ? undefined : () => toggleSec('files')}
              action={isMobile && canEdit && (
                <label className="tx-ib tx-add" title="Add file">
                  <PanelIcon d="M12 5v14M5 12h14" size={19} />
                  <input type="file" multiple aria-label="Add file" onChange={(e) => { if (e.target.files?.length) attachmentsRef.current?.addFiles(e.target.files); e.target.value = ''; }} />
                </label>
              )}>
              <div hidden={!secOpen('files')}>
                <TaskAttachments key={task.id} ref={attachmentsRef} taskId={task.id} canEdit={canEdit} excludeAudio variant="tiles" />
              </div>
            </PanelSection>

            <PanelSection title="Details" compact order={isMobile ? 5 : undefined} open={!detailsCollapsed} onToggle={() => setDetailsCollapsed((v) => !v)}>
              {!detailsCollapsed && (
                <div className="tx-kv">
                  <div>
                    <span className="tx-k">Assignee</span>
                    <div className="tx-val">
                      {assignees.length > 0 ? (
                        <button type="button" className="tx-vb" disabled={!canEdit} onClick={(e) => { setAssigneeAnchorRect(anchorOf(e)); setAssigneePickerOpen((v) => !v); }}>
                          <span className="tx-avs">
                            {assignees.slice(0, 3).map((u) => (
                              <span key={u.id} className="tx-av" style={{ background: avatarColor(u.id || u.email) }} title={u.display_name || u.email}>{initialOf(u.display_name || u.email)}</span>
                            ))}
                          </span>
                          <span className="tx-ell">{assignees.length === 1 ? (assignees[0].display_name || assignees[0].email) : `${assignees.length} assignees`}</span>
                        </button>
                      ) : <span className="tx-mut">Unassigned</span>}
                      {canEdit && (
                        <button type="button" className="tx-ib" title={assignees.length ? 'Change assignees' : 'Assign someone'} aria-label={assignees.length ? 'Change assignees' : 'Assign someone'} onClick={(e) => { setAssigneeAnchorRect(anchorOf(e)); setAssigneePickerOpen((v) => !v); }}>
                          <PanelIcon d="M12 5v14M5 12h14" size={14} />
                        </button>
                      )}
                      {canEdit && assignees.length === 0 && currentUser?.id && (
                        <button type="button" className="tx-ch" onClick={() => updateTask.mutate({ id: task.id, assignee_ids: [currentUser.id] })}>Assign to me</button>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="tx-k">Type</span>
                    <div className="tx-val">
                      {canChangeType && selectableTypes.length > 1
                        ? <TaskTypePicker taskTypes={selectableTypes} current={displayType} canEdit={canEdit} onChange={handleTypeChange} />
                        : displayType?.name || <span className="tx-mut">—</span>}
                    </div>
                  </div>
                  {/* A routine shows its rule, a copy links back to its routine,
                      and a plain task can become a routine here. */}
                  <div className={elapsedTodaySeconds > 0 ? undefined : 'tx-w'}>
                    <span className="tx-k">Repeat</span>
                    <div className="tx-val">
                      {task.recurring_parent_id ? (
                        <button type="button" className="tx-vb" title="Open the routine this task came from" onClick={() => setActiveTask(task.recurring_parent_id!)}>Part of a routine<PanelIcon d="M7 17L17 7M9 7h8v8" size={13} /></button>
                      ) : (
                        <button type="button" className="tx-vb" disabled={!canEdit} onClick={(e) => { setRepeatAnchor(anchorOf(e)); setRepeatOpen((v) => !v); }}>
                          {task.recurrence
                            ? `${describeTaskRecurrence(task.recurrence as TaskRecurrence)}${task.recurrence_paused ? ' · Paused' : ''}`
                            : <span className="tx-mut">Does not repeat</span>}
                        </button>
                      )}
                    </div>
                  </div>
                  {elapsedTodaySeconds > 0 && (
                    <div>
                      <span className="tx-k">Elapsed (idle)</span>
                      <div className="tx-val"><span title="Idle-day time elapsed for this space today. Edit it in the space's Reports tab.">{formatTracked(elapsedTodaySeconds) || '0m'}</span></div>
                    </div>
                  )}
                  <div className="tx-w">
                    <span className="tx-k">Labels</span>
                    <div className="tx-val">
                      {(task.tags || []).map((t) => (
                        <span key={t.id} className="tx-ch">
                          <i className="tx-dot" style={{ background: t.color || '#6b7280' }} />{t.name}
                          {canEdit && <button type="button" aria-label={`Remove ${t.name}`} onClick={() => detachLabel.mutate(t.id)}><PanelIcon d="M18 6L6 18M6 6l12 12" size={11} weight={2.4} /></button>}
                        </span>
                      ))}
                      {canEdit
                        ? <button type="button" className="tx-ib" title="Add label" aria-label="Add label" onClick={(e) => { setLabelAnchorRect(anchorOf(e)); setLabelPickerOpen((v) => !v); }}><PanelIcon d="M12 5v14M5 12h14" size={14} /></button>
                        : !task.tags?.length && <span className="tx-mut">None</span>}
                    </div>
                  </div>
                  {(task.source_kind === 'course' || task.source_kind === 'sop' || task.source_kind === 'post' || task.source_kind === 'knowledge') && (
                    <div className="tx-w">
                      <span className="tx-k">Resource</span>
                      <div className="tx-val">
                        <button type="button" className="tx-ch" onClick={openLearning}>
                          Open {task.source_kind === 'sop' ? 'SOP' : task.source_kind === 'course' ? 'Course' : task.source_kind === 'knowledge' ? 'Knowledge Doc' : 'Post'}
                          <PanelIcon d="M7 17L17 7M9 7h8v8" size={13} />
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="tx-w">
                    <span className="tx-k">Created by</span>
                    <div className="tx-val">
                      {task.creator ? (
                        <>
                          <span className="tx-av" style={{ background: avatarColor(task.creator.id || task.creator.email) }}>{initialOf(task.creator.display_name || task.creator.email)}</span>
                          {task.creator.display_name || task.creator.email}
                          <span className="tx-mut">
                            {task.created_at && formatCreatedAt(task.created_at)}
                            {task.created_via && task.created_via !== 'unknown' && ` · via ${CLIENT_SOURCE_LABELS[task.created_via as TaskClientSource] ?? task.created_via}`}
                          </span>
                        </>
                      ) : <span className="tx-mut">—</span>}
                    </div>
                  </div>
                </div>
              )}
            </PanelSection>

            {customFields.length > 0 && (
              <PanelSection title={currentType?.key === 'video_edit_task' ? 'Video Editing Brief' : currentType?.key === 'design_task' ? 'Design Details' : `${currentType?.name} details`} order={isMobile ? 6 : undefined}>
                <div className="td-design-form">
                  {(isSpecializedType ? groupDesignFields(customFields) : customFields.map((f) => [f])).map((group) => {
                    const fields = group.map((field) => (
                      <CustomFieldRow
                        key={field.id}
                        field={field}
                        value={customValues[field.key]}
                        onChange={(v) => updateCustomField(field.key, v)}
                        otherValue={customValues[field.key + '_other']}
                        onOtherChange={(v) => updateCustomField(field.key + '_other', v)}
                        canEdit={canEdit}
                      />
                    ));
                    return group.length === 2 ? <div className="td-field-pair" key={group[0].id}>{fields}</div> : fields;
                  })}
                </div>
              </PanelSection>
            )}

            {isWorkBlock && (
              <PanelSection title="Time block" order={isMobile ? 6 : undefined}><WorkBlockSections task={task} canEdit={!!canEdit} /></PanelSection>
            )}

            <PanelSection
              title="Subtasks"
              count={subtasks.length ? `${subtaskDone}/${subtasks.length}` : undefined}
              progress={subtasks.length ? subtaskDone / subtasks.length : undefined}
              extra={subtasks.length ? <SubtaskTotalTime subtasks={subtasks} /> : undefined}
              open={secOpen('subtasks')}
              onToggle={isMobile ? undefined : () => toggleSec('subtasks')}
              order={isMobile ? 3 : undefined}
              action={canEdit && (
                <AddEntrySplitButton
                  label="Add subtask"
                  sectionLabel="Create subtask section"
                  onAdd={startSubtask}
                  onAddSection={() => {
                    setCollapsedSecs((prev) => ({ ...prev, subtasks: false }));
                    setNewSubtaskTitle(null);
                    justOpenedSubtaskSectionRef.current = true;
                    setNewSubtaskSectionTitle('');
                  }}
                  disabled={newSubtaskTitle !== null || newSubtaskSectionTitle !== null}
                />
              )}
            >
              {secOpen('subtasks') && (subtasks.length > 0 || subtaskSections.length > 0 || canEdit) && (
                <div className="tx-rows">
                  {subtasks.filter((st: any) => !subtaskSectionIds.has(st.metadata?.subtask_section_id)).map(renderPanelSubtask)}
                  {subtaskSections.map((section) => (
                    <div key={section.id} className="contents">
                      <div className="tx-sc">{section.title}</div>
                      {subtasks.filter((st: any) => st.metadata?.subtask_section_id === section.id).map(renderPanelSubtask)}
                    </div>
                  ))}
                  {canEdit && newSubtaskSectionTitle !== null && (
                    <label className="tx-in">
                      <PanelIcon d="M5 7h14M5 12h10M5 17h14" weight={1.8} />
                      <input
                        ref={subtaskSectionInputRef}
                        autoFocus
                        aria-label="Section name"
                        placeholder="Section name, Enter to create"
                        value={newSubtaskSectionTitle}
                        onChange={(e) => setNewSubtaskSectionTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                          else if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.dataset.cancel = 'true'; e.currentTarget.blur(); }
                        }}
                        onBlur={(e) => {
                          if (e.currentTarget.dataset.cancel === 'true') { setNewSubtaskSectionTitle(null); return; }
                          if (justOpenedSubtaskSectionRef.current) return;
                          addSubtaskSection(newSubtaskSectionTitle);
                        }}
                      />
                    </label>
                  )}
                  {canEdit && (newSubtaskTitle !== null ? (
                    <label className="tx-in">
                      <PanelIcon d="M12 5v14M5 12h14" />
                      <input
                        ref={subtaskInputRef}
                        autoFocus
                        aria-label="New subtask"
                        placeholder="New subtask, Enter to add"
                        value={newSubtaskTitle}
                        onChange={(e) => setNewSubtaskTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { e.preventDefault(); addSubtask(newSubtaskTitle, true); }
                          else if (e.key === 'Escape') { e.stopPropagation(); setNewSubtaskTitle(null); }
                        }}
                        onBlur={() => { if (!justOpenedSubtaskRef.current) addSubtask(newSubtaskTitle, false); }}
                      />
                    </label>
                  ) : (
                    <button type="button" className="tx-in" onPointerDown={(e) => { e.preventDefault(); startSubtask(e); }} onClick={startSubtask}><PanelIcon d="M12 5v14M5 12h14" />{isMobile ? 'New subtask' : 'New subtask, Enter to add'}</button>
                  ))}
                </div>
              )}
            </PanelSection>

            <PanelSection
              title="Checklist"
              count={checklistItems.length ? `${checklistDone}/${checklistItems.length}` : undefined}
              progress={checklistItems.length ? checklistDone / checklistItems.length : undefined}
              open={secOpen('checklist')}
              onToggle={isMobile ? undefined : () => toggleSec('checklist')}
              order={isMobile ? 7 : undefined}
              action={canEdit && (
                <AddEntrySplitButton
                  label="Add checklist"
                  sectionLabel="Create checklist section"
                  onAdd={startChecklistItem}
                  onAddSection={() => {
                    setCollapsedSecs((prev) => ({ ...prev, checklist: false }));
                    justOpenedChecklistTitleRef.current = true;
                    setNewChecklistTitle('');
                  }}
                  disabled={newChecklistTitle !== null}
                />
              )}
            >
              {secOpen('checklist') && (
                <div className="tx-rows">
                  {canEdit && newChecklistTitle !== null && (
                    <label className="tx-in">
                      <PanelIcon d="M5 7h14M5 12h10M5 17h14" weight={1.8} />
                      <input
                        ref={checklistTitleInputRef}
                        autoFocus
                        aria-label="Checklist name"
                        placeholder="Checklist name, Enter to create"
                        value={newChecklistTitle}
                        onChange={(e) => setNewChecklistTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') submitNewChecklistTitle(newChecklistTitle);
                          else if (e.key === 'Escape') { e.stopPropagation(); setNewChecklistTitle(null); }
                        }}
                        onBlur={() => { if (!justOpenedChecklistTitleRef.current) submitNewChecklistTitle(newChecklistTitle); }}
                      />
                    </label>
                  )}
                  {(checklists || []).map((cl) => (
                    <div key={cl.id} className="contents">
                      <div className="tx-sc tx-cl">
                        {cl.title}
                        {canEdit && <button type="button" title="Delete checklist" aria-label={`Delete ${cl.title}`} onClick={() => { if (confirm(`Delete checklist "${cl.title}"?`)) deleteChecklist.mutate(cl.id); }}><PanelIcon d="M18 6L6 18M6 6l12 12" size={13} weight={2.2} /></button>}
                      </div>
                      {(cl.items || []).map((item) => (
                        <div key={item.id} className="tx-tr tx-item" data-done={item.is_done || undefined}>
                          <button type="button" className="tx-ok" data-done={item.is_done || undefined} disabled={!canEdit} aria-label={`${item.is_done ? 'Untick' : 'Tick'} ${item.content}`} onClick={() => updateChecklistItem.mutate({ id: item.id, is_done: !item.is_done })}>
                            <PanelIcon d="m5 12.5 4.5 4.5L19 7" size={13} weight={2.6} />
                          </button>
                          <span className="tx-t">{item.content}</span>
                          {canEdit && <button type="button" className="tx-ib tx-x" title="Delete item" aria-label={`Delete ${item.content}`} onClick={() => deleteChecklistItem.mutate(item.id)}><PanelIcon d="M18 6L6 18M6 6l12 12" size={12} weight={2.2} /></button>}
                        </div>
                      ))}
                      {canEdit && (
                        <label className="tx-in">
                          <PanelIcon d="M12 5v14M5 12h14" />
                          <input
                            ref={(node) => { checklistInputRefs.current[cl.id] = node; }}
                            aria-label={`Add item to ${cl.title}`}
                            placeholder="Add item"
                            value={newItemDrafts[cl.id] || ''}
                            onChange={(e) => setNewItemDrafts((prev) => ({ ...prev, [cl.id]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key !== 'Enter') return;
                              const val = (newItemDrafts[cl.id] || '').trim();
                              if (!val) return;
                              createChecklistItem.mutate({ checklistId: cl.id, content: val });
                              setNewItemDrafts((prev) => ({ ...prev, [cl.id]: '' }));
                            }}
                          />
                        </label>
                      )}
                    </div>
                  ))}
                  {!checklists?.length && newChecklistTitle === null && (canEdit
                    ? <button type="button" className="tx-in" onClick={startChecklistItem}><PanelIcon d="M12 5v14M5 12h14" />Add item</button>
                    : <p className="tx-none">No checklists.</p>)}
                </div>
              )}
            </PanelSection>
          </div>

          <TaskPanelComments
            task={task}
            spaceId={spaceId}
            canEdit={canEdit}
            comments={comments || []}
            voiceNotes={audioAttachments}
            highlightId={highlightCommentId}
            activity={activityFeed || []}
            renderActivity={renderActivity}
            text={commentText}
            mentions={commentMentions}
            onText={(t, m) => { setCommentText(t); setCommentMentions(m); }}
            onSend={handleAddComment}
            sending={addComment.isPending}
            onAttach={(files) => attachmentsRef.current?.addFiles(files)}
            onVoiceSaved={() => refetchAttachments()}
            phoneTimer={isMobile ? timerButton : undefined}
          />
        </div>
      )}
    </aside>
  );

  return (
    <div className={embedded ? 'task-panel-embed' : `slide-root fixed inset-0 z-[90]`} data-phone={isMobile || undefined} data-closing={closing || undefined}>
      {/* Backdrop — no blur; a peek only tints, its host has dimmed the page */}
      {!embedded && <div
        className="slide-backdrop absolute inset-0"
        style={{ background: isMobile ? 'rgba(4,5,6,.34)' : isPeek ? 'rgba(10,10,10,0.18)' : depth ? 'rgba(0,0,0,.5)' : 'rgba(6,7,8,.55)', cursor: depth ? 'pointer' : undefined }}
        title={depth ? backTitle : undefined}
        onClick={() => setActiveTask(null)}
      />}

      {renderPanel()}

      {assigneePickerOpen && task && (
        <AssigneePicker
          taskId={task.id}
          currentAssigneeIds={assignees.map(u => u.id)}
          anchorRect={assigneeAnchorRect}
          onChange={(ids) => updateTask.mutate({ id: task.id, assignee_ids: ids })}
          onClose={() => setAssigneePickerOpen(false)}
        />
      )}

      {incompletePrompt && task && (
        <IncompleteItemsDialog
          anchorRect={incompletePrompt.rect}
          openSubtasks={incompletePrompt.subtasks}
          openChecklistItems={incompletePrompt.checklist}
          onViewTask={incompletePrompt.subtaskId ? () => {
            // The blocked subtask's own open items aren't visible here —
            // open it in the panel (mirrors TaskRow's "View open items").
            const id = incompletePrompt.subtaskId!;
            setIncompletePrompt(null);
            openSubtask(id);
          } : undefined}
          onClose={() => setIncompletePrompt(null)}
        />
      )}

      {noAssigneePrompt && task && (
        <NoAssigneeCompleteDialog
          anchorRect={noAssigneePrompt.rect}
          canAssignToMe={!!currentUser?.id}
          onAssignToMe={() => {
            const sub = noAssigneePrompt.subtaskId;
            const me = currentUser?.id ? [currentUser.id] : undefined;
            if (sub) completeSubtask(sub, me);
            else completeToDone(me);
            setNoAssigneePrompt(null);
          }}
          onAssignOther={() => {
            setAssignCompleteAnchor(noAssigneePrompt);
            setNoAssigneePrompt(null);
          }}
          onCompleteAnyway={() => {
            if (noAssigneePrompt.subtaskId) completeSubtask(noAssigneePrompt.subtaskId);
            else completeToDone();
            setNoAssigneePrompt(null);
          }}
          onClose={() => setNoAssigneePrompt(null)}
        />
      )}

      {assignCompleteAnchor && task && (
        <AssigneePicker
          taskId={assignCompleteAnchor.subtaskId || task.id}
          currentAssigneeIds={[]}
          anchorRect={assignCompleteAnchor.rect}
          onChange={(ids) => {
            // Picking someone assigns them and completes in one write. An empty
            // selection (Unassign all) just completes unassigned.
            if (assignCompleteAnchor.subtaskId) completeSubtask(assignCompleteAnchor.subtaskId, ids);
            else completeToDone(ids);
            setAssignCompleteAnchor(null);
          }}
          onClose={() => setAssignCompleteAnchor(null)}
        />
      )}

      {estimateAnchor && task && (
        <EstimatePopover
          anchorRect={estimateAnchor}
          value={task.time_estimate ?? null}
          onApply={(mins) => {
            const isRepeating = !!(task.recurrence || (task as any).recurring_parent_id);
            const changed = (mins ?? null) !== (task.time_estimate ?? null);
            if (isRepeating && changed) {
              // Hold the write: the small pop-up right here decides scope.
              // Confirm → future recurrences too; cancel → only this item.
              setRecurConfirm({ anchor: estimateAnchor, minutes: mins });
            } else {
              updateTask.mutate({ id: task.id, time_estimate: mins });
            }
          }}
          onClose={() => setEstimateAnchor(null)}
        />
      )}

      {recurConfirm && task && (
        <RecurrenceDurationConfirm
          anchorRect={recurConfirm.anchor}
          minutes={recurConfirm.minutes}
          onConfirm={() => {
            updateTask.mutate({ id: task.id, time_estimate: recurConfirm.minutes, propagate_estimate_to_future: true });
            setRecurConfirm(null);
            setEstimateAnchor(null);
          }}
          onCancel={() => {
            updateTask.mutate({ id: task.id, time_estimate: recurConfirm.minutes });
            setRecurConfirm(null);
            setEstimateAnchor(null);
          }}
        />
      )}

      {logTimeAnchor && task && (
        <LogTimePopover
          anchorRect={logTimeAnchor}
          taskId={task.id}
          totalSeconds={task.time_tracked || 0}
          estimateMinutes={task.time_estimate ?? null}
          currentUserId={currentUser?.id ?? null}
          canLog={canEdit}
          isRunning={isAnyRunningForThisTask}
          runningSeconds={timerElapsed}
          onStartTimer={canEdit ? () => void handleStartTimer() : undefined}
          onStopTimer={canEdit ? () => void handleStopTimer() : undefined}
          onClose={() => setLogTimeAnchor(null)}
        />
      )}

      {labelPickerOpen && task && (
        <LabelPicker
          taskId={task.id}
          attachedTagIds={(task.tags || []).map((t) => t.id)}
          anchorRect={labelAnchorRect}
          onClose={() => setLabelPickerOpen(false)}
        />
      )}

      {workEndDateOpen && task && (
        <DatePicker
          anchorRect={workEndDateAnchor}
          mode="datetime"
          value={task.metadata?.work_end_date ?? null}
          onClose={() => setWorkEndDateOpen(false)}
          onChange={(next) => {
            if (next && task.work_date && Date.parse(next) < Date.parse(task.work_date)) {
              showToast('Work end date must be on or after work start date'); return;
            }
            updateTask.mutate({ id: task.id, metadata: { ...task.metadata, work_end_date: next } });
          }}
        />
      )}

      {workDateOpen && task && (
        <DatePicker
          anchorRect={workDateAnchor}
          value={task.work_date}
          mode="datetime"
          onChange={(next) => {
            if (next && task.metadata?.work_end_date && Date.parse(next) > Date.parse(task.metadata.work_end_date)) {
              showToast('Work start date must be on or before work end date'); return;
            }
            updateTask.mutate({ id: task.id, work_date: next, ...(next && !task.focused_at ? { focused_at: new Date().toISOString() } : {}) });
          }}
          onClose={() => setWorkDateOpen(false)}
        />
      )}

      {startDateOpen && task && (
        <DatePicker
          anchorRect={startDateAnchor}
          value={task.start_date}
          mode="datetime"
          onChange={(next) => updateTask.mutate({ id: task.id, start_date: next })}
          onClose={() => setStartDateOpen(false)}
        />
      )}

      {dueDateOpen && task && (
        <DatePicker
          anchorRect={dueDateAnchor}
          value={task.due_date}
          mode="datetime"
          onChange={(next) => updateTask.mutate({ id: task.id, due_date: next })}
          onClose={() => setDueDateOpen(false)}
        />
      )}

      {repeatOpen && task && (
        <RepeatPicker
          anchorRect={repeatAnchor}
          value={(task.recurrence as TaskRecurrence | null) ?? null}
          onChange={(next) => updateTask.mutate({ id: task.id, recurrence: next } as any)}
          onClose={() => setRepeatOpen(false)}
        />
      )}

      {priorityMenuOpen && task && priorityAnchor && (
        <>
          <div className="fixed inset-0 z-[55]" onClick={() => setPriorityMenuOpen(false)} />
          <div
            className="fixed z-[56] w-48 overflow-hidden rounded-xl border shadow-lg"
            style={{
              borderColor: 'var(--sh-hair)',
              background: 'var(--surface)',
              top: Math.min(priorityAnchor.bottom + 4, window.innerHeight - 286),
              left: Math.min(priorityAnchor.left, window.innerWidth - 200),
            }}
          >
            {(['top', 'urgent', 'high', 'normal', 'low', 'none'] as TaskPriority[]).map((p) => (
              <button
                key={p}
                onClick={() => {
                  updateTask.mutate({ id: task.id, priority: p } as any);
                  setPriorityMenuOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-[color:var(--sh-hair-3)]"
              >
                <span>{PRIORITY_NAME[p]}</span>
                {PRIORITY_LABEL[p] && (
                  <span className="text-[11px] text-[color:var(--sh-ink-4)]">{PRIORITY_LABEL[p]}</span>
                )}
              </button>
            ))}
            <div className="td-menu-divider" />
            <button
              onClick={() => {
                setPriorityMenuOpen(false);
                setPendingEmergency(true);
              }}
              className="td-menu-danger flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-[color:var(--sh-hair-3)]"
            >
              <span className="text-[13px] font-semibold">EMERGENCY</span>
              <span className="td-menu-hint">Use cautiously</span>
            </button>
          </div>
        </>
      )}

      {pendingEmergency && task && (
        <EmergencyConfirm
          taskTitle={task.title}
          onConfirm={() => {
            updateTask.mutate({ id: task.id, priority: 'emergency' } as any);
            setPendingEmergency(false);
          }}
          onCancel={() => setPendingEmergency(false)}
        />
      )}

      {showReport && task && (
        <SopBreachReportModal
          targetUserId={assignees[0]?.id || (task as any).created_by || currentUser?.id || ''}
          targetUserName={assignees[0]?.display_name || assignees[0]?.email || 'assignee'}
          sourceKind="task"
          sourceId={task.id}
          taskId={task.id}
          listId={(task as any).list_id || task.list?.id || null}
          onClose={() => setShowReport(false)}
          onReported={(detail) => setFlagDetail(detail)}
        />
      )}
      {flagDetail && <SopFlagDetailModal detail={flagDetail} onClose={() => setFlagDetail(null)} />}
      {relationshipsOpen && task && (
        <TaskRelationshipsModal
          taskId={task.id}
          taskTitle={task.title}
          currentStatus={task.status}
          originalStatus={(task?.metadata as any)?.original_status}
          onClose={() => setRelationshipsOpen(false)}
        />
      )}

      {showDeleteModal && task && (
        <div data-delete-confirm="true" className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => !deleteTask.isPending && setShowDeleteModal(false)}
          />
          <div className="relative w-full max-w-sm rounded-xl border border-[var(--sh-hair)] bg-[var(--surface)] p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950/40 dark:text-red-400">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18" />
                  <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                  <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                  <line x1="10" y1="11" x2="10" y2="17" />
                  <line x1="14" y1="11" x2="14" y2="17" />
                </svg>
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold text-[var(--sh-ink)]">Delete task</h3>
                <p className="mt-0.5 text-xs text-[var(--sh-ink-3)] truncate">{task.title}</p>
              </div>
            </div>
            <p className="mt-3 text-sm text-[var(--sh-ink-2)]">
              Are you sure you want to delete this task? This action cannot be undone.
            </p>
            <p className="mt-1 text-xs text-[var(--sh-ink-3)]">Press Enter to delete, Esc to cancel.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                disabled={deleteTask.isPending}
                className="rounded-lg border border-[var(--sh-hair)] px-3.5 py-1.5 text-sm font-medium text-[var(--sh-ink)] hover:bg-[var(--sh-hair-3)] disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleteTask.isPending}
                className="rounded-lg bg-red-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deleteTask.isPending ? 'Deleting…' : 'Delete task'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CustomFieldRow({
  field,
  value,
  onChange,
  otherValue,
  onOtherChange,
  canEdit,
}: {
  field: TaskTypeField;
  value: unknown;
  onChange: (v: unknown) => void;
  otherValue?: unknown;
  onOtherChange?: (v: unknown) => void;
  canEdit: boolean;
}) {
  const str = typeof value === 'string' ? value : value == null ? '' : String(value);
  const otherStr = typeof otherValue === 'string' ? otherValue : '';
  const ghost = field.placeholder || `Add ${field.label.toLowerCase()}…`;
  const dim = canEdit ? '' : ' opacity-70';

  // Checkbox is an inline exception — box + label on one row, no label header.
  if (field.field_type === 'checkbox') {
    return (
      <div className="td-field td-field--check">
        <label className="td-check-row">
          <input type="checkbox" checked={!!value} disabled={!canEdit} onChange={(e) => onChange(e.target.checked)} />
          <span className="td-check-box">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12l5 5 9-11" />
            </svg>
          </span>
          <span>
            {field.label}
            {field.is_required && <span className="req"> *</span>}
          </span>
        </label>
      </div>
    );
  }

  let control: React.ReactNode = null;

  switch (field.field_type) {
    case 'textarea':
      control = (
        <textarea
          defaultValue={str}
          placeholder={ghost}
          disabled={!canEdit}
          onBlur={(e) => e.target.value !== str && onChange(e.target.value || null)}
          rows={2}
          className={`td-input-shell${dim}`}
        />
      );
      break;
    case 'select':
      control = (
        <div className="td-select-wrap">
          <select
            value={str}
            disabled={!canEdit}
            onChange={(e) => onChange(e.target.value || null)}
            className={`td-input-shell${dim}`}
          >
            <option value="">—</option>
            {field.options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <svg className="chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </div>
      );
      break;
    case 'multi_select': {
      const arr: string[] = Array.isArray(value) ? (value as string[]) : [];
      const otherSelected = arr.includes('__other__') || (field.allow_other && !!otherStr);
      const Check = (
        <span className="chip-check">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12l5 5 9-11" />
          </svg>
        </span>
      );
      control = (
        <div className="td-chip-group">
          <div className="td-chip-row">
            {field.options.map((o) => {
              const on = arr.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={on}
                  disabled={!canEdit}
                  onClick={() => onChange(on ? arr.filter((v) => v !== o.value) : [...arr, o.value])}
                  className={`td-chip${on ? ' is-on' : ''}${dim}`}
                >
                  {Check}
                  {o.label}
                </button>
              );
            })}
            {field.allow_other && (
              <button
                key="__other__"
                type="button"
                aria-pressed={!!otherSelected}
                disabled={!canEdit}
                onClick={() => {
                  if (otherSelected) {
                    onChange(arr.filter((v) => v !== '__other__'));
                    onOtherChange?.(null);
                  } else if (!arr.includes('__other__')) {
                    onChange([...arr, '__other__']);
                  }
                }}
                className={`td-chip${otherSelected ? ' is-on' : ''}${dim}`}
              >
                {Check}
                Other
              </button>
            )}
          </div>
          {field.allow_other && otherSelected && (
            <input
              type="text"
              defaultValue={otherStr}
              placeholder="Describe what you need…"
              disabled={!canEdit}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== otherStr) onOtherChange?.(v || null);
              }}
              className={`td-input-shell td-chip-other-input${dim}`}
            />
          )}
        </div>
      );
      break;
    }
    case 'number':
      control = (
        <input
          type="number"
          inputMode="numeric"
          defaultValue={str}
          placeholder={ghost}
          disabled={!canEdit}
          onBlur={(e) => {
            const v = e.target.value;
            onChange(v === '' ? null : Number(v));
          }}
          className={`td-input-shell${dim}`}
        />
      );
      break;
    case 'date':
      control = (
        <input
          type="date"
          value={str}
          disabled={!canEdit}
          onChange={(e) => onChange(e.target.value || null)}
          className={`td-input-shell${dim}`}
        />
      );
      break;
    case 'url':
      control = (
        <input
          type="url"
          defaultValue={str}
          placeholder={field.placeholder || 'https://'}
          disabled={!canEdit}
          onBlur={(e) => e.target.value !== str && onChange(e.target.value || null)}
          className={`td-input-shell${dim}`}
        />
      );
      break;
    case 'text':
    default:
      control = (
        <input
          type="text"
          defaultValue={str}
          placeholder={ghost}
          disabled={!canEdit}
          onBlur={(e) => e.target.value !== str && onChange(e.target.value || null)}
          className={`td-input-shell${dim}`}
        />
      );
  }

  return (
    <div className="td-field">
      <div className="td-field-label">
        <span className="lbl">
          {field.label}
          {field.is_required && <span className="req">*</span>}
        </span>
        {field.help_url && (
          <a
            href={field.help_url}
            target="_blank"
            rel="noopener noreferrer"
            className="td-field-help"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 17L17 7M9 7h8v8" />
            </svg>
            View size chart
          </a>
        )}
      </div>
      {control}
    </div>
  );
}

function TaskTypePicker({
  taskTypes,
  current,
  canEdit,
  onChange,
}: {
  taskTypes: TaskType[];
  current: TaskType | null;
  canEdit: boolean;
  onChange: (t: TaskType) => void;
}) {
  return (
    <TaskTypeDropdown
      taskTypes={taskTypes}
      current={current}
      canEdit={canEdit}
      onChange={onChange}
    />
  );
}
