import { hasReminderIntent, parseReminderTitle } from '../../shared/src/reminders';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { emitTo } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useAuthStore } from './stores/authStore';
import {
  fetchPersonalList,
  fetchWorkspaces,
  fetchSpaces,
  fetchSpace,
  fetchAssignableUsers,
  fetchTaskTypes,
  fetchEffectiveStatusGroup,
  createTask,
  setTaskFocus,
  fetchLabelsForList,
  attachTaskLabel,
  updateTaskStatus,
  fetchGoals,
  linkTaskToGoal,
  type GoalLite,
  type GoalProjectLite,
  logTaskTime,
  type AssignableUser,
  type EffectiveStatusGroupRow,
  type ListLite,
  type TaskPriority,
  type TaskTag,
  type TaskType,
  type LabelPickerGroup,
} from './services/api';
import { DesktopAuthError, login } from './services/auth';
import { openWorkspaceSignIn, unified } from './services/workspace';
import { getRecentLists, pushRecentList, type RecentList } from './services/recents';
import { formatDuration, parseDuration } from './timeDuration';
import { PanelIcon, type PanelIconName } from './PanelIcon';
import { PanelHeader, StopButton } from './PanelHeader';
import { DateMenu, DurationMenu, OptionMenu, RangeMenu, type MenuGroup } from './PanelMenus';
import { LocationTiles, LocationTree, type PickableList, type SelectedList } from './Locations';
import { dateLabel, toYmd } from './dates';
import { attachUpload, discardUpload, startDraftUpload, sweepDraftUploads, type DraftUpload } from './services/draftUploads';
import { NOW_CHANGED, NOW_REQUEST, STOP_SESSION, SWAP_TO_ADD, swapToTimer, type NowInfo, type PanelTab } from './services/panels';

// Cached across summons of the (persistent) quickadd window so we only resolve
// the personal list / list tree once per app run.
let cachedPersonal: { id: string; name: string; spaceId: string; defaultTaskTypeId?: string | null } | null = null;

type Phase = 'idle' | 'saving' | 'done' | 'error';
type MenuKey = 'list' | 'assignee' | 'priority' | 'date' | 'rangedate' | 'labels' | 'goal' | 'logged' | 'estimate' | 'type' | 'status' | null;

// A file the user has dropped onto the panel. It uploads right away and is
// attached once the task itself is created. `previewUrl` is an object URL for images (revoked on
// removal/reset) and null for everything else.
type PendingAttachment = { id: string; file: File; previewUrl: string | null; upload: DraftUpload };
type AttachmentUpload = { pct: number; ms: number; state: 'uploading' | 'done' | 'failed' };
const STAGE_PCT = { presign: 12, read: 22, put: 92, done: 100 } as const;

function fileSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
let attachmentSeq = 0;

// A batch of files handed to the background uploader once its task exists.
// Jobs live on the persistent quickadd webview, so uploads keep running after
// the panel hides; any that fail stay here (with a Retry) until dismissed.
type BgUploadJob = {
  key: number;
  taskId: string;
  taskTitle: string;
  files: PendingAttachment[];
  active: boolean;
};

const PEOPLE_COLORS = ['#5b7bc0', '#a8648c', '#4f8a74', '#b07a45'];

const PRIORITIES: { value: TaskPriority; label: string; color: string }[] = [
  { value: 'emergency', label: 'Emergency', color: '#dc2626' },
  { value: 'urgent', label: 'Urgent', color: '#f97316' },
  { value: 'high', label: 'High', color: '#eab308' },
  { value: 'normal', label: 'Normal', color: '#3b82f6' },
  { value: 'low', label: 'Low', color: '#9ca3af' },
  { value: 'none', label: 'No priority', color: '#6b7280' },
];

function initials(name: string | null | undefined, email?: string): string {
  const src = (name && name.trim()) || (email && email.trim()) || '?';
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

// ── stage + status catalog (mirrors @squadhub/shared + web TaskStatusPicker) ─
type StatusGroup =
  | 'in_motion'
  | 'up_next'
  | 'scheduled_queued'
  | 'planning'
  | 'blocked_paused'
  | 'not_started'
  | 'done'
  | 'priority_urgency'
  | 'routines'
  | (string & {});

interface StageMeta {
  key: string;
  label: string;
  emoji: string;
  color: string;
  position: number;
}

const WORKSPACE_STAGES: StageMeta[] = [
  { key: 'in_motion', label: 'In progress', emoji: '🏃', color: '#39C66B', position: 10 },
  { key: 'up_next', label: 'Up next', emoji: '🎯', color: '#3b8ee6', position: 20 },
  { key: 'scheduled_queued', label: 'Scheduled / queued', emoji: '📅', color: '#2ea3b8', position: 30 },
  { key: 'planning', label: 'Planning', emoji: '🧭', color: '#8b6fd6', position: 40 },
  { key: 'blocked_paused', label: 'Blocked / paused', emoji: '⏸️', color: '#FFB340', position: 50 },
  { key: 'not_started', label: 'Not started', emoji: '📥', color: '#A0A0A0', position: 60 },
  { key: 'done', label: 'Closed', emoji: '✅', color: '#7c3aed', position: 70 },
];

const LEGACY_STAGES: StageMeta[] = [
  { key: 'priority_urgency', label: 'Priority & urgency', emoji: '⚡', color: '#e11d48', position: 25 },
  { key: 'routines', label: 'Routines', emoji: '🔁', color: '#7c3aed', position: 55 },
];

function stageMetaFor(key: string | null | undefined): StageMeta | null {
  if (!key) return null;
  return WORKSPACE_STAGES.find((s) => s.key === key) || LEGACY_STAGES.find((s) => s.key === key) || null;
}

const ST = (key: string) => {
  const m = stageMetaFor(key)!;
  return {
    group: key as StatusGroup,
    groupLabel: m.label,
    groupEmoji: m.emoji,
    groupPosition: m.position,
  };
};

interface CatalogStatus {
  key: string;
  label: string;
  description: string;
  group: StatusGroup;
  groupLabel: string;
  groupEmoji: string;
  groupPosition?: number | null;
  color: string;
  is_default?: boolean;
  is_placeholder?: boolean;
}

const TASK_STATUS_CATALOG: CatalogStatus[] = [
  // In progress
  { key: 'time_tracked', label: 'Time tracked', description: 'Timer is running / hours being logged against it.', ...ST('in_motion'), color: '#0d9488' },
  { key: 'front_burner', label: 'Front burner', description: 'Actively working on this task daily. Will complete asap.', ...ST('in_motion'), color: '#39C66B' },
  { key: 'back_burner', label: 'Back burner', description: 'Working on this task on regular intervals. Will complete eventually.', ...ST('in_motion'), color: '#a8a29e' },
  // Up next
  { key: 'active', label: 'Starting today', description: 'Currently being worked on.', ...ST('up_next'), color: '#3b8ee6' },
  { key: 'tomorrow', label: 'Tomorrow', description: 'Planned for the next day.', ...ST('up_next'), color: '#06b6d4' },
  // Scheduled / queued
  { key: 'this_week', label: 'This week', description: 'To be handled sometime this week.', ...ST('scheduled_queued'), color: '#22d3ee' },
  { key: 'scheduled', label: 'Scheduled', description: 'Has a specific date/time set.', ...ST('scheduled_queued'), color: '#60a5fa' },
  { key: 'follow_ups', label: 'Follow ups', description: 'Awaiting a reply; check back periodically.', ...ST('scheduled_queued'), color: '#4b5563' },
  // Planning
  { key: 'planning', label: 'Plan', description: 'Being scoped and planned.', ...ST('planning'), color: '#8b6fd6' },
  { key: 'need_discussion', label: 'Need discussion', description: 'Needs a conversation before work can start.', ...ST('planning'), color: '#a78bfa' },
  // Blocked / paused
  { key: 'on_hold', label: 'On hold', description: 'Intentionally paused for now.', ...ST('blocked_paused'), color: '#78716c' },
  { key: 'waiting_on_dependency', label: 'Waiting on dependency', description: 'Blocked until something/someone else moves.', ...ST('blocked_paused'), color: '#6b7280' },
  { key: 'help', label: 'Help', description: 'Stuck; needs input or assistance from someone.', ...ST('blocked_paused'), color: '#a16207' },
  { key: 'blocked', label: 'Blocked', description: 'Halted by build failure, environment issue, or critical bug.', ...ST('blocked_paused'), color: '#ef4444' },
  { key: 'unblocked', label: 'Unblocked', description: 'Was blocked, now free to resume.', ...ST('blocked_paused'), color: '#84cc16', is_placeholder: true },
  // Not started
  { key: 'open', label: 'Open', description: 'Newly created task, not yet triaged or planned.', ...ST('not_started'), color: '#9ca3af', is_default: true },
  // Closed
  { key: 'for_review', label: 'For review', description: 'Waiting for review before closing.', ...ST('done'), color: '#8b5cf6' },
  { key: 'closed', label: 'Closed', description: 'Completed and archived.', ...ST('done'), color: '#10b981' },
  { key: 'cancelled', label: 'Cancelled', description: 'No longer needed; closed without completing.', ...ST('done'), color: '#6b7280' },
];

const TASK_STATUS_BY_KEY: Record<string, CatalogStatus> = TASK_STATUS_CATALOG.reduce(
  (m, d) => { m[d.key] = d; return m; },
  {} as Record<string, CatalogStatus>,
);

// Legacy / retired status strings map to their current catalog equivalents.
const LEGACY_STATUS_TO_KEY: Record<string, string> = {
  todo: 'open',
  done: 'closed',
  closed: 'closed',
  focus_now: 'open',
  emergency: 'open',
  urgent: 'open',
  over_due: 'open',
  high_priority: 'open',
  priority: 'open',
  empty: 'open',
  in_progress: 'front_burner',
  active_daily: 'front_burner',
  up_next: 'tomorrow',
  today: 'active',
  reminder: 'scheduled',
  routines: 'back_burner',
  imp_routines: 'back_burner',
};

function toStatusSlug(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, '')
    .trim()
    .replace(/\s+/g, '_');
}

function rowToCatalogStatus(r: EffectiveStatusGroupRow): CatalogStatus {
  const effectiveKey = r.key || toStatusSlug(r.name);
  let effectiveGroup = (r.section || '') as StatusGroup;
  if (!effectiveGroup) {
    if (r.category === 'todo') effectiveGroup = 'not_started';
    else if (r.category === 'closed' || r.category === 'done') effectiveGroup = 'done';
    else effectiveGroup = 'in_motion';
  }
  const meta = stageMetaFor(effectiveGroup);
  return {
    key: effectiveKey,
    label: r.name,
    description: r.description || '',
    group: effectiveGroup,
    groupLabel: r.section_label || meta?.label || effectiveGroup,
    groupEmoji: r.section_emoji || meta?.emoji || '📋',
    groupPosition: r.section_position ?? meta?.position ?? null,
    color: r.color,
    is_default: r.is_default,
    is_placeholder: !!r.is_placeholder,
  };
}

function rowsToCatalogStatuses(rows: EffectiveStatusGroupRow[]): CatalogStatus[] {
  const seenKeys = new Set<string>();
  const seenLabels = new Set<string>();
  const defs: CatalogStatus[] = [];
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    const def = rowToCatalogStatus(row);
    if (!def.key) continue;
    const k = def.key.toLowerCase().trim();
    const l = (def.label || '').toLowerCase().trim();
    if ((k && seenKeys.has(k)) || (l && seenLabels.has(l))) continue;
    if (k) seenKeys.add(k);
    if (l) seenLabels.add(l);
    defs.push(def);
  }
  return defs.length > 0 ? defs : TASK_STATUS_CATALOG;
}

/** Catalog statuses under their workflow stage, in stage order. */
function groupCatalogStatuses(catalog: CatalogStatus[]): { label: string; position: number; items: CatalogStatus[] }[] {
  const map = new Map<string, { label: string; position: number; items: CatalogStatus[] }>();
  for (const d of catalog) {
    const key = d.group || 'not_started';
    const hit = map.get(key);
    if (hit) {
      hit.items.push(d);
      continue;
    }
    const meta = stageMetaFor(key);
    map.set(key, {
      label: d.groupLabel || meta?.label || key,
      position: d.groupPosition ?? meta?.position ?? 1000 + map.size,
      items: [d],
    });
  }
  return [...map.values()].sort((a, b) => a.position - b.position);
}

// ── task-type grouping (mirrors web TaskTypeDropdown order) ─────────────────
const TYPE_GROUP_ORDER = [
  'Task Types',
  'Software Development',
  'Location-Based',
  'Meetings & Collaboration',
  'Learning & Exploration',
  'Follow-ups & Monitoring',
  'Media Creation',
  'Action-Oriented Activities',
  'Goals & Milestones',
  'Personal',
  'Planning & Review',
];

function taskTypeGroup(t: TaskType): string {
  return t.group_name || 'Other';
}

function groupTaskTypes(types: TaskType[]): { group: string; items: TaskType[] }[] {
  const names = [...new Set([...TYPE_GROUP_ORDER, ...types.map(taskTypeGroup)])];
  return names
    .map((group) => ({ group, items: types.filter((t) => taskTypeGroup(t) === group) }))
    .filter((g) => g.items.length > 0);
}

// ── pickable-list tree (cached briefly so new lists show up) ──────────────────
let pickCache: PickableList[] | null = null;
let pickCacheAt = 0;
const PICK_CACHE_TTL_MS = 30_000;

const ACCESS_RANK = { viewer: 0, commenter: 1, member: 2, manager: 3 } as const;
function canPick(l: ListLite): boolean {
  if (l.is_locked) return false;
  if (!l.my_access_level) return true; // inherits from space; server enforces on POST
  return ACCESS_RANK[l.my_access_level] >= ACCESS_RANK.member;
}

async function fetchPickableLists(): Promise<PickableList[]> {
  const workspaces = await fetchWorkspaces();
  const wid = workspaces[0]?.id;
  if (!wid) return [];
  const spaces = await fetchSpaces(wid);
  const details = await Promise.all(spaces.map((s) => fetchSpace(s.id).catch(() => null)));
  const out: PickableList[] = [];
  for (const full of details) {
    if (!full) continue;
    const add = (l: ListLite, folderName: string | null, folderDefaultType?: string | null) => {
      if (canPick(l)) {
        const effectiveType = l.default_task_type_id || folderDefaultType || full.default_task_type_id || null;
        out.push({
          id: l.id,
          name: l.name,
          spaceName: full.name,
          spaceColor: full.color || null,
          folderName,
          spaceId: full.id,
          defaultTaskTypeId: effectiveType,
        });
      }
    };
    for (const l of full.lists || []) add(l, null, null);
    for (const f of full.folders || []) {
      for (const l of f.lists || []) add(l, f.name, f.default_task_type_id);
    }
  }
  return out;
}

async function loadPickableLists(): Promise<PickableList[]> {
  if (pickCache && Date.now() - pickCacheAt < PICK_CACHE_TTL_MS) return pickCache;
  pickCache = await fetchPickableLists();
  pickCacheAt = Date.now();
  return pickCache;
}

export default function QuickAdd() {
  const inputRef = useRef<HTMLInputElement>(null);
  const defaultListRef = useRef<SelectedList | null>(cachedPersonal);
  const win = getCurrentWindow();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('none');
  const [workDate, setWorkDate] = useState<string | null>(null);
  const [startDate, setStartDate] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [selectedList, setSelectedList] = useState<SelectedList | null>(cachedPersonal);
  const [recents, setRecents] = useState<RecentList[]>([]);
  const [assignable, setAssignable] = useState<AssignableUser[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  // Per-attachment upload state for the inline upload row (keyed by attachment id).
  const [uploadState, setUploadState] = useState<Record<string, AttachmentUpload>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  // Auth is shared with the menu-bar window via auth.json — when empty we show
  // an inline sign-in form instead of just an error string.
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authHydrated = useAuthStore((s) => s.hydrated);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');
  // Labels for the selected list's workspace (draft mode: attached after create).
  const [labelGroups, setLabelGroups] = useState<LabelPickerGroup[]>([]);
  const [selectedLabels, setSelectedLabels] = useState<TaskTag[]>([]);
  // Goals — picked before the task exists, linked after create (web parity).
  const [goalProjects, setGoalProjects] = useState<GoalProjectLite[]>([]);
  const [goals, setGoals] = useState<GoalLite[] | null>(null);
  const [selectedGoalIds, setSelectedGoalIds] = useState<string[]>([]);
  const [pickableLists, setPickableLists] = useState<PickableList[]>(pickCache || []);
  const [listsError, setListsError] = useState('');
  const [taskTypes, setTaskTypes] = useState<TaskType[] | null>(null);
  const [taskTypeId, setTaskTypeId] = useState<string | null>(null);
  const [catalogStatuses, setCatalogStatuses] = useState<CatalogStatus[]>(TASK_STATUS_CATALOG);
  const [status, setStatus] = useState('open');
  // Mark the task being created as completed on add.
  const [completeOnCreate, setCompleteOnCreate] = useState(false);
  const [startTimerOnCreate, setStartTimerOnCreate] = useState(false);
  const [loggedInput, setLoggedInput] = useState('');
  const [estimateInput, setEstimateInput] = useState('');
  // Header tabs drawn by this window; Timer belongs to the notch window.
  const [tab, setTab] = useState<'add' | 'tray'>('add');
  // The running work/break session, published by the notch window.
  const [nowInfo, setNowInfo] = useState<NowInfo | null>(null);

  // Once the task is created we keep its id so a retry (e.g. after an attachment
  // upload fails) re-uses it instead of creating a duplicate task.
  const createdTaskRef = useRef<{ id: string } | null>(null);
  const taskPromiseRef = useRef<Promise<{ id: string }> | null>(null);
  const submittingRef = useRef(false);
  // Bumped by reset() so an upload that finishes after the panel was reopened
  // for a new task doesn't close or error the fresh form.
  const formGenRef = useRef(0);
  const loggedTimeAppliedRef = useRef(false);
  // dragenter/dragleave fire per-child; count depth so we only clear the drop
  // highlight when the cursor truly leaves the panel.
  const dragDepthRef = useRef(0);
  // True while a drag is hovering the panel — used to suppress the dismiss-on-
  // blur behaviour, since dragging a file in from another app blurs us first.
  const draggingRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  // Whether the panel is on screen, so work that finishes after it was
  // dismissed doesn't pop anything open.
  const visibleRef = useRef(false);
  // Set by the notch window just before it summons us through a tab.
  const swapTabRef = useRef<'add' | 'tray' | null>(null);
  // Left through the Timer tab: coming back by tab keeps the draft.
  const keepDraftRef = useRef(false);
  const lastSummonRef = useRef(0);
  // The system file dialog takes focus without the user leaving the panel.
  const pickingFileRef = useRef(false);
  // Attachment uploads continue behind the scenes after the panel closes;
  // these keep their status visible/retryable whenever the panel resurfaces.
  const bgJobsRef = useRef<BgUploadJob[]>([]);
  const bgSeqRef = useRef(0);
  // Files of the task still being written. Submitting takes them; closing the
  // panel any other way deletes them.
  const draftFilesRef = useRef<PendingAttachment[]>([]);
  const [bgJobs, setBgJobs] = useState<BgUploadJob[]>([]);

  const cancelPendingHide = () => {
    if (hideTimerRef.current != null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (exitTimerRef.current != null) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    cardRef.current?.classList.remove('sh-out');
  };

  // The quick-add card — the entrance/exit animation plays on this element.
  const cardRef = useRef<HTMLDivElement | null>(null);
  const QA_ANIM_OUT_MS = 340;
  /** Restart the drop-in animation (runs after React paints the current card). */
  const playEnter = () => {
    requestAnimationFrame(() => {
      const el = cardRef.current;
      if (!el) return;
      el.classList.remove('sh-out', 'sh-in');
      void el.offsetWidth; // reflow so the animation restarts on each summon
      el.classList.add('sh-in');
    });
  };
  const discardDraftFiles = () => {
    for (const a of draftFilesRef.current) discardUpload(a.upload);
    draftFilesRef.current = [];
  };
  /** Play the exit animation, then hide the window once it finishes. */
  const hideAnimated = () => {
    cancelPendingHide();
    // Reopening starts a fresh task, so closing is what discards this one.
    discardDraftFiles();
    visibleRef.current = false;
    const el = cardRef.current;
    if (!el) {
      void win.hide();
      return;
    }
    el.classList.remove('sh-in');
    void el.offsetWidth;
    el.classList.add('sh-out');
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      void win.hide();
    }, QA_ANIM_OUT_MS);
  };
  /** Hand over to the timer panel, which draws itself in this same spot. */
  const openTimer = () => {
    if (!visibleRef.current) return;
    cancelPendingHide();
    visibleRef.current = false;
    keepDraftRef.current = true;
    // Stay up until the timer panel has been ordered in front.
    void swapToTimer()
      .catch(() => {})
      .finally(() => {
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null;
          void win.hide();
        }, 140);
      });
  };

  const clearAttachments = () => {
    setAttachments((cur) => {
      for (const a of cur) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      return [];
    });
  };

  const resolveEffectiveTaskType = async (
    list: SelectedList | null,
    types: TaskType[] | null,
    knownPickable?: PickableList[],
  ): Promise<string | null> => {
    if (!types || types.length === 0) return null;
    if (!list) {
      return types.find((t) => t.is_default)?.id || types[0]?.id || null;
    }
    let targetTypeId: string | null | undefined = list.defaultTaskTypeId;
    if (targetTypeId === undefined) {
      const lists =
        knownPickable && knownPickable.length > 0
          ? knownPickable
          : pickCache || (await loadPickableLists().catch(() => []));
      if (lists.length > 0) {
        setPickableLists(lists);
      }
      const found = lists.find((l) => l.id === list.id);
      targetTypeId = found?.defaultTaskTypeId;
    }
    if (!targetTypeId) {
      const sid = list.spaceId || (cachedPersonal && list.id === cachedPersonal.id ? cachedPersonal.spaceId : null);
      if (sid) {
        const sp = await fetchSpace(sid).catch(() => null);
        targetTypeId = sp?.default_task_type_id || null;
      }
    }
    const valid = targetTypeId && types.some((t) => t.id === targetTypeId) ? targetTypeId : null;
    return valid || types.find((t) => t.is_default)?.id || types[0]?.id || null;
  };

  const reset = () => {
    setTitle('');
    setDescription('');
    setPriority('none');
    setWorkDate(null);
    setStartDate(null);
    setDueDate(null);
    setFocused(false);
    setOpenMenu(null);
    setPhase('idle');
    setError('');
    discardDraftFiles();
    clearAttachments();
    setUploadState({});
    formGenRef.current += 1;
    createdTaskRef.current = null;
    taskPromiseRef.current = null;
    submittingRef.current = false;
    dragDepthRef.current = 0;
    draggingRef.current = false;
    setDragOver(false);
    setSelectedLabels([]);
    setSelectedGoalIds([]);
    setCompleteOnCreate(false);
    setStartTimerOnCreate(false);
    setLoggedInput('');
    setEstimateInput('');
    setTab('add');
    loggedTimeAppliedRef.current = false;
    setLoginError('');
    // Assignee starts empty — the circle next to the pill self-assigns.
    setAssigneeIds([]);
    setStatus(catalogStatuses.find((c) => c.is_default)?.key || 'open');
    const target = defaultListRef.current || selectedList;
    if (defaultListRef.current) setSelectedList(defaultListRef.current);
    if (taskTypes && taskTypes.length > 0) {
      void resolveEffectiveTaskType(target, taskTypes, pickableLists).then((tid) => {
        if (tid) setTaskTypeId(tid);
      });
    } else {
      setTaskTypeId(null);
    }
    void getRecentLists().then(setRecents);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const refreshLists = () =>
    loadPickableLists()
      .then((lists) => { setPickableLists(lists); setListsError(''); })
      .catch((e) => setListsError(e instanceof Error ? e.message : 'Failed to load lists'));

  /** The panel was put on screen: by the hotkey, the menu bar, or a tab swap. */
  const summon = () => {
    cancelPendingHide();
    visibleRef.current = true;
    // One summon arrives as both `quickadd:show` and a focus change; a second
    // pass would wipe a kept draft.
    if (Date.now() - lastSummonRef.current < 400) return;
    lastSummonRef.current = Date.now();
    const swapTab = swapTabRef.current;
    swapTabRef.current = null;
    useAuthStore.getState().hydrate();
    void resolvePersonal();
    void refreshLists();
    void emitTo('notch', NOW_REQUEST).catch(() => {});
    if (!swapTab || !keepDraftRef.current || createdTaskRef.current) reset();
    keepDraftRef.current = false;
    if (swapTab) {
      cardRef.current?.classList.remove('sh-in');
      setTab(swapTab);
      setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      playEnter();
    }
  };

  const resolvePersonal = async () => {
    try {
      if (!cachedPersonal) {
        const p = await fetchPersonalList();
        cachedPersonal = {
          id: p.list.id,
          name: 'My Tasks',
          spaceId: p.space.id,
          defaultTaskTypeId: (p.list as any).default_task_type_id || (p.space as any).default_task_type_id || null,
        };
      }
      defaultListRef.current = cachedPersonal;
      setSelectedList((prev) => prev ?? cachedPersonal);
    } catch {
      /* surfaced on submit if it matters */
    }
  };

  const summonRef = useRef(summon);
  summonRef.current = summon;
  useEffect(() => {
    // The quickadd webview is its own JS context — hydrate auth from the shared
    // store file (auth.json) so we have the latest tokens / userId.
    useAuthStore.getState().hydrate();
    void resolvePersonal();
    void refreshLists();
    reset();

    // Rust emits this on EVERY summon (hotkey or tray). It's the authoritative
    // "start a fresh task" signal — tauri://focus alone is unreliable for a
    // non-activating NSPanel, which would leave the previously-added task in the
    // fields when the panel is reopened.
    // The latest closures: this effect only runs once.
    const unlistenShow = win.listen('quickadd:show', () => {
      pickingFileRef.current = false;
      summonRef.current();
    });
    const unlistenSwap = win.listen<{ tab: 'add' | 'tray' }>(SWAP_TO_ADD, ({ payload }) => {
      swapTabRef.current = payload.tab;
      lastSummonRef.current = 0;
    });
    const unlistenNow = win.listen<NowInfo | null>(NOW_CHANGED, ({ payload }) => setNowInfo(payload));
    void emitTo('notch', NOW_REQUEST).catch(() => {});

    const unlisten = win.onFocusChanged(({ payload: isFocused }) => {
      if (pickingFileRef.current) {
        if (isFocused) pickingFileRef.current = false;
        return;
      }
      if (isFocused) {
        if (visibleRef.current) cancelPendingHide();
        else summonRef.current();
      } else if (visibleRef.current) {
        // Spotlight behaviour: dismiss when focus is lost — but defer briefly.
        // Starting a file-drag from another app (Finder, a browser) blurs this
        // panel a moment before the drag actually enters it; the grace window
        // lets that drag arrive (which sets draggingRef) so we don't vanish
        // mid-drag.
        cancelPendingHide();
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          if (!draggingRef.current) hideAnimated();
        }, 200);
      }
    });

    return () => {
      cancelPendingHide();
      void unlisten.then((fn) => fn());
      void unlistenShow.then((fn) => fn());
      void unlistenSwap.then((fn) => fn());
      void unlistenNow.then((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load assignable users + labels whenever the target list changes.
  useEffect(() => {
    const lid = selectedList?.id;
    if (!lid) {
      setAssignable([]);
      setLabelGroups([]);
      setSelectedLabels([]);
      return;
    }
    let alive = true;
    fetchAssignableUsers(lid)
      .then((users) => {
        if (!alive) return;
        setAssignable(users);
        // Assignee stays empty by default; the self-assign circle adds the user.
      })
      .catch(() => {
        if (alive) {
          setAssignable([]);
          setAssigneeIds([]);
        }
      });
    // Labels are workspace-scoped; reset selection when the list changes
    // (mirrors the web TaskCreatePanel draftLabels reset).
    setSelectedLabels([]);
    fetchLabelsForList(lid)
      .then((d) => {
        if (alive) setLabelGroups(d.groups || []);
      })
      .catch(() => {
        if (alive) setLabelGroups([]);
      });
    return () => {
      alive = false;
    };
  }, [selectedList?.id]);

  // Load task types once the shared session is available. In unified mode the
  // workspace webview publishes the session after this window mounts, so a
  // boot-time request would run unauthenticated and leave the Type pill empty
  // for the rest of the app run.
  useEffect(() => {
    if (!authHydrated || !isAuthenticated) return;
    let alive = true;
    fetchTaskTypes()
      .then((types) => {
        if (alive) setTaskTypes(types);
      })
      .catch(() => {
        if (alive) setTaskTypes([]);
      });
    return () => {
      alive = false;
    };
  }, [authHydrated, isAuthenticated]);

  // Files whose draft was cut short, e.g. by quitting the app.
  const userId = useAuthStore((s) => s.userId);
  useEffect(() => {
    if (authHydrated && isAuthenticated) sweepDraftUploads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authHydrated, isAuthenticated, userId]);

  // Auto-fill task type when a location is selected (or when task types / pickable lists load).
  // Priority: list default -> folder default -> space default -> global default task type.
  useEffect(() => {
    if (!taskTypes || taskTypes.length === 0) return;
    let alive = true;
    void resolveEffectiveTaskType(selectedList, taskTypes, pickableLists).then((tid) => {
      if (alive && tid) setTaskTypeId(tid);
    });
    return () => {
      alive = false;
    };
  }, [selectedList?.id, taskTypes, pickableLists]);

  // Resolve the selected list's effective status group.
  useEffect(() => {
    const list = selectedList;
    if (!list) {
      setCatalogStatuses(TASK_STATUS_CATALOG);
      return;
    }
    let alive = true;
    (async () => {
      try {
        let spaceId = list.spaceId;
        if (!spaceId) {
          if (cachedPersonal && list.id === cachedPersonal.id) {
            spaceId = cachedPersonal.spaceId;
          } else {
            const lists = await loadPickableLists();
            spaceId = lists.find((l) => l.id === list.id)?.spaceId;
          }
        }
        if (!alive) return;
        const effective = await fetchEffectiveStatusGroup({ spaceId: spaceId || null, listId: list.id });
        if (alive) setCatalogStatuses(effective?.statuses?.length ? rowsToCatalogStatuses(effective.statuses) : TASK_STATUS_CATALOG);
      } catch {
        if (alive) setCatalogStatuses(TASK_STATUS_CATALOG);
      }
    })();
    return () => {
      alive = false;
    };
  }, [selectedList]);

  // All tasks follow the workspace stage workflow from Notion (web parity).
  useEffect(() => {
    const pickable = (k: string | undefined) => !!k && catalogStatuses.some((c) => c.key === k);
    if (!pickable(status)) {
      const mapped = LEGACY_STATUS_TO_KEY[status];
      const defaultKey = catalogStatuses.find((c) => c.is_default)?.key || 'open';
      const next = pickable(mapped) ? mapped : defaultKey;
      if (next !== status) setStatus(next);
    }
  }, [catalogStatuses, status]);

  // The description reads as one line and grows with what's typed.
  const descRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = descRef.current;
    if (!el) return;
    el.style.height = '';
    if (el.scrollHeight > el.offsetHeight) el.style.height = `${el.scrollHeight}px`;
  }, [description, tab]);

  const handleQuickSignIn = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!loginEmail.trim() || !loginPassword || loginLoading) return;
    setLoginLoading(true);
    setLoginError('');
    try {
      const res = await login(loginEmail.trim(), loginPassword);
      if (res.success && res.data) {
        await useAuthStore.getState().setAuth({
          accessToken: res.data.access_token,
          refreshToken: res.data.refresh_token,
          userEmail: res.data.user.email,
          displayName: res.data.user.display_name,
          userId: res.data.user.id,
          userType: res.data.user.user_type ?? null,
        });
        setLoginPassword('');
        void resolvePersonal();
        reset();
      } else {
        setLoginError(res.error || 'Login failed');
      }
    } catch (error) {
      setLoginError(error instanceof DesktopAuthError ? error.message : 'Could not sign in.');
    } finally {
      setLoginLoading(false);
    }
  };

  const toggleLabel = (tag: TaskTag) =>
    setSelectedLabels((cur) =>
      cur.some((t) => t.id === tag.id) ? cur.filter((t) => t.id !== tag.id) : [...cur, tag],
    );

  const toggleGoal = (id: string) =>
    setSelectedGoalIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  useEffect(() => {
    if (!hasReminderIntent(title)) return;
    const reminderType = taskTypes?.find(t => t.key === 'reminders');
    if (reminderType) setTaskTypeId(reminderType.id);
    const parsed = parseReminderTitle(title);
    if (parsed.dueDate) setDueDate(parsed.dueDate);
  }, [title, taskTypes]);

  const submit = async () => {
    const trimmed = title.trim();
    if (!trimmed || phase === 'saving' || submittingRef.current) return;
    if ((hasReminderIntent(title) || taskTypes?.find(t => t.id === taskTypeId)?.key === 'reminders') && (!dueDate || !dueDate.includes('T') || Date.parse(dueDate) <= Date.now())) {
      setPhase('error'); setError('Choose a future reminder date and time.'); setOpenMenu(null);
      document.getElementById('qa-reminder-time')?.focus();
      return;
    }
    submittingRef.current = true;

    if (!useAuthStore.getState().accessToken) {
      submittingRef.current = false;
      setPhase('error');
      setError('Sign in below to add tasks.');
      return;
    }

    const loggedMinutes = loggedInput.trim() ? parseDuration(loggedInput) : null;
    const estimateMinutes = estimateInput.trim() ? parseDuration(estimateInput) : null;
    if ((loggedInput.trim() && (!loggedMinutes || loggedMinutes < 0))
      || (estimateInput.trim() && (!estimateMinutes || estimateMinutes < 0))) {
      submittingRef.current = false;
      setPhase('error');
      setError('Enter a positive duration, such as 1h 20m or 1 hour 20 minutes.');
      return;
    }

    let list = selectedList;
    if (!list) {
      try {
        if (!cachedPersonal) {
          const p = await fetchPersonalList();
          cachedPersonal = { id: p.list.id, name: 'My Tasks', spaceId: p.space.id };
        }
        list = cachedPersonal;
      } catch {
        submittingRef.current = false;
        setPhase('error');
        setError('Could not resolve your list. Try again.');
        return;
      }
    }

    setPhase('saving');
    setError('');
    setOpenMenu(null);
    // From here the files belong to this submission, even if the panel closes.
    const files = draftFilesRef.current;
    draftFilesRef.current = [];
    let handedOver = false;
    const gen = formGenRef.current;
    // A task added with its timer on lands on the Timer; otherwise just close.
    const finish = (delay: number) => window.setTimeout(() => {
      if (gen !== formGenRef.current || !visibleRef.current) return;
      if (startTimerOnCreate) openTimer();
      else hideAnimated();
    }, delay);
    try {
      // Re-use the already-created task on a retry (e.g. an attachment upload
      // failed last time) so we never create a duplicate.
      let task = createdTaskRef.current;
      if (!task) {
        if (!taskPromiseRef.current) {
          taskPromiseRef.current = createTask({
            list_id: list.id,
            title: trimmed,
            description: description.trim() || undefined,
            status: status || undefined,
            priority: priority === 'none' ? undefined : priority,
            work_date: workDate || undefined,
            start_date: startDate || undefined,
            due_date: dueDate || undefined,
            task_type_id: taskTypeId || undefined,
            assignee_ids: assigneeIds.length ? assigneeIds : undefined,
            time_estimate: estimateMinutes ?? undefined,
            start_timer: startTimerOnCreate,
          });
        }
        task = await taskPromiseRef.current;
        if (gen === formGenRef.current) createdTaskRef.current = task;
        if (focused) {
          try {
            await setTaskFocus(task.id, true);
          } catch {
            /* focus is a nice-to-have; don't fail the whole add */
          }
        }
        // Labels picked before the task exists are attached now (web parity).
        for (const tag of selectedLabels) {
          try {
            await attachTaskLabel(task.id, tag.id);
          } catch {
            /* label attach is best-effort; task already exists */
          }
        }
        // Goals picked before the task exists are linked now (web parity).
        for (const goalId of selectedGoalIds) {
          try {
            await linkTaskToGoal(goalId, task.id);
          } catch {
            /* goal link is best-effort; task already exists */
          }
        }
        if (completeOnCreate) {
          try {
            await updateTaskStatus(task.id, 'done');
          } catch {
            /* leave the created task open if complete fails */
          }
        }
        if (!cachedPersonal || list.id !== cachedPersonal.id) {
          void pushRecentList({ id: list.id, name: list.name });
        }
      }

      // Attach the files, most of them already uploaded. The job lives on the
      // persistent webview, so dismissing keeps it going; failures stay in the
      // Tray with a Retry.
      let attaching: Promise<number> | null = null;
      if (files.length) {
        const job: BgUploadJob = { key: ++bgSeqRef.current, taskId: task.id, taskTitle: trimmed, files, active: false };
        bgJobsRef.current.push(job);
        attaching = runBgUploads(job);
        handedOver = true;
      }

      // A successful time entry is never sent twice if a later step fails and
      // the user retries the same already-created task.
      if (loggedMinutes && !loggedTimeAppliedRef.current) {
        const seconds = loggedMinutes * 60;
        await logTaskTime(task.id, seconds, new Date(Date.now() - seconds * 1000).toISOString());
        loggedTimeAppliedRef.current = true;
      }

      if (attaching) {
        const failedCount = await attaching;
        if (gen !== formGenRef.current) return;
        if (failedCount) {
          // The failed files now belong to the Tray job (Retry there); drop them
          // from the row without revoking their previews.
          setAttachments([]);
          setUploadState({});
          setPhase('error');
          setError(`${failedCount} ${failedCount === 1 ? 'file' : 'files'} failed to upload — retry from the Tray.`);
          return;
        }
        setPhase('done');
        finish(1100);
        return;
      }

      if (gen !== formGenRef.current) return;
      setPhase('done');
      finish(550);
    } catch (e) {
      if (!handedOver) {
        // Not added: keep the files with the form for another try, unless it
        // has closed or moved on.
        if (gen === formGenRef.current && visibleRef.current) draftFilesRef.current = [...files, ...draftFilesRef.current];
        else for (const a of files) discardUpload(a.upload);
      }
      if (gen !== formGenRef.current) {
        // The panel has moved on to a new task; say which one failed.
        setPhase('error');
        setError(`“${trimmed}” wasn't added: ${e instanceof Error ? e.message : 'something went wrong'}`);
        return;
      }
      submittingRef.current = false;
      if (!createdTaskRef.current) taskPromiseRef.current = null;
      // A stale cached id (e.g. list deleted) — clear so the next try re-resolves.
      if (!selectedList) cachedPersonal = null;
      pickCache = null;
      pickCacheAt = 0;
      setPhase('error');
      setError(e instanceof Error ? e.message : 'Could not add task');
    }
  };

  const onContainerKeyDown = (e: React.KeyboardEvent) => {
    // Esc is handled by a window-level listener (see below) so it works even
    // when focus isn't inside a field; here we only handle ⌘/Ctrl+Enter submit.
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      void submit();
    }
  };

  // Window-level Esc: close the open picker, else dismiss the panel. Bound to
  // the window (not the card div) so it fires whenever the panel is key, even
  // when the keyboard focus isn't in the title/description field.
  const openMenuRef = useRef(openMenu);
  openMenuRef.current = openMenu;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (openMenuRef.current) closeMenu();
      else hideAnimated();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onTitleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      void submit();
    }
  };

  /** Close the open menu and go back to the title, so Enter adds the task. */
  const closeMenu = () => {
    setOpenMenu(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  };
  const toggleMenu = (key: Exclude<MenuKey, null>) => {
    if (openMenu === key) {
      closeMenu();
      return;
    }
    // Lazy-load: goals aren't needed until the picker is first opened.
    if (key === 'goal' && goals === null) {
      fetchGoals()
        .then((d) => {
          setGoals(d.goals || []);
          setGoalProjects(d.projects || []);
        })
        .catch(() => setGoals([]));
    }
    if (key === 'list') void refreshLists();
    setOpenMenu(key);
  };
  const pickList = (l: SelectedList) => {
    setSelectedList(l);
    closeMenu();
    if (taskTypes && taskTypes.length > 0) {
      void resolveEffectiveTaskType(l, taskTypes, pickableLists).then((tid) => {
        if (tid) setTaskTypeId(tid);
      });
    }
  };
  const toggleAssignee = (id: string) =>
    setAssigneeIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  // ── dropped-file attachments ───────────────────────────────────────────────
  const uploadFile = (id: string, file: File) => {
    setUpload(id, { pct: 4, ms: 200, state: 'uploading' });
    const upload = startDraftUpload(file, ({ stage, estimateMs }) =>
      setUpload(id, { pct: STAGE_PCT[stage], ms: estimateMs ?? 250, state: stage === 'done' ? 'done' : 'uploading' }));
    upload.done.catch(() => setUpload(id, { pct: 100, ms: 200, state: 'failed' }));
    return upload;
  };

  const queueFiles = (files: FileList | File[]) => {
    if (submittingRef.current) return;
    const next: PendingAttachment[] = [];
    for (const file of Array.from(files)) {
      if (!file) continue;
      const id = `att-${attachmentSeq++}`;
      next.push({
        id,
        file,
        upload: uploadFile(id, file),
        previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      });
    }
    draftFilesRef.current = [...draftFilesRef.current, ...next];
    if (next.length) setAttachments((cur) => [...cur, ...next]);
  };

  const removeAttachment = (a: PendingAttachment) => {
    if (!draftFilesRef.current.some((x) => x.id === a.id)) return; // already the task's
    discardUpload(a.upload);
    draftFilesRef.current = draftFilesRef.current.filter((x) => x.id !== a.id);
    if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    setAttachments((cur) => cur.filter((x) => x.id !== a.id));
  };

  // ── attaching uploads to the created task (survives dismissal) ─────────────
  const syncBgJobs = () => setBgJobs([...bgJobsRef.current]);

  const setUpload = (id: string, next: AttachmentUpload) =>
    setUploadState((cur) => ({ ...cur, [id]: next }));

  const runBgUploads = (job: BgUploadJob): Promise<number> => {
    job.active = true;
    syncBgJobs();
    return (async () => {
      const failed: PendingAttachment[] = [];
      const uploaded: PendingAttachment[] = [];
      for (const a of job.files) {
        try {
          if (a.upload.failed) a.upload = uploadFile(a.id, a.file);
          await attachUpload(job.taskId, a.upload);
          uploaded.push(a);
        } catch {
          setUpload(a.id, { pct: 100, ms: 200, state: 'failed' });
          failed.push(a);
        }
      }
      // Keep previews alive long enough for the upload row's completed animation.
      window.setTimeout(() => {
        for (const a of uploaded) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      }, 4000);
      job.files = failed;
      job.active = false;
      // A completed upload job is not an error. Remove it instead of leaving an
      // inactive, empty job that renders as "0 files failed to upload".
      if (failed.length === 0) {
        bgJobsRef.current = bgJobsRef.current.filter((j) => j.key !== job.key);
      }
      syncBgJobs();
      return failed.length;
    })();
  };

  const retryBgJob = (key: number) => {
    const job = bgJobsRef.current.find((j) => j.key === key);
    if (!job || job.active) return;
    void runBgUploads(job);
  };

  const dismissBgJob = (key: number) => {
    const job = bgJobsRef.current.find((j) => j.key === key);
    for (const a of job?.files ?? []) {
      discardUpload(a.upload);
      if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    }
    bgJobsRef.current = bgJobsRef.current.filter((j) => j.key !== key);
    syncBgJobs();
  };

  const onDragEnter = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    draggingRef.current = true;
    cancelPendingHide();
    setDragOver(true);
  };
  const onDragOver = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    draggingRef.current = true;
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      draggingRef.current = false;
      setDragOver(false);
    }
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    draggingRef.current = false;
    setDragOver(false);
    if (e.dataTransfer.files?.length) queueFiles(e.dataTransfer.files);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  // ── location tiles: My Tasks + recents (+ current selection if off-list) ────
  const personalId = cachedPersonal?.id;
  const locations: SelectedList[] = [];
  if (defaultListRef.current) {
    locations.push({
      id: defaultListRef.current.id,
      name: 'My Tasks',
      spaceId: defaultListRef.current.spaceId,
      defaultTaskTypeId: defaultListRef.current.defaultTaskTypeId,
    });
  }
  const listsLookup = pickableLists.length > 0 ? pickableLists : pickCache;
  for (const r of recents) {
    if (r.id === personalId) continue;
    const match = listsLookup?.find((p) => p.id === r.id);
    locations.push({
      id: r.id,
      name: r.name,
      spaceId: match?.spaceId,
      defaultTaskTypeId: match?.defaultTaskTypeId,
    });
  }
  if (selectedList && !locations.some((c) => c.id === selectedList.id)) {
    locations.splice(1, 0, selectedList);
  }

  const uploading = attachments.some((a) => uploadState[a.id]?.state === 'uploading');

  // ── field pills (derived) ──────────────────────────────────────────────────
  const selectedPriority = PRIORITIES.find((p) => p.value === priority)!;
  const loggedMinutes = parseDuration(loggedInput) || 0;
  const estimateMinutes = parseDuration(estimateInput) || 0;
  const nameOf = (id: string) => {
    const u = assignable.find((x) => x.id === id);
    return u?.display_name || u?.email;
  };
  /** Nothing picked → the field's name; one → its name; more → a count. */
  const summary = (names: string[], empty: string, plural: string) =>
    names.length === 0 ? empty : names.length === 1 ? names[0] : `${names.length} ${plural}`;

  const selfId = useAuthStore.getState().userId;
  const self = assignable.find((u) => u.id === selfId);
  const isSelfAssigned = !!selfId && assigneeIds.includes(selfId);

  const goalColor = (g?: GoalLite) => goalProjects.find((p) => p.id === g?.project_id)?.color || '#7c5cff';
  const selectedGoals = (goals || []).filter((g) => selectedGoalIds.includes(g.id));

  const currentType = taskTypes?.find((t) => t.id === taskTypeId) ?? null;
  const statusDef = catalogStatuses.find((c) => c.key === status) || TASK_STATUS_BY_KEY[LEGACY_STATUS_TO_KEY[status] || status];
  const wantsReminder = hasReminderIntent(title) || currentType?.key === 'reminders';

  // Tray badge: queued-but-not-yet-uploaded attachments + in-flight/failed jobs.
  const activeBgJobs = bgJobs.filter((j) => j.active || j.files.length > 0);
  const trayCount = attachments.length + activeBgJobs.length;

  const setRange = (start: string | null, due: string | null) => {
    setStartDate(start);
    // Moving a reminder to another day keeps its time of day.
    if (due && !due.includes('T') && dueDate?.includes('T')) {
      const at = new Date(dueDate);
      const [y, m, d] = due.split('-').map(Number);
      at.setFullYear(y, m - 1, d);
      setDueDate(at.toISOString());
    } else {
      setDueDate(due);
    }
  };
  const clearError = () => {
    if (phase === 'error') { setPhase('idle'); setError(''); }
  };

  // ── option menus ───────────────────────────────────────────────────────────
  const ungrouped = (options: MenuGroup['options']): MenuGroup[] => [{ label: '', options }];
  const optionMenu = (): { groups: MenuGroup[]; placeholder: string; empty: string; onPick: (id: string) => void } | null => {
    switch (openMenu) {
      case 'status':
        return {
          placeholder: 'Search statuses…',
          empty: 'No statuses here.',
          groups: groupCatalogStatuses(catalogStatuses).map((g) => ({
            label: g.label,
            options: g.items.map((s) => ({ id: s.key, label: s.label, color: s.color, description: s.description, selected: status === s.key })),
          })),
          onPick: (id) => { setStatus(id); closeMenu(); },
        };
      case 'type':
        return {
          placeholder: 'Search task types…',
          empty: taskTypes ? 'No task types yet.' : 'Loading task types…',
          groups: groupTaskTypes(taskTypes || []).map((g) => ({
            label: g.group,
            options: g.items.map((t) => ({ id: t.id, label: t.name, color: t.color, description: t.description, selected: t.id === taskTypeId })),
          })),
          onPick: (id) => { setTaskTypeId(id); closeMenu(); },
        };
      case 'priority':
        return {
          placeholder: 'Search priorities…',
          empty: '',
          groups: ungrouped(PRIORITIES.map((p) => ({ id: p.value, label: p.label, color: p.color, selected: p.value === priority }))),
          onPick: (id) => { setPriority(id as TaskPriority); closeMenu(); },
        };
      case 'assignee':
        return {
          placeholder: 'Search people…',
          empty: 'No one can be assigned in this list.',
          groups: ungrouped(assignable.map((u) => ({
            id: u.id,
            label: `${u.display_name || u.email}${u.id === selfId ? ' (you)' : ''}`,
            color: PEOPLE_COLORS[[...u.id].reduce((n, c) => n + c.charCodeAt(0), 0) % PEOPLE_COLORS.length],
            selected: assigneeIds.includes(u.id),
          }))),
          onPick: toggleAssignee,
        };
      case 'labels':
        return {
          placeholder: selectedList ? `Search labels in ${selectedList.name}…` : 'Search labels…',
          empty: selectedList ? 'No labels in this workspace yet.' : 'Pick a list to see its labels.',
          groups: labelGroups.filter((g) => g.labels.length > 0).map((g) => ({
            label: g.group.name,
            options: g.labels.map((t) => ({ id: t.id, label: t.name, color: t.color || '#6e6e6e', selected: selectedLabels.some((x) => x.id === t.id) })),
          })),
          onPick: (id) => {
            const tag = labelGroups.flatMap((g) => g.labels).find((t) => t.id === id);
            if (tag) toggleLabel(tag);
          },
        };
      case 'goal': {
        const projects = [...new Set((goals || []).map((g) => g.project_id))];
        return {
          placeholder: 'Search goals…',
          empty: goals ? 'No goals yet. Create one in Goals first.' : 'Loading goals…',
          groups: projects.map((id) => ({
            label: goalProjects.find((p) => p.id === id)?.name || 'Goals',
            options: (goals || []).filter((g) => g.project_id === id).map((g) => ({
              id: g.id,
              label: g.name,
              color: goalColor(g),
              note: `${g.completed_count}/${g.task_count}`,
              description: `${g.name} · ${g.completed_count}/${g.task_count} done · ${Math.round(g.progress || 0)}%`,
              selected: selectedGoalIds.includes(g.id),
            })),
          })),
          onPick: toggleGoal,
        };
      }
      default:
        return null;
    }
  };
  const options = optionMenu();

  const field = (key: Exclude<MenuKey, null>, label: string, on: boolean, mark: { icon: PanelIconName } | { color: string }) => (
    <button type="button" className="cw-field" data-on={on} data-open={openMenu === key} aria-expanded={openMenu === key} title={label} onClick={() => toggleMenu(key)}>
      {'icon' in mark ? <PanelIcon name={mark.icon} size={14} /> : <i className="cw-dot" style={{ background: mark.color }} />}
      <b>{label}</b>
    </button>
  );

  const fileChip = (a: PendingAttachment) => {
    const up = uploadState[a.id];
    const note = !up ? fileSizeLabel(a.file.size)
      : up.state === 'uploading' ? `Uploading… ${up.pct}%`
        : up.state === 'done' ? 'Uploaded' : 'Failed';
    return (
      <span key={a.id} className="cw-file" data-state={up?.state} title={a.file.name}>
        <i className="cw-thumb">{a.previewUrl ? <img src={a.previewUrl} alt="" /> : <PanelIcon name="file" size={15} />}</i>
        <span><b>{a.file.name}</b><em>{note}</em></span>
        {phase !== 'saving' && phase !== 'done' && (
          <button type="button" className="cw-round" onClick={() => removeAttachment(a)} title="Remove" aria-label={`Remove ${a.file.name}`}>
            <PanelIcon name="close" size={13} />
          </button>
        )}
        {up?.state === 'uploading' && <u style={{ width: `${up.pct}%`, transitionDuration: `${up.ms}ms` }} />}
      </span>
    );
  };

  const onTab = (next: PanelTab) => {
    if (next === 'timer') {
      openTimer();
      return;
    }
    setTab(next);
    setOpenMenu(null);
    if (next === 'add') setTimeout(() => inputRef.current?.focus(), 0);
  };

  if (authHydrated && !isAuthenticated) {
    return (
      <div className="cw cw-root cw-scroll" onKeyDown={onContainerKeyDown}>
        <div className="cw-panel" ref={cardRef}>
          <header className="cw-head">
            <div className="cw-wing" />
            <div className="cw-notch-gap" />
            <div className="cw-wing cw-wing-right">
              <button type="button" className="cw-round" onClick={hideAnimated} title="Close (Esc)" aria-label="Close">
                <PanelIcon name="close" />
              </button>
            </div>
          </header>
          <div className="cw-signin">
            <h2>Sign in to SquadHub</h2>
            <p>{unified ? 'Sign in in the workspace to add tasks here.' : 'Use your SquadHub account to add tasks from here.'}</p>
            {unified ? (
              <button type="button" className="cw-pillbtn solid" onClick={() => { hideAnimated(); void openWorkspaceSignIn(); }}>
                Open SquadHub <PanelIcon name="external" size={15} />
              </button>
            ) : (
              <form onSubmit={(e) => void handleQuickSignIn(e)}>
                <input type="email" aria-label="Email" placeholder="you@company.com" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} autoFocus required />
                <input type="password" aria-label="Password" placeholder="Enter your password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} required />
                {loginError && <div className="cw-error" role="alert">{loginError}</div>}
                <button type="submit" className="cw-pillbtn solid" disabled={loginLoading || !loginEmail.trim() || !loginPassword}>
                  {loginLoading ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  const busy = phase === 'saving' || phase === 'done';
  const stopSession = () => void emitTo('notch', STOP_SESSION).catch(() => {});

  let hint: ReactNode = <><b>Enter</b> to add · <b>Esc</b> to close · drop files anywhere to attach</>;
  if (phase === 'saving') hint = uploading ? 'Uploading attachments…' : 'Adding…';
  if (phase === 'done') hint = attachments.length ? 'Added with its attachments' : 'Added';
  if (phase === 'error') hint = <span className="cw-error" role="alert">{error}</span>;

  return (
    <div
      className="cw cw-root cw-scroll"
      onKeyDown={onContainerKeyDown}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="cw-panel" ref={cardRef}>
        {dragOver && <div className="cw-drop">Drop files to attach</div>}

        <PanelHeader tab={tab} onTab={onTab} trayCount={trayCount} onCollapse={hideAnimated} collapseLabel="Close (Esc)">
          {tab === 'add' ? (
            <span className="cw-keys" aria-hidden="true"><kbd>⌘</kbd><kbd>⇧</kbd><kbd>T</kbd></span>
          ) : nowInfo && (
            <>
              <span className="cw-sync">Since {new Date(nowInfo.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
              <StopButton onClick={stopSession} />
            </>
          )}
        </PanelHeader>

        {tab === 'add' ? (
          <div className="cw-add">
            <div className="cw-title-row">
              <input
                ref={inputRef}
                className="cw-title"
                placeholder="Add a task…"
                aria-label="Task name"
                value={title}
                onChange={(e) => { setTitle(e.target.value); clearError(); }}
                onKeyDown={onTitleKeyDown}
                autoFocus
                disabled={busy}
              />
              <div className="cw-toggles">
                <button type="button" className="cw-toggle star" aria-pressed={focused} onClick={() => setFocused((v) => !v)}
                  title="Focus this task" aria-label="Focus this task">
                  <PanelIcon name="star" />
                </button>
                <button type="button" className="cw-toggle" aria-pressed={completeOnCreate}
                  onClick={() => { setCompleteOnCreate((v) => !v); setStartTimerOnCreate(false); }}
                  title="Create as already completed" aria-label="Create as already completed">
                  <PanelIcon name="check" />
                </button>
                <button type="button" className="cw-toggle timer" aria-pressed={startTimerOnCreate}
                  onClick={() => { setStartTimerOnCreate((v) => !v); setCompleteOnCreate(false); }}
                  title="Start the timer when added" aria-label="Start the timer when added">
                  <PanelIcon name="play" />
                </button>
              </div>
              <button type="button" className="cw-submit" data-phase={phase} disabled={!title.trim() || busy} onClick={() => void submit()} title="Add task (Enter)">
                {phase === 'done' ? <PanelIcon name="check" weight={2.8} /> : phase !== 'saving' && <PanelIcon name="add" weight={2.6} />}
                {phase === 'saving' ? (uploading ? 'Uploading' : 'Adding') : phase === 'done' ? 'Added' : 'Add'}
              </button>
            </div>

            <textarea ref={descRef} className="cw-desc" rows={1} placeholder="Add a description…" aria-label="Description"
              value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />

            {wantsReminder && (
              <div className="cw-remind">
                <PanelIcon name="bell" size={15} />
                <b>Remind me at</b>
                <input
                  id="qa-reminder-time"
                  type="datetime-local"
                  aria-label="Reminder date and time"
                  value={dueDate?.includes('T') ? new Date(Date.parse(dueDate) - new Date(dueDate).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}
                  onChange={(e) => { setDueDate(e.target.value ? new Date(e.target.value).toISOString() : null); clearError(); }}
                />
                <em>{hasReminderIntent(title) ? `Saves as “${parseReminderTitle(title).title}”` : 'Saves as the due date'}</em>
              </div>
            )}

            <div className="cw-fields">
              <div className="cw-field assignee" data-on={assigneeIds.length > 0} data-open={openMenu === 'assignee'}>
                <button type="button" className="cw-me" aria-pressed={isSelfAssigned} title={isSelfAssigned ? 'Unassign me' : 'Assign to me'} aria-label="Assign to me"
                  onClick={() => { if (selfId) toggleAssignee(selfId); }}>
                  {initials(self?.display_name, self?.email)}
                </button>
                <button type="button" className="cw-assignee-btn" aria-expanded={openMenu === 'assignee'} onClick={() => toggleMenu('assignee')}>
                  {summary(assigneeIds.map((id) => nameOf(id) || '1 assignee'), 'Assignee', 'assignees')}
                </button>
              </div>
              {field('type', currentType?.name || 'Type', !!currentType, { color: currentType?.color || '#6e6e6e' })}
              {field('status', statusDef?.label ?? status, true, { color: statusDef?.color ?? '#6e6e6e' })}
              {field('priority', priority === 'none' ? 'Priority' : selectedPriority.label, priority !== 'none', { color: selectedPriority.color })}
              {field('date', workDate ? dateLabel(workDate) : 'Work date', !!workDate, { icon: 'calendar' })}
              {field('rangedate', `${startDate ? dateLabel(startDate) : 'Start'} → ${dueDate ? dateLabel(dueDate) : 'Due'}`, !!(startDate || dueDate), { icon: 'arrow' })}
              {field('estimate', estimateMinutes > 0 ? `Est. ${formatDuration(estimateMinutes)}` : 'Estimate', estimateMinutes > 0, { icon: 'clock' })}
              {field('labels', summary(selectedLabels.map((t) => t.name), 'Labels', 'labels'), selectedLabels.length > 0, { icon: 'label' })}
              {field('goal', summary(selectedGoals.map((g) => g.name), 'Goal', 'goals'), selectedGoals.length > 0, { icon: 'goal' })}
              {field('logged', loggedMinutes > 0 ? `${formatDuration(loggedMinutes)} logged` : 'Log time', loggedMinutes > 0, { icon: 'logged' })}
            </div>

            {options && <OptionMenu key={openMenu} {...options} onClose={closeMenu} />}
            {openMenu === 'date' && <DateMenu value={workDate} onPick={(day) => { setWorkDate(day); closeMenu(); }} />}
            {openMenu === 'rangedate' && <RangeMenu start={startDate} due={toYmd(dueDate)} onChange={setRange} onClose={closeMenu} />}
            {openMenu === 'estimate' && (
              <DurationMenu key="estimate" label="Time estimate" value={estimateInput} onClose={closeMenu}
                onChange={(v) => { setEstimateInput(v); clearError(); }} />
            )}
            {openMenu === 'logged' && (
              <DurationMenu key="logged" label="Time already logged" value={loggedInput} onClose={closeMenu}
                onChange={(v) => { setLoggedInput(v); clearError(); }} />
            )}

            <div className="cw-where">
              <div className="cw-where-head">
                <small>{openMenu === 'list' ? 'Choose a list' : 'Recent locations'}</small>
                {openMenu !== 'list' && (
                  <button type="button" className="cw-soft" onClick={() => toggleMenu('list')}>
                    <PanelIcon name="search" size={14} /> Search all lists
                  </button>
                )}
              </div>
              {openMenu === 'list' ? (
                <LocationTree
                  key={pickableLists.length ? 'ready' : 'loading'}
                  lists={pickableLists.length || pickCache ? pickableLists : null}
                  error={pickableLists.length ? '' : listsError}
                  personal={defaultListRef.current}
                  selectedId={selectedList?.id}
                  onPick={pickList}
                  onClose={closeMenu}
                />
              ) : (
                <LocationTiles locations={locations.slice(0, openMenu ? 4 : 8)} lists={pickableLists} personalId={personalId} selectedId={selectedList?.id} onPick={pickList} />
              )}
            </div>

            <div className="cw-foot">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files?.length) queueFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button type="button" className="cw-soft" disabled={busy}
                onClick={() => { pickingFileRef.current = true; fileInputRef.current?.click(); }}>
                <PanelIcon name="image" size={14} /> Upload images
              </button>
              {attachments.map(fileChip)}
              <span className="cw-hint" aria-live="polite">{hint}</span>
            </div>
          </div>
        ) : (
          <div className="cw-tray">
            <div>
              <small>Now</small>
              <div className="cw-now">
                <i className="cw-dot" style={{ background: nowInfo?.color || '#6e6e6e' }} />
                <b>{nowInfo?.status || 'No timer running'}</b>
                {nowInfo && <><SessionClock startedAt={nowInfo.startedAt} /><StopButton onClick={stopSession} /></>}
              </div>
            </div>
            <div>
              <small>Recent locations</small>
              <LocationTiles columns={2} locations={locations.filter((l) => l.id !== personalId).slice(0, 6)} lists={pickableLists} personalId={personalId}
                onPick={(l) => { setTab('add'); pickList(l); }} />
            </div>
            {attachments.length > 0 && (
              <div className="wide">
                <small>Ready to attach</small>
                <div className="cw-files">{attachments.map(fileChip)}</div>
              </div>
            )}
            {activeBgJobs.length > 0 && (
              <div className="wide">
                <small>Uploads</small>
                {activeBgJobs.map((j) => {
                  const count = `${j.files.length} ${j.files.length === 1 ? 'file' : 'files'}`;
                  return (
                    <div key={j.key} className="cw-job">
                      {j.active ? <span>Uploading {count} to “{j.taskTitle}”</span> : (
                        <>
                          <span className="cw-error">{count} failed to upload to “{j.taskTitle}”</span>
                          <button type="button" className="cw-soft" onClick={() => retryBgJob(j.key)}>Retry</button>
                          <button type="button" className="cw-round" onClick={() => dismissBgJob(j.key)} title="Dismiss" aria-label="Dismiss failed uploads">
                            <PanelIcon name="close" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SessionClock({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const total = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return <strong>{Math.floor(total / 3600)}:{two((total % 3600) / 60)}:{two(total % 60)}</strong>;
}
