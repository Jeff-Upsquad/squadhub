import { showToast } from '../../../components/Toast';
import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { usePMStore } from '../../../stores/pmStore';
import { sourceFromComment, useConvertToTaskStore } from '../../../stores/convertToTaskStore';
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
import MentionPicker from '../../../components/MentionPicker';
import DatePicker from './DatePicker';
import RepeatPicker from './RepeatPicker';
import { nextQuickDate, groupDesignFields, statusIsComplete } from './taskHelpers';
import EmergencyConfirm from './EmergencyConfirm';
import StageStatusRow from './StageStatusRow';
import { useTaskWorkflowCatalog, findTaskStatusDef } from '../../../hooks/useTaskWorkflowCatalog';
import ListPickerCombobox from './ListPickerCombobox';
import LabelPicker from './LabelPicker';
import { useDetachLabel } from '../../../hooks/useLabels';
import TaskAttachments, { type TaskAttachmentsHandle } from './TaskAttachments';
import { useTaskAttachments, useDeleteTaskAttachment } from '../../../hooks/useTaskAttachments';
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
import GoalIcon from '../goals/GoalIcons';
import FocusStarButton from '../../../components/pm/FocusStarButton';
import EstimatePopover from '../../../components/pm/EstimatePopover';
import RecurrenceDurationConfirm from '../../../components/pm/RecurrenceDurationConfirm';
import LogTimePopover from '../../../components/pm/LogTimePopover';
import { formatDuration } from '../../../lib/timeDuration';
import AddEntrySplitButton from './AddEntrySplitButton';
import TaskDetailMoreMenu from './TaskDetailMoreMenu';
import { TaskSnoozeButton } from './TaskSnooze';
import TaskRelationshipsModal from '../../../components/pm/TaskRelationshipsModal';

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

function formatPlanDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const d = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** "Just now" / "5m ago" / "3h ago" / "Yesterday" / "Sep 24" for comment stamps. */
function formatCommentTime(iso: string): string {
  const d = new Date(iso);
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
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

function formatSeconds(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h) return `${h}h ${m.toString().padStart(2, '0')}m ${s.toString().padStart(2, '0')}s`;
  if (m) return `${m}m ${s.toString().padStart(2, '0')}s`;
  return `${s}s`;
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
  return parts.map(p => p[0]?.toUpperCase() || '').join('') || '?';
}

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
}) {
  const pmStore = usePMStore();
  const { activeTaskId, timers, timerSegmentStart } = pmStore;
  const focusTask = useFocusTask();
  // effectiveTaskId — primary uses the global activeTaskId; peek uses the override.
  const effectiveTaskId = taskIdOverride ?? activeTaskId;
  // Opening a task's panel counts as reading its notifications (the task
  // equivalent of ChatPanel clearing a conversation it has on screen). The
  // hover peek is a preview, not a deliberate open, so it stays excluded.
  useClearTaskNotifications(isPeek ? null : effectiveTaskId);
  // Close routes: peek closes peekTaskId, primary closes activeTaskId. Opening
  // a subtask from inside a peek opens it into the peek slot (replacing the
  // current peek task) — that matches the user's mental model of "this side
  // is for drilling in without losing the host on the other side."
  const setActiveTask = isPeek ? pmStore.setPeekTask : pmStore.setActiveTask;
  const { data: task, isLoading } = useTask(effectiveTaskId);
  const isFocused = task ? isTaskFocused(task) : false;
  const { data: comments } = useTaskComments(effectiveTaskId);
  const openConvertToTask = useConvertToTaskStore((s) => s.open);
  // "Open comment" deep link: once this task's comments load, scroll to the
  // target and keep it highlighted until another task/comment is opened.
  const pendingCommentId = useDeepLinkStore((s) => s.pendingCommentId);
  const [highlightCommentId, setHighlightCommentId] = useState<string | null>(null);
  // Declared first so, when a cached task opens with the target, the reset
  // runs before the effect below sets the new highlight.
  useEffect(() => { setHighlightCommentId(null); }, [effectiveTaskId]);
  useEffect(() => {
    if (!pendingCommentId || !comments?.some((c) => c.id === pendingCommentId)) return;
    const id = pendingCommentId;
    useDeepLinkStore.getState().setPendingComment(null);
    setHighlightCommentId(id);
    requestAnimationFrame(() => {
      document.querySelector(`[data-comment-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }, [pendingCommentId, comments]);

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
  const isMobile = useIsMobile();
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
    setActiveTask(null);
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
  const [showActivity, setShowActivity] = useState(false);
  // Activity is fetched only once its (collapsed-by-default) section is opened.
  const { data: activityFeed } = useTaskActivity(effectiveTaskId, showActivity);
  const [commentFocus, setCommentFocus] = useState(false);
  // Comment composer toolbar: @ inserts a mention trigger, the clip attaches
  // files to the task, the mic starts the voice-note recorder below.
  const commentFieldRef = useRef<HTMLDivElement | null>(null);
  const commentFileRef = useRef<HTMLInputElement | null>(null);
  const voiceStartRef = useRef<(() => void) | null>(null);
  const insertMention = () => {
    const el = commentFieldRef.current?.querySelector('textarea, input') as HTMLTextAreaElement | HTMLInputElement | null;
    if (!el) return;
    el.focus();
    const needsSpace = el.value.length > 0 && !/\s$/.test(el.value.slice(0, el.selectionStart ?? el.value.length));
    // execCommand keeps React's onChange + the picker's @-detection in the loop.
    document.execCommand('insertText', false, needsSpace ? ' @' : '@');
  };
  const [estimateAnchor, setEstimateAnchor] = useState<DOMRect | null>(null);
  const [recurConfirm, setRecurConfirm] = useState<{ anchor: DOMRect | null; minutes: number | null } | null>(null);
  const [logTimeAnchor, setLogTimeAnchor] = useState<DOMRect | null>(null);
  const [timerElapsed, setTimerElapsed] = useState(0);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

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
  const secOpen = (key: string) => isMobile || !collapsedSecs[key];
  const secToggle = (key: string, title: string) => (
    <button
      type="button"
      className="td-sec-toggle"
      data-open={secOpen(key) ? 'true' : undefined}
      aria-expanded={secOpen(key)}
      onClick={() => toggleSec(key)}
    >
      <svg className="chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m6 9 6 6 6-6" />
      </svg>
      <span className="title">{title}</span>
    </button>
  );
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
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
  const [mounted, setMounted] = useState(false);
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
    if (!effectiveTaskId) { setMounted(false); return undefined; }
    setNewSubtaskTitle(null);
    setNewSubtaskSectionTitle(null);
    setNewSubtaskSectionId(null);
    setNewChecklistTitle(null);
    setChecklistFocusId(null);
    // Defer one tick so the initial off-screen transform paints before the
    // mounted state flips — keeps the slide-in animation visible.
    const id = window.setTimeout(() => setMounted(true), 0);
    return () => window.clearTimeout(id);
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

  useEffect(() => {
    if (!effectiveTaskId) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The delete confirmation owns Escape while open: cancel it, keep the panel.
      if (showDeleteModal) {
        if (!deleteTask.isPending) setShowDeleteModal(false);
        return;
      }
      // Armed title links disarm first — Escape resets to safe, doesn't close.
      if (titleLinksArmed) {
        setTitleLinksArmed(false);
        return;
      }
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      setActiveTask(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [effectiveTaskId, setActiveTask, titleLinksArmed, showDeleteModal, deleteTask.isPending]);

  // Cmd/Ctrl+Shift+D — open the delete confirmation for the open task; Enter
  // inside the dialog confirms, so deleting is fully keyboard-driven. Peek
  // panels are hover previews, so keyboard deletion stays with the primary
  // panel and only one confirmation is ever shown at a time.
  useEffect(() => {
    if (!effectiveTaskId || isPeek) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'd') return;
      if (!canEdit || !task || showDeleteModal) return;
      if (document.querySelector('[data-delete-confirm]')) return;
      // Never fire while typing in a field — mirrors the Escape guard above.
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      e.preventDefault();
      setShowDeleteModal(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [effectiveTaskId, isPeek, canEdit, task, showDeleteModal]);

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
  const status = task
    ? (catalogDef
        ? ({ color: catalogDef.color, name: catalogDef.label } as Pick<SpaceStatus, 'color' | 'name'> as SpaceStatus)
        : undefined)
    : undefined;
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
    addComment.mutate(
      { content: commentText.trim(), mentions: commentMentions },
      { onSuccess: () => { setCommentText(''); setCommentMentions([]); } },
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
    setActiveTask(null);
  };
  const goToFolder = () => {
    if (!spaceId || !folderId) return;
    pmStore.setActiveSpace(spaceId);
    pmStore.setActiveFolder(folderId);
    setActiveTask(null);
  };
  const goToList = () => {
    if (spaceId) pmStore.setActiveSpace(spaceId);
    pmStore.setActiveList(listId);
    setActiveTask(null);
  };

  // Same navigation as the primary breadcrumb, but driven by an explicit path —
  // used by the "Also in" secondary-list chips, which carry their own ids.
  const goToPathSpace = (p: { space_id: string | null }) => {
    if (!p.space_id) return;
    pmStore.setActiveSpace(p.space_id);
    pmStore.setActiveSpacePage(p.space_id);
    setActiveTask(null);
  };
  const goToPathFolder = (p: { space_id: string | null; folder_id: string | null }) => {
    if (!p.space_id || !p.folder_id) return;
    pmStore.setActiveSpace(p.space_id);
    pmStore.setActiveFolder(p.folder_id);
    setActiveTask(null);
  };
  const goToPathList = (p: { space_id: string | null; list_id: string }) => {
    if (p.space_id) pmStore.setActiveSpace(p.space_id);
    pmStore.setActiveList(p.list_id);
    setActiveTask(null);
  };

  const priorityLabel = task ? PRIORITY_LABEL[(task.priority || 'none') as TaskPriority] : null;
  const assignees = task?.assignees || [];
  const due = formatDueRelative(task?.due_date);
  const { data: attachmentsData = [], refetch: refetchAttachments } = useTaskAttachments(task?.id || null);
  const audioAttachments = attachmentsData.filter((a) => a.mime_type?.startsWith('audio/'));
  const nonAudioAttachments = attachmentsData.filter((a) => !a.mime_type?.startsWith('audio/'));
  const attachmentCount = nonAudioAttachments.length;
  const subtasks = task?.subtasks || [];
  const subtaskSections = Array.isArray(task?.metadata?.subtask_sections)
    ? task.metadata.subtask_sections.filter((section): section is { id: string; title: string } => (
        !!section && typeof section === 'object'
        && typeof (section as { id?: unknown }).id === 'string'
        && typeof (section as { title?: unknown }).title === 'string'
      ))
    : [];
  const subtaskSectionIds = new Set(subtaskSections.map((section) => section.id));
  const subtaskDone = subtasks.filter((s: any) => s.status === 'done' || s.status === 'closed' || s.status === 'cancelled').length;
  const checklistItems = (checklists || []).flatMap((c) => c.items || []);
  const progressTotal = subtasks.length + checklistItems.length;
  const progressDone = subtaskDone + checklistItems.filter((i) => i.is_done).length;

  const renderSubtaskRow = (st: any) => {
    const stDone = st.status === 'done' || st.status === 'closed' || st.status === 'cancelled';
    const stPerson = st.assignees?.[0];
    // Highlight while a timer runs on this subtask — mirrors My Home rows
    // (per-task timer OR work-block run on this subtask).
    const isTracking =
      timers.some((t) => t.taskId === st.id) ||
      (activeWorkBlock.data?.task.id === st.id && !activeWorkBlock.data?.run.ended_at);
    return (
      <button
        key={st.id}
        type="button"
        className="td-subtask-row"
        data-done={stDone ? 'true' : 'false'}
        data-tracking={isTracking || undefined}
        onClick={() => setActiveTask(st.id)}
      >
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            void handleSubtaskToggle(st, e);
          }}
          className="td-checkbox shrink-0"
          data-done={(stDone || celebratingSubtaskId === st.id) ? 'true' : 'false'}
          data-celebrating={celebratingSubtaskId === st.id ? 'true' : 'false'}
          aria-label="Toggle subtask"
        />
        <span className="title">{st.title}</span>
        {st.display_number != null && (
          <span className="td-subtask-code">SQ-{String(st.display_number).padStart(3, '0')}</span>
        )}
        <span className="td-subtask-mini">
          {st.due_date ? (
            <span>{new Date(st.due_date).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
          ) : (
            <span style={{ color: 'var(--sh-ink-4)' }}>—</span>
          )}
        </span>
        {stPerson ? (
          <span
            className="td-ava-xs"
            style={{ background: avatarColor(stPerson.id || stPerson.email), width: 18, height: 18, fontSize: 9 }}
            title={stPerson.display_name || stPerson.email}
          >
            {initialOf(stPerson.display_name || stPerson.email)}
          </span>
        ) : (
          <span className="td-ava-xs" style={{ background: 'var(--surface-alt)', border: '1px dashed var(--sh-hair-2)', width: 18, height: 18 }} aria-hidden />
        )}
      </button>
    );
  };

  // Real change history from the server (field changes, assignees, labels,
  // comments, attachments, move, creation…), already merged + sorted newest-first.
  const activityItems: { icon: string; body: React.ReactNode; t: string }[] =
    (activityFeed || []).map((e) => {
      const { icon, body } = renderActivity(e);
      return { icon, body, t: e.created_at };
    });

  return (
    <div className={`fixed inset-0 z-[90]${isMobile ? ' td-mobile-root' : ''}`}>
      {/* Backdrop — no blur, subtle dark tint only */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: mounted ? 1 : 0,
          background: 'rgba(10,10,10,0.18)',
        }}
        onClick={() => setActiveTask(null)}
      />

      {/* Floating drawer */}
      <aside
        onClick={(e) => e.stopPropagation()}
        {...(canEdit && task ? panelHandlers : {})}
        className={`td-panel td-panel-luma apple td-shell absolute flex flex-col${isMobile ? '' : ' td-compact'}`}
        data-peek={isPeek ? 'true' : undefined}
        data-mobile={isMobile ? 'true' : undefined}
        style={{
          background: isMobile ? '#ffffff' : 'var(--surface)',
          // Peek slides in from the LEFT; primary slides in from the right.
          transform: mounted
            ? 'translateX(0)'
            : isPeek ? 'translateX(calc(-100% - 24px))' : 'translateX(calc(100% + 24px))',
          transition: isMobile ? 'none' : 'transform .42s cubic-bezier(0.23, 1, 0.32, 1), opacity .3s ease',
          opacity: mounted ? 1 : 0,
        }}
      >
        {panelDragActive && canEdit && task && (
          <div
            aria-hidden
            className="absolute inset-0 z-[100] pointer-events-none flex items-center justify-center"
            style={{
              background: 'rgba(255,255,255,0.88)',
              border: '2px dashed var(--sh-ink-3)',
              borderRadius: 'inherit',
            }}
          >
            <div className="text-[14px] font-medium text-[color:var(--sh-ink)]">
              Drop files to attach
            </div>
          </div>
        )}
        {isMobile && task && (
          <div className="td-m-hero">
            <div className="td-m-hero-nav">
              <button type="button" className="td-m-hero-icon" aria-label="Back" onClick={() => setActiveTask(null)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
              </button>
              <span style={{ flex: 1 }} />
              <FocusStarButton
                active={isFocused}
                variant="mobile"
                className="td-m-hero-icon"
                onToggle={(focused) => focusTask.mutate({ id: task.id, focused })}
              />
              <GoalTaskFlag taskId={task.id} size={19} className="td-m-hero-icon" />
              {canEdit && !isDone && <TaskSnoozeButton task={task} className="td-m-hero-icon" />}
              {BUILD_AGENT_UI_ENABLED && canEdit && !isDone && (
                <button
                  type="button"
                  className="td-m-hero-icon"
                  onClick={handleDispatchBuild}
                  disabled={dispatchBuild.isPending}
                  title="Build now — dispatch to the build agent"
                  aria-label="Build now"
                  style={dispatchFlash ? { color: 'var(--sh-success, #22c55e)' } : undefined}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill={dispatchFlash ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                className="td-m-hero-icon"
                title="Relationships"
                aria-label="Task relationships"
                onClick={() => setRelationshipsOpen(true)}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
                </svg>
              </button>
              <button type="button" className="td-m-hero-icon" aria-label="Copy link" onClick={handleCopyLink}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" /></svg>
              </button>
              <div className="relative">
                <button
                  type="button"
                  className="td-m-hero-icon"
                  data-active={moreMenuOpen}
                  aria-label="More actions"
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  onClick={() => setMoreMenuOpen((v) => !v)}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="5" cy="12" r="1.6" />
                    <circle cx="12" cy="12" r="1.6" />
                    <circle cx="19" cy="12" r="1.6" />
                  </svg>
                </button>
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
                />
              </div>
            </div>
            <div className="td-m-hero-title">
              <button
                type="button"
                onClick={handleToggleDone}
                disabled={!canEdit}
                className="td-checkbox-lg td-m-hero-check"
                data-done={(isDone || mainCelebrating) ? 'true' : 'false'}
                aria-label={isDone ? 'Mark incomplete' : 'Mark complete'}
              />
              <div className="td-m-hero-copy">
                {editing === 'title' ? (
                  <textarea
                    ref={titleEditRef}
                    autoFocus
                    value={editValue}
                    rows={1}
                    onChange={(e) => { setEditValue(e.target.value); autoGrow(e.target); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSave('title'); }
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    onBlur={() => handleSave('title')}
                    aria-label="Task title"
                    className="td-m-hero-title-edit"
                  />
                ) : (() => {
                  // The desktop title row is hidden on mobile, so the hero owns
                  // both interactions: tapping the title (or the pencil) edits,
                  // tapping a URL inside it opens the link.
                  const startEdit = canEdit
                    ? () => { setEditing('title'); setEditValue(task.title); }
                    : undefined;
                  let hasLink = false;
                  try {
                    hasLink = new RegExp(URL_PATTERN, 'i').test(task.title);
                  } catch {
                    hasLink = false;
                  }
                  if (!hasLink) {
                    return (
                      <h1
                        onClick={startEdit}
                        className={`${isDone ? 'is-done' : ''}${canEdit ? ' td-m-title-edit' : ''}`.trim() || undefined}
                      >
                        {task.title}
                      </h1>
                    );
                  }
                  const segs: ReactNode[] = [];
                  let last = 0;
                  let ki = 0;
                  const re = new RegExp(URL_PATTERN, 'gi');
                  for (const m of task.title.matchAll(re)) {
                    const start = m.index ?? 0;
                    if (start > last) {
                      segs.push(
                        <span key={`t${ki++}`} onClick={startEdit} className={canEdit ? 'td-m-title-edit' : undefined}>
                          {task.title.slice(last, start)}
                        </span>
                      );
                    }
                    const { url, tail } = splitTrailingPunct(m[0]);
                    const href = toHref(url);
                    segs.push(
                      <a
                        key={`l${ki++}`}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); openExternalUrl(href); }}
                        className="td-m-title-link"
                      >
                        {url}
                      </a>
                    );
                    if (tail) segs.push(<span key={`p${ki++}`}>{tail}</span>);
                    last = start + m[0].length;
                  }
                  if (last < task.title.length) {
                    segs.push(
                      <span key={`t${ki++}`} onClick={startEdit} className={canEdit ? 'td-m-title-edit' : undefined}>
                        {task.title.slice(last)}
                      </span>
                    );
                  }
                  return (
                    <h1 className={isDone ? 'is-done' : undefined}>{segs}</h1>
                  );
                })()}
                {(spaceName || listName) && (
                  <p>{[spaceName, folderName, listName].filter(Boolean).join(' › ')}</p>
                )}
              </div>
              {canEdit && editing !== 'title' && (
                <button
                  type="button"
                  className="td-m-hero-edit"
                  aria-label="Edit task title"
                  title="Edit title"
                  onClick={() => { setEditing('title'); setEditValue(task.title); }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                </button>
              )}
              {progressTotal > 0 && (
                <span className="td-m-ring" aria-label={`${progressDone} of ${progressTotal}`}>
                  <svg viewBox="0 0 46 46" aria-hidden>
                    <circle cx="23" cy="23" r="18" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3.5" />
                    <circle
                      cx="23" cy="23" r="18" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 18}
                      strokeDashoffset={2 * Math.PI * 18 * (1 - progressDone / progressTotal)}
                      transform="rotate(-90 23 23)"
                    />
                  </svg>
                  <b>{progressDone}/{progressTotal}</b>
                </span>
              )}
            </div>
            <div className="td-m-hero-cmds">
              {canEdit && (
                isAnyRunningForThisTask ? (
                  <button type="button" className="td-m-cmd is-running" data-running="true" onClick={handleStopTimer}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
                    {formatSeconds(isWorkBlockRunForThisTask ? timerElapsed : (task.time_tracked || 0) + timerElapsed)}
                  </button>
                ) : (
                  <button type="button" className="td-m-cmd" onClick={handleStartTimer}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                    Start timer
                  </button>
                )
              )}
              {canEdit && (
                <button type="button" className={`td-m-cmd td-m-cmd-complete${isDone ? ' is-done' : ''}`} onClick={handleToggleDone}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7" /></svg>
                  {isDone ? 'Completed' : 'Complete'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Top bar — task code chip + breadcrumb + actions */}
        <div className="td-head td-head-luma flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTask(null)}
            className="td-nav-btn"
            title="Close"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M13 17l5-5-5-5M6 17l5-5-5-5" />
            </svg>
          </button>
          <span className="td-head-divider" aria-hidden />
          {spaceName && (() => {
            // Clickable breadcrumb — each segment navigates the underlying view
            // to that space / folder / list (see goToSpace/goToFolder/goToList).
            const crumb = (
              <span className="td-bcrumb">
                <button type="button" className="td-bcrumb-part" onClick={goToSpace} title={`Go to ${spaceName}`}>
                  <span className="emblem" style={{ background: spaceColor || 'var(--sh-ink)' }}>
                    {initialOf(spaceName)[0]}
                  </span>
                  <span className="name">{spaceName}</span>
                </button>
                {folderName && (
                  <>
                    <svg className="sep" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
                    <button type="button" className="td-bcrumb-part" onClick={goToFolder} title={`Go to ${folderName}`}>
                      <span className="name">{folderName}</span>
                    </button>
                  </>
                )}
                {listName && (
                  <>
                    <svg className="sep" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
                    <button type="button" className="td-bcrumb-part td-bcrumb-list" onClick={goToList} title={`Go to ${listName}`}>
                      <span className="name">{listName}</span>
                    </button>
                  </>
                )}
              </span>
            );
            if (!(workspaceId && canEdit)) return crumb;
            // Editors get two actions right after the path: "+" links the task
            // into another list (multi-homing), the arrow moves it. Both pickers
            // are also reachable from the ⋯ menu and anchor on these buttons.
            return (
              <span className="td-path">
                {crumb}
                <span className="td-path-seg">
                <ListPickerCombobox
                  workspaceId={workspaceId}
                  selectedListId={null}
                  selectedListName={null}
                  initialSpaceId={spaceId ?? null}
                  open={addPickerOpen}
                  onOpenChange={setAddPickerOpen}
                  onChange={(newListId) => {
                    if (!task) return;
                    if (newListId === listId) return; // already its primary list
                    if (secondaryLists.some((p) => p.list_id === newListId)) return; // already added
                    addToLists.mutate([newListId]);
                  }}
                  renderTrigger={({ toggle }) => (
                    <button type="button" className="td-path-btn" onClick={toggle} title="Add to another list" aria-label="Add to another list">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>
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
                    if (task && newListId !== listId) {
                      updateTask.mutate({ id: task.id, list_id: newListId });
                    }
                  }}
                  renderTrigger={({ toggle }) => (
                    <button type="button" className="td-path-btn" onClick={toggle} title="Move to another list" aria-label="Move to another list">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M13 4H6.5A2.5 2.5 0 004 6.5v11A2.5 2.5 0 006.5 20H13" />
                        <path d="M9.5 12H20M16.5 8.5 20 12l-3.5 3.5" />
                      </svg>
                    </button>
                  )}
                />
                </span>
              </span>
            );
          })()}
          <div className="flex-1" />
          {task && (
            <>
              <FocusStarButton
                active={isFocused}
                variant="panel"
                className="td-nav-btn td-focus-star"
                onToggle={(focused) => focusTask.mutate({ id: task.id, focused })}
              />
              <GoalTaskFlag taskId={task.id} size={16} className="td-nav-btn" />
              {canEdit && !isDone && <TaskSnoozeButton task={task} className="td-nav-btn" />}
              {BUILD_AGENT_UI_ENABLED && canEdit && !isDone && (
                <button
                  type="button"
                  onClick={handleDispatchBuild}
                  className="td-nav-btn"
                  disabled={dispatchBuild.isPending}
                  title={dispatchFlash ? 'Dispatched — the build agent will pick it up shortly' : 'Build now — dispatch to the build agent'}
                  aria-label="Build now"
                  style={dispatchFlash ? { color: 'var(--sh-success, #22c55e)' } : undefined}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill={dispatchFlash ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                onClick={() => setRelationshipsOpen(true)}
                className="td-nav-btn"
                title="Relationships"
                aria-label="Task relationships"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
              </button>
            </>
          )}
          <button type="button" onClick={handleCopyLink} className="td-nav-btn" title="Copy link">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
            </svg>
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="td-nav-btn"
              data-active={moreMenuOpen}
              title="More actions"
              aria-label="More actions"
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="1.5" />
                <circle cx="12" cy="12" r="1.5" />
                <circle cx="19" cy="12" r="1.5" />
              </svg>
            </button>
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
            />
          </div>
          {task && canEdit && (
            isAnyRunningForThisTask ? (
              <button type="button" onClick={handleStopTimer} className="td-pill-btn" data-running="true" title="Stop timer">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="6" width="12" height="12" rx="1" />
                </svg>
                {/* Work-block pill shows current run elapsed; regular task pill
                    shows total tracked + this session's elapsed (legacy display). */}
                {formatSeconds(isWorkBlockRunForThisTask ? timerElapsed : (task.time_tracked || 0) + timerElapsed)}
              </button>
            ) : (
              <button type="button" onClick={handleStartTimer} className="td-pill-btn" title="Start timer">
                <svg className="accent-icon" width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
                Start timer
              </button>
            )
          )}
        </div>

        {/* Secondary lists — the task also appears in these lists (multi-homing).
            Rendered as paths below the primary breadcrumb; each removable. */}
        {secondaryLists.length > 0 && (
          <div className="td-also shrink-0">
            <span className="td-also-label">Also in</span>
            <div className="td-also-paths">
              {secondaryLists.map((p) => (
                <span key={p.list_id} className="td-also-path" title="Also appears in this list — click to open">
                  {p.space_name && (
                    <>
                      <button
                        type="button"
                        className="td-also-seg"
                        onClick={() => goToPathSpace(p)}
                        title={`Go to ${p.space_name}`}
                      >
                        <span
                          className="td-also-emblem"
                          style={{ background: p.space_color || 'var(--sh-ink)' }}
                        >
                          {initialOf(p.space_name)[0]}
                        </span>
                        {p.space_name}
                      </button>
                    </>
                  )}
                  {p.folder_name && (
                    <>
                      <span className="td-also-sep">›</span>
                      <button
                        type="button"
                        className="td-also-seg"
                        onClick={() => goToPathFolder(p)}
                        title={`Go to ${p.folder_name}`}
                      >
                        {p.folder_name}
                      </button>
                    </>
                  )}
                  <span className="td-also-sep">›</span>
                  <button
                    type="button"
                    className="td-also-seg td-also-list"
                    onClick={() => goToPathList(p)}
                    title={`Go to ${p.list_name}`}
                  >
                    {p.list_name}
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      className="td-also-remove"
                      title="Remove from this list"
                      aria-label={`Remove from ${p.list_name}`}
                      onClick={() => removeFromList.mutate(p.list_id)}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                        <path d="M18 6L6 18M6 6l12 12" />
                      </svg>
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Scrollable body */}
        <div className="td-scroll flex-1 overflow-y-auto px-6 pt-3 pb-8">
          {(!task || isLoading) ? (
            <div className="flex items-center justify-center py-20 text-[color:var(--sh-ink-3)] text-sm">Loading…</div>
          ) : (
            <>
              {/* Parent task reference — when this task is a subtask, show a
                  clickable chip that opens the parent. */}
              {task.parent_task && (
                <button
                  type="button"
                  className="td-parent-ref"
                  onClick={() => setActiveTask(task.parent_task!.id)}
                  title={`Open parent task: ${task.parent_task.title}`}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 14L4 9l5-5" />
                    <path d="M4 9h11a5 5 0 015 5v6" />
                  </svg>
                  <span className="td-parent-ref-label">Parent</span>
                  <span className="td-parent-ref-title">{task.parent_task.title}</span>
                </button>
              )}

              {/* Title row */}
              <div className="td-title-row flex items-start gap-3" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  onClick={handleToggleDone}
                  disabled={!canEdit}
                  className="mt-[6px] td-checkbox-lg shrink-0 td-focus"
                  data-done={(isDone || mainCelebrating) ? 'true' : 'false'}
                  data-celebrating={mainCelebrating ? 'true' : 'false'}
                  aria-label={isDone ? 'Mark incomplete' : 'Mark complete'}
                />
                {editing === 'title' && !isMobile ? (
                  <textarea
                    ref={titleEditRef}
                    autoFocus
                    value={editValue}
                    rows={1}
                    onChange={(e) => {
                      setEditValue(e.target.value);
                      autoGrow(e.target);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSave('title'); }
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    onBlur={() => handleSave('title')}
                    className="td-title-hero td-title-edit flex-1 bg-transparent border-b outline-none m-0"
                    style={{ borderColor: 'var(--sh-accent)' }}
                  />
                ) : (() => {
                  // Two-step title links: plain titles keep click-to-edit; titles
                  // containing a URL render links inert until armed (1st click
                  // arms + reveals Edit, 2nd click opens via openExternalUrl).
                  let hasLink = false;
                  try {
                    hasLink = new RegExp(URL_PATTERN, 'i').test(task.title);
                  } catch {
                    hasLink = false;
                  }
                  if (!hasLink) {
                    return (
                      <h1
                        onClick={canEdit ? () => { setEditing('title'); setEditValue(task.title); } : undefined}
                        className={`td-title-hero flex-1 m-0 ${canEdit ? 'cursor-text' : ''} ${isDone ? 'line-through opacity-60' : ''}`}
                      >
                        {task.title}
                      </h1>
                    );
                  }
                  const segs: ReactNode[] = [];
                  let last = 0;
                  let ki = 0;
                  const re = new RegExp(URL_PATTERN, 'gi');
                  for (const m of task.title.matchAll(re)) {
                    const start = m.index ?? 0;
                    if (start > last) {
                      const text = task.title.slice(last, start);
                      segs.push(
                        <span
                          key={`t${ki++}`}
                          onClick={canEdit ? () => { setEditing('title'); setEditValue(task.title); } : undefined}
                          className={canEdit ? 'cursor-text' : undefined}
                        >
                          {text}
                        </span>
                      );
                    }
                    const { url, tail } = splitTrailingPunct(m[0]);
                    const href = toHref(url);
                    segs.push(
                      <a
                        key={`l${ki++}`}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          if (!titleLinksArmed) {
                            setTitleLinksArmed(true);
                            return;
                          }
                          openExternalUrl(href);
                        }}
                        title={titleLinksArmed ? `Open link: ${href}` : 'Click once to enable this link, again to open'}
                        className={titleLinksArmed
                          ? 'underline text-[var(--sh-accent)] hover:opacity-80 cursor-pointer'
                          : 'underline decoration-dotted cursor-pointer hover:text-[var(--sh-accent)]'}
                      >
                        {url}
                      </a>
                    );
                    if (tail) segs.push(<span key={`p${ki++}`}>{tail}</span>);
                    last = start + m[0].length;
                  }
                  if (last < task.title.length) {
                    const text = task.title.slice(last);
                    segs.push(
                      <span
                        key={`t${ki++}`}
                        onClick={canEdit ? () => { setEditing('title'); setEditValue(task.title); } : undefined}
                        className={canEdit ? 'cursor-text' : undefined}
                      >
                        {text}
                      </span>
                    );
                  }
                  return (
                    <div ref={titleWrapRef} className="flex-1 min-w-0">
                      <h1
                        className={`td-title-hero m-0 ${isDone ? 'line-through opacity-60' : ''}`}
                      >
                        {segs}
                      </h1>
                      {titleLinksArmed ? (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] leading-4 text-[var(--sh-ink-3)]">
                          <span>Link ready — click it again to open. Click elsewhere or Esc to cancel.</span>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setEditing('title'); setEditValue(task.title); }}
                              className="rounded-md border border-[var(--sh-hair)] px-2 py-0.5 font-medium text-[var(--sh-ink-2)] transition hover:bg-[var(--sh-hair-3)] hover:text-[var(--sh-ink)]"
                            >
                              Edit title
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="mt-1 text-[11px] leading-4 text-[var(--sh-ink-4)]">
                          Title contains a link — click it once to enable, again to open.
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Description — boxed right under title */}
              <div
                className="td-desc-box"
                onClick={canEdit && editing !== 'description' ? () => { setEditing('description'); setEditValue(task.description || ''); } : undefined}
              >
                <span className="td-desc-box-label">Description</span>
                {editing === 'description' ? (
                  <textarea
                    ref={descEditRef}
                    autoFocus
                    value={editValue}
                    onChange={(e) => {
                      setEditValue(e.target.value);
                      autoGrow(e.target);
                    }}
                    onBlur={() => handleSave('description')}
                    onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }}
                    onClick={(e) => e.stopPropagation()}
                    rows={1}
                    placeholder="Click to add a description…"
                    className="td-about td-desc-edit w-full bg-transparent outline-none"
                  />
                ) : (
                  <div className={`td-about ${!task.description ? 'empty' : ''} ${canEdit ? 'cursor-text' : ''}`}>
                    {task.description ? linkifyText(task.description) : (isMobile ? 'Tap to add a description…' : 'Click to add a description…')}
                  </div>
                )}
              </div>

              {(currentType?.key === 'design_task' || currentType?.key === 'video_edit_task') && customFields.length > 0 && (
                <>
                  <div className="td-section-strong" style={{ marginTop: 4 }}>
                    {currentType?.key === 'video_edit_task' ? (
                      <svg className="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                    ) : (
                      <svg className="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                      </svg>
                    )}
                    <span className="title">{currentType?.key === 'video_edit_task' ? 'Video Editing Brief' : 'Design Details'}</span>
                  </div>
                  <div className="td-design-form" style={{ marginBottom: 12 }}>
                    {groupDesignFields(customFields).map((group) =>
                      group.length === 2 ? (
                        <div className="td-field-pair" key={group[0].id}>
                          {group.map((field) => (
                            <CustomFieldRow
                              key={field.id}
                              field={field}
                              value={customValues[field.key]}
                              onChange={(v) => updateCustomField(field.key, v)}
                              otherValue={customValues[field.key + '_other']}
                              onOtherChange={(v) => updateCustomField(field.key + '_other', v)}
                              canEdit={canEdit}
                            />
                          ))}
                        </div>
                      ) : (
                        <CustomFieldRow
                          key={group[0].id}
                          field={group[0]}
                          value={customValues[group[0].key]}
                          onChange={(v) => updateCustomField(group[0].key, v)}
                          otherValue={customValues[group[0].key + '_other']}
                          onOtherChange={(v) => updateCustomField(group[0].key + '_other', v)}
                          canEdit={canEdit}
                        />
                      )
                    )}
                  </div>
                </>
              )}

              {/* Assignee — desktop: property row with a person chip and a
                  dashed "+" (both open the picker, which also unassigns). */}
              {!isMobile ? (
                <div className="td-assignee-row">
                  <span className="k">{META_ICONS.Assignee}Assignee</span>
                  <div className="v">
                    {assignees.length > 0 ? (
                      <button
                        type="button"
                        className="td-assignee-chip"
                        disabled={!canEdit}
                        onClick={(e) => {
                          setAssigneeAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
                          setAssigneePickerOpen(v => !v);
                        }}
                      >
                        <span className="avs">
                          {assignees.slice(0, 3).map((u) => (
                            <span
                              key={u.id}
                              className="av"
                              style={{ background: avatarColor(u.id || u.email) }}
                              title={u.display_name || u.email}
                            >
                              {initialOf(u.display_name || u.email)}
                            </span>
                          ))}
                        </span>
                        <span className="name">
                          {assignees.length === 1
                            ? (assignees[0].display_name || assignees[0].email)
                            : `${assignees.length} assignees`}
                        </span>
                      </button>
                    ) : (
                      <span className="td-assignee-none">Unassigned</span>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        className="td-assignee-add"
                        title={assignees.length > 0 ? 'Change assignees' : 'Assign someone'}
                        aria-label={assignees.length > 0 ? 'Change assignees' : 'Assign someone'}
                        onClick={(e) => {
                          setAssigneeAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
                          setAssigneePickerOpen(v => !v);
                        }}
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                      </button>
                    )}
                    {canEdit && assignees.length === 0 && currentUser?.id && (
                      <button
                        type="button"
                        className="td-assignee-me"
                        onClick={() => updateTask.mutate({ id: task.id, assignee_ids: [currentUser.id] })}
                      >
                        Assign to me
                      </button>
                    )}
                  </div>
                </div>
              ) : (
              <div
                className="td-assignee-bar td-focus w-full text-left"
                role={canEdit ? 'button' : undefined}
                tabIndex={canEdit ? 0 : undefined}
                onClick={canEdit ? (e) => {
                  setAssigneeAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
                  setAssigneePickerOpen(v => !v);
                } : undefined}
                style={canEdit ? undefined : { cursor: 'default' }}
              >
                <span className="label"><span className="td-assignee-ico" aria-hidden>{META_ICONS.Assignee}</span>Assignee</span>
                <span className="value">
                  {assignees.length > 0 ? (
                    <>
                      <span className="av-stack">
                        {assignees.slice(0, 3).map((u) => (
                          <span
                            key={u.id}
                            className="td-ava-xs"
                            style={{ background: avatarColor(u.id || u.email), width: 28, height: 28, fontSize: 11 }}
                            title={u.display_name || u.email}
                          >
                            {initialOf(u.display_name || u.email)}
                          </span>
                        ))}
                        {assignees.length > 3 && (
                          <span className="av-more" aria-label={`${assignees.length - 3} more`}>+{assignees.length - 3}</span>
                        )}
                      </span>
                      <span className="name">
                        {assignees.length === 1
                          ? (assignees[0].display_name || assignees[0].email)
                          : `${assignees.length} assignees`}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="av-placeholder" aria-hidden />
                      <span className="name muted">Unassigned</span>
                    </>
                  )}
                </span>
                {canEdit && (
                  assignees.length > 0 ? (
                    <button
                      type="button"
                      className="reassign"
                      title="Remove assignee — click the row to pick someone else"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!task) return;
                        updateTask.mutate({ id: task.id, assignee_ids: [] });
                      }}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="8" r="4" />
                        <path d="M4 21a8 8 0 0116 0" />
                        <path d="M17 3l4 4M21 3l-4 4" />
                      </svg>
                      Unassign
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="reassign"
                      disabled={!currentUser?.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!task || !currentUser?.id) return;
                        updateTask.mutate({ id: task.id, assignee_ids: [currentUser.id] });
                      }}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="8" r="4" />
                        <path d="M4 21a8 8 0 0116 0" />
                      </svg>
                      Assign to me
                    </button>
                  )
                )}
              </div>
              )}

              {/* Details — 2-column property grid (with head bar). Desktop: a
                  bordered card whose "Details" head collapses it. */}
              <div className="td-settings-card" data-collapsed={!isMobile && detailsCollapsed ? 'true' : undefined}>
                {!isMobile && (
                  <button
                    type="button"
                    className="td-details-toggle"
                    onClick={() => setDetailsCollapsed((v) => !v)}
                    aria-expanded={!detailsCollapsed}
                  >
                    <span className="label">Details</span>
                    <svg className="chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                )}
                <div className="td-details-head">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M9 12l2 2 4-4" />
                  </svg>
                  <span className="label">Details</span>
                </div>
                <div
                  className="td-settings-card"
                  data-twocol={isMobile ? 'true' : undefined}
                  data-compact={isMobile ? undefined : 'true'}
                  style={{ border: 'none', borderRadius: 0, marginBottom: 0 }}
                >
                {/* Stage + status — the full first row (catalog-driven tasks). */}
                {isTaskType && (
                  <StageStatusRow
                    defs={taskCatalog}
                    value={taskStatusCategory || null}
                    originalStatus={(task?.metadata as any)?.original_status}
                    canEdit={canEdit}
                    groupName={catalogGroup?.name}
                    icon={META_ICONS.Status}
                    onChange={(key: TaskStatusKey) => {
                      updateTask.mutate({ id: task.id, status: key } as any);
                    }}
                  />
                )}
                {/* Resource source — mirrored tasks link back to their page/section. */}
                {(task.source_kind === 'course' || task.source_kind === 'sop' || task.source_kind === 'post' || task.source_kind === 'knowledge') && (
                  <div className="td-settings-row" data-half="false" style={{ gridColumn: '1 / -1', cursor: 'default' }}>
                    <span className="k">{META_ICONS.Type}Resource</span>
                    <span className="v">
                      <button
                        type="button"
                        onClick={openLearning}
                        className="td-prop-chip"
                        style={{ cursor: 'pointer', background: 'var(--surface-alt)', color: 'var(--sh-ink)' }}
                      >
                        Open {task.source_kind === 'sop' ? 'SOP' : task.source_kind === 'course' ? 'Course' : task.source_kind === 'knowledge' ? 'Knowledge Doc' : 'Post'} ↗
                      </button>
                    </span>
                  </div>
                )}
                <div className="td-m-group" data-td-group="status">
                {/* Type — editable in normal lists, read-only in spaces / specialized tasks */}
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="type"
                  style={{ cursor: canChangeType && selectableTypes.length > 1 ? 'pointer' : 'default' }}
                >
                  <span className="k">{META_ICONS.Type}Type</span>
                  <span className="v">
                    {canChangeType && selectableTypes.length > 1 ? (
                      <TaskTypePicker
                        taskTypes={selectableTypes}
                        current={displayType}
                        canEdit={canEdit}
                        onChange={handleTypeChange}
                      />
                    ) : displayType ? (
                      <span
                        className="td-prop-chip"
                        style={{
                          background: displayType.color
                            ? `color-mix(in oklch, ${displayType.color} 14%, transparent)`
                            : 'var(--surface-alt)',
                          color: displayType.color || 'var(--sh-ink-3)',
                        }}
                      >
                        <span className="dot" style={{ background: displayType.color || 'var(--sh-ink-4)' }} />
                        {displayType.name}
                      </span>
                    ) : (
                      <span className="td-prop-empty">—</span>
                    )}
                  </span>
                </div>

                {/* Status — space-status task types (catalog tasks use the Stage row) */}
                {!isTaskType && (
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="status"
                  style={{ cursor: canEdit ? 'pointer' : 'default' }}
                  onClick={undefined}
                >
                  <span className="k">{META_ICONS.Status}Status</span>
                  <span className="v">
                      <SpaceStatusPicker
                        statuses={statuses}
                        current={status ?? null}
                        taskStatusCategory={taskStatusCategory}
                        originalStatus={(task?.metadata as any)?.original_status}
                        canEdit={canEdit}
                        onPick={(s) => {
                          updateTask.mutate({ id: task.id, status: s.name } as any);
                        }}
                      />
                  </span>
                </div>
                )}

                {/* Priority */}
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="priority"
                  style={{ cursor: canEdit ? 'pointer' : 'default' }}
                  onClick={canEdit ? (e) => {
                    setPriorityAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                    setPriorityMenuOpen((v) => !v);
                  } : undefined}
                >
                  <span className="k">{META_ICONS.Priority}Priority</span>
                  <span className="v">
                    {task.priority === 'emergency' ? (
                      <span className="td-pri-chip" data-level="emg">
                        <span className="dot" />
                        EMERGENCY
                      </span>
                    ) : task.priority && task.priority !== 'none' ? (
                      <span className="td-prop-chip" style={{
                        background: 'var(--surface-alt)',
                        color: 'var(--sh-ink-2)',
                        border: '1px solid var(--sh-hair-3)',
                      }}>
                        {PRIORITY_NAME[task.priority as TaskPriority]}
                      </span>
                    ) : (
                      <span className="td-prop-empty">None</span>
                    )}
                  </span>
                </div>
                </div>

                <div className="td-m-group" data-td-group="plan">
              {/* Work range — same paired presentation as Start → Due. */}
              <div className="td-settings-row td-dates-cell" data-half="true" data-td="work" style={{ cursor: 'default' }}>
                <span className="k">{META_ICONS.WorkDate}Work dates</span>
                <span className="v">
                  <button type="button" className="td-date-half" disabled={!canEdit}
                    data-empty={task.work_date ? undefined : 'true'}
                    aria-label="Work start date"
                    title={task.work_date ? `Work start ${formatDueRelative(task.work_date).text}` : 'Set work start date'}
                    onClick={(e) => {
                      setWorkDateAnchor(e.currentTarget.getBoundingClientRect());
                      setWorkDateOpen(v => !v);
                    }}>
                    {task.work_date ? formatDueRelative(task.work_date).text : 'Start'}
                  </button>
                  <span className="td-date-arrow" aria-hidden>→</span>
                  <button type="button" className="td-date-half" disabled={!canEdit}
                    data-empty={task.metadata?.work_end_date ? undefined : 'true'}
                    aria-label="Work end date"
                    title={task.metadata?.work_end_date ? `Work end ${formatDueRelative(task.metadata?.work_end_date).text}` : 'Set work end date'}
                    onClick={(e) => {
                      setWorkEndDateAnchor(e.currentTarget.getBoundingClientRect());
                      setWorkEndDateOpen(v => !v);
                    }}>
                    {task.metadata?.work_end_date ? formatDueRelative(task.metadata?.work_end_date).text : 'End'}
                  </button>
                </span>
              </div>

                {/* Dates — desktop folds Start + Due into one "Start → Due" row;
                    each half opens its own picker. Mobile keeps separate rows. */}
                {!isMobile && (
                  <div className="td-settings-row td-dates-cell" data-half="true" data-td="dates" style={{ cursor: 'default' }}>
                    <span className="k">{META_ICONS.StartDate}Dates</span>
                    <span className="v">
                      <button
                        type="button"
                        className="td-date-half"
                        data-empty={task.start_date ? undefined : 'true'}
                        disabled={!canEdit}
                        onClick={(e) => {
                          setStartDateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                          setStartDateOpen(v => !v);
                        }}
                        title={task.start_date ? `Start ${formatDueRelative(task.start_date).text}` : (canEdit ? 'Set start date' : undefined)}
                      >
                        {META_ICONS.StartDate}
                        {task.start_date ? formatDueRelative(task.start_date).text.split(' · ')[0] : 'Start'}
                      </button>
                      <span className="td-date-arrow" aria-hidden>→</span>
                      <button
                        type="button"
                        className="td-date-half"
                        data-empty={task.due_date ? undefined : 'true'}
                        data-overdue={task.due_date && due.accent ? 'true' : undefined}
                        disabled={!canEdit}
                        onClick={(e) => {
                          setDueDateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                          setDueDateOpen(v => !v);
                        }}
                        title={task.due_date ? `Due ${due.text}${due.accent ? ' · Overdue' : ''}` : (canEdit ? 'Set due date' : undefined)}
                      >
                        {META_ICONS.Due}
                        {task.due_date ? due.text.split(' · ')[0] : 'Due'}
                      </button>
                    </span>
                  </div>
                )}

                {isMobile && (<>
                {/* Start date */}
                <div
                  className="td-settings-row td-date-row"
                  data-half="true"
                  data-td="start"
                  style={{ cursor: canEdit ? 'pointer' : 'default' }}
                  onClick={canEdit ? (e) => {
                    setStartDateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                    setStartDateOpen(v => !v);
                  } : undefined}
                >
                  <span className="k">{META_ICONS.StartDate}Start date</span>
                  <span className="v">
                    <span className="td-date-text">
                      {task.start_date ? (
                        isMobile ? formatPlanDate(task.start_date) : formatDueRelative(task.start_date).text
                      ) : (
                        <span className="td-prop-empty">Set date</span>
                      )}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        className="td-date-today-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          const cur = pendingDates.current.start !== undefined ? pendingDates.current.start : task.start_date;
                          const next = nextQuickDate(cur);
                          pendingDates.current.start = next;
                          updateTask.mutate({ id: task.id, start_date: next } as any);
                        }}
                        aria-label="Set start date to today / tomorrow"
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
                  </span>
                </div>

                {/* Due date */}
                <div
                  className="td-settings-row td-date-row"
                  data-half="true"
                  data-td="due"
                  style={{ cursor: canEdit ? 'pointer' : 'default' }}
                  onClick={canEdit ? (e) => {
                    setDueDateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                    setDueDateOpen(v => !v);
                  } : undefined}
                >
                  <span className="k">{META_ICONS.Due}Due date</span>
                  <span className="v">
                    <span className="td-date-text">
                      {task.due_date ? (
                        <span style={{ color: due.accent ? 'oklch(0.55 0.18 25)' : 'var(--sh-ink)' }}>
                          {isMobile ? formatPlanDate(task.due_date) : (() => {
                            // Date on the first line; time + overdue flag on a second,
                            // so a full due stamp doesn't spread across the row.
                            const [day, time] = due.text.split(' · ');
                            const sub = [time, due.accent ? 'Overdue' : ''].filter(Boolean).join(' · ');
                            return (
                              <>
                                <span className="td-date-main">{day}</span>
                                {sub && <span className="td-date-sub">{sub}</span>}
                              </>
                            );
                          })()}
                        </span>
                      ) : (
                        <span className="td-prop-empty">Set date</span>
                      )}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        className="td-date-today-btn"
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
                  </span>
                </div>
                </>)}

                {/* Repeat — template shows its rule; a spawned copy links back
                    to its routine; plain tasks can become routines here. */}
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="repeat"
                  style={{ cursor: canEdit || task.recurring_parent_id ? 'pointer' : 'default' }}
                  onClick={(e) => {
                    if (task.recurring_parent_id) {
                      setActiveTask(task.recurring_parent_id);
                      return;
                    }
                    if (!canEdit) return;
                    setRepeatAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                    setRepeatOpen((v) => !v);
                  }}
                >
                  <span className="k">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 6 }} aria-hidden>
                      <path d="m17 2 4 4-4 4" />
                      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                      <path d="m7 22-4-4 4-4" />
                      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
                    </svg>
                    Repeat
                  </span>
                  <span className="v">
                    {task.recurring_parent_id ? (
                      <span className="td-date-text" title="Open the routine this task came from">
                        Part of a routine ↗
                      </span>
                    ) : task.recurrence ? (
                      <span className="td-date-text">
                        {describeTaskRecurrence(task.recurrence as TaskRecurrence)}
                        {task.recurrence_paused ? ' · Paused' : ''}
                      </span>
                    ) : (
                      <span className="td-prop-empty">Does not repeat</span>
                    )}
                  </span>
                </div>

                {/* Estimate — opens the shorthand popover ("1d 4h" + presets) */}
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="estimate"
                  style={{ cursor: canEdit ? 'pointer' : 'default' }}
                  onClick={canEdit ? (e) => {
                    setEstimateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  } : undefined}
                >
                  <span className="k">{META_ICONS.Estimate}Estimate</span>
                  <span className="v">
                    {task.time_estimate ? (
                      <span>{formatDuration(task.time_estimate)}</span>
                    ) : (
                      <span className="td-prop-empty">Not set</span>
                    )}
                  </span>
                </div>

                {/* Time logged — totals, the log form, the timer and the
                    entries behind the number, all in one popover. */}
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="time"
                  style={{ cursor: 'pointer' }}
                  onClick={(e) => {
                    // Opens for everyone — the popover itself is read-only
                    // below member access (canLog), matching the server.
                    setLogTimeAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  }}
                >
                  <span className="k">{META_ICONS.Estimate}Time logged</span>
                  <span className="v">
                    {(task.time_tracked || isAnyRunningForThisTask) ? (
                      <span>
                        {formatTracked(isAnyRunningForThisTask ? ((task.time_tracked || 0) + timerElapsed) : task.time_tracked) || '0m'}
                      </span>
                    ) : (
                      <span className="td-prop-empty">Add time</span>
                    )}
                  </span>
                </div>

                {/* Elapsed (idle) — read-only, design/video spaces only. A
                    per-space/day figure (not task-specific); managers edit it in
                    the space Reports tab. Hidden when the folder has none today. */}
                {elapsedTodaySeconds > 0 && (
                  <div className="td-settings-row" data-half="true" data-td="elapsed" style={{ cursor: 'default' }}>
                    <span className="k">{META_ICONS.Estimate}Elapsed (idle)</span>
                    <span className="v">
                      <span title="Idle-day time elapsed for this space today. Edit it in the space's Reports tab.">
                        {formatTracked(elapsedTodaySeconds) || '0m'}
                      </span>
                    </span>
                  </div>
                )}
                </div>

                <div className="td-m-group" data-td-group="labels">
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="labels"
                  role={canEdit ? 'button' : undefined}
                  tabIndex={canEdit ? 0 : undefined}
                  onClick={canEdit ? (e) => {
                    setLabelAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
                    setLabelPickerOpen((v) => !v);
                  } : undefined}
                  style={canEdit ? { cursor: 'pointer' } : undefined}
                >
                  <span className="k">{META_ICONS.Labels}Labels</span>
                  <span className="v" style={{ flexWrap: 'wrap', gap: 6 }}>
                    {task.tags && task.tags.length > 0 ? (
                      task.tags.map((t) => (
                        <span
                          key={t.id}
                          className="td-hashtag"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <span style={{ width: 8, height: 8, borderRadius: 9999, background: t.color || '#6b7280', display: 'inline-block' }} aria-hidden />
                          {t.name}
                          {canEdit && (
                            <span
                              role="button"
                              aria-label={`Remove ${t.name}`}
                              onClick={(e) => { e.stopPropagation(); if (task) detachLabel.mutate(t.id); }}
                              style={{ cursor: 'pointer', opacity: 0.6, paddingLeft: 2 }}
                            >
                              ×
                            </span>
                          )}
                        </span>
                      ))
                    ) : (
                      <span className="td-prop-empty">+ Add</span>
                    )}
                  </span>
                </div>
                </div>

                <div className="td-m-group" data-td-group="created">
                <div className="td-settings-row" data-half="true" data-td="created" style={{ gridColumn: '1 / -1', borderRight: 'none', borderBottom: 'none' }}>
                  <span className="k">{META_ICONS.Reporter}Created by</span>
                  <span className="v">
                    {task.creator ? (
                      <>
                        <span className="td-ava-xs" style={{ background: avatarColor(task.creator.id || task.creator.email) }}>
                          {initialOf(task.creator.display_name || task.creator.email)}
                        </span>
                        <span>{task.creator.display_name || task.creator.email}</span>
                        {task.created_at && (
                          <span className="muted"> · {formatCreatedAt(task.created_at)}</span>
                        )}
                        {task.created_via && task.created_via !== 'unknown' && (
                          <span className="muted"> · via {CLIENT_SOURCE_LABELS[task.created_via as TaskClientSource] ?? task.created_via}</span>
                        )}
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </span>
                </div>
                </div>
                </div>
              </div>

              {/* Custom fields for other types (not design/video, which render their
                  brief above) — render before sections */}
              {currentType?.key !== 'design_task' && currentType?.key !== 'video_edit_task' && customFields.length > 0 && (
                <div className="td-design-form mb-2 mt-3">
                  {customFields.map((field) => (
                    <CustomFieldRow
                      key={field.id}
                      field={field}
                      value={customValues[field.key]}
                      onChange={(v) => updateCustomField(field.key, v)}
                      otherValue={customValues[field.key + '_other']}
                      onOtherChange={(v) => updateCustomField(field.key + '_other', v)}
                      canEdit={canEdit}
                    />
                  ))}
                </div>
              )}

              <div className="td-section-rule" />

              {/* Subtasks — prominent. Desktop: grey tray holds the name row,
                  the list sits on it as a raised card (same for each section). */}
              <div className="td-tray" data-sec="subtasks" data-open={secOpen('subtasks') ? 'true' : undefined}>
              <div className="td-section-strong">
                {isMobile ? (
                  <>
                    <svg className="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="7" height="16" rx="1.5" />
                      <rect x="14" y="4" width="7" height="10" rx="1.5" />
                    </svg>
                    <span className="title">Subtasks</span>
                  </>
                ) : secToggle('subtasks', 'Subtasks')}
                {subtasks.length > 0 && (
                  <span className="td-section-count-strong">{subtaskDone}/{subtasks.length}</span>
                )}
                {!isMobile && subtasks.length > 0 && (
                  <span className="td-sec-bar" aria-hidden>
                    <span style={{ width: `${(subtaskDone / subtasks.length) * 100}%` }} />
                  </span>
                )}
                {canEdit && (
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
              </div>
              <div className="td-tray-card">
              {secOpen('subtasks') && (subtasks.length > 0 || canEdit) && (
                <div className="td-subtask-list">
                  {subtasks
                    .filter((st: any) => !subtaskSectionIds.has(st.metadata?.subtask_section_id))
                    .map(renderSubtaskRow)}
                  {subtaskSections.map((section) => (
                    <div key={section.id} style={{ display: 'contents' }}>
                      <div className="td-subtask-section">{section.title}</div>
                      {subtasks
                        .filter((st: any) => st.metadata?.subtask_section_id === section.id)
                        .map(renderSubtaskRow)}
                    </div>
                  ))}
                  {canEdit && newSubtaskSectionTitle !== null && (
                    <input
                      ref={subtaskSectionInputRef}
                      autoFocus
                      value={newSubtaskSectionTitle}
                      onChange={(e) => setNewSubtaskSectionTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        } else if (e.key === 'Escape') {
                          e.currentTarget.dataset.cancel = 'true';
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={(e) => {
                        if (justOpenedSubtaskSectionRef.current) return;
                        if (e.currentTarget.dataset.cancel === 'true') setNewSubtaskSectionTitle(null);
                        else addSubtaskSection(newSubtaskSectionTitle);
                      }}
                      placeholder="Section name, Enter to create"
                      className="td-section-name-input"
                    />
                  )}
                  {canEdit && newSubtaskTitle !== null ? (
                    <input
                      ref={subtaskInputRef}
                      autoFocus
                      value={newSubtaskTitle}
                      onChange={(e) => setNewSubtaskTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addSubtask(newSubtaskTitle, true);
                        } else if (e.key === 'Escape') {
                          e.stopPropagation();
                          setNewSubtaskTitle(null);
                        }
                      }}
                      onBlur={() => {
                        if (justOpenedSubtaskRef.current) return;
                        addSubtask(newSubtaskTitle, false);
                      }}
                      placeholder="Subtask title, Enter to add"
                      className="w-full bg-transparent px-3.5 py-2.5 text-[13.5px] outline-none"
                      style={{ borderTop: '1px solid var(--sh-hair-3)' }}
                    />
                  ) : canEdit ? (
                    <button
                      type="button"
                      className="td-subtask-add-row"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        startSubtask(e);
                      }}
                      onClick={startSubtask}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                      <span>New subtask</span>
                      <span className="kbd">⌘ ↵</span>
                    </button>
                  ) : null}
                </div>
              )}
              </div>
              </div>

              <div className="td-section-rule" />

              {/* Checklist — secondary */}
              <div className="td-tray" data-sec="checklist" data-open={secOpen('checklist') ? 'true' : undefined}>
              <div className="td-eyebrow" style={{ margin: '0 0 8px' }}>
                {isMobile ? 'Checklist' : secToggle('checklist', 'Checklist')}
                {checklists && checklists.length > 0 && (() => {
                  const allItems = checklists.flatMap((c) => c.items || []);
                  const done = allItems.filter((i) => i.is_done).length;
                  return <span className="muted">{isMobile ? '· ' : ''}{done}/{allItems.length}</span>;
                })()}
                {canEdit && newChecklistTitle === null && (
                  <AddEntrySplitButton
                    label="Add checklist"
                    sectionLabel="Create checklist section"
                    onAdd={startChecklistItem}
                    onAddSection={() => {
                      setCollapsedSecs((prev) => ({ ...prev, checklist: false }));
                      justOpenedChecklistTitleRef.current = true;
                      setNewChecklistTitle('');
                    }}
                    compact
                  />
                )}
              </div>
              <div className="td-tray-card">
              {secOpen('checklist') && (<>
              {canEdit && newChecklistTitle !== null && (
                <input
                  ref={checklistTitleInputRef}
                  autoFocus
                  value={newChecklistTitle}
                  onChange={(e) => setNewChecklistTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      submitNewChecklistTitle(newChecklistTitle);
                    } else if (e.key === 'Escape') setNewChecklistTitle(null);
                  }}
                  onBlur={() => {
                    if (justOpenedChecklistTitleRef.current) return;
                    submitNewChecklistTitle(newChecklistTitle);
                  }}
                  placeholder="Checklist name, Enter to create"
                  className="mb-2 w-full rounded-lg border bg-transparent px-3 py-1.5 text-[13px] outline-none"
                  style={{ borderColor: 'var(--sh-hair)' }}
                />
              )}
              {checklists && checklists.length > 0 ? (
                <div className="flex flex-col gap-3">
                  {checklists.map((cl) => {
                    const items = cl.items || [];
                    const done = items.filter((i) => i.is_done).length;
                    const pct = items.length ? (done / items.length) * 100 : 0;
                    return (
                      <div key={cl.id} className="td-cl-card">
                        <div className="td-cl-head flex items-center gap-2 mb-1.5">
                          <span className="td-cl-title text-[12.5px] font-semibold text-[color:var(--sh-ink-2)] flex-1">{cl.title}</span>
                          <span className="td-cl-bar rounded h-[3px] overflow-hidden" style={{ width: 50, background: 'var(--surface-alt)' }}>
                            <span className="block h-full transition-all" style={{ width: `${pct}%`, background: 'var(--td-accent)' }} />
                          </span>
                          <span className="td-cl-count td-mono text-[10.5px] font-semibold text-[color:var(--sh-ink-4)]">{done}/{items.length}</span>
                          {canEdit && (
                            <button
                              onClick={() => { if (confirm(`Delete checklist "${cl.title}"?`)) deleteChecklist.mutate(cl.id); }}
                              className="text-[color:var(--sh-ink-4)] hover:text-[color:var(--sh-ink)] text-sm leading-none"
                              title="Delete checklist"
                            >
                              ×
                            </button>
                          )}
                        </div>
                        <ul className="flex flex-col">
                          {items.map((item) => (
                            <li key={item.id} className="td-cl-item group flex items-center gap-2.5 py-1">
                              <button
                                type="button"
                                onClick={() => updateChecklistItem.mutate({ id: item.id, is_done: !item.is_done })}
                                disabled={!canEdit}
                                className="td-checkbox shrink-0"
                                data-done={item.is_done ? 'true' : 'false'}
                                aria-label="Toggle item"
                                style={{ width: 14, height: 14 }}
                              />
                              <span className={`flex-1 text-[12.5px] ${item.is_done ? 'line-through text-[color:var(--sh-ink-4)]' : 'text-[color:var(--sh-ink-2)]'}`}>
                                {item.content}
                              </span>
                              {canEdit && (
                                <button
                                  onClick={() => deleteChecklistItem.mutate(item.id)}
                                  className="text-[color:var(--sh-ink-4)] opacity-0 group-hover:opacity-100 hover:text-[color:var(--sh-ink)]"
                                >
                                  ×
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                        {canEdit && (
                          <input
                            ref={(node) => { checklistInputRefs.current[cl.id] = node; }}
                            placeholder="+ Add item"
                            value={newItemDrafts[cl.id] || ''}
                            onChange={(e) => setNewItemDrafts((prev) => ({ ...prev, [cl.id]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                const val = (newItemDrafts[cl.id] || '').trim();
                                if (val) {
                                  createChecklistItem.mutate({ checklistId: cl.id, content: val });
                                  setNewItemDrafts((prev) => ({ ...prev, [cl.id]: '' }));
                                }
                              }
                            }}
                            className="mt-1 w-full bg-transparent px-0 py-0.5 text-[12px] outline-none placeholder:text-[color:var(--sh-ink-4)]"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : !newChecklistTitle ? (
                <div className="text-[12.5px] text-[color:var(--sh-ink-4)]">No checklists.</div>
              ) : null}
              </>)}
              </div>
              </div>

              {isWorkBlock && task && (
                <>
                  <div className="td-section-rule" />
                  <WorkBlockSections task={task} canEdit={!!canEdit} />
                </>
              )}

              <div className="td-section-rule" />

              {/* Files */}
              <div className="td-tray" data-sec="files" data-open={secOpen('files') ? 'true' : undefined}>
              <div className="td-eyebrow" style={{ margin: '0 0 8px' }}>
                {isMobile ? 'Files' : secToggle('files', 'Files')}
                {attachmentCount > 0 && <span className="muted">{isMobile ? '· ' : ''}{attachmentCount}</span>}
              </div>
              <div className="td-tray-card">
              {task && (
                <div className="td-files-wrap" style={secOpen('files') ? undefined : { display: 'none' }}>
                  <TaskAttachments ref={attachmentsRef} taskId={task.id} canEdit={canEdit} excludeAudio />
                </div>
              )}
              </div>
              </div>

              <div className="td-section-rule" />

              {/* Comments — always visible */}
              <div className="td-tray" data-sec="comments" data-open={secOpen('comments') ? 'true' : undefined}>
              <div className="td-eyebrow" style={{ margin: '0 0 10px' }}>
                {isMobile ? 'Comments' : secToggle('comments', 'Comments')}
                {comments && comments.length > 0 && <span className="muted">{isMobile ? '· ' : ''}{comments.length}</span>}
              </div>
              <div className="td-tray-card">
              {secOpen('comments') && (<>
              {!isMobile ? (
                <>
                  <div className="td-cmt-composer">
                    <span className="td-cmt-av" style={{ background: avatarColor(currentUser?.id || currentUser?.email || 'me') }}>
                      {initialOf(currentUser?.display_name || currentUser?.email || 'You')}
                    </span>
                    <div
                      ref={commentFieldRef}
                      className="td-cmt-box"
                      data-focus={commentFocus ? 'true' : undefined}
                      onFocus={() => setCommentFocus(true)}
                      onBlur={() => setCommentFocus(false)}
                    >
                      <MentionPicker
                        value={commentText}
                        mentions={commentMentions}
                        onChange={(t, m) => { setCommentText(t); setCommentMentions(m); }}
                        onSubmit={handleAddComment}
                        multiline
                        rows={2}
                        placeholder="Leave a comment… use @ to mention"
                        className="td-cmt-input"
                      />
                      <div className="td-cmt-tools">
                        <button type="button" className="td-cmt-tool" title="Mention someone" aria-label="Mention someone" onMouseDown={(e) => e.preventDefault()} onClick={insertMention}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="3.6" /><path d="M15.6 12v1.4a2.6 2.6 0 005.2 0V12a8.8 8.8 0 10-3.5 7" /></svg>
                        </button>
                        {canEdit && (
                          <>
                            <button type="button" className="td-cmt-tool" title="Attach file" aria-label="Attach file" onClick={() => commentFileRef.current?.click()}>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 11.5l-7.8 7.8a4.6 4.6 0 01-6.5-6.5l8.2-8.2a3 3 0 014.3 4.3l-8.2 8.2a1.5 1.5 0 01-2.1-2.1l7.5-7.5" /></svg>
                            </button>
                            <input
                              ref={commentFileRef}
                              type="file"
                              multiple
                              hidden
                              onChange={(e) => {
                                if (e.target.files?.length) attachmentsRef.current?.addFiles(e.target.files);
                                e.target.value = '';
                              }}
                            />
                            <button type="button" className="td-cmt-tool" title="Record voice note" aria-label="Record voice note" onClick={() => voiceStartRef.current?.()}>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" /></svg>
                            </button>
                          </>
                        )}
                        <span className="td-cmt-hint">⌘↵ to send</span>
                        <button
                          type="button"
                          className="td-cmt-send"
                          data-ready={commentText.trim() ? 'true' : undefined}
                          disabled={!commentText.trim() || addComment.isPending}
                          onClick={handleAddComment}
                        >
                          Send
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                        </button>
                      </div>
                    </div>
                  </div>
                  {canEdit && task && (
                    <div className="td-cmt-voice">
                      <VoiceNoteRecorder taskId={task.id} onUploaded={() => refetchAttachments()} startRef={voiceStartRef} hideIdle />
                    </div>
                  )}
                </>
              ) : (<>
              <div className="td-comment-box" data-focus={commentFocus ? 'true' : undefined}>
                <span
                  className="td-ava-sm shrink-0"
                  style={{
                    background: avatarColor((task as any)?.creator?.id || (task as any)?.creator?.email || 'me'),
                    borderRadius: '50%',
                    width: 26, height: 26, fontSize: 10,
                  }}
                >
                  {initialOf(((task as any)?.creator?.display_name) || ((task as any)?.creator?.email) || 'You')}
                </span>
                <div className="field" onFocus={() => setCommentFocus(true)} onBlur={() => setCommentFocus(false)}>
                  <MentionPicker
                    value={commentText}
                    mentions={commentMentions}
                    onChange={(t, m) => { setCommentText(t); setCommentMentions(m); }}
                    onSubmit={handleAddComment}
                    placeholder="Leave a comment…  ⌘↵ to send"
                    className="w-full bg-transparent text-[13px] text-[color:var(--sh-ink)] placeholder:text-[color:var(--sh-ink-3)] focus:outline-none"
                  />
                </div>
                {commentText.trim() && (
                  <button onClick={handleAddComment} className="td-comment-send">Send</button>
                )}
              </div>

              {canEdit && task && (
                <VoiceNoteRecorder taskId={task.id} onUploaded={() => refetchAttachments()} />
              )}
              </>)}

              {audioAttachments.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                  {audioAttachments.map((a) => (
                    <AudioAttachmentPlayer key={a.id} attachment={a} canEdit={canEdit} taskId={task!.id} />
                  ))}
                </div>
              )}

              {!isMobile && comments && comments.length > 0 ? (
                <div className="td-cmt-list">
                  {comments.map((c) => (
                    <div
                      key={c.id}
                      data-comment-id={c.id}
                      className={`td-cmt${highlightCommentId === c.id ? ' is-linked' : ''}`}
                    >
                      <span className="td-cmt-av sm" style={{ background: avatarColor(c.user?.id || c.user?.email) }}>
                        {initialOf(c.user?.display_name || c.user?.email)}
                      </span>
                      <div className="td-cmt-main">
                        <div className="td-cmt-meta">
                          <b>{c.user?.display_name || c.user?.email}</b>
                          <span
                            className="time"
                            title={new Date(c.created_at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          >
                            {formatCommentTime(c.created_at)}
                          </span>
                          <button
                            type="button"
                            className="td-cmt-act"
                            onClick={() => openConvertToTask(sourceFromComment(c, task!, spaceId))}
                            title="Create a new task from this comment"
                          >
                            Convert to task
                          </button>
                        </div>
                        <div className="td-cmt-text">{linkifyText(c.content)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : comments && comments.length > 0 ? (
                <div className="flex flex-col gap-3 mt-3">
                  {comments.map((c) => (
                    <div
                      key={c.id}
                      data-comment-id={c.id}
                      className={`td-comment flex gap-3${highlightCommentId === c.id ? ' is-linked' : ''}`}
                    >
                      <span
                        className="td-ava-sm shrink-0"
                        style={{ background: avatarColor(c.user?.id || c.user?.email), borderRadius: '50%', width: 26, height: 26, fontSize: 10 }}
                      >
                        {initialOf(c.user?.display_name || c.user?.email)}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-2">
                          <b className="text-[12.5px] text-[color:var(--sh-ink)] font-bold">{c.user?.display_name || c.user?.email}</b>
                          <span className="text-[11px] text-[color:var(--sh-ink-4)] font-medium">
                            {new Date(c.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                          </span>
                          <button
                            type="button"
                            className="td-comment-convert ml-auto"
                            onClick={() => openConvertToTask(sourceFromComment(c, task!, spaceId))}
                            title="Create a new task from this comment"
                          >
                            Convert to task
                          </button>
                        </div>
                        <div className="text-[13px] leading-[1.55] text-[color:var(--sh-ink-2)] mt-0.5 whitespace-pre-wrap">{c.content}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : audioAttachments.length === 0 ? (
                <div className="text-[12.5px] text-[color:var(--sh-ink-4)] mt-3">No comments yet.</div>
              ) : null}
              </>)}
              </div>
              </div>

              <div className="td-section-rule" />

              {/* Activity — collapsed by default */}
              <button
                type="button"
                className="td-activity-toggle"
                data-open={showActivity ? 'true' : undefined}
                onClick={() => setShowActivity((v) => !v)}
              >
                <svg className="chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M9 5l7 7-7 7" />
                </svg>
                Activity
              </button>
              {showActivity && (
                <div className="flex flex-col gap-3 mt-2 pl-1">
                  {activityItems.length === 0 ? (
                    <div className="text-[12.5px] text-[color:var(--sh-ink-4)]">No activity yet.</div>
                  ) : activityItems.map((a, i) => (
                    <div key={i} className="td-act-item grid items-baseline" style={{ gridTemplateColumns: 'auto 1fr auto', gap: 12 }}>
                      <div className="text-[color:var(--sh-ink-3)] text-[10px] w-3 text-center">{a.icon}</div>
                      <div className="text-[13px] text-[color:var(--sh-ink-2)]">{a.body}</div>
                      <div className="td-mono text-[11px] text-[color:var(--sh-ink-4)]">
                        {new Date(a.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

      </aside>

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
            setActiveTask(id);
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
              top: Math.min(priorityAnchor.bottom + 4, window.innerHeight - 260),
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

const META_ICONS: Record<string, React.ReactNode> = {
  Assignee: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0116 0" />
    </svg>
  ),
  Due: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  ),
  WorkDate: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
      <path d="M9 15l2 2 4-4" />
    </svg>
  ),
  StartDate: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
      <path d="M10 14l3 2-3 2z" fill="currentColor" />
    </svg>
  ),
  Status: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  ),
  Type: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7l9-4 9 4-9 4-9-4z" />
      <path d="M3 12l9 4 9-4M3 17l9 4 9-4" />
    </svg>
  ),
  Priority: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" y1="22" x2="4" y2="15" />
    </svg>
  ),
  Space: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="3" />
    </svg>
  ),
  Reporter: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 4h12l4 4v12H4z" />
      <path d="M8 8h8M8 12h6" />
    </svg>
  ),
  Estimate: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  Labels: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 12L12 20a2 2 0 01-2.83 0L3 13.83V4h9.83L20 11.17a2 2 0 010 2.83z" />
      <circle cx="7.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  ),
};

function MetaRow({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div
      className="td-meta-row grid py-2.5 items-center"
      style={{ gridTemplateColumns: '128px 1fr' }}
    >
      <span className="td-meta-k-nice">
        {META_ICONS[k]}
        {k}
      </span>
      <span className="td-meta-v-nice">
        {children}
      </span>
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

const SPACE_STATUS_GROUP_CONFIG: { key: string; label: string; emoji: string }[] = [
  ...WORKSPACE_STAGES.map((st) => ({ key: st.key, label: st.label, emoji: st.emoji })),
  { key: 'priority_urgency', label: 'Priority & Urgency', emoji: '⚡' },
  { key: 'routines', label: 'Routines', emoji: '🔁' },
];

function SpaceStatusPicker({
  statuses,
  current,
  taskStatusCategory,
  originalStatus,
  canEdit,
  onPick,
}: {
  statuses: SpaceStatus[];
  current: SpaceStatus | null;
  taskStatusCategory: string | undefined;
  originalStatus?: string | null;
  canEdit: boolean;
  onPick: (s: SpaceStatus) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);

  // Placeholder ("current status") stages park a task: its original stage
  // leads, the placeholder trails muted, and the menu offers a way back.
  const isParked = isPlaceholderStatus(statuses, taskStatusCategory) || !!current?.is_placeholder
    || (!!current?.name && current.name.toUpperCase().includes('WAITING') && current.name.toUpperCase().includes('DEPEND'));
  const origStatus = originalStatus
    ? statuses.find((s) => s.name === originalStatus || s.id === originalStatus) || null
    : null;
  const origDef = origStatus || (originalStatus ? getTaskStatusDef(originalStatus) : null);
  const origLabel = (origDef as any)?.name || (origDef as any)?.label || originalStatus || null;
  const origColor = origDef?.color || '#6b7280';
  const showParked = isParked && !!origLabel;
  // Space-status lists may not carry the stage row; fall back to the catalog
  // def (onPick sends the name, which the server normalizes to the key).
  const origCatalog = !origStatus && originalStatus ? getTaskStatusDef(originalStatus) : null;
  const resumeTo: SpaceStatus | null = !showParked ? null
    : origStatus ? (origStatus.is_placeholder ? null : origStatus)
    : origCatalog && !origCatalog.is_placeholder
      ? ({ id: origCatalog.key, name: origCatalog.label, color: origCatalog.color, category: origCatalog.category } as SpaceStatus)
      : null;
  const leadColor = showParked ? origColor : current?.color;

  const toggle = useCallback(() => {
    if (!canEdit) return;
    if (open) { setOpen(false); return; }
    if (btnRef.current) setRect(btnRef.current.getBoundingClientRect());
    setSearch('');
    setHighlightedIndex(0);
    setOpen(true);
  }, [open, canEdit]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node)) return;
      if (btnRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const reposition = (e?: Event) => {
      if (e?.target instanceof Node && popRef.current?.contains(e.target)) return;
      if (btnRef.current) setRect(btnRef.current.getBoundingClientRect());
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open]);

  const { grouped, flatList } = useMemo(() => {
    const q = search.trim().toLowerCase();

    type Item = { status: SpaceStatus; description: string; groupKey: string; groupName: string; emoji: string };
    const seen = new Set<string>();
    const dedupedStatuses = statuses.filter((s) => {
      const idKey = (s.id || '').toLowerCase().trim();
      const nameKey = (s.name || '').toLowerCase().trim();
      if ((idKey && seen.has(idKey)) || (nameKey && seen.has(nameKey))) return false;
      if (idKey) seen.add(idKey);
      if (nameKey) seen.add(nameKey);
      return true;
    });

    const items: Item[] = dedupedStatuses.map((s) => {
      const slug = (s.name || '')
        .toLowerCase()
        .replace(/[^a-z0-9_\s]/g, '')
        .trim()
        .replace(/\s+/g, '_');
      // Same fix as StatusPicker: prefer stable key + carried group over the
      // renamable name so admin section moves (e.g. Normal Priority) render
      // in the same bucket as admin.
      const def = getTaskStatusDef(s.id) || getTaskStatusDef(slug) || getTaskStatusDef(s.name.toLowerCase());
      const carriedGroup = s.group || null;
      let groupKey = carriedGroup || def?.group;
      if (!groupKey) {
        if (s.category === 'todo') groupKey = 'not_started';
        else if (s.category === 'closed' || s.category === 'done') groupKey = 'done';
        else groupKey = 'in_motion';
      }
      const groupCfg = SPACE_STATUS_GROUP_CONFIG.find((c) => c.key === groupKey) || {
        key: groupKey,
        label: s.groupLabel || def?.groupLabel || (s.category === 'todo' ? 'Not Started' : s.category === 'closed' ? 'Closed' : 'In Motion'),
        emoji: s.groupEmoji || def?.groupEmoji || '📋',
      };
      return {
        status: s,
        description: s.description || def?.description || '',
        groupKey,
        groupName: groupCfg.label,
        emoji: groupCfg.emoji,
      };
    });

    const filtered = items.filter((item) => {
      if (!q) return true;
      return (
        item.status.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.groupName.toLowerCase().includes(q)
      );
    });

    const groupsMap = new Map<string, { groupName: string; emoji: string; items: Item[] }>();
    for (const item of filtered) {
      const existing = groupsMap.get(item.groupKey);
      if (existing) {
        existing.items.push(item);
      } else {
        groupsMap.set(item.groupKey, { groupName: item.groupName, emoji: item.emoji, items: [item] });
      }
    }

    const sortedGroups: { groupName: string; emoji: string; items: Item[] }[] = [];
    for (const cfg of SPACE_STATUS_GROUP_CONFIG) {
      if (groupsMap.has(cfg.key)) {
        sortedGroups.push(groupsMap.get(cfg.key)!);
        groupsMap.delete(cfg.key);
      }
    }
    for (const [, grp] of groupsMap.entries()) {
      sortedGroups.push(grp);
    }

    const flat: Item[] = [];
    for (const g of sortedGroups) {
      flat.push(...g.items);
    }

    return { grouped: sortedGroups, flatList: flat };
  }, [statuses, search]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      btnRef.current?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1 < flatList.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : flatList.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flatList[highlightedIndex]) {
        onPick(flatList[highlightedIndex].status);
        setOpen(false);
      }
    }
  };

  const popStyle = useMemo<React.CSSProperties>(() => {
    if (!rect) return { visibility: 'hidden' as const };
    const maxH = 420;
    const popW = Math.min(330, window.innerWidth - 24);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 260 && rect.top > spaceBelow;
    let left = rect.left;
    if (left + popW > window.innerWidth - 12) {
      left = window.innerWidth - popW - 12;
    }
    if (left < 12) left = 12;

    return {
      position: 'fixed',
      top: openUp ? Math.max(8, rect.top - maxH - 6) : rect.bottom + 6,
      left,
      width: popW,
      maxHeight: maxH,
      zIndex: 9999,
      borderColor: 'var(--sh-hair)',
      background: 'var(--surface)',
      boxShadow: '0 12px 36px -4px rgba(0,0,0,0.22), 0 4px 12px -2px rgba(0,0,0,0.12)',
      overscrollBehavior: 'contain',
    };
  }, [rect]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={canEdit ? toggle : undefined}
        disabled={!canEdit}
        className="td-prop-chip inline-flex items-center gap-1.5"
        style={{
          cursor: canEdit ? 'pointer' : 'default',
          background: leadColor ? `color-mix(in oklch, ${leadColor} 14%, transparent)` : 'var(--surface-alt)',
          color: leadColor || 'var(--sh-ink-3)',
        }}
        title={showParked ? `${origLabel} · currently ${current?.name || taskStatusCategory}` : undefined}
      >
        <span className="dot" style={{ background: leadColor || 'var(--sh-ink-4)' }} />
        <span className="truncate max-w-[150px]">
          {showParked ? origLabel : (current?.name || (taskStatusCategory ? ({ todo: 'To Do', active: 'Active', done: 'Done', closed: 'Closed' }[taskStatusCategory] ?? taskStatusCategory) : 'No status'))}
        </span>
        {showParked && (
          <span className="sw-parked-chip">
            <span className="sw-parked-dot" style={{ background: current?.color || '#6b7280' }} />
            <span className="truncate max-w-[110px]">{current?.name || taskStatusCategory}</span>
          </span>
        )}
        {canEdit && (
          <svg className="ml-1 opacity-50 shrink-0" width="10" height="10" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
          </svg>
        )}
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <>
          <div className="fixed inset-0" style={{ zIndex: 9998 }} onClick={() => setOpen(false)} />
          <div
            ref={popRef}
            className="flex flex-col rounded-xl border overflow-hidden overscroll-contain animate-in fade-in-0 zoom-in-95 duration-100"
            style={popStyle}
            onKeyDown={handleKeyDown}
          >
            {/* Search Header */}
            <div className="p-2.5 border-b border-[var(--sh-hair)] bg-[var(--surface)] shrink-0">
              <div className="relative flex items-center">
                <svg
                  className="absolute left-2.5 w-3.5 h-3.5 pointer-events-none text-[var(--sh-ink-4)]"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  placeholder="Search statuses (e.g. Focus, In Progress)..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-[var(--surface-alt)] border border-[var(--sh-hair)] rounded-lg text-[var(--sh-ink)] placeholder-[var(--sh-ink-4)] outline-none focus:border-[#2962FF] focus:ring-1 focus:ring-[#2962FF]/20"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-2 text-xs text-[var(--sh-ink-4)] hover:text-[var(--sh-ink-2)]"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            {/* List */}
            <div
              className="overflow-y-auto overscroll-contain flex-1 py-1 divide-y divide-[var(--sh-hair)]/40 scrollbar-thin"
              style={{ overscrollBehavior: 'contain' }}
            >
              {resumeTo && !search && (
                <div className="px-1 py-1">
                  <button
                    type="button"
                    onClick={() => { onPick(resumeTo); setOpen(false); }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left hover:bg-[var(--sh-hair-3)] text-[var(--sh-ink)]"
                    title={`Clear ${current?.name || taskStatusCategory} and go back to ${resumeTo.name}`}
                  >
                    <span className="w-5 text-center text-[var(--sh-ink-3)]">↩</span>
                    <span className="text-[12.5px] font-medium">Back to {resumeTo.name}</span>
                    <span className="ml-auto text-[10.5px] text-[var(--sh-ink-4)]">clears {current?.name || taskStatusCategory}</span>
                  </button>
                </div>
              )}
              {grouped.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[var(--surface-alt)] text-[var(--sh-ink-4)] mb-2">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                  </div>
                  <p className="text-xs font-medium text-[var(--sh-ink-2)]">No statuses found</p>
                  <p className="text-[11px] text-[var(--sh-ink-4)] mt-0.5">Try searching with a different term</p>
                </div>
              ) : (
                grouped.map((group) => (
                  <div key={group.groupName} className="py-1">
                    {/* Group Header */}
                    <div className="px-3 py-1 flex items-center justify-between text-[10px] font-semibold tracking-wider uppercase text-[var(--sh-ink-4)] bg-[var(--surface)] select-none">
                      <span className="flex items-center gap-1.5">
                        {group.emoji && <span aria-hidden>{group.emoji}</span>}
                        <span>{group.groupName}</span>
                      </span>
                      <span className="text-[9px] opacity-70 font-normal">{group.items.length}</span>
                    </div>

                    {/* Group Items */}
                    <div className="space-y-0.5 px-1">
                      {group.items.map((item) => {
                        const isSelected = current?.id === item.status.id || current?.name === item.status.name;
                        const flatIdx = flatList.indexOf(item);
                        const isHighlighted = flatIdx === highlightedIndex;

                        return (
                          <button
                            key={item.status.id}
                            type="button"
                            onClick={() => {
                              onPick(item.status);
                              setOpen(false);
                            }}
                            onMouseEnter={() => setHighlightedIndex(flatIdx)}
                            className={`group w-full flex items-start gap-2.5 px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                              isSelected
                                ? 'bg-[#2962FF]/10 text-[var(--sh-ink)]'
                                : isHighlighted
                                ? 'bg-[var(--sh-hair-3)] text-[var(--sh-ink)]'
                                : 'hover:bg-[var(--sh-hair-3)] text-[var(--sh-ink)]'
                            }`}
                          >
                            {/* Icon badge */}
                            <div
                              className="mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${item.status.color || '#6b7280'} 16%, transparent)`,
                                color: item.status.color || 'var(--sh-ink-3)',
                              }}
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ background: item.status.color || 'var(--sh-ink-4)' }}
                              />
                            </div>

                            {/* Name + Description */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[12.5px] font-medium text-[var(--sh-ink)] leading-snug truncate">
                                  {item.status.name}
                                </span>
                                {item.status.is_default && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] font-medium bg-[var(--surface-alt)] text-[var(--sh-ink-4)] border border-[var(--sh-hair)]">
                                    Default
                                  </span>
                                )}
                              </div>
                              {item.description && (
                                <p className="text-[11px] text-[var(--sh-ink-3)] leading-tight mt-0.5 line-clamp-2 opacity-85">
                                  {item.description}
                                </p>
                              )}
                            </div>

                            {/* Selection checkmark */}
                            {isSelected && (
                              <svg
                                className="w-4 h-4 text-[#2962FF] shrink-0 mt-0.5"
                                viewBox="0 0 20 20"
                                fill="currentColor"
                              >
                                <path
                                  fillRule="evenodd"
                                  d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                                  clipRule="evenodd"
                                />
                              </svg>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-3 py-1.5 bg-[var(--surface-alt)] border-t border-[var(--sh-hair)] text-[10.5px] text-[var(--sh-ink-4)] flex items-center justify-between shrink-0">
              <span>{flatList.length} status{flatList.length !== 1 ? 'es' : ''} available</span>
              <span className="text-[9.5px]">Use ↑↓ to navigate, ↵ to pick</span>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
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

const AUDIO_SPEEDS = [0.5, 1, 1.5, 2] as const;

function AudioAttachmentPlayer({
  attachment,
  canEdit,
  taskId,
}: {
  attachment: import('@squadhub/shared').TaskAttachment;
  canEdit: boolean;
  taskId: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number>(0);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteMut = useDeleteTaskAttachment(taskId);

  useEffect(() => {
    const audio = new Audio(attachment.file_url);
    audioRef.current = audio;
    audio.playbackRate = speed;
    audio.addEventListener('loadedmetadata', () => setDuration(audio.duration));
    audio.addEventListener('ended', () => { setPlaying(false); setProgress(0); });
    return () => { audio.pause(); audio.src = ''; cancelAnimationFrame(rafRef.current); };
  }, [attachment.file_url]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);

  const tick = () => {
    const a = audioRef.current;
    if (a && a.duration) setProgress(a.currentTime / a.duration);
    rafRef.current = requestAnimationFrame(tick);
  };

  const togglePlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause(); setPlaying(false); cancelAnimationFrame(rafRef.current);
    } else {
      a.play(); setPlaying(true); rafRef.current = requestAnimationFrame(tick);
    }
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !a.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * a.duration;
    setProgress(a.currentTime / a.duration);
  };

  const fmtTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  const onDelete = async () => {
    setDeleteError(null);
    try {
      await deleteMut.mutateAsync(attachment.id);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } }; message?: string })?.response?.data?.error ||
        (err as { message?: string })?.message ||
        'Delete failed';
      // Inline (not alert()): native dialogs are suppressed in the macOS
      // WKWebView, so errors there must render in-app. Confirm stays open
      // so the user can retry.
      setDeleteError(`Couldn't delete voice note: ${msg}`);
    }
  };

  return (
    <>
    <div className="td-voice-note">
      <button type="button" onClick={togglePlay} className="td-voice-play">
        {playing ? (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21" /></svg>
        )}
      </button>
      <div className="td-voice-track" onClick={seek}>
        <div className="td-voice-track-fill" style={{ width: `${progress * 100}%` }} />
      </div>
      <span className="td-voice-time">{fmtTime(playing ? (audioRef.current?.currentTime || 0) : duration)}</span>
      <button type="button" onClick={() => { const i = AUDIO_SPEEDS.indexOf(speed as typeof AUDIO_SPEEDS[number]); setSpeed(AUDIO_SPEEDS[(i + 1) % AUDIO_SPEEDS.length]); }} className="td-voice-speed">{speed}x</button>
      {canEdit && (confirming ? (
        <>
          <span className="td-del-confirm-label">Delete?</span>
          <button type="button" onClick={() => void onDelete()} disabled={deleteMut.isPending} className="td-del-btn td-del-btn-danger">{deleteMut.isPending ? 'Deleting…' : 'Delete'}</button>
          <button type="button" onClick={() => { setConfirming(false); setDeleteError(null); }} disabled={deleteMut.isPending} className="td-del-btn">Cancel</button>
        </>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} disabled={deleteMut.isPending} className="td-voice-del" title="Delete">×</button>
      ))}
    </div>
    {deleteError && (
      <div role="alert" style={{ fontSize: 12, color: 'oklch(0.55 0.22 25)', padding: '2px 10px 6px' }}>{deleteError}</div>
    )}
    </>
  );
}

type VNRState = 'idle' | 'recording' | 'preview' | 'uploading';

function VoiceNoteRecorder({ taskId, onUploaded, startRef, hideIdle }: {
  taskId: string;
  onUploaded: () => void;
  /** Lets a toolbar mic button start recording (the composer's voice icon). */
  startRef?: React.MutableRefObject<(() => void) | null>;
  /** Render nothing while idle — the trigger lives elsewhere. */
  hideIdle?: boolean;
}) {
  const [state, setState] = useState<VNRState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const mrRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const mimeRef = useRef('audio/webm');
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number>(0);

  const clearTimer = () => { if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; } };
  const clearPreview = () => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ''; }
    audioRef.current = null;
    cancelAnimationFrame(rafRef.current);
    setPreviewPlaying(false);
    setPreviewProgress(0);
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm',
      });
      chunksRef.current = [];
      mimeRef.current = mr.mimeType;
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearTimer();
        const blob = new Blob(chunksRef.current, { type: mr.mimeType });
        blobRef.current = blob;
        if (blob.size < 500) { setState('idle'); return; }
        const audio = new Audio(URL.createObjectURL(blob));
        audioRef.current = audio;
        audio.addEventListener('ended', () => { setPreviewPlaying(false); setPreviewProgress(0); });
        setState('preview');
      };
      mr.start();
      mrRef.current = mr;
      setElapsed(0);
      const start = Date.now();
      timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 200);
      setState('recording');
    } catch (err) {
      console.error('Mic access denied:', err);
    }
  };

  const stopRecording = () => { mrRef.current?.stop(); };
  if (startRef) startRef.current = state === 'idle' ? startRecording : null;

  const togglePreviewPlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (previewPlaying) {
      a.pause(); setPreviewPlaying(false); cancelAnimationFrame(rafRef.current);
    } else {
      a.play(); setPreviewPlaying(true);
      const tick = () => {
        if (a.duration) setPreviewProgress(a.currentTime / a.duration);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    }
  };

  const discard = () => { clearPreview(); blobRef.current = null; setState('idle'); setElapsed(0); };

  const send = async () => {
    const blob = blobRef.current;
    if (!blob) return;
    clearPreview();
    setState('uploading');
    const ext = mimeRef.current.includes('webm') ? 'webm' : 'ogg';
    const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mimeRef.current });
    try {
      const presignRes = await api.post('/pm/task-attachments/presign', {
        task_id: taskId, filename: file.name, content_type: file.type, file_size: file.size,
      });
      const { upload_url, key } = presignRes.data.data;
      await fetch(upload_url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      await api.post('/pm/task-attachments/confirm', {
        task_id: taskId, object_key: key, file_name: file.name, mime_type: file.type,
      });
      onUploaded();
    } catch (err) {
      console.error('Voice note upload failed:', err);
    }
    blobRef.current = null;
    setState('idle');
    setElapsed(0);
  };

  const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;

  if (state === 'idle') {
    if (hideIdle) return null;
    return (
      <button type="button" onClick={startRecording} className="td-voice-rec-btn" style={{ marginTop: 8 }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="1" width="6" height="12" rx="3" />
          <path d="M19 10v1a7 7 0 01-14 0v-1M12 19v4M8 23h8" />
        </svg>
        Record voice note
      </button>
    );
  }

  if (state === 'recording') {
    return (
      <div className="td-voice-note" style={{ marginTop: 8, background: 'color-mix(in oklch, oklch(0.55 0.22 25) 6%, var(--surface))' }}>
        <span className="td-voice-pulse" />
        <span style={{ color: '#ef4444', fontWeight: 600, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{fmtTime(elapsed)}</span>
        <span style={{ flex: 1, fontSize: 11, color: 'var(--sh-ink-3)' }}>Recording…</span>
        <button type="button" onClick={stopRecording} className="td-voice-speed" style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)' }}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2" /></svg>
          Stop
        </button>
      </div>
    );
  }

  if (state === 'preview') {
    return (
      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="td-voice-note">
          <button type="button" onClick={togglePreviewPlay} className="td-voice-play">
            {previewPlaying ? (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21" /></svg>
            )}
          </button>
          <div className="td-voice-track" onClick={(e) => {
            const a = audioRef.current;
            if (!a || !a.duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            a.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * a.duration;
            setPreviewProgress(a.currentTime / a.duration);
          }}>
            <div className="td-voice-track-fill" style={{ width: `${previewProgress * 100}%` }} />
          </div>
          <span className="td-voice-time">{fmtTime(elapsed)}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <button type="button" onClick={discard} className="td-voice-speed" style={{ color: 'var(--sh-ink-3)' }}>
            Delete
          </button>
          <button type="button" onClick={send} className="td-voice-speed" style={{ background: 'var(--sh-ink)', color: 'var(--surface)', borderColor: 'var(--sh-ink)' }}>
            Send
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="td-voice-note" style={{ marginTop: 8, opacity: 0.6 }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="animate-spin"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg>
      <span style={{ fontSize: 12, color: 'var(--sh-ink-3)' }}>Uploading voice note…</span>
    </div>
  );
}
