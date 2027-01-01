import ReminderFields from '../../../components/pm/ReminderFields';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCreateTask, usePersonalList } from '../../../hooks/useTasks';
import { useFocusTask } from '../../../hooks/useDayPlanner';
import { useAssignableUsersByList } from '../../../hooks/useAssignableUsers';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import TaskTypeDropdown from '../../../components/pm/TaskTypeDropdown';
import { useMeetingPanelStore } from '../../../stores/meetingPanelStore';
import { useSpace } from '../../../hooks/useSpaces';
import { useAuthStore } from '../../../stores/authStore';
import type { SpaceStatus, Task, TaskPriority, TaskStatusKey, TaskTypeField, TaskRecurrence } from '@squadhub/shared';
import { getTaskStatusDef, describeTaskRecurrence, RETIRED_STATUS_MAP } from '@squadhub/shared';
import api from '../../../services/api';
import LabelPicker from './LabelPicker';
import type { TaskTag } from '@squadhub/shared';
import AssigneePicker from './AssigneePicker';
import DatePicker from './DatePicker';
import RepeatPicker from './RepeatPicker';
import EmergencyConfirm from './EmergencyConfirm';
import ListPickerCombobox from './ListPickerCombobox';
import StageStatusRow from './StageStatusRow';
import { useTaskWorkflowCatalog, findTaskStatusDef } from '../../../hooks/useTaskWorkflowCatalog';
import StatusPicker from './StatusPicker';
import { nextQuickDate, groupDesignFields } from './taskHelpers';
import { useDraftTaskStore, type SerializableDraft } from '../../../stores/draftTaskStore';
import { usePMStore } from '../../../stores/pmStore';
import { showToast } from '../../../components/Toast';
import { usePanelFileDrop } from './usePanelFileDrop';
import { inputTimeToMinute, type Recurrence } from '../../../utils/workBlockRecurrence';
import EstimatePopover from '../../../components/pm/EstimatePopover';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { formatDuration, parseDuration } from '../../../lib/timeDuration';
import AddEntrySplitButton from './AddEntrySplitButton';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useQueryClient } from '@tanstack/react-query';
import { useGoalsData } from '../goals/goalsApi';
import { flag, QAvatar, QIcon, QMenu, QMenuItem } from '../../../components/qx';
import { OPEN_MENU } from '../../../components/qx/QWindow';
import { askConfirm } from '../../../components/qx/ask';
import { InView, PickerLayer, Prop, QDayRange, QPeople, QPick, QPriority } from '../../../components/qx/WindowFields';
import '../../../styles/screens/windows.css';

/* -------------------------------------------------------------------------- */
/* Helpers (duplicated from TaskDetailPanel — keep in sync if they change)    */
/* -------------------------------------------------------------------------- */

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

function tempId(): string {
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fileExtension(name: string): string {
  return name.split('.').pop()?.toUpperCase().slice(0, 4) || 'FILE';
}

function formatDueRelative(iso: string | null | undefined): { text: string; accent: boolean } {
  if (!iso) return { text: 'No due date', accent: false };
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

const PRIORITY_ORDER: TaskPriority[] = ['top', 'urgent', 'high', 'normal', 'low', 'none', 'emergency'];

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
  Priority: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <path d="M4 22V15" />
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
  Labels: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 12L12 20a2 2 0 01-2.83 0L3 13.83V4h9.83L20 11.17a2 2 0 010 2.83z" />
      <circle cx="7.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  ),
  Estimate: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  Goal: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <path d="M4 22V15" />
    </svg>
  ),
};

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

type DraftSubtaskSection = { id: string; title: string };
type DraftSubtask = { id: string; title: string; section_id?: string | null };
type DraftChecklistItem = { id: string; content: string; is_done: boolean };
type DraftChecklist = { id: string; title: string; items: DraftChecklistItem[] };
type DraftFile = { id: string; file: File };

type Draft = {
  title: string;
  description: string;
  status: string;
  priority: TaskPriority;
  assignee_ids: string[];
  work_date: string | null;
  work_end_date: string | null;
  logged_time: string;
  timer_seconds: number;
  start_date: string | null;
  due_date: string | null;
  task_type_id: string | null;
  time_estimate: number | null;
  goal_ids: string[];
  recurrence: TaskRecurrence | null;
  subtaskSections: DraftSubtaskSection[];
  subtasks: DraftSubtask[];
  checklists: DraftChecklist[];
  pendingFiles: DraftFile[];
};

function makeDraft(defaultStatus: string | undefined): Draft {
  return {
    title: '',
    description: '',
    status: defaultStatus || 'todo',
    priority: 'none',
    assignee_ids: [],
    work_date: null,
    work_end_date: null,
    logged_time: '',
    timer_seconds: 0,
    start_date: null,
    due_date: null,
    task_type_id: null,
    time_estimate: null,
    goal_ids: [],
    recurrence: null,
    subtaskSections: [],
    subtasks: [],
    checklists: [],
    pendingFiles: [],
  };
}

function isDraftNonEmpty(d: Draft): boolean {
  return (
    d.title.trim().length > 0 ||
    d.description.trim().length > 0 ||
    d.assignee_ids.length > 0 ||
    (d.goal_ids?.length || 0) > 0 ||
    d.subtaskSections.length > 0 ||
    d.subtasks.length > 0 ||
    d.checklists.length > 0 ||
    d.pendingFiles.length > 0 ||
    d.work_date !== null ||
    d.work_end_date !== null ||
    d.logged_time.trim().length > 0 ||
    d.timer_seconds > 0 ||
    d.start_date !== null ||
    d.due_date !== null ||
    d.time_estimate !== null ||
    d.recurrence !== null ||
    d.priority !== 'none'
  );
}

export default function TaskCreatePanel({
  statuses,
  listId,
  defaultStatus,
  spaceName,
  spaceColor,
  folderName,
  listName,
  onClose,
  onCreated,
  pickable = false,
  workspaceId,
  initialSpaceId,
  initialListId,
  initialDraft,
  isDesignTask = false,
  customTaskTypeKey = 'design_task',
  designTaskTypeId,
  defaultTypeKey,
}: {
  statuses?: SpaceStatus[];
  listId?: string;
  /** Status category to pre-select (e.g. 'todo'). Falls back to first status. */
  defaultStatus?: string;
  spaceName?: string;
  spaceColor?: string | null;
  folderName?: string | null;
  listName?: string | null;
  onClose: () => void;
  onCreated?: (newTask: Task) => void;
  /** When true, render space/folder/list pickers at the top and derive listId + statuses from selection. */
  pickable?: boolean;
  workspaceId?: string;
  initialSpaceId?: string | null;
  initialListId?: string | null;
  /** Pre-fill with a saved draft. _draftId is used to clean up on submit/re-save. */
  initialDraft?: SerializableDraft & { _draftId?: string };
  /** When true, show the structured-brief section with type-specific custom fields. */
  isDesignTask?: boolean;
  /** Which task type to render the brief for. Defaults to 'design_task' for back-compat. */
  customTaskTypeKey?: 'design_task' | 'video_edit_task';
  /** The task type ID. Used when isDesignTask is true. */
  designTaskTypeId?: string | null;
  /** Start with this task type, ahead of the list's own default type. */
  defaultTypeKey?: string;
}) {
  // Picker-mode state — spaceId is derived from the selected list (combobox hands both back)
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(initialSpaceId ?? null);
  const [selectedListId, setSelectedListId] = useState<string | null>(initialListId ?? null);

  // initialSpaceId/initialListId can arrive async (e.g. the My Tasks personal
  // list resolves after the panel mounts). Adopt them once they land, but never
  // clobber a manual pick the user already made.
  const userPickedRef = useRef(false);
  useEffect(() => {
    if (userPickedRef.current) return;
    if (!selectedListId && initialListId) {
      setSelectedListId(initialListId);
      if (initialSpaceId) setSelectedSpaceId(initialSpaceId);
    } else if (!selectedSpaceId && initialSpaceId) {
      setSelectedSpaceId(initialSpaceId);
    }
  }, [initialListId, initialSpaceId, selectedListId, selectedSpaceId]);

  // Load the selected space for statuses + selected list metadata (name/color)
  const { data: spaceData } = useSpace(pickable ? selectedSpaceId : null);

  // Selected list info (name + parent folder name, picker mode)
  const selectedListInfo = useMemo(() => {
    if (!pickable || !selectedListId || !spaceData) return null;
    const direct = (spaceData.lists || []).find((l) => l.id === selectedListId);
    if (direct) return { name: direct.name, folderName: null as string | null };
    for (const f of spaceData.folders || []) {
      const inFolder = (f.lists || []).find((l) => l.id === selectedListId);
      if (inFolder) return { name: inFolder.name, folderName: f.name };
    }
    return null;
  }, [pickable, selectedListId, spaceData]);

  const containerDefaultTaskTypeId = useMemo(() => {
    if (pickable && spaceData && selectedListId) {
      const direct = (spaceData.lists || []).find((l) => l.id === selectedListId);
      if (direct?.default_task_type_id) return direct.default_task_type_id;
      for (const f of spaceData.folders || []) {
        const inFolder = (f.lists || []).find((l) => l.id === selectedListId);
        if (inFolder) {
          if (inFolder.default_task_type_id) return inFolder.default_task_type_id;
          if (f.default_task_type_id) return f.default_task_type_id;
        }
      }
      if (spaceData.default_task_type_id) return spaceData.default_task_type_id;
    }
    return null;
  }, [pickable, selectedListId, spaceData]);

  // Derived effective values — switch between prop-fed (fixed mode) and state-fed (picker mode)
  const effectiveListId = pickable ? selectedListId : (listId ?? null);
  const needsListForAssignee = pickable && !effectiveListId;
  const effectiveStatuses = useMemo<SpaceStatus[]>(
    () => (pickable ? ((spaceData as any)?.space_statuses || spaceData?.statuses || []) : (statuses || [])),
    [pickable, spaceData, statuses],
  );
  // When the personal private list is selected, brand it as "My Tasks" instead
  // of the raw "Personal / Tasks" names so the picker reads the way users think.
  const { data: personalForBrand } = usePersonalList(pickable && !!selectedListId);
  const isPersonalSelected = !!(
    pickable &&
    selectedListId &&
    personalForBrand?.list?.id &&
    selectedListId === personalForBrand.list.id
  );
  const effectiveSpaceName = pickable
    ? isPersonalSelected
      ? 'My Tasks'
      : spaceData?.name
    : spaceName;
  const effectiveSpaceColor = pickable ? (spaceData?.color ?? null) : (spaceColor ?? null);
  const effectiveFolderName = pickable
    ? isPersonalSelected
      ? null
      : (selectedListInfo?.folderName ?? null)
    : (folderName ?? null);
  const effectiveListName = pickable
    ? isPersonalSelected
      ? null
      : (selectedListInfo?.name ?? null)
    : (listName ?? null);

  const createTask = useCreateTask(effectiveListId);
  const { data: assignableUsers = [] } = useAssignableUsersByList(effectiveListId);
  const assignableMap = useMemo(() => {
    const m = new Map<string, { display_name: string; email?: string }>();
    for (const u of assignableUsers) m.set(u.id, { display_name: u.display_name || u.email || '', email: u.email });
    return m;
  }, [assignableUsers]);

  const targetSpaceId = (selectedSpaceId as string | undefined) || initialSpaceId || undefined;
  const targetListId = effectiveListId || listId || undefined;
  const { defs: taskCatalog, group: taskCatalogGroup } = useTaskWorkflowCatalog({
    spaceId: targetSpaceId,
    listId: targetListId,
  });
  // Resolved from the full type list, then kept available for every list the
  // user picks, even ones whose own type group leaves it out.
  const { data: allTaskTypes } = useTaskTypes({ enabled: !!defaultTypeKey });
  const defaultTypeId = defaultTypeKey ? allTaskTypes?.find((t) => t.key === defaultTypeKey)?.id : undefined;
  const forcedTypeId = designTaskTypeId || defaultTypeId;
  const { data: taskTypes } = useTaskTypes({
    spaceId: targetSpaceId,
    listId: targetListId,
    includeIds: forcedTypeId ? [forcedTypeId] : undefined,
  });
  const openMeetingPanel = useMeetingPanelStore((s) => s.openMeetingPanel);
  const currentUser = useAuthStore((s) => s.user);

  const designType = useMemo(
    () => (isDesignTask ? taskTypes?.find((t) => t.key === customTaskTypeKey) || null : null),
    [isDesignTask, customTaskTypeKey, taskTypes],
  );
  const isVideoTask = isDesignTask && customTaskTypeKey === 'video_edit_task';
  const designFields: TaskTypeField[] = designType?.fields || [];
  const designFieldGroups = useMemo(() => groupDesignFields(designFields), [designFields]);
  const [designCustom, setDesignCustom] = useState<Record<string, unknown>>({});
  const setDesignField = (key: string, v: unknown) =>
    setDesignCustom((prev) => {
      const next = { ...prev };
      if (v == null || (Array.isArray(v) && v.length === 0) || v === '') delete next[key];
      else next[key] = v;
      return next;
    });

  const initialStatus = defaultStatus || (taskCatalog.find((d) => d.is_default && !d.is_legacy)?.key) || 'open';
  const [draft, setDraft] = useState<Draft>(() => {
    if (initialDraft) {
      // Older persisted drafts predate recurrence, subtask sections, and goals.
      const merged = { ...makeDraft(initialStatus), ...initialDraft, pendingFiles: [] };
      return { ...merged, goal_ids: Array.isArray((merged as Draft).goal_ids) ? (merged as Draft).goal_ids : [] };
    }
    return makeDraft(initialStatus);
  });
  const qc = useQueryClient();
  const { data: goalsData } = useGoalsData();
  const goals = goalsData?.goals || [];
  const goalProjects = useMemo(() => new Map((goalsData?.projects || []).map((p) => [p.id, p])), [goalsData]);
  const selectedGoals = useMemo(
    () => (draft.goal_ids || []).map((id) => goals.find((g) => g.id === id)).filter((g): g is NonNullable<typeof g> => !!g),
    [draft.goal_ids, goals],
  );
  const [mounted, setMounted] = useState(false);
  const { requestStartTimer } = useParallelTimers();
  const [draftTimerStartedAt, setDraftTimerStartedAt] = useState<number | null>(null);
  const [timerNow, setTimerNow] = useState(Date.now());
  useEffect(() => {
    if (draftTimerStartedAt == null) return;
    const interval = window.setInterval(() => setTimerNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [draftTimerStartedAt]);
  const draftTimerSeconds = draft.timer_seconds + (draftTimerStartedAt == null ? 0 : Math.max(0, Math.floor((timerNow - draftTimerStartedAt) / 1000)));
  const captureTimerSeconds = () => draft.timer_seconds + (draftTimerStartedAt == null ? 0 : Math.max(0, Math.floor((Date.now() - draftTimerStartedAt) / 1000)));
  const loggedMinutes = draft.logged_time.trim() ? parseDuration(draft.logged_time) : 0;
  const invalidLoggedTime = loggedMinutes == null || loggedMinutes < 0 || loggedMinutes > 525600;
  // What is typed in the desktop Estimate field; null while it just shows the saved value.
  const [estimateText, setEstimateText] = useState<string | null>(null);
  const typedEstimate = estimateText?.trim() ? parseDuration(estimateText) : null;
  const invalidEstimate = !!estimateText?.trim() && !(typedEstimate && typedEstimate > 0);
  const [problem, setProblem] = useState('');
  const invalidWorkRange = !!(draft.work_date && draft.work_end_date && Date.parse(draft.work_end_date) < Date.parse(draft.work_date));


  // All tasks follow the workspace stage workflow from Notion.
  useEffect(() => {
    const pickable = (k: string | undefined) => !!k && taskCatalog.some((d) => d.key === k && !d.is_legacy);
    if (!pickable(draft.status)) {
      const legacyMap: Record<string, string> = { todo: 'open', done: 'closed', closed: 'closed' };
      const mapped = legacyMap[draft.status] || RETIRED_STATUS_MAP[draft.status];
      const defaultDef = taskCatalog.find((d) => d.is_default && !d.is_legacy);
      const next = (pickable(mapped) ? mapped : defaultDef?.key ?? 'open') as TaskStatusKey;
      if (next !== draft.status) setDraft((d) => ({ ...d, status: next }));
    }
  }, [draft.status, taskCatalog]);

  // Popover / menu anchors
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [statusAnchor, setStatusAnchor] = useState<DOMRect | null>(null);
  const [priorityMenuOpen, setPriorityMenuOpen] = useState(false);
  // Labels chosen before the task exists; attached right after creation.
  const [draftLabels, setDraftLabels] = useState<TaskTag[]>([]);
  useEffect(() => { setDraftLabels([]); }, [effectiveListId]);
  const [labelPickerOpen, setLabelPickerOpen] = useState(false);
  const [labelAnchor, setLabelAnchor] = useState<DOMRect | null>(null);
  const [goalPickerOpen, setGoalPickerOpen] = useState(false);
  const [goalAnchor, setGoalAnchor] = useState<DOMRect | null>(null);
  const [goalSearch, setGoalSearch] = useState('');
  const [priorityAnchor, setPriorityAnchor] = useState<DOMRect | null>(null);
  const [pendingEmergency, setPendingEmergency] = useState(false);
  // Work-block fields — only used when currentType.key === 'work_block'.
  const [wbStartTime, setWbStartTime] = useState('09:00');
  const [wbEndTime, setWbEndTime] = useState('10:00');
  const [wbRecurrence, setWbRecurrence] = useState<Recurrence>({ kind: 'none' });
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
  const [assigneeAnchorRect, setAssigneeAnchorRect] = useState<DOMRect | null>(null);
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
  const [estimateAnchor, setEstimateAnchor] = useState<DOMRect | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState<string | null>(null);
  const [newSubtaskSectionTitle, setNewSubtaskSectionTitle] = useState<string | null>(null);
  const [newSubtaskSectionId, setNewSubtaskSectionId] = useState<string | null>(null);
  const [newChecklistTitle, setNewChecklistTitle] = useState<string | null>(null);
  const [newItemDrafts, setNewItemDrafts] = useState<Record<string, string>>({});
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [focusOnCreate, setFocusOnCreate] = useState(false);
  const focusTask = useFocusTask();
  const filePickerRef = useRef<HTMLInputElement>(null);
  const checklistInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const subtaskInputRef = useRef<HTMLInputElement | null>(null);
  const justOpenedDraftSubtaskRef = useRef(false);
  const isMobile = useIsMobile();

  useEffect(() => {
    if (newSubtaskTitle !== null) {
      const frame = window.requestAnimationFrame(() => {
        subtaskInputRef.current?.focus();
        subtaskInputRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      const timer = window.setTimeout(() => {
        justOpenedDraftSubtaskRef.current = false;
      }, 200);
      return () => {
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
      };
    }
    justOpenedDraftSubtaskRef.current = false;
  }, [newSubtaskTitle !== null]);
  const defaultTypeApplied = useRef(false);
  // Default task type, once the list of types is available or when container default changes.
  useEffect(() => {
    if (!taskTypes || !taskTypes.length) return;
    if (isDesignTask && designType) {
      if (draft.task_type_id !== designType.id) setDraft((d) => ({ ...d, task_type_id: designType.id }));
      return;
    }
    if (defaultTypeKey) {
      // Apply once, so picking a list or another type afterwards sticks.
      if (defaultTypeId && !defaultTypeApplied.current) {
        defaultTypeApplied.current = true;
        setDraft((d) => ({ ...d, task_type_id: defaultTypeId }));
      }
      if (defaultTypeId || !allTaskTypes) return;
    }
    if (containerDefaultTaskTypeId && taskTypes.some((t) => t.id === containerDefaultTaskTypeId)) {
      if (draft.task_type_id !== containerDefaultTaskTypeId) {
        setDraft((d) => ({ ...d, task_type_id: containerDefaultTaskTypeId }));
      }
      return;
    }
    if (draft.task_type_id) return;
    const def = taskTypes.find((t) => t.is_default) || taskTypes[0];
    if (def) setDraft((d) => ({ ...d, task_type_id: def.id }));
  }, [taskTypes, containerDefaultTaskTypeId, isDesignTask, designType, defaultTypeKey, defaultTypeId, allTaskTypes]);

  // Slide-in mount animation, matches TaskDetailPanel
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const currentStatus = useMemo(
    () => effectiveStatuses.find((s) => s.name === draft.status),
    [effectiveStatuses, draft.status],
  );
  const currentType = useMemo(
    () => taskTypes?.find((t) => t.id === draft.task_type_id) || null,
    [taskTypes, draft.task_type_id],
  );
  const priorityLabel = PRIORITY_LABEL[draft.priority];
  const dueInfo = formatDueRelative(draft.due_date);

  const canSubmit = draft.title.trim().length > 0
    && !!effectiveListId
    && !submitting
    && !invalidLoggedTime
    && !invalidEstimate
    && !invalidWorkRange
    && (!isDesignTask || draft.description.trim().length > 0);

  // A pre-filled draft (e.g. a calendar slot's work date + estimate) that the
  // user never touched isn't worth saving as a Draft on close. Resumed drafts
  // (_draftId) keep their existing save/remove behaviour. status and
  // task_type_id are left out: the effects above normalise them on open.
  const userFields = (d: Draft) => {
    const { pendingFiles, status: _s, task_type_id: _t, ...rest } = d;
    return pendingFiles.length ? null : JSON.stringify(rest);
  };
  const pristineRef = useRef<string | null>(null);
  if (pristineRef.current === null) {
    pristineRef.current = initialDraft && !initialDraft._draftId ? userFields(draft) ?? '' : '';
  }
  const isUntouchedPrefill = () => !!pristineRef.current && userFields(draft) === pristineRef.current;

  const handleClose = () => {
    // A create is already in flight — block the close so we don't persist a
    // draft of the task that's about to be saved. Otherwise a backdrop click /
    // Esc / X during the network round-trip would stash a draft of the very
    // task being created: it lands in the list AND shows up in Drafts, and
    // resuming that draft creates a duplicate. The panel closes itself once
    // the create resolves (handleSubmit -> onClose).
    if (submitting) return;
    if ((isDraftNonEmpty(draft) || draftTimerStartedAt != null) && (!isUntouchedPrefill() || draftTimerStartedAt != null)) {
      // If resuming an existing draft, remove the old version first
      if (initialDraft?._draftId) {
        useDraftTaskStore.getState().removeDraft(initialDraft._draftId);
      }
      const { pendingFiles, ...serializable } = draft;
      useDraftTaskStore.getState().saveDraft({ ...serializable, timer_seconds: captureTimerSeconds() }, selectedSpaceId, effectiveListId);
      showToast('Draft saved');
    } else if (initialDraft?._draftId) {
      // Draft was emptied out — remove the old one
      useDraftTaskStore.getState().removeDraft(initialDraft._draftId);
    }
    onClose();
  };

  // Keep a stable ref to handleClose so the ESC listener doesn't re-register on every draft change
  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;

  // Escape to close — ignore when focus is in an editable element
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Menus, pickers and questions in front take the first Escape.
      if (e.key !== 'Escape' || document.querySelector(`${OPEN_MENU}, .qx-win`)) return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      handleCloseRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const handleSubmit = async () => {
    const title = draft.title.trim();
    if (!canSubmit || !title || !effectiveListId) return;
    setSubmitting(true);
    try {
      // Build design metadata if this is a design task
      let metadata: Record<string, unknown> | undefined;
      if (isDesignTask && Object.keys(designCustom).length > 0) {
        const briefTypeField = designFields.find((f) => f.key === 'brief_type');
        const briefTypeArr = (designCustom['brief_type'] as string[] | undefined) || [];
        const categoryLabel = briefTypeArr
          .map((v) =>
            v === '__other__'
              ? (designCustom['brief_type_other'] as string) || 'Other'
              : briefTypeField?.options.find((o) => o.value === v)?.label || v
          )
          .filter(Boolean)[0];
        metadata = { custom: designCustom, ...(categoryLabel ? { category: categoryLabel } : {}) };
      }
      if (draft.subtaskSections.length > 0) {
        metadata = { ...(metadata || {}), subtask_sections: draft.subtaskSections };
      }

      metadata = { ...(metadata || {}), work_end_date: draft.work_end_date };
      const initialSeconds = captureTimerSeconds() + (loggedMinutes || 0) * 60;
      const newTask = await createTask.mutateAsync({
        time_estimate: draft.time_estimate,
        initial_logged_seconds: initialSeconds || undefined,
        initial_time_source: loggedMinutes ? 'manual' : 'timer',
        title,
        description: draft.description.trim() || undefined,
        status: draft.status,
        priority: draft.priority === 'none' ? undefined : draft.priority,
        assignee_ids: draft.assignee_ids.length ? draft.assignee_ids : undefined,
        work_date: draft.work_date || undefined,
        start_date: draft.start_date || undefined,
        due_date: draft.due_date || undefined,
        task_type_id: isDesignTask ? (designTaskTypeId || designType?.id || draft.task_type_id || undefined) : (draft.task_type_id || undefined),
        list_id: effectiveListId,
        recurrence: draft.recurrence || undefined,
        ...(metadata ? { metadata } : {}),
      });

      if (focusOnCreate) focusTask.mutate({ id: newTask.id, focused: true });

      // Work-block config — write iff the user picked the work_block type.
      // Failure here doesn't roll back the task: the user can edit the
      // schedule later from the detail panel.
      if (currentType?.key === 'work_block') {
        const startMin = inputTimeToMinute(wbStartTime);
        const endMin = inputTimeToMinute(wbEndTime);
        if (endMin > startMin) {
          try {
            await api.post(`/pm/work-blocks/${newTask.id}`, {
              start_minute: startMin,
              end_minute: endMin,
              recurrence: wbRecurrence,
            });
          } catch (err) {
            console.error('Failed to save work-block config:', err);
            showToast('Task created, but couldn’t save the schedule');
          }
        }
      }

      if (draftTimerStartedAt != null) {
        try {
          await requestStartTimer({ taskId: newTask.id, taskTitle: newTask.title, listId: newTask.list_id,
            baseTracked: newTask.time_tracked || 0, isWorkBlock: currentType?.key === 'work_block' });
        } catch {
          showToast('Task and logged time saved. Start the timer from the task panel to continue.');
        }
      }
      // Subtasks
      for (const st of draft.subtasks) {
        try {
          await api.post('/pm/tasks', {
            title: st.title,
            parent_task_id: newTask.id,
            list_id: newTask.list_id,
            ...(st.section_id ? { metadata: { subtask_section_id: st.section_id } } : {}),
          });
        } catch (err) {
          console.error('Failed to create subtask:', err);
        }
      }

      // Checklists + items
      for (const cl of draft.checklists) {
        try {
          const res = await api.post(`/pm/tasks/${newTask.id}/checklists`, { title: cl.title });
          const checklistId: string = res.data.data.id;
          for (const it of cl.items) {
            try {
              await api.post(`/pm/checklists/${checklistId}/items`, { content: it.content });
            } catch (err) {
              console.error('Failed to create checklist item:', err);
            }
          }
        } catch (err) {
          console.error('Failed to create checklist:', err);
        }
      }

      // Files
      for (const df of draft.pendingFiles) {
        try {
          const presign = await api.post('/pm/task-attachments/presign', {
            task_id: newTask.id,
            filename: df.file.name,
            content_type: df.file.type || 'application/octet-stream',
            file_size: df.file.size,
          });
          const { upload_url, key } = presign.data.data;
          await new Promise<void>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('PUT', upload_url);
            xhr.setRequestHeader('Content-Type', df.file.type || 'application/octet-stream');
            xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
            xhr.onerror = () => {
              try {
                const isCrossOrigin = new URL(upload_url).origin !== window.location.origin;
                reject(new Error(isCrossOrigin
                  ? 'Upload blocked — storage CORS not configured for this domain'
                  : 'Network error — check your connection and try again'));
              } catch { reject(new Error('Upload failed')); }
            };
            xhr.send(df.file);
          });
          await api.post('/pm/task-attachments/confirm', {
            task_id: newTask.id,
            object_key: key,
            file_name: df.file.name,
            mime_type: df.file.type || 'application/octet-stream',
          });
        } catch (err) {
          console.error('Failed to upload file:', err);
        }
      }

      // Labels picked in the panel exist only client-side until now.
      for (const tag of draftLabels) {
        try {
          await api.post(`/pm/tasks/${newTask.id}/labels`, { tag_id: tag.id });
        } catch (err) {
          console.error('Failed to attach label:', err);
        }
      }

      // Goals picked in the panel are linked after the task exists. A failure
      // here doesn't roll back the task — the user can link from the task menu.
      if ((draft.goal_ids || []).length > 0) {
        let goalFailures = 0;
        let firstReason: string | null = null;
        for (const goalId of draft.goal_ids) {
          try {
            const res = await api.post(`/pm/goals/${goalId}/tasks`, { task_ids: [newTask.id] });
            const skipped = res.data?.data?.skipped as { id: string; reason: string }[] | undefined;
            if (skipped?.length) {
              goalFailures++;
              firstReason = skipped[0].reason;
            }
          } catch (err) {
            console.error('Failed to link task to goal:', err);
            goalFailures++;
            firstReason = (err as any)?.response?.data?.error || firstReason;
          }
        }
        void qc.invalidateQueries({ queryKey: ['goals'] });
        if (goalFailures > 0) {
          showToast(firstReason || 'Task created, but couldn’t add it to the goal');
        }
      }

      // Clean up the draft if we were resuming one
      if (initialDraft?._draftId) {
        useDraftTaskStore.getState().removeDraft(initialDraft._draftId);
      }
      onCreated?.(newTask);
      onClose();
    } catch (err) {
      console.error('Failed to create task:', err);
      showToast(err instanceof Error ? err.message : 'Could not confirm that the task was created. Your draft is still here.');
    } finally {
      setSubmitting(false);
    }
  };

  const addDraftSubtask = (title: string, keepInputOpen: boolean) => {
    const t = title.trim();
    if (!t) {
      setNewSubtaskTitle(null);
      return;
    }
    setDraft((d) => ({
      ...d,
      subtasks: [...d.subtasks, { id: tempId(), title: t, section_id: newSubtaskSectionId }],
    }));
    setNewSubtaskTitle(keepInputOpen ? '' : null);
  };

  const addDraftSubtaskSection = (title: string) => {
    const t = title.trim();
    if (!t) {
      setNewSubtaskSectionTitle(null);
      return;
    }
    const id = tempId();
    setDraft((d) => ({ ...d, subtaskSections: [...d.subtaskSections, { id, title: t }] }));
    setNewSubtaskSectionTitle(null);
    setNewSubtaskSectionId(id);
    setNewSubtaskTitle('');
  };

  const startDraftSubtask = (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    const lastSection = draft.subtaskSections.at(-1);
    setNewSubtaskSectionId(lastSection?.id || null);
    justOpenedDraftSubtaskRef.current = true;
    setNewSubtaskTitle('');
  };

  const removeDraftSubtask = (id: string) => {
    setDraft((d) => ({ ...d, subtasks: d.subtasks.filter((s) => s.id !== id) }));
  };

  const addDraftChecklist = (title: string) => {
    const t = title.trim();
    if (!t) {
      setNewChecklistTitle(null);
      return;
    }
    const id = tempId();
    setDraft((d) => ({ ...d, checklists: [...d.checklists, { id, title: t, items: [] }] }));
    setNewChecklistTitle(null);
    focusDraftChecklistItem(id);
  };

  const removeDraftChecklist = (id: string) => {
    setDraft((d) => ({ ...d, checklists: d.checklists.filter((c) => c.id !== id) }));
  };

  const addDraftChecklistItem = (checklistId: string, content: string) => {
    const t = content.trim();
    if (!t) return;
    setDraft((d) => ({
      ...d,
      checklists: d.checklists.map((c) =>
        c.id === checklistId
          ? { ...c, items: [...c.items, { id: tempId(), content: t, is_done: false }] }
          : c,
      ),
    }));
    setNewItemDrafts((prev) => ({ ...prev, [checklistId]: '' }));
  };

  const focusDraftChecklistItem = (checklistId: string) => {
    window.requestAnimationFrame(() => checklistInputRefs.current[checklistId]?.focus());
  };

  const startDraftChecklistItem = (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    const existing = draft.checklists.at(-1);
    if (existing) {
      focusDraftChecklistItem(existing.id);
      return;
    }
    const id = tempId();
    setDraft((d) => ({
      ...d,
      checklists: [...d.checklists, { id, title: 'Checklist', items: [] }],
    }));
    focusDraftChecklistItem(id);
  };

  const toggleDraftChecklistItem = (checklistId: string, itemId: string) => {
    setDraft((d) => ({
      ...d,
      checklists: d.checklists.map((c) =>
        c.id === checklistId
          ? { ...c, items: c.items.map((i) => (i.id === itemId ? { ...i, is_done: !i.is_done } : i)) }
          : c,
      ),
    }));
  };

  const removeDraftChecklistItem = (checklistId: string, itemId: string) => {
    setDraft((d) => ({
      ...d,
      checklists: d.checklists.map((c) =>
        c.id === checklistId ? { ...c, items: c.items.filter((i) => i.id !== itemId) } : c,
      ),
    }));
  };

  const addDraftFiles = (files: FileList | File[]) => {
    const arr = Array.from(files).map((f) => ({ id: tempId(), file: f }));
    setDraft((d) => ({ ...d, pendingFiles: [...d.pendingFiles, ...arr] }));
  };

  const removeDraftFile = (id: string) => {
    setDraft((d) => ({ ...d, pendingFiles: d.pendingFiles.filter((f) => f.id !== id) }));
  };

  const { dragActive: panelDragActive, panelHandlers } = usePanelFileDrop(addDraftFiles);

  const pickType = (t: { id: string; key: string }) => {
    if (t.key === 'meeting') {
      openMeetingPanel({ initialTitle: draft.title, listId: effectiveListId });
      onClose();
      return;
    }
    setDraft((d) => ({ ...d, task_type_id: t.id }));
  };
  const deleteChecklist = async (cl: DraftChecklist) => {
    if (await askConfirm({ title: `Delete checklist “${cl.title}”?` })) removeDraftChecklist(cl.id);
  };

  if (!isMobile) {
    const kind = isDesignTask ? (isVideoTask ? 'video task' : 'design task') : 'task';
    const running = draftTimerStartedAt != null;
    const two = (n: number) => String(n).padStart(2, '0');
    const clock = `${two(Math.floor(draftTimerSeconds / 3600))}:${two(Math.floor(draftTimerSeconds / 60) % 60)}:${two(draftTimerSeconds % 60)}`;
    // Says what is missing instead of leaving a dead button.
    const submit = () => {
      if (submitting) return;
      const missing = !draft.title.trim() ? 'Give your task a title'
        : !effectiveListId ? 'Choose a list for this task'
          : isDesignTask && !draft.description.trim() ? 'Write the brief for this task'
            : '';
      setProblem(missing);
      if (canSubmit) void handleSubmit();
    };
    const grow = (el: HTMLTextAreaElement) => {
      el.style.height = 'auto';
      el.style.height = `${Math.max(56, Math.min(el.scrollHeight, 260))}px`;
    };
    const where = (
      <>
        <u style={{ background: effectiveSpaceColor || 'var(--dim)' }} />
        {effectiveListName && <i className="el">{[effectiveSpaceName, effectiveFolderName].filter(Boolean).join(' › ')} ›</i>}
        <span className="el">{effectiveListName || effectiveSpaceName || 'Choose list'}</span>
      </>
    );
    const wantedGoals = goalSearch.trim().toLowerCase();
    const shownGoals = [...goals.filter((g) => g.status !== 'achieved'), ...goals.filter((g) => g.status === 'achieved')]
      .filter((g) => !wantedGoals || g.name.toLowerCase().includes(wantedGoals));
    const items = draft.checklists.flatMap((c) => c.items);
    const subtaskRow = (st: DraftSubtask) => (
      <div key={st.id} className="gw-row">
        <i /><span className="el">{st.title}</span>
        <button type="button" className="ic sm" title="Remove" aria-label="Remove subtask" onClick={() => removeDraftSubtask(st.id)}><QIcon n="close" s={14} w={2} /></button>
      </div>
    );
    // Keeps the typing field focused, so its text is added before a new row opens.
    const keepFocus = (e: React.MouseEvent) => e.preventDefault();

    return (
      <div className="qx qx-task">
        <div className="gw-sh" onClick={handleClose} />
        <section
          className="gw gw-pn" role="dialog" aria-modal="true" aria-label={`New ${kind}`} {...panelHandlers}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }}
        >
          {panelDragActive && <div className="gw-drop" aria-hidden>Drop files to attach</div>}
          <header className="gw-hd">
            {pickable && workspaceId ? (
              <ListPickerCombobox
                className="gw-pick gw-where"
                workspaceId={workspaceId}
                selectedListId={selectedListId}
                selectedListName={effectiveListName}
                selectedSpaceColor={effectiveSpaceColor}
                initialSpaceId={selectedSpaceId}
                onChange={(newListId, newSpaceId) => {
                  userPickedRef.current = true;
                  setProblem('');
                  setSelectedListId(newListId);
                  setSelectedSpaceId(newSpaceId);
                }}
                renderTrigger={({ open, toggle }) => (
                  <button type="button" className="gw-pj" title="Choose a list" aria-expanded={open} onClick={toggle}>{where}<QIcon n="down" s={13} w={2.3} /></button>
                )}
              />
            ) : effectiveSpaceName ? <div className="gw-pj fixed-list">{where}</div> : null}
            <span />
            <button type="button" className="ic" aria-pressed={focusOnCreate} onClick={() => setFocusOnCreate((v) => !v)}
              title={focusOnCreate ? 'Will be focused for today — click to remove' : 'Focus today'} aria-label="Focus today"><QIcon n="star" s={18} fill={focusOnCreate} /></button>
            <button type="button" className="pi i" data-on={flag(running)} disabled={submitting}
              title={running ? 'Pause timer · keeps running after you create the task' : 'Keeps running after you create the task'}
              aria-label={running ? 'Pause timer' : 'Start timer'}
              onClick={() => {
                if (running) {
                  setDraft((d) => ({ ...d, timer_seconds: captureTimerSeconds() }));
                  setDraftTimerStartedAt(null);
                } else {
                  const now = Date.now(); setTimerNow(now); setDraftTimerStartedAt(now);
                }
              }}>
              <QIcon n={running ? 'pause' : 'play'} s={13} />
              {running || draftTimerSeconds > 0 ? <span className="gw-num">{clock}</span> : 'Start timer'}
            </button>
            <button type="button" className="ic" title="Discard" aria-label="Discard" disabled={submitting} onClick={() => {
              if (initialDraft?._draftId) {
                useDraftTaskStore.getState().removeDraft(initialDraft._draftId);
                showToast('Draft deleted');
              }
              onClose();
            }}><QIcon n="trash" s={17} /></button>
            <button type="button" className="ic" title="Close" aria-label="Close" onClick={handleClose}><QIcon n="close" s={17} w={2} /></button>
          </header>

          <div className="gw-bd">
            <div className="gw-tr">
              <i />
              <div>
                <input type="text" autoFocus className="gw-t" aria-label="Task title" placeholder="Task title" value={draft.title}
                  onChange={(e) => { setProblem(''); setDraft((d) => ({ ...d, title: e.target.value })); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && canSubmit) { e.preventDefault(); void handleSubmit(); } }} />
                {!isDesignTask && (
                  <textarea className="gw-d" aria-label="Description" placeholder="Add a description…" value={draft.description}
                    onChange={(e) => { setDraft((d) => ({ ...d, description: e.target.value })); grow(e.target); }} />
                )}
              </div>
            </div>

            <div className="gw-pick gw-old">
              <ReminderFields title={draft.title} reminder={currentType?.key === 'reminders'} due={draft.due_date}
                onDetect={(due) => setDraft((d) => ({ ...d, task_type_id: taskTypes?.find((t) => t.key === 'reminders')?.id || d.task_type_id, ...(due ? { due_date: due } : {}) }))}
                onDue={(due) => setDraft((d) => ({ ...d, due_date: due }))} />
            </div>

            <div className="gw-ps">
              <Prop label="Status">
                <StageStatusRow compact defs={taskCatalog} value={draft.status} groupName={taskCatalogGroup?.name}
                  onChange={(key) => setDraft((d) => ({ ...d, status: key }))} />
              </Prop>
              <Prop label="Priority"><QPriority value={draft.priority} title={draft.title} onChange={(priority) => setDraft((d) => ({ ...d, priority }))} /></Prop>
              <Prop label="Assignees">
                {needsListForAssignee
                  ? <button type="button" className="gw-v" data-e="true" onClick={() => showToast('Select a list or folder to add assignee')}>Assign people</button>
                  : (
                    <QPeople value={draft.assignee_ids} me={currentUser?.id} onChange={(assignee_ids) => setDraft((d) => ({ ...d, assignee_ids }))}
                      people={assignableUsers.map((u) => ({ id: u.id, name: u.display_name || u.email || 'Someone', email: u.email, url: u.avatar_url }))} />
                  )}
              </Prop>
              {!isDesignTask && !!taskTypes?.length ? (
                <Prop label="Task type">
                  <TaskTypeDropdown taskTypes={taskTypes} current={currentType} onChange={pickType} layerClassName="qx gw-pick"
                    trigger={<button type="button" className="gw-v" data-e={flag(!currentType)}><span className="el">{currentType?.name || 'Choose a type'}</span></button>} />
                </Prop>
              ) : <Prop label="Task type"><span className="gw-tv">{isDesignTask ? (isVideoTask ? 'Video edit' : 'Design') : '–'}</span></Prop>}
              {currentType?.key === 'work_block' && (
                <Prop label="Block" wide>
                  <div className="gw-wb">
                    <input type="time" aria-label="Block starts" value={wbStartTime} onChange={(e) => setWbStartTime(e.target.value)} />
                    <QIcon n="move" s={14} w={1.9} />
                    <input type="time" aria-label="Block ends" value={wbEndTime} onChange={(e) => setWbEndTime(e.target.value)} />
                    <QPick label="Block repeats" value={wbRecurrence.kind}
                      options={[
                        { key: 'none', label: 'Does not repeat' }, { key: 'daily', label: 'Every day' }, { key: 'weekdays', label: 'Every weekday' },
                        { key: 'weekly', label: 'Weekly on…' }, { key: 'monthly', label: 'Monthly' },
                      ]}
                      onChange={(next) => setWbRecurrence((r) => ({
                        ...r,
                        kind: next,
                        weekdays: next === 'weekly' ? r.weekdays ?? [1] : undefined,
                        day_of_month: next === 'monthly' ? r.day_of_month ?? 1 : undefined,
                      }))} />
                    {wbRecurrence.kind === 'weekly' && ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, idx) => {
                      const on = wbRecurrence.weekdays?.includes(idx) ?? false;
                      return (
                        <button key={day} type="button" className="gw-day" title={day} aria-label={day} aria-pressed={on} data-on={flag(on)}
                          onClick={() => setWbRecurrence((r) => {
                            const days = new Set(r.weekdays || []);
                            if (!days.delete(idx)) days.add(idx);
                            return { ...r, weekdays: [...days].sort() };
                          })}>{day[0]}</button>
                      );
                    })}
                    {wbRecurrence.kind === 'monthly' && (
                      <input type="number" min={1} max={28} title="Day of the month" aria-label="Day of the month" value={wbRecurrence.day_of_month ?? 1}
                        onChange={(e) => setWbRecurrence((r) => ({ ...r, day_of_month: Math.max(1, Math.min(28, parseInt(e.target.value, 10) || 1)) }))} />
                    )}
                  </div>
                </Prop>
              )}
              <Prop label="Work dates" wide>
                <QDayRange time start={draft.work_date} end={draft.work_end_date} startText="Start date" endText="End date"
                  startLabel="Work start" endLabel="Work end" clearLabel="Clear work dates"
                  onChange={(work_date, work_end_date) => setDraft((d) => ({ ...d, work_date, work_end_date }))} />
              </Prop>
              <Prop label="Start and due" wide>
                <QDayRange time start={draft.start_date} end={draft.due_date} startText="Start date" endText="Due date"
                  startLabel="Start" endLabel="Due" clearLabel="Clear start and due dates" late={!!draft.due_date && dueInfo.accent}
                  onChange={(start_date, due_date) => setDraft((d) => ({ ...d, start_date, due_date }))} />
              </Prop>
              <Prop label="Estimate">
                <input type="text" aria-label="Time estimate" placeholder="e.g. 1h 30m" aria-invalid={invalidEstimate} list="gw-estimates"
                  value={estimateText ?? (draft.time_estimate ? formatDuration(draft.time_estimate) : '')}
                  onChange={(e) => {
                    const mins = e.target.value.trim() ? parseDuration(e.target.value) : null;
                    setEstimateText(e.target.value);
                    setDraft((d) => ({ ...d, time_estimate: mins && mins > 0 ? mins : null }));
                  }}
                  onBlur={() => { if (!invalidEstimate) setEstimateText(null); }} />
                <datalist id="gw-estimates">{[15, 30, 60, 120, 240, 480].map((m) => <option key={m} value={formatDuration(m)} />)}</datalist>
              </Prop>
              <Prop label="Time logged">
                <input type="text" aria-label="Time logged" placeholder="e.g. 20m" value={draft.logged_time} disabled={submitting} aria-invalid={invalidLoggedTime}
                  onChange={(e) => setDraft((d) => ({ ...d, logged_time: e.target.value }))} />
              </Prop>
              <Prop label="Repeat">
                <button type="button" className="gw-v" data-e={flag(!draft.recurrence)} aria-expanded={repeatOpen}
                  onClick={(e) => { setRepeatAnchor(e.currentTarget.getBoundingClientRect()); setRepeatOpen(true); }}>
                  <span className="el">{draft.recurrence ? describeTaskRecurrence(draft.recurrence) : 'Does not repeat'}</span>
                </button>
              </Prop>
              <Prop label="Goal">
                <QMenu left onOpenChange={() => setGoalSearch('')} trigger={(t) => (
                  <button type="button" className="gw-v" data-e={flag(!selectedGoals.length)} style={{ maxWidth: 232 }}
                    title={selectedGoals.map((g) => g.name).join(', ') || undefined} {...t}>
                    <span className="el">{selectedGoals[0]?.name || 'No goal'}</span>
                    {selectedGoals.length > 1 && <span>+{selectedGoals.length - 1}</span>}
                  </button>
                )}>
                  <InView />
                  <label className="gw-sr"><QIcon n="search" s={15} w={2} /><input autoFocus aria-label="Find a goal" placeholder="Find a goal" value={goalSearch} onChange={(e) => setGoalSearch(e.target.value)} /></label>
                  <div className="gw-mx">
                    {shownGoals.map((g) => {
                      const project = goalProjects.get(g.project_id);
                      const on = (draft.goal_ids || []).includes(g.id);
                      return (
                        <button key={g.id} type="button" className="mi" role="checkbox" aria-checked={on}
                          onClick={() => setDraft((d) => ({ ...d, goal_ids: on ? d.goal_ids.filter((id) => id !== g.id) : [...(d.goal_ids || []), g.id] }))}>
                          <u style={{ background: project?.color || '#7C5CFF' }} />
                          <span className="gw-two" style={{ flex: 1 }}><b className="el">{g.name}</b><small className="el">{project?.name || 'Goal'}{g.status === 'achieved' ? ' · achieved' : ''}</small></span>
                          <i className="gw-ck" data-on={flag(on)}><QIcon n="check" s={12} w={3} /></i>
                        </button>
                      );
                    })}
                    {!shownGoals.length && <p className="gw-no">{goals.length ? 'No goals match' : 'No goals yet. Create one in Goals first.'}</p>}
                  </div>
                  {(draft.goal_ids || []).length > 0 && <><hr /><QMenuItem onClick={() => setDraft((d) => ({ ...d, goal_ids: [] }))}>Clear {draft.goal_ids.length} selected</QMenuItem></>}
                </QMenu>
              </Prop>
              <Prop label="Labels">
                <div className="gw-lb">
                  {draftLabels.map((t) => (
                    <span key={t.id}>{t.color && <u style={{ background: t.color }} />}{t.name}
                      <button type="button" title="Remove" aria-label={`Remove ${t.name}`} onClick={() => setDraftLabels((l) => l.filter((x) => x.id !== t.id))}><QIcon n="close" s={10} w={2.6} /></button></span>
                  ))}
                  <button type="button" className="gw-v" data-e="true" disabled={!effectiveListId} title={effectiveListId ? 'Add labels' : 'Pick a list to see its labels'}
                    onClick={(e) => { setLabelAnchor(e.currentTarget.getBoundingClientRect()); setLabelPickerOpen(true); }}>
                    {!effectiveListId ? 'Pick a list' : draftLabels.length ? <QIcon n="plus" s={14} w={2} /> : 'Add labels…'}
                  </button>
                </div>
              </Prop>
              <Prop label="Reporter">
                {currentUser ? (
                  <>
                    <QAvatar small name={currentUser.display_name || currentUser.email || ''} seed={currentUser.id} url={currentUser.avatar_url} />
                    <span className="el" style={{ marginLeft: 8, fontWeight: 600 }}>{currentUser.display_name || currentUser.email}</span>
                  </>
                ) : <span className="gw-tv">–</span>}
              </Prop>
            </div>
            {invalidWorkRange && <p className="gw-e" role="alert">Work end date must be on or after work start date.</p>}
            {(invalidLoggedTime || (invalidEstimate && estimateText)) && <p className="gw-e" role="alert">Enter a positive duration, e.g. 30m or 1h.</p>}

            {isDesignTask && (
              <section className="gw-cd gw-pick gw-brief">
                <header><h3>{isVideoTask ? 'Video editing brief' : 'Design details'}</h3></header>
                <div className="td-design-form">
                  <div className="td-field td-brief-field">
                    <div className="td-field-label"><span className="lbl">Brief<span className="req">*</span></span></div>
                    <textarea rows={4} className="td-input-shell" aria-label="Brief" value={draft.description}
                      placeholder={isVideoTask
                        ? 'Describe the video — goal, story, tone, and what a great result looks like.'
                        : 'Describe what you want — goals, context, and what success looks like.'}
                      onChange={(e) => { setProblem(''); setDraft((d) => ({ ...d, description: e.target.value })); }} />
                    <span className="td-field-hint">The most important part — the clearer the brief, the better the result.</span>
                    <VoiceNoteRecorder onAddFile={(f) => addDraftFiles([f])} />
                  </div>
                  {designFieldGroups.map((group) => (
                    <div key={group[0].id} className={group.length === 2 ? 'td-field-pair' : undefined}>
                      {group.map((field) => (
                        <DesignFieldRow key={field.id} field={field} value={designCustom[field.key]} otherValue={designCustom[`${field.key}_other`]}
                          onChange={(v) => setDesignField(field.key, v)} onOtherChange={(v) => setDesignField(`${field.key}_other`, v)} />
                      ))}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="gw-cd">
              <header>
                <h3>Subtasks</h3><em>{draft.subtasks.length || ''}</em>
                <button type="button" className="gw-tx" onMouseDown={keepFocus} onClick={() => {
                  if (newSubtaskTitle !== null) { if (newSubtaskTitle.trim()) addDraftSubtask(newSubtaskTitle, true); subtaskInputRef.current?.focus(); } else startDraftSubtask();
                }}><QIcon n="plus" s={15} w={2} />Add subtask</button>
                <QMenu trigger={(t) => <button type="button" className="ic sm" title="More" aria-label="More subtask options" {...t}><QIcon n="down" s={14} w={2.2} /></button>}>
                  {(close) => <QMenuItem icon="plus" onClick={() => { close(); setNewSubtaskTitle(null); setNewSubtaskSectionTitle(''); }}>Create subtask section</QMenuItem>}
                </QMenu>
              </header>
              {draft.subtasks.filter((st) => !st.section_id).map(subtaskRow)}
              {draft.subtaskSections.map((section) => (
                <div key={section.id}>
                  <h4>{section.title}
                    <button type="button" className="ic xs" title="Remove section, keep its subtasks" aria-label={`Remove section ${section.title}`} onClick={() => {
                      setNewSubtaskSectionId((id) => (id === section.id ? null : id));
                      setDraft((d) => ({
                        ...d,
                        subtaskSections: d.subtaskSections.filter((x) => x.id !== section.id),
                        subtasks: d.subtasks.map((st) => (st.section_id === section.id ? { ...st, section_id: null } : st)),
                      }));
                    }}><QIcon n="close" s={13} w={2} /></button>
                  </h4>
                  {draft.subtasks.filter((st) => st.section_id === section.id).map(subtaskRow)}
                </div>
              ))}
              {newSubtaskSectionTitle !== null && (
                <div className="gw-row">
                  <QIcon n="plus" s={16} w={2} />
                  <input type="text" autoFocus aria-label="New section" placeholder="Section name, Enter to create" value={newSubtaskSectionTitle}
                    onChange={(e) => setNewSubtaskSectionTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') e.currentTarget.dataset.cancel = 'true';
                      if (e.key === 'Escape' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey)) { e.preventDefault(); e.currentTarget.blur(); }
                    }}
                    onBlur={(e) => { if (e.currentTarget.dataset.cancel) setNewSubtaskSectionTitle(null); else addDraftSubtaskSection(newSubtaskSectionTitle); }} />
                </div>
              )}
              {newSubtaskTitle !== null && (
                <div className="gw-row">
                  <QIcon n="plus" s={16} w={2} />
                  <input ref={subtaskInputRef} type="text" autoFocus aria-label="New subtask" placeholder="Subtask title, Enter to add" value={newSubtaskTitle}
                    onChange={(e) => setNewSubtaskTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); addDraftSubtask(newSubtaskTitle, true); }
                      if (e.key === 'Escape') { e.stopPropagation(); setNewSubtaskTitle(null); }
                    }}
                    onBlur={() => { if (!justOpenedDraftSubtaskRef.current) addDraftSubtask(newSubtaskTitle, false); }} />
                </div>
              )}
            </section>

            <section className="gw-cd">
              <header>
                <h3>Checklist</h3><em>{items.length ? `${items.filter((i) => i.is_done).length}/${items.length}` : ''}</em>
                <button type="button" className="gw-tx" onMouseDown={keepFocus} onClick={() => startDraftChecklistItem()}><QIcon n="plus" s={15} w={2} />Add checklist</button>
                <QMenu trigger={(t) => <button type="button" className="ic sm" title="More" aria-label="More checklist options" {...t}><QIcon n="down" s={14} w={2.2} /></button>}>
                  {(close) => <QMenuItem icon="plus" onClick={() => { close(); setNewChecklistTitle(''); }}>Create checklist section</QMenuItem>}
                </QMenu>
              </header>
              {draft.checklists.map((cl) => (
                <div key={cl.id}>
                  <h4>{cl.title}<button type="button" className="ic xs" title="Delete checklist" aria-label={`Delete checklist ${cl.title}`} onClick={() => void deleteChecklist(cl)}><QIcon n="trash" s={14} /></button></h4>
                  {cl.items.map((item) => (
                    <div key={item.id} className="gw-row">
                      <button type="button" className="gw-bx" role="checkbox" aria-checked={item.is_done} aria-label={item.content} data-on={flag(item.is_done)}
                        onClick={() => toggleDraftChecklistItem(cl.id, item.id)}><QIcon n="check" s={13} w={2.8} /></button>
                      <span className="el" data-done={flag(item.is_done)}>{item.content}</span>
                      <button type="button" className="ic sm" title="Remove" aria-label="Remove item" onClick={() => removeDraftChecklistItem(cl.id, item.id)}><QIcon n="close" s={14} w={2} /></button>
                    </div>
                  ))}
                  <div className="gw-row">
                    <QIcon n="plus" s={16} w={2} />
                    <input ref={(node) => { checklistInputRefs.current[cl.id] = node; }} type="text" aria-label={`Add item to ${cl.title}`} placeholder="Add item" value={newItemDrafts[cl.id] || ''}
                      onChange={(e) => setNewItemDrafts((prev) => ({ ...prev, [cl.id]: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); addDraftChecklistItem(cl.id, newItemDrafts[cl.id] || ''); } }} />
                  </div>
                </div>
              ))}
              {newChecklistTitle !== null && (
                <div className="gw-row">
                  <QIcon n="plus" s={16} w={2} />
                  <input type="text" autoFocus aria-label="New checklist" placeholder="Checklist name, Enter to create" value={newChecklistTitle}
                    onChange={(e) => setNewChecklistTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.currentTarget.blur(); }
                      if (e.key === 'Escape') setNewChecklistTitle(null);
                    }}
                    onBlur={() => addDraftChecklist(newChecklistTitle)} />
                </div>
              )}
            </section>

            {draft.pendingFiles.length > 0 && (
              <section className="gw-cd">
                <header><h3>Files</h3><em>{draft.pendingFiles.length}</em></header>
                {draft.pendingFiles.map((df) => (
                  <div key={df.id} className="gw-row">
                    <QIcon n="doc" s={17} />
                    <span className="gw-two"><b className="el">{df.file.name}</b><small>{formatSize(df.file.size)} · Uploads after the task is created</small></span>
                    <button type="button" className="ic sm" title="Remove" aria-label={`Remove ${df.file.name}`} onClick={() => removeDraftFile(df.id)}><QIcon n="close" s={14} w={2} /></button>
                  </div>
                ))}
              </section>
            )}
            <button type="button" className="gw-dz" title="Up to 100 MB each" data-on={flag(dragOver)} onClick={() => filePickerRef.current?.click()}
              onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(true); }}
              onDragLeave={(e) => { e.stopPropagation(); setDragOver(false); }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragOver(false);
                if (e.dataTransfer.files?.length) addDraftFiles(e.dataTransfer.files);
              }}>
              <QIcon n="upload" s={17} w={1.8} />Drop files here or click to upload
            </button>
            <input ref={filePickerRef} type="file" multiple hidden onChange={(e) => {
              if (e.target.files?.length) addDraftFiles(e.target.files);
              e.target.value = '';
            }} />
          </div>

          <footer className="gw-f">
            {problem ? <span className="gw-e" role="alert">{problem}</span> : <span><i className="gw-k">⌘</i><i className="gw-k">↵</i>to create</span>}
            <button type="button" className="pi" onClick={handleClose}>Cancel</button>
            <button type="button" className="pi k" disabled={submitting || invalidLoggedTime || invalidEstimate || invalidWorkRange} onClick={submit}>{submitting ? 'Creating…' : `Create ${kind}`}</button>
          </footer>
        </section>

        {repeatOpen && (
          <PickerLayer><RepeatPicker anchorRect={repeatAnchor} value={draft.recurrence} onClose={() => setRepeatOpen(false)}
            onChange={(recurrence) => setDraft((d) => ({ ...d, recurrence }))} /></PickerLayer>
        )}
        {labelPickerOpen && effectiveListId && (
          <PickerLayer><LabelPicker listId={effectiveListId} attachedTagIds={draftLabels.map((t) => t.id)} anchorRect={labelAnchor} onClose={() => setLabelPickerOpen(false)}
            onDraftToggle={(tag) => setDraftLabels((prev) => (prev.some((t) => t.id === tag.id) ? prev.filter((t) => t.id !== tag.id) : [...prev, tag]))} /></PickerLayer>
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[90]">
      {/* Backdrop */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: mounted ? 1 : 0,
          background: 'rgba(10,10,10,0.18)',
        }}
        onClick={handleClose}
      />

      {/* Full-screen drawer */}
      <aside
        onClick={(e) => e.stopPropagation()}
        {...panelHandlers}
        className="td-panel td-panel-luma apple td-shell absolute flex flex-col"
        data-mobile="true"
        style={{
          background: 'var(--surface)',
          transform: mounted ? 'translateX(0)' : 'translateX(calc(100% + 24px))',
          transition: 'none',
          opacity: mounted ? 1 : 0,
        }}
      >
        {panelDragActive && (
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
        {/* Top bar */}
        <div className="td-head td-head-luma td-create-head flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="td-nav-btn"
            title="Close"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M13 17l5-5-5-5M6 17l5-5-5-5" />
            </svg>
          </button>
          <span className="td-head-divider" aria-hidden />
          {pickable && workspaceId ? (
            <ListPickerCombobox
              className="td-create-crumb"
              workspaceId={workspaceId}
              selectedListId={selectedListId}
              selectedListName={effectiveListName}
              selectedSpaceColor={effectiveSpaceColor}
              initialSpaceId={selectedSpaceId}
              onChange={(newListId, newSpaceId) => {
                userPickedRef.current = true;
                setSelectedListId(newListId);
                setSelectedSpaceId(newSpaceId);
              }}
              renderTrigger={({ toggle }) => (
                <button
                  type="button"
                  onClick={toggle}
                  className="td-bcrumb td-focus"
                  title="Choose area, space, and list"
                >
                  <span className="emblem" style={{ background: effectiveSpaceColor || 'var(--sh-ink)' }}>
                    {effectiveSpaceName ? initialOf(effectiveSpaceName)[0] : '+'}
                  </span>
                  <span className="name">{effectiveSpaceName || 'Choose list'}</span>
                  {effectiveFolderName && (
                    <>
                      <svg className="sep" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
                      <span className="name">{effectiveFolderName}</span>
                    </>
                  )}
                  {effectiveListName && (
                    <>
                      <svg className="sep" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
                      <span className="name">{effectiveListName}</span>
                    </>
                  )}
                  <svg className="chev" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              )}
            />
          ) : (
            effectiveSpaceName && (
              <span className="td-bcrumb">
                <span className="emblem" style={{ background: effectiveSpaceColor || 'var(--sh-ink)' }}>
                  {initialOf(effectiveSpaceName)[0]}
                </span>
                <span className="name">{effectiveSpaceName}</span>
                {effectiveFolderName && (
                  <>
                    <svg className="sep" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
                    <span className="name">{effectiveFolderName}</span>
                  </>
                )}
                {effectiveListName && (
                  <>
                    <svg className="sep" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
                    <span className="name">{effectiveListName}</span>
                  </>
                )}
              </span>
            )
          )}
          <span className="td-create-label text-[11.5px] text-[color:var(--sh-ink-4)] font-medium tracking-[0.01em]">
            {isDesignTask ? (isVideoTask ? 'NEW VIDEO TASK' : 'NEW DESIGN TASK') : 'NEW TASK'}
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => setFocusOnCreate((v) => !v)}
            className="td-nav-btn td-focus-star"
            data-active={focusOnCreate}
            title={focusOnCreate ? 'Will be focused for today — click to remove' : 'Focus today'}
            aria-label={focusOnCreate ? 'Focused for today' : 'Focus today'}
          >
            <span style={{ fontSize: 14, lineHeight: 1 }}>{focusOnCreate ? '★' : '☆'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (initialDraft?._draftId) {
                useDraftTaskStore.getState().removeDraft(initialDraft._draftId);
                showToast('Draft deleted');
              }
              onClose();
            }}
            className="td-pill-btn"
            style={{ opacity: 0.6 }}
            title="Discard"
            disabled={submitting}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
              <path d="M10 11v6M14 11v6" />
              <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
            </svg>
          </button>
          <button
            type="button"
            className="td-pill-btn"
            data-running={draftTimerStartedAt != null ? 'true' : undefined}
            aria-label={draftTimerStartedAt == null ? 'Start timer' : 'Pause timer'}
            title={draftTimerStartedAt == null ? 'Start timer' : 'Pause timer · continues after creation'}
            disabled={submitting}
            style={{ padding: '0 8px', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
            onClick={() => {
              if (draftTimerStartedAt != null) {
                setDraft(d => ({ ...d, timer_seconds: captureTimerSeconds() }));
                setDraftTimerStartedAt(null);
              } else {
                const now = Date.now(); setTimerNow(now); setDraftTimerStartedAt(now);
              }
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              {draftTimerStartedAt != null
                ? <><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></>
                : <path d="M7 4.8c0-.8.9-1.3 1.6-.9l11 7.2c.7.4.7 1.4 0 1.8l-11 7.2c-.7.4-1.6-.1-1.6-.9z" />}
            </svg>
            {(draftTimerStartedAt != null || draftTimerSeconds > 0) && (
              <span style={{ fontSize: 11 }}>
                {Math.floor(draftTimerSeconds / 3600).toString().padStart(2, '0')}:{Math.floor(draftTimerSeconds / 60 % 60).toString().padStart(2, '0')}:{(draftTimerSeconds % 60).toString().padStart(2, '0')}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className="td-pill-btn"
            data-accent="true"
            style={canSubmit ? undefined : { opacity: 0.5 }}
            title={isDesignTask ? (isVideoTask ? 'Create video task' : 'Create design task') : 'Create task'}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M5 12l5 5 9-11" />
            </svg>
            {submitting ? 'Creating…' : isDesignTask ? (isVideoTask ? 'Create video task' : 'Create design task') : 'Create task'}
          </button>
        </div>

        {/* Scrollable body */}
        <div className="td-scroll flex-1 overflow-y-auto px-6 pt-3 pb-8">
          {/* Title row */}
          <div className="td-title-row td-create-title flex items-start gap-3" style={{ marginBottom: 14 }}>
            <span
              className="mt-[6px] td-checkbox-lg shrink-0"
              data-done="false"
              aria-hidden
            />
            <input
              autoFocus
              value={draft.title}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canSubmit) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder="Task title"
              className="td-title-hero flex-1 bg-transparent outline-none m-0 placeholder:text-[color:var(--sh-ink-4)]"
            />
          </div>

          <ReminderFields title={draft.title} reminder={currentType?.key === 'reminders'} due={draft.due_date}
            onDetect={(due) => setDraft(d => ({ ...d, task_type_id: taskTypes?.find(t => t.key === 'reminders')?.id || d.task_type_id, ...(due ? { due_date: due } : {}) }))}
            onDue={(due) => setDraft(d => ({ ...d, due_date: due }))} />

          {/* Description — boxed right under title (hidden for design tasks, Brief replaces it) */}
          {!isDesignTask && (
            <div className="td-desc-box">
              <span className="td-desc-box-label">Description</span>
              <textarea
                value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                placeholder="Click to add a description…"
                rows={2}
                className="td-about w-full resize-none bg-transparent outline-none"
              />
            </div>
          )}

          {/* Assignee */}
          <div
            className="td-assignee-bar td-focus w-full text-left"
            role="button"
            tabIndex={0}
            onClick={(e) => {
              if (needsListForAssignee) { showToast('Select a list or folder to add assignee'); return; }
              setAssigneeAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
              setAssigneePickerOpen(v => !v);
            }}
          >
            <span className="label">Assignee</span>
            <span className="value">
              {draft.assignee_ids.length > 0 ? (
                <>
                  <span className="av-stack">
                    {draft.assignee_ids.slice(0, 3).map((id) => {
                      const u = assignableMap.get(id);
                      return (
                        <span
                          key={id}
                          className="td-ava-xs"
                          style={{ background: avatarColor(id), width: 28, height: 28, fontSize: 11 }}
                        >
                          {initialOf(u?.display_name)}
                        </span>
                      );
                    })}
                    {draft.assignee_ids.length > 3 && (
                      <span className="av-more">+{draft.assignee_ids.length - 3}</span>
                    )}
                  </span>
                  <span className="name">
                    {draft.assignee_ids.length === 1
                      ? (assignableMap.get(draft.assignee_ids[0])?.display_name || '1 assignee')
                      : `${draft.assignee_ids.length} assignees`}
                  </span>
                </>
              ) : (
                <>
                  <span className="av-placeholder" aria-hidden />
                  <span className="name muted">{needsListForAssignee ? 'Select a list or folder to add assignee' : 'Unassigned'}</span>
                </>
              )}
            </span>
            {draft.assignee_ids.length > 0 ? (
              <button
                type="button"
                className="reassign"
                onClick={(e) => {
                  e.stopPropagation();
                  if (needsListForAssignee) { showToast('Select a list or folder to add assignee'); return; }
                  setAssigneeAnchorRect((e.currentTarget.parentElement as HTMLElement).getBoundingClientRect());
                  setAssigneePickerOpen(v => !v);
                }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21a8 8 0 0116 0" />
                </svg>
                Reassign
              </button>
            ) : (
              <button
                type="button"
                className="reassign"
                disabled={!currentUser?.id}
                onClick={(e) => {
                  e.stopPropagation();
                  if (needsListForAssignee) { showToast('Select a list or folder to add assignee'); return; }
                  if (!currentUser?.id) return;
                  setDraft((d) => ({ ...d, assignee_ids: [currentUser!.id!] }));
                }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21a8 8 0 0116 0" />
                </svg>
                Assign to me
              </button>
            )}
          </div>

          {/* Brief section — only for design / video tasks */}
          {isDesignTask && (
            <>
              <div className="td-section-strong">
                {isVideoTask ? (
                  <svg className="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                ) : (
                  <svg className="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                )}
                <span className="title">{isVideoTask ? 'Video Editing Brief' : 'Design Details'}</span>
              </div>
              <div className="td-design-form">
                {/* Brief — hero writing surface, the primary field */}
                <div className="td-field td-brief-field">
                  <div className="td-field-label">
                    <span className="lbl">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 4h12l4 4v12H4z" />
                        <path d="M8 8h8M8 12h6" />
                      </svg>
                      Brief<span className="req">*</span>
                    </span>
                  </div>
                  <div className="td-brief-hero">
                    <textarea
                      value={draft.description}
                      onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                      placeholder={isVideoTask
                        ? 'Describe the video — goal, story, tone, and what a great result looks like.'
                        : 'Describe what you want — goals, context, and what success looks like.'}
                      rows={4}
                      className="td-brief-input"
                    />
                  </div>
                  <span className="td-field-hint">The most important part — the clearer the brief, the better the result.</span>
                  {/* Voice notes — speak the brief instead of writing it */}
                  <VoiceNoteRecorder onAddFile={(f) => addDraftFiles([f])} />
                </div>

                {/* Custom brief fields — short scalars pair 2-up, the rest full width */}
                {designFieldGroups.map((group) =>
                  group.length === 2 ? (
                    <div className="td-field-pair" key={group[0].id}>
                      {group.map((field) => (
                        <DesignFieldRow
                          key={field.id}
                          field={field}
                          value={designCustom[field.key]}
                          otherValue={designCustom[field.key + '_other']}
                          onChange={(v) => setDesignField(field.key, v)}
                          onOtherChange={(v) => setDesignField(field.key + '_other', v)}
                        />
                      ))}
                    </div>
                  ) : (
                    <DesignFieldRow
                      key={group[0].id}
                      field={group[0]}
                      value={designCustom[group[0].key]}
                      otherValue={designCustom[group[0].key + '_other']}
                      onChange={(v) => setDesignField(group[0].key, v)}
                      onOtherChange={(v) => setDesignField(group[0].key + '_other', v)}
                    />
                  )
                )}
              </div>
            </>
          )}

          {/* Details */}
          <div className="td-settings-card">
            <div className="td-details-head">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M9 12l2 2 4-4" />
              </svg>
              <span className="label">Details</span>
            </div>
            <div
              className="td-settings-card"
              data-twocol="true"
              style={{ border: 'none', borderRadius: 0, marginBottom: 0 }}
            >
              {/* Stage + status — full first row */}
              <StageStatusRow
                defs={taskCatalog}
                value={draft.status}
                groupName={taskCatalogGroup?.name}
                icon={META_ICONS.Status}
                onChange={(key) => setDraft((d) => ({ ...d, status: key }))}
              />

              {/* Priority */}
              <div
                data-td="priority" className="td-settings-row"
                data-half="true"
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  setPriorityAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  setPriorityMenuOpen((v) => !v);
                }}
              >
                <span className="k">{META_ICONS.Priority}Priority</span>
                <span className="v">
                  {draft.priority === 'emergency' ? (
                    <span className="td-pri-chip" data-level="emg">
                      <span className="dot" />
                      EMERGENCY
                    </span>
                  ) : draft.priority !== 'none' ? (
                    <span className="td-prop-chip" style={{
                      background: 'var(--surface-alt)',
                      color: 'var(--sh-ink-2)',
                      border: '1px solid var(--sh-hair-3)',
                    }}>
                      {PRIORITY_NAME[draft.priority]}
                    </span>
                  ) : (
                    <span className="td-prop-empty">None</span>
                  )}
                </span>
              </div>

              {/* Labels — picked now, attached once the task exists. Labels live in
                  the list's workspace, so until a list is chosen the pill only hints. */}
              <div
                data-td="labels" className="td-settings-row"
                data-half="true"
                style={{ cursor: effectiveListId ? 'pointer' : 'default' }}
                title={effectiveListId ? undefined : 'Pick a list to see its labels'}
                onClick={effectiveListId ? (e) => {
                  setLabelAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  setLabelPickerOpen((v) => !v);
                } : undefined}
              >
                <span className="k">{META_ICONS.Labels}Labels</span>
                <span className="v">
                  {draftLabels.length > 0 ? (
                    draftLabels.map((t) => (
                      <span key={t.id} className="td-prop-chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <span style={{ width: 7, height: 7, borderRadius: 9999, background: t.color || '#6b7280' }} aria-hidden />
                        {t.name}
                      </span>
                    ))
                  ) : (
                    <span className="td-prop-empty">{effectiveListId ? '+ Add' : 'Pick a list'}</span>
                  )}
                </span>
              </div>

              {/* Goals — picked now, linked once the task exists. Goals are
                  workspace-level so no list is required to choose them. */}
              <div
                data-td="goals" className="td-settings-row"
                data-half="true"
                style={{ cursor: 'pointer' }}
                title={goals.length ? 'Add this task to a goal' : 'No goals yet — create one in Goals first'}
                onClick={(e) => {
                  setGoalAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  setGoalSearch('');
                  setGoalPickerOpen((v) => !v);
                }}
              >
                <span className="k">{META_ICONS.Goal}Goals</span>
                <span className="v">
                  {selectedGoals.length > 0 ? (
                    selectedGoals.slice(0, 2).map((g) => {
                      const color = goalProjects.get(g.project_id)?.color || '#7c5cff';
                      return (
                        <span key={g.id} className="td-prop-chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ width: 7, height: 7, borderRadius: 9999, background: color }} aria-hidden />
                          {g.name}
                        </span>
                      );
                    })
                  ) : (
                    <span className="td-prop-empty">+ Add</span>
                  )}
                  {selectedGoals.length > 2 && (
                    <span className="td-prop-empty">+{selectedGoals.length - 2} more</span>
                  )}
                </span>
              </div>

              {/* Work range — same paired presentation as Start → Due. */}
              <div className="td-settings-row td-dates-cell" data-half="true" data-td="work" style={{ cursor: 'default' }}>
                <span className="k">{META_ICONS.WorkDate}Work dates</span>
                <span className="v">
                  <button type="button" className="td-date-half"
                    data-empty={draft.work_date ? undefined : 'true'}
                    aria-label="Work start date"
                    title={draft.work_date ? `Work start ${formatDueRelative(draft.work_date).text}` : 'Set work start date'}
                    onClick={(e) => {
                      setWorkDateAnchor(e.currentTarget.getBoundingClientRect());
                      setWorkDateOpen(v => !v);
                    }}>
                    {draft.work_date ? formatDueRelative(draft.work_date).text : 'Start'}
                  </button>
                  <span className="td-date-arrow" aria-hidden>→</span>
                  <button type="button" className="td-date-half"
                    data-empty={draft.work_end_date ? undefined : 'true'}
                    aria-label="Work end date"
                    title={draft.work_end_date ? `Work end ${formatDueRelative(draft.work_end_date).text}` : 'Set work end date'}
                    onClick={(e) => {
                      setWorkEndDateAnchor(e.currentTarget.getBoundingClientRect());
                      setWorkEndDateOpen(v => !v);
                    }}>
                    {draft.work_end_date ? formatDueRelative(draft.work_end_date).text : 'End'}
                  </button>
                </span>
              </div>

              {/* Start date */}
              <div
                data-td="start" className="td-settings-row td-date-row"
                data-half="true"
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  setStartDateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  setStartDateOpen(v => !v);
                }}
              >
                <span className="k">{META_ICONS.StartDate}Start date</span>
                <span className="v">
                  <span className="td-date-text">
                    {draft.start_date ? (
                      formatDueRelative(draft.start_date).text
                    ) : (
                      <span className="td-prop-empty">Set date</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="td-date-today-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = nextQuickDate(draft.start_date);
                      setDraft((d) => ({ ...d, start_date: next }));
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
                </span>
              </div>

              {/* Due date */}
              <div
                data-td="due" className="td-settings-row td-date-row"
                data-half="true"
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  setDueDateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  setDueDateOpen(v => !v);
                }}
              >
                <span className="k">{META_ICONS.Due}Due date</span>
                <span className="v">
                  <span className="td-date-text">
                    {draft.due_date ? (
                      <span style={{ color: dueInfo.accent ? 'oklch(0.55 0.18 25)' : 'var(--sh-ink)' }}>
                        {dueInfo.text}
                      </span>
                    ) : (
                      <span className="td-prop-empty">Set date</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="td-date-today-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = nextQuickDate(draft.due_date);
                      setDraft((d) => ({ ...d, due_date: next }));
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
                </span>
              </div>

              {/* Repeat — non-null rule creates this task as a routine */}
              <div
                data-td="repeat" className="td-settings-row"
                data-half="true"
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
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
                  {draft.recurrence ? (
                    <span className="td-date-text">{describeTaskRecurrence(draft.recurrence)}</span>
                  ) : (
                    <span className="td-prop-empty">Does not repeat</span>
                  )}
                </span>
              </div>

              <div className="td-settings-row" data-half="true" data-td="time">
                <span className="k">{META_ICONS.Estimate}Time logged</span>
                <span className="v" style={{ flexWrap: 'wrap' }}>
                  <input aria-label="Time logged" placeholder="e.g. 1h 30m" value={draft.logged_time}
                    disabled={submitting} aria-invalid={invalidLoggedTime}
                    onChange={(e) => setDraft(d => ({ ...d, logged_time: e.target.value }))}
                    style={{ width: 110, background: 'var(--surface-alt)', color: 'inherit', border: '1px solid var(--sh-hair-3)', borderRadius: 6, padding: '5px 8px' }} />
                  {invalidLoggedTime && <span role="alert" style={{ color: 'var(--danger, #ef4444)', fontSize: 12 }}>Enter a positive duration, e.g. 30m or 1h.</span>}
                </span>
              </div>
              {invalidWorkRange && <div role="alert" style={{ gridColumn: '1 / -1', padding: 12, color: 'var(--danger, #ef4444)' }}>Work end date must be on or after work start date.</div>}

              {/* Estimate — same shorthand popover as the task detail panel */}
              <div
                data-td="estimate" className="td-settings-row"
                data-half="true"
                style={{ cursor: 'pointer' }}
                onClick={(e) => setEstimateAnchor((e.currentTarget as HTMLElement).getBoundingClientRect())}
              >
                <span className="k">{META_ICONS.Estimate}Estimate</span>
                <span className="v">
                  {draft.time_estimate ? (
                    <span>{formatDuration(draft.time_estimate)}</span>
                  ) : (
                    <span className="td-prop-empty">Not set</span>
                  )}
                </span>
              </div>

              {/* Type (hidden for design tasks — auto-set to design_task) */}
              {!isDesignTask && taskTypes && taskTypes.length > 0 && (
                <div
                  data-td="type" className="td-settings-row"
                  data-half="true"
                  style={!(effectiveSpaceName) ? { gridColumn: '1 / -1', borderRight: 'none' } : undefined}
                >
                  <span className="k">{META_ICONS.Space}Type</span>
                  <span className="v">
                    <TaskTypeDropdown
                      taskTypes={taskTypes}
                      current={currentType}
                      onChange={pickType}
                    />
                  </span>
                </div>
              )}

              {/* Work block schedule — only when type is work_block */}
              {currentType?.key === 'work_block' && (
                <div
                  data-td="block" className="td-settings-row"
                  style={{ gridColumn: '1 / -1', borderRight: 'none' }}
                >
                  <span className="k">{META_ICONS.Space}Block</span>
                  <span className="v" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <input
                      type="time"
                      value={wbStartTime}
                      onChange={(e) => setWbStartTime(e.target.value)}
                      className="rounded border px-2 py-1 text-[12.5px]"
                      style={{ borderColor: 'var(--sh-hair-3)', background: 'var(--surface)' }}
                    />
                    <span className="opacity-60 text-[12.5px]">→</span>
                    <input
                      type="time"
                      value={wbEndTime}
                      onChange={(e) => setWbEndTime(e.target.value)}
                      className="rounded border px-2 py-1 text-[12.5px]"
                      style={{ borderColor: 'var(--sh-hair-3)', background: 'var(--surface)' }}
                    />
                    <select
                      value={wbRecurrence.kind}
                      onChange={(e) => {
                        const kind = e.target.value as Recurrence['kind'];
                        setWbRecurrence((r) => ({
                          ...r,
                          kind,
                          weekdays: kind === 'weekly' ? r.weekdays ?? [1] : undefined,
                          day_of_month: kind === 'monthly' ? r.day_of_month ?? 1 : undefined,
                        }));
                      }}
                      className="rounded border px-2 py-1 text-[12.5px]"
                      style={{ borderColor: 'var(--sh-hair-3)', background: 'var(--surface)' }}
                    >
                      <option value="none">Does not repeat</option>
                      <option value="daily">Every day</option>
                      <option value="weekdays">Every weekday</option>
                      <option value="weekly">Weekly on…</option>
                      <option value="monthly">Monthly</option>
                    </select>
                    {wbRecurrence.kind === 'weekly' && (
                      <span style={{ display: 'flex', gap: 4 }}>
                        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((label, idx) => {
                          const active = wbRecurrence.weekdays?.includes(idx) ?? false;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() =>
                                setWbRecurrence((r) => {
                                  const set = new Set(r.weekdays || []);
                                  set.has(idx) ? set.delete(idx) : set.add(idx);
                                  return { ...r, weekdays: Array.from(set).sort() };
                                })
                              }
                              className="rounded text-[11px]"
                              style={{
                                width: 22,
                                height: 22,
                                border: `1px solid ${active ? 'var(--sh-accent, #8b5cf6)' : 'var(--sh-hair-3)'}`,
                                background: active ? 'color-mix(in oklch, var(--sh-accent, #8b5cf6) 18%, transparent)' : 'var(--surface)',
                              }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </span>
                    )}
                    {wbRecurrence.kind === 'monthly' && (
                      <input
                        type="number"
                        min={1}
                        max={28}
                        value={wbRecurrence.day_of_month ?? 1}
                        onChange={(e) =>
                          setWbRecurrence((r) => ({
                            ...r,
                            day_of_month: Math.max(1, Math.min(28, parseInt(e.target.value, 10) || 1)),
                          }))
                        }
                        className="w-14 rounded border px-2 py-1 text-[12.5px]"
                        style={{ borderColor: 'var(--sh-hair-3)', background: 'var(--surface)' }}
                        title="Day of the month"
                      />
                    )}
                  </span>
                </div>
              )}

              {/* Space (read-only) */}
              {effectiveSpaceName && (
                <div
                  className="td-settings-row"
                  data-half="true"
                  data-td="space"
                  style={!(taskTypes && taskTypes.length > 0) ? { gridColumn: '1 / -1', borderRight: 'none' } : undefined}
                >
                  <span className="k">{META_ICONS.Space}Space</span>
                  <span className="v">
                    <span
                      className="td-space-emblem-xs"
                      style={{ background: effectiveSpaceColor || 'var(--sh-ink)' }}
                    >
                      {initialOf(effectiveSpaceName)[0]}
                    </span>
                    <span>{effectiveSpaceName}</span>
                  </span>
                </div>
              )}

              {/* Reporter (full width) */}
              <div className="td-settings-row" data-half="true" data-td="created" style={{ gridColumn: '1 / -1', borderRight: 'none', borderBottom: 'none' }}>
                <span className="k">{META_ICONS.Reporter}Reporter</span>
                <span className="v">
                  {currentUser ? (
                    <>
                      <span className="td-ava-xs" style={{ background: avatarColor(currentUser.id || currentUser.email) }}>
                        {initialOf(currentUser.display_name || currentUser.email)}
                      </span>
                      <span>{currentUser.display_name || currentUser.email}</span>
                    </>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </span>
              </div>
            </div>
          </div>

          <div className="td-section-rule" />

          {/* Subtasks */}
          <div className="td-tray" data-sec="subtasks" data-open="true">
          <div className="td-section-strong">
              <>
                <svg className="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="7" height="16" rx="1.5" />
                  <rect x="14" y="4" width="7" height="10" rx="1.5" />
                </svg>
                <span className="title">Subtasks</span>
              </>
            {draft.subtasks.length > 0 && (
              <span className="td-section-count-strong">{draft.subtasks.length}</span>
            )}
            <AddEntrySplitButton
              label="Add subtask"
              sectionLabel="Create subtask section"
              onAdd={startDraftSubtask}
              onAddSection={() => {
                setNewSubtaskTitle(null);
                setNewSubtaskSectionTitle('');
              }}
              disabled={newSubtaskTitle !== null || newSubtaskSectionTitle !== null}
            />
          </div>
          <div className="td-tray-card">
          <div className="td-subtask-list">
            {draft.subtasks.filter((st) => !st.section_id).map((st) => (
              <div key={st.id} className="td-subtask-row" data-done="false">
                <span className="td-checkbox shrink-0" data-done="false" aria-hidden />
                <span className="title">{st.title}</span>
                <span className="td-subtask-mini">
                  <span style={{ color: 'var(--sh-ink-4)' }}>—</span>
                </span>
                <button
                  type="button"
                  onClick={() => removeDraftSubtask(st.id)}
                  className="text-[14px] leading-none w-6 h-6 rounded text-[color:var(--sh-ink-4)] hover:text-red-600"
                  title="Remove"
                  aria-label="Remove subtask"
                >
                  ×
                </button>
              </div>
            ))}
            {draft.subtaskSections.map((section) => (
              <div key={section.id} style={{ display: 'contents' }}>
                <div className="td-subtask-section">{section.title}</div>
                {draft.subtasks.filter((st) => st.section_id === section.id).map((st) => (
                  <div key={st.id} className="td-subtask-row" data-done="false">
                    <span className="td-checkbox shrink-0" data-done="false" aria-hidden />
                    <span className="title">{st.title}</span>
                    <span className="td-subtask-mini">
                      <span style={{ color: 'var(--sh-ink-4)' }}>—</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removeDraftSubtask(st.id)}
                      className="text-[14px] leading-none w-6 h-6 rounded text-[color:var(--sh-ink-4)] hover:text-red-600"
                      title="Remove"
                      aria-label="Remove subtask"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ))}
            {newSubtaskSectionTitle !== null && (
              <input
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
                  if (e.currentTarget.dataset.cancel === 'true') setNewSubtaskSectionTitle(null);
                  else addDraftSubtaskSection(newSubtaskSectionTitle);
                }}
                placeholder="Section name, Enter to create"
                className="td-section-name-input"
              />
            )}
            {newSubtaskTitle !== null ? (
              <input
                ref={subtaskInputRef}
                autoFocus
                value={newSubtaskTitle}
                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addDraftSubtask(newSubtaskTitle, true);
                  } else if (e.key === 'Escape') {
                    e.stopPropagation();
                    setNewSubtaskTitle(null);
                  }
                }}
                onBlur={() => {
                  if (justOpenedDraftSubtaskRef.current) return;
                  addDraftSubtask(newSubtaskTitle, false);
                }}
                placeholder="Subtask title, Enter to add"
                className="w-full bg-transparent px-3.5 py-2.5 text-[13.5px] outline-none"
                style={{ borderTop: '1px solid var(--sh-hair-3)' }}
              />
            ) : (
              <button
                type="button"
                className="td-subtask-add-row"
                onPointerDown={(e) => {
                  e.preventDefault();
                  startDraftSubtask(e);
                }}
                onClick={startDraftSubtask}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                <span>New subtask</span>
                <span className="kbd">↵</span>
              </button>
            )}
          </div>
          </div>
          </div>

          <div className="td-section-rule" />

          {/* Checklist */}
          <div className="td-tray" data-sec="checklist" data-open="true">
          <div className="td-eyebrow" style={{ margin: '0 0 8px' }}>
            Checklist
            {draft.checklists.length > 0 && (() => {
              const allItems = draft.checklists.flatMap((c) => c.items);
              const done = allItems.filter((i) => i.is_done).length;
              return <span className="muted">· {done}/{allItems.length}</span>;
            })()}
            {newChecklistTitle === null && (
              <AddEntrySplitButton
                label="Add checklist"
                sectionLabel="Create checklist section"
                onAdd={startDraftChecklistItem}
                onAddSection={() => setNewChecklistTitle('')}
                compact
              />
            )}
          </div>
          <div className="td-tray-card">
          {newChecklistTitle !== null && (
            <input
              autoFocus
              value={newChecklistTitle}
              onChange={(e) => setNewChecklistTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addDraftChecklist(newChecklistTitle);
                else if (e.key === 'Escape') setNewChecklistTitle(null);
              }}
              onBlur={() => addDraftChecklist(newChecklistTitle)}
              placeholder="Checklist name, Enter to create"
              className="mb-2 w-full rounded-lg border bg-transparent px-3 py-1.5 text-[13px] outline-none"
              style={{ borderColor: 'var(--sh-hair)' }}
            />
          )}
          {draft.checklists.length > 0 ? (
            <div className="flex flex-col gap-3">
              {draft.checklists.map((cl) => {
                const items = cl.items;
                const done = items.filter((i) => i.is_done).length;
                const pct = items.length ? (done / items.length) * 100 : 0;
                return (
                  <div key={cl.id}>
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-[12.5px] font-semibold text-[color:var(--sh-ink-2)] flex-1">{cl.title}</span>
                      <span className="rounded h-[3px] overflow-hidden" style={{ width: 50, background: 'var(--surface-alt)' }}>
                        <span className="block h-full transition-all" style={{ width: `${pct}%`, background: 'var(--td-accent)' }} />
                      </span>
                      <span className="td-mono text-[10.5px] font-semibold text-[color:var(--sh-ink-4)]">{done}/{items.length}</span>
                      <button
                        onClick={() => void deleteChecklist(cl)}
                        className="text-[color:var(--sh-ink-4)] hover:text-[color:var(--sh-ink)] text-sm leading-none"
                        title="Delete checklist"
                      >
                        ×
                      </button>
                    </div>
                    <ul className="flex flex-col">
                      {items.map((item) => (
                        <li key={item.id} className="group flex items-center gap-2.5 py-1">
                          <button
                            type="button"
                            onClick={() => toggleDraftChecklistItem(cl.id, item.id)}
                            className="td-checkbox shrink-0"
                            data-done={item.is_done ? 'true' : 'false'}
                            aria-label="Toggle item"
                            style={{ width: 14, height: 14 }}
                          />
                          <span className={`flex-1 text-[12.5px] ${item.is_done ? 'line-through text-[color:var(--sh-ink-4)]' : 'text-[color:var(--sh-ink-2)]'}`}>
                            {item.content}
                          </span>
                          <button
                            onClick={() => removeDraftChecklistItem(cl.id, item.id)}
                            className="text-[color:var(--sh-ink-4)] opacity-0 group-hover:opacity-100 hover:text-[color:var(--sh-ink)]"
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ul>
                    <input
                      ref={(node) => { checklistInputRefs.current[cl.id] = node; }}
                      placeholder="+ Add item"
                      value={newItemDrafts[cl.id] || ''}
                      onChange={(e) => setNewItemDrafts((prev) => ({ ...prev, [cl.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          addDraftChecklistItem(cl.id, newItemDrafts[cl.id] || '');
                        }
                      }}
                      className="mt-1 w-full bg-transparent px-0 py-0.5 text-[12px] outline-none placeholder:text-[color:var(--sh-ink-4)]"
                    />
                  </div>
                );
              })}
            </div>
          ) : !newChecklistTitle ? (
            <div className="text-[12.5px] text-[color:var(--sh-ink-4)]">No checklists.</div>
          ) : null}
          </div>
          </div>

          <div className="td-section-rule" />

          {/* Files */}
          <div className="td-tray" data-sec="files" data-open="true">
          <div className="td-eyebrow" style={{ margin: '0 0 8px' }}>
            Files
            {draft.pendingFiles.length > 0 && <span className="muted">· {draft.pendingFiles.length}</span>}
          </div>
          <div className="td-tray-card">
          <div className="td-files-wrap">
            <div className="flex flex-col gap-2">
              <div
                onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(true); }}
                onDragLeave={(e) => { e.stopPropagation(); setDragOver(false); }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragOver(false);
                  if (e.dataTransfer.files?.length) addDraftFiles(e.dataTransfer.files);
                }}
                onClick={() => filePickerRef.current?.click()}
                className="cursor-pointer flex items-center justify-center gap-2 rounded-xl border border-dashed py-5 text-[13px] transition-colors"
                style={{
                  borderColor: dragOver ? 'var(--sh-ink-3)' : 'var(--sh-hair-3)',
                  background: dragOver ? 'var(--sh-hair-1, rgba(0,0,0,0.02))' : 'transparent',
                  color: 'var(--sh-ink-2)',
                }}
              >
                <span>Drop files here or click to upload · max 100 MB</span>
                <input
                  ref={filePickerRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) addDraftFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>

              {draft.pendingFiles.map((df) => (
                <div
                  key={df.id}
                  className="td-file flex items-center gap-3 p-3 rounded-xl border"
                  style={{ borderColor: 'var(--sh-hair-3)' }}
                >
                  <div className="td-doc-icon">{fileExtension(df.file.name)}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] font-medium text-[color:var(--sh-ink)] truncate">{df.file.name}</div>
                    <div className="text-[11.5px] text-[color:var(--sh-ink-3)] mt-0.5">
                      {formatSize(df.file.size)} · Will upload after creation
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeDraftFile(df.id)}
                    className="text-[14px] leading-none w-7 h-7 rounded text-[color:var(--sh-ink-3)] hover:text-red-600 hover:bg-[color:var(--sh-hair-1)]"
                    title="Remove"
                    aria-label="Remove file"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
          </div>
          </div>
        </div>
      </aside>

      {estimateAnchor && (
        <EstimatePopover
          anchorRect={estimateAnchor}
          value={draft.time_estimate}
          onApply={(mins) => setDraft((d) => ({ ...d, time_estimate: mins }))}
          onClose={() => setEstimateAnchor(null)}
        />
      )}

      {assigneePickerOpen && effectiveListId && (
        <AssigneePicker
          listId={effectiveListId}
          currentAssigneeIds={draft.assignee_ids}
          anchorRect={assigneeAnchorRect}
          onChange={(ids) => setDraft((d) => ({ ...d, assignee_ids: ids }))}
          onClose={() => setAssigneePickerOpen(false)}
        />
      )}

      {workEndDateOpen && (
        <DatePicker
          anchorRect={workEndDateAnchor}
          mode="datetime"
          value={draft.work_end_date}
          onClose={() => setWorkEndDateOpen(false)}
          onChange={(next) => setDraft((d) => ({ ...d, work_end_date: next }))}
        />
      )}

      {workDateOpen && (
        <DatePicker
          anchorRect={workDateAnchor}
          value={draft.work_date}
          mode="datetime"
          onChange={(next) => setDraft((d) => ({ ...d, work_date: next }))}
          onClose={() => setWorkDateOpen(false)}
        />
      )}

      {startDateOpen && (
        <DatePicker
          anchorRect={startDateAnchor}
          value={draft.start_date}
          mode="datetime"
          onChange={(next) => setDraft((d) => ({ ...d, start_date: next }))}
          onClose={() => setStartDateOpen(false)}
        />
      )}

      {dueDateOpen && (
        <DatePicker
          anchorRect={dueDateAnchor}
          value={draft.due_date}
          mode="datetime"
          onChange={(next) => setDraft((d) => ({ ...d, due_date: next }))}
          onClose={() => setDueDateOpen(false)}
        />
      )}

      {repeatOpen && (
        <RepeatPicker
          anchorRect={repeatAnchor}
          value={draft.recurrence}
          onChange={(next) => setDraft((d) => ({ ...d, recurrence: next }))}
          onClose={() => setRepeatOpen(false)}
        />
      )}


      {labelPickerOpen && effectiveListId && (

        <LabelPicker

          listId={effectiveListId}

          attachedTagIds={draftLabels.map((t) => t.id)}

          anchorRect={labelAnchor}

          onClose={() => setLabelPickerOpen(false)}

          onDraftToggle={(tag) => setDraftLabels((prev) => (prev.some((t) => t.id === tag.id) ? prev.filter((t) => t.id !== tag.id) : [...prev, tag]))}

        />

      )}

      {goalPickerOpen && goalAnchor && (() => {
        const needle = goalSearch.trim().toLowerCase();
        const visible = goals
          .filter((g) => g.status !== 'achieved')
          .concat(goals.filter((g) => g.status === 'achieved'))
          .filter((g) => !needle || g.name.toLowerCase().includes(needle));
        return (
          <>
            <div className="fixed inset-0 z-[55]" onClick={() => setGoalPickerOpen(false)} />
            <div
              className="fixed z-[56] w-64 overflow-hidden rounded-xl border shadow-lg"
              style={{
                borderColor: 'var(--sh-hair)',
                background: 'var(--surface)',
                top: Math.min(goalAnchor.bottom + 4, window.innerHeight - 320),
                left: Math.min(goalAnchor.left, window.innerWidth - 272),
              }}
            >
              <div className="px-3 pt-2.5 pb-1.5">
                <input
                  autoFocus
                  value={goalSearch}
                  onChange={(e) => setGoalSearch(e.target.value)}
                  placeholder="Find a goal…"
                  className="w-full rounded-lg border bg-transparent px-2.5 py-1.5 text-[13px] outline-none"
                  style={{ borderColor: 'var(--sh-hair)' }}
                />
              </div>
              <div className="max-h-60 overflow-y-auto pb-1.5">
                {visible.map((g) => {
                  const project = goalProjects.get(g.project_id);
                  const checked = (draft.goal_ids || []).includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setDraft((d) => ({
                          ...d,
                          goal_ids: checked
                            ? (d.goal_ids || []).filter((id) => id !== g.id)
                            : [...(d.goal_ids || []), g.id],
                        }));
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-[color:var(--sh-hair-3)]"
                    >
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                        style={{
                          borderColor: checked ? 'var(--sh-accent, #8b5cf6)' : 'var(--sh-hair-3)',
                          background: checked ? 'var(--sh-accent, #8b5cf6)' : 'transparent',
                          color: '#fff',
                        }}
                        aria-hidden
                      >
                        {checked && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                            <path d="M5 12l5 5 9-11" />
                          </svg>
                        )}
                      </span>
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ background: project?.color || '#7c5cff' }}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{g.name}</span>
                        <span className="block truncate text-[11px] text-[color:var(--sh-ink-4)]">
                          {project?.name || 'Goal'}{g.status === 'achieved' ? ' · achieved' : ''}
                        </span>
                      </span>
                    </button>
                  );
                })}
                {!visible.length && (
                  <div className="px-3 py-4 text-center text-[12.5px] text-[color:var(--sh-ink-4)]">
                    {goals.length ? 'No goals match.' : 'No goals yet — create one in Goals first.'}
                  </div>
                )}
              </div>
              {(draft.goal_ids || []).length > 0 && (
                <div className="flex items-center justify-between border-t px-3 py-2" style={{ borderColor: 'var(--sh-hair)' }}>
                  <span className="text-[11.5px] text-[color:var(--sh-ink-4)]">
                    {(draft.goal_ids || []).length} selected
                  </span>
                  <button
                    type="button"
                    className="text-[11.5px] font-medium text-[color:var(--sh-ink-2)] hover:underline"
                    onClick={() => setDraft((d) => ({ ...d, goal_ids: [] }))}
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
          </>
        );
      })()}

      {priorityMenuOpen && priorityAnchor && (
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
            {PRIORITY_ORDER.filter((p) => p !== 'emergency').map((p) => (
              <button
                key={p}
                onClick={() => {
                  setDraft((d) => ({ ...d, priority: p }));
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

      {pendingEmergency && (
        <EmergencyConfirm
          taskTitle={draft.title}
          onConfirm={() => {
            setDraft((d) => ({ ...d, priority: 'emergency' }));
            setPendingEmergency(false);
          }}
          onCancel={() => setPendingEmergency(false)}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* DesignFieldRow — renders a single design_task custom field inside the panel */
/* -------------------------------------------------------------------------- */

function DesignFieldRow({
  field,
  value,
  otherValue,
  onChange,
  onOtherChange,
}: {
  field: TaskTypeField;
  value: unknown;
  otherValue: unknown;
  onChange: (v: unknown) => void;
  onOtherChange: (v: unknown) => void;
}) {
  const str = typeof value === 'string' ? value : value == null ? '' : String(value);
  const otherStr = typeof otherValue === 'string' ? otherValue : '';
  // Generic ghost text so a field never renders as a purposeless empty box.
  const ghost = field.placeholder || `Add ${field.label.toLowerCase()}…`;

  // Checkbox is an inline exception — box + label on one row, no label header.
  if (field.field_type === 'checkbox') {
    return (
      <div className="td-field td-field--check">
        <label className="td-check-row">
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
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
                  onClick={() => onChange(on ? arr.filter((v) => v !== o.value) : [...arr, o.value])}
                  className={`td-chip${on ? ' is-on' : ''}`}
                >
                  {Check}
                  {o.label}
                </button>
              );
            })}
            {field.allow_other && (
              <button
                type="button"
                aria-pressed={!!otherSelected}
                onClick={() => {
                  if (otherSelected) {
                    onChange(arr.filter((v) => v !== '__other__'));
                    onOtherChange(null);
                  } else if (!arr.includes('__other__')) {
                    onChange([...arr, '__other__']);
                  }
                }}
                className={`td-chip${otherSelected ? ' is-on' : ''}`}
              >
                {Check}
                Other
              </button>
            )}
          </div>
          {field.allow_other && otherSelected && (
            <input
              type="text"
              value={otherStr}
              placeholder="Describe what you need…"
              onChange={(e) => onOtherChange(e.target.value || null)}
              className="td-input-shell td-chip-other-input"
            />
          )}
        </div>
      );
      break;
    }
    case 'select':
      control = (
        <div className="td-select-wrap">
          <select
            value={str}
            onChange={(e) => onChange(e.target.value || null)}
            className="td-input-shell"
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
    case 'textarea':
      control = (
        <textarea
          rows={2}
          placeholder={ghost}
          value={str}
          onChange={(e) => onChange(e.target.value || null)}
          className="td-input-shell"
        />
      );
      break;
    case 'number':
      control = (
        <input
          type="number"
          inputMode="numeric"
          placeholder={ghost}
          value={str}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
          className="td-input-shell"
        />
      );
      break;
    case 'date':
      control = (
        <input
          type="date"
          value={str}
          onChange={(e) => onChange(e.target.value || null)}
          className="td-input-shell"
        />
      );
      break;
    case 'url':
      control = (
        <input
          type="url"
          placeholder={field.placeholder || 'https://'}
          value={str}
          onChange={(e) => onChange(e.target.value || null)}
          className="td-input-shell"
        />
      );
      break;
    case 'text':
    default:
      control = (
        <input
          type="text"
          placeholder={ghost}
          value={str}
          onChange={(e) => onChange(e.target.value || null)}
          className="td-input-shell"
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

/* -------------------------------------------------------------------------- */
/* VoiceNoteRecorder                                                          */
/* -------------------------------------------------------------------------- */

type VoiceNote = {
  id: string;
  blob: Blob;
  url: string;
  duration: number;
  createdAt: number;
};

function VoiceNoteRecorder({ onAddFile }: { onAddFile: (file: File) => void }) {
  const [notes, setNotes] = useState<VoiceNote[]>([]);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef(0);

  useEffect(() => {
    return () => {
      timerRef.current && clearInterval(timerRef.current);
      for (const n of notes) URL.revokeObjectURL(n.url);
    };
  }, []);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm' });
      chunksRef.current = [];

      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mr.mimeType });
        const url = URL.createObjectURL(blob);
        const dur = (Date.now() - startTimeRef.current) / 1000;
        const id = tempId();
        setNotes((prev) => [...prev, { id, blob, url, duration: dur, createdAt: Date.now() }]);
        const ext = mr.mimeType.includes('webm') ? 'webm' : 'ogg';
        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mr.mimeType });
        onAddFile(file);
      };

      mr.start(250);
      recorderRef.current = mr;
      startTimeRef.current = Date.now();
      setRecording(true);
      setElapsed(0);
      timerRef.current = setInterval(() => setElapsed((Date.now() - startTimeRef.current) / 1000), 200);
    } catch {
      showToast('Microphone access denied');
    }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
    timerRef.current && clearInterval(timerRef.current);
    timerRef.current = null;
  };

  const removeNote = (id: string) => {
    setNotes((prev) => {
      const n = prev.find((x) => x.id === id);
      if (n) URL.revokeObjectURL(n.url);
      return prev.filter((x) => x.id !== id);
    });
  };

  const fmtTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  return (
    <div className="td-field">
      <div className="td-field-label">
        <span className="lbl">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
            <path d="M19 10v2a7 7 0 01-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="23" />
            <line x1="8" y1="23" x2="16" y2="23" />
          </svg>
          Voice notes
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {notes.map((n) => (
            <VoiceNotePlayer key={n.id} note={n} onRemove={() => removeNote(n.id)} />
          ))}

          {recording ? (
            <button
              type="button"
              onClick={stopRecording}
              className="td-voice-rec-btn recording"
            >
              <span className="td-voice-pulse" />
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtTime(elapsed)}</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={startRecording}
              className="td-voice-rec-btn"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
                <path d="M19 10v2a7 7 0 01-14 0v-2" />
              </svg>
              Record voice note
            </button>
          )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* VoiceNotePlayer                                                            */
/* -------------------------------------------------------------------------- */

const SPEEDS = [0.5, 1, 1.5, 2] as const;

function VoiceNotePlayer({ note, onRemove }: { note: VoiceNote; onRemove: () => void }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const audio = new Audio(note.url);
    audioRef.current = audio;
    audio.playbackRate = speed;
    audio.addEventListener('ended', () => { setPlaying(false); setProgress(0); });
    return () => { audio.pause(); audio.src = ''; cancelAnimationFrame(rafRef.current); };
  }, [note.url]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);

  const tick = () => {
    const a = audioRef.current;
    if (a && a.duration) setProgress(a.currentTime / a.duration);
    if (playing) rafRef.current = requestAnimationFrame(tick);
  };

  const togglePlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause();
      setPlaying(false);
      cancelAnimationFrame(rafRef.current);
    } else {
      a.play();
      setPlaying(true);
      rafRef.current = requestAnimationFrame(tick);
    }
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !a.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    a.currentTime = pct * a.duration;
    setProgress(pct);
  };

  const cycleSpeed = () => {
    const idx = SPEEDS.indexOf(speed as typeof SPEEDS[number]);
    setSpeed(SPEEDS[(idx + 1) % SPEEDS.length]);
  };

  const fmtTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  const currentTime = audioRef.current?.currentTime || 0;

  return (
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

      <span className="td-voice-time">{fmtTime(playing ? currentTime : note.duration)}</span>

      <button type="button" onClick={cycleSpeed} className="td-voice-speed">
        {speed}x
      </button>

      <button type="button" onClick={onRemove} className="td-voice-del" title="Delete voice note">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
      </button>
    </div>
  );
}
