import { hasReminderIntent, parseReminderTitle } from '../../shared/src/reminders';
import { useEffect, useRef, useState } from 'react';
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
  uploadTaskAttachment,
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
  type SpaceStatus,
  type TaskPriority,
  type TaskTag,
  type TaskType,
  type LabelPickerGroup,
} from './services/api';
import { DesktopAuthError, login } from './services/auth';
import { openWorkspaceSignIn, unified } from './services/workspace';
import { getRecentLists, pushRecentList, type RecentList } from './services/recents';
import { formatDuration, parseDuration } from './timeDuration';
import { PanelIcon } from './PanelIcon';

// Cached across summons of the (persistent) quickadd window so we only resolve
// the personal list / list tree once per app run.
let cachedPersonal: { id: string; name: string; spaceId: string; defaultTaskTypeId?: string | null } | null = null;

type Phase = 'idle' | 'saving' | 'done' | 'error';
type MenuKey = 'list' | 'assignee' | 'priority' | 'date' | 'rangedate' | 'labels' | 'goal' | 'logged' | 'estimate' | 'type' | 'status' | null;
type SelectedList = { id: string; name: string; spaceId?: string; defaultTaskTypeId?: string | null };

// A file the user has dropped onto the panel, queued to upload once the task
// itself is created. `previewUrl` is an object URL for images (revoked on
// removal/reset) and null for everything else.
type PendingAttachment = { id: string; file: File; previewUrl: string | null };
type AttachmentUpload = { pct: number; ms: number; state: 'uploading' | 'done' | 'failed' };
const STAGE_PCT = { presign: 12, read: 22, put: 88, confirm: 92, done: 100 } as const;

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

const PRIORITIES: { value: TaskPriority; label: string; color: string }[] = [
  { value: 'emergency', label: 'Emergency', color: '#dc2626' },
  { value: 'urgent', label: 'Urgent', color: '#f97316' },
  { value: 'high', label: 'High', color: '#eab308' },
  { value: 'normal', label: 'Normal', color: '#3b82f6' },
  { value: 'low', label: 'Low', color: '#9ca3af' },
  { value: 'none', label: 'No priority', color: '#6b7280' },
];

// ── date helpers ────────────────────────────────────────────────────────────
function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function todayYmd(): string {
  return ymd(new Date());
}
function tomorrowYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return ymd(d);
}
function dateLabel(s: string | null): string {
  if (!s) return 'Work date';
  if (s === todayYmd()) return 'Today';
  if (s === tomorrowYmd()) return 'Tomorrow';
  return new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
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

const STATUS_GROUP_ORDER: StatusGroup[] = WORKSPACE_STAGES.map((s) => s.key);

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

function catalogDefForSpaceStatus(name: string, catalog: CatalogStatus[]): CatalogStatus | null {
  const slug = toStatusSlug(name);
  const lower = name.toLowerCase();
  return (
    catalog.find((d) => d.key === slug || d.key.toLowerCase() === lower || d.label.toLowerCase() === lower) ||
    TASK_STATUS_BY_KEY[slug] ||
    TASK_STATUS_BY_KEY[lower] ||
    null
  );
}

function groupCatalogStatuses(
  catalog: CatalogStatus[],
  query: string,
): { group: StatusGroup; label: string; emoji: string; position: number; items: CatalogStatus[] }[] {
  const q = query.trim().toLowerCase();
  const matched = !q
    ? catalog
    : catalog.filter(
        (d) =>
          d.label.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q) ||
          d.groupLabel.toLowerCase().includes(q),
      );
  const map = new Map<string, { group: StatusGroup; label: string; emoji: string; position: number; items: CatalogStatus[] }>();
  let order = 0;
  for (const d of matched) {
    const key = d.group || 'not_started';
    let entry = map.get(key);
    if (!entry) {
      const meta = stageMetaFor(key);
      entry = {
        group: key,
        label: d.groupLabel || meta?.label || key,
        emoji: d.groupEmoji || meta?.emoji || '📋',
        position: d.groupPosition ?? meta?.position ?? 1000 + order,
        items: [],
      };
      map.set(key, entry);
      order += 1;
    }
    entry.items.push(d);
  }
  return [...map.values()].sort((a, b) => a.position - b.position);
}

type GroupedSpaceStatus = {
  groupName: string;
  emoji: string;
  items: { status: SpaceStatus; description: string }[];
};

function groupSpaceStatuses(statuses: SpaceStatus[], catalog: CatalogStatus[], query: string): GroupedSpaceStatus[] {
  const q = query.trim().toLowerCase();
  const enriched = statuses.map((s) => {
    const def = catalogDefForSpaceStatus(s.name, catalog);
    let groupKey: string;
    let groupName: string;
    let emoji: string;
    if (def) {
      groupKey = def.group;
      groupName = def.groupLabel;
      emoji = def.groupEmoji;
    } else if (s.category === 'todo') {
      groupKey = 'not_started';
      groupName = 'Not started';
      emoji = '📥';
    } else if (s.category === 'closed' || s.category === 'done') {
      groupKey = 'done';
      groupName = 'Closed';
      emoji = '✅';
    } else {
      groupKey = 'in_motion';
      groupName = 'In progress';
      emoji = '🏃';
    }
    return { status: s, description: def?.description || '', groupKey, groupName, emoji };
  });
  const filtered = enriched.filter(
    (e) =>
      !q ||
      e.status.name.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      e.groupName.toLowerCase().includes(q),
  );
  const map = new Map<string, GroupedSpaceStatus>();
  for (const e of filtered) {
    const hit = map.get(e.groupKey);
    if (hit) hit.items.push({ status: e.status, description: e.description });
    else map.set(e.groupKey, { groupName: e.groupName, emoji: e.emoji, items: [{ status: e.status, description: e.description }] });
  }
  const ordered: GroupedSpaceStatus[] = [];
  for (const g of STATUS_GROUP_ORDER) {
    const hit = map.get(g);
    if (hit) {
      ordered.push(hit);
      map.delete(g);
    }
  }
  for (const [, grp] of map) ordered.push(grp);
  return ordered;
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

function groupTaskTypes(types: TaskType[], query: string): { group: string; items: TaskType[] }[] {
  const q = query.trim().toLowerCase();
  const filtered = types.filter(
    (t) =>
      !q ||
      t.name.toLowerCase().includes(q) ||
      (t.description || '').toLowerCase().includes(q) ||
      taskTypeGroup(t).toLowerCase().includes(q) ||
      t.key.toLowerCase().includes(q),
  );
  const out: { group: string; items: TaskType[] }[] = [];
  for (const g of TYPE_GROUP_ORDER) {
    const items = filtered.filter((t) => taskTypeGroup(t) === g);
    if (items.length) out.push({ group: g, items });
  }
  for (const t of filtered) {
    const g = taskTypeGroup(t);
    if (!TYPE_GROUP_ORDER.includes(g) && !out.some((o) => o.group === g)) {
      out.push({ group: g, items: filtered.filter((x) => taskTypeGroup(x) === g) });
    }
  }
  return out;
}

// ── work-date shortcuts (local dates) ────────────────────────────────────────
/** Upcoming Saturday (today if Saturday). */
function weekendYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  return ymd(d);
}
/** Next Monday (7 days out if today is Monday). */
function nextWeekYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return ymd(d);
}
function shortDay(s: string): string {
  return new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
}

// ── compact month calendar (Monday-first) ────────────────────────────────────
function MiniCalendar({ value, onPick }: { value: string | null; onPick: (s: string) => void }) {
  const seed = value ? new Date(`${value}T00:00:00`) : new Date();
  const [view, setView] = useState({ y: seed.getFullYear(), m: seed.getMonth() });
  const todayStr = ymd(new Date());
  const first = new Date(view.y, view.m, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const cellYmd = (day: number) => ymd(new Date(view.y, view.m, day));

  return (
    <div className="qa-cal">
      <div className="qa-cal-head">
        <button
          type="button"
          className="qa-cal-nav"
          aria-label="Previous month"
          onClick={() => setView((v) => (v.m === 0 ? { y: v.y - 1, m: 11 } : { y: v.y, m: v.m - 1 }))}
        >
          ‹
        </button>
        <span className="qa-cal-title">{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
        <button
          type="button"
          className="qa-cal-nav"
          aria-label="Next month"
          onClick={() => setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))}
        >
          ›
        </button>
      </div>
      <div className="qa-cal-grid">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => (
          <span key={d} className="qa-cal-dow">{d}</span>
        ))}
        {cells.map((day, i) =>
          day === null ? (
            <span key={`e-${i}`} />
          ) : (
            <button
              key={day}
              type="button"
              className={`qa-cal-day${cellYmd(day) === value ? ' sel' : ''}${cellYmd(day) === todayStr ? ' today' : ''}`}
              onClick={() => onPick(cellYmd(day))}
            >
              {day}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

// ── pickable-list tree (cached briefly so new lists show up) ──────────────────
type PickableList = { id: string; name: string; spaceName: string; folderName: string | null; spaceId: string; defaultTaskTypeId?: string | null };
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
  // Full "Space › Folder › List" path per list id, for the Where row.
  const [listPaths, setListPaths] = useState<Record<string, string>>({});
  // Bumped on each press so the Add button replays its press ripple.
  const [pressKey, setPressKey] = useState(0);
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
  const [labelQuery, setLabelQuery] = useState('');
  const [selectedLabels, setSelectedLabels] = useState<TaskTag[]>([]);
  // Goals — picked before the task exists, linked after create (web parity).
  const [goalProjects, setGoalProjects] = useState<GoalProjectLite[]>([]);
  const [goals, setGoals] = useState<GoalLite[] | null>(null);
  const [goalQuery, setGoalQuery] = useState('');
  const [selectedGoalIds, setSelectedGoalIds] = useState<string[]>([]);
  // Task type + status (status value is a catalog key for `task` types,
  // a space-status name for every other type — mirrors the web panel).
  const [pickableLists, setPickableLists] = useState<PickableList[]>(pickCache || []);
  const [taskTypes, setTaskTypes] = useState<TaskType[] | null>(null);
  const [taskTypeId, setTaskTypeId] = useState<string | null>(null);
  const [typeSearch, setTypeSearch] = useState('');
  const [typeHi, setTypeHi] = useState(0);
  const [statusSearch, setStatusSearch] = useState('');
  const [statusHi, setStatusHi] = useState(0);
  const [catalogStatuses, setCatalogStatuses] = useState<CatalogStatus[]>(TASK_STATUS_CATALOG);
  const [statusGroupName, setStatusGroupName] = useState<string | null>(null);
  const [spaceStatuses, setSpaceStatuses] = useState<SpaceStatus[]>([]);
  const [status, setStatus] = useState('open');
  // Mark the task being created as completed on add.
  const [completeOnCreate, setCompleteOnCreate] = useState(false);
  const [startTimerOnCreate, setStartTimerOnCreate] = useState(false);
  const [loggedInput, setLoggedInput] = useState('');
  const [estimateInput, setEstimateInput] = useState('');
  // Header tabs: the task form ('add') vs the attachment/upload tray ('tray').
  const [tab, setTab] = useState<'add' | 'tray'>('add');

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
  // Attachment uploads continue behind the scenes after the panel closes;
  // these keep their status visible/retryable whenever the panel resurfaces.
  const bgJobsRef = useRef<BgUploadJob[]>([]);
  const bgSeqRef = useRef(0);
  const [bgJobs, setBgJobs] = useState<BgUploadJob[]>([]);

  const cancelPendingHide = () => {
    if (hideTimerRef.current != null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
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
  /** Play the exit animation, then hide the window once it finishes. */
  const hideAnimated = () => {
    cancelPendingHide();
    const el = cardRef.current;
    if (!el) {
      void win.hide();
      return;
    }
    el.classList.remove('sh-in');
    void el.offsetWidth;
    el.classList.add('sh-out');
    window.setTimeout(() => void win.hide(), QA_ANIM_OUT_MS);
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
    setLabelQuery('');
    setSelectedGoalIds([]);
    setGoalQuery('');
    setCompleteOnCreate(false);
    setStartTimerOnCreate(false);
    setLoggedInput('');
    setEstimateInput('');
    setTab('add');
    loggedTimeAppliedRef.current = false;
    setLoginError('');
    // Assignee starts empty — the circle next to the pill self-assigns.
    setAssigneeIds([]);
    setTypeSearch('');
    setTypeHi(0);
    setStatus(catalogStatuses.find((c) => c.is_default)?.key || 'open');
    setStatusSearch('');
    setStatusHi(0);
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

  useEffect(() => {
    // The quickadd webview is its own JS context — hydrate auth from the shared
    // store file (auth.json) so we have the latest tokens / userId.
    useAuthStore.getState().hydrate();
    void resolvePersonal();
    void loadPickableLists().then(setPickableLists);
    reset();

    // Rust emits this on EVERY summon (hotkey or tray). It's the authoritative
    // "start a fresh task" signal — tauri://focus alone is unreliable for a
    // non-activating NSPanel, which would leave the previously-added task in the
    // fields when the panel is reopened.
    const unlistenShow = win.listen('quickadd:show', () => {
      cancelPendingHide();
      useAuthStore.getState().hydrate();
      void resolvePersonal();
      void loadPickableLists().then(setPickableLists);
      reset();
      playEnter();
    });

    const unlisten = win.onFocusChanged(({ payload: isFocused }) => {
      if (isFocused) {
        cancelPendingHide();
        useAuthStore.getState().hydrate();
        void resolvePersonal();
        void loadPickableLists().then(setPickableLists);
        reset();
        playEnter();
      } else {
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
    setLabelQuery('');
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

  // Resolve the selected list's effective status group + space statuses.
  useEffect(() => {
    const list = selectedList;
    if (!list) {
      setSpaceStatuses([]);
      setCatalogStatuses(TASK_STATUS_CATALOG);
      setStatusGroupName(null);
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
        const [effective, space] = await Promise.all([
          fetchEffectiveStatusGroup({ spaceId: spaceId || null, listId: list.id }).catch(() => null),
          spaceId ? fetchSpace(spaceId).catch(() => null) : Promise.resolve(null),
        ]);
        if (!alive) return;
        if (effective?.statuses?.length) {
          setCatalogStatuses(rowsToCatalogStatuses(effective.statuses));
          setStatusGroupName(effective.group?.name || null);
        } else {
          setCatalogStatuses(TASK_STATUS_CATALOG);
          setStatusGroupName(null);
        }
        setSpaceStatuses(space?.space_statuses || []);
      } catch {
        if (alive) {
          setCatalogStatuses(TASK_STATUS_CATALOG);
          setStatusGroupName(null);
          setSpaceStatuses([]);
        }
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
      setPhase('error'); setError('Choose a future reminder date and time below the title.');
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
        createdTaskRef.current = task;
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

      // A successful time entry is never sent twice if a later step fails and
      // the user retries the same already-created task.
      if (loggedMinutes && !loggedTimeAppliedRef.current) {
        const seconds = loggedMinutes * 60;
        await logTaskTime(task.id, seconds, new Date(Date.now() - seconds * 1000).toISOString());
        loggedTimeAppliedRef.current = true;
      }

      // Upload attached files with live progress in the upload row, then close
      // once they land. The job lives on the persistent webview, so dismissing
      // mid-upload keeps it going; failures stay in the Tray with a Retry.
      if (attachments.length) {
        const job: BgUploadJob = {
          key: ++bgSeqRef.current,
          taskId: task.id,
          taskTitle: trimmed,
          files: [...attachments],
          active: false,
        };
        bgJobsRef.current.push(job);
        const gen = formGenRef.current;
        const failedCount = await runBgUploads(job);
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
        setTimeout(() => {
          if (gen === formGenRef.current) hideAnimated();
        }, 1100);
        return;
      }

      setPhase('done');
      setTimeout(() => {
        hideAnimated();
      }, 550);
    } catch (e) {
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
      if (openMenuRef.current) setOpenMenu(null);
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

  const toggleMenu = (key: Exclude<MenuKey, null>) =>
    setOpenMenu((cur) => {
      if (cur === key) return null;
      if (key === 'type') {
        setTypeSearch('');
        setTypeHi(0);
      }
      if (key === 'goal') {
        setGoalQuery('');
        // Lazy-load: goals aren't needed until the picker is first opened.
        if (goals === null) {
          fetchGoals()
            .then((d) => {
              setGoals(d.goals || []);
              setGoalProjects(d.projects || []);
            })
            .catch(() => setGoals([]));
        }
      }
      if (key === 'status') {
        setStatusSearch('');
        setStatusHi(0);
      }
      return key;
    });
  const pickList = (l: SelectedList) => {
    setSelectedList(l);
    setOpenMenu(null);
    if (taskTypes && taskTypes.length > 0) {
      void resolveEffectiveTaskType(l, taskTypes, pickableLists).then((tid) => {
        if (tid) setTaskTypeId(tid);
      });
    }
  };
  const toggleAssignee = (id: string) =>
    setAssigneeIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  // ── dropped-file attachments ───────────────────────────────────────────────
  const queueFiles = (files: FileList | File[]) => {
    const next: PendingAttachment[] = [];
    for (const file of Array.from(files)) {
      if (!file) continue;
      next.push({
        id: `att-${attachmentSeq++}`,
        file,
        previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      });
    }
    if (next.length) setAttachments((cur) => [...cur, ...next]);
  };

  const removeAttachment = (id: string) =>
    setAttachments((cur) => {
      const hit = cur.find((a) => a.id === id);
      if (hit?.previewUrl) URL.revokeObjectURL(hit.previewUrl);
      return cur.filter((a) => a.id !== id);
    });

  // ── background attachment uploads (started on submit, survive dismissal) ───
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
        setUpload(a.id, { pct: 4, ms: 200, state: 'uploading' });
        try {
          await uploadTaskAttachment(job.taskId, a.file, ({ stage, estimateMs }) =>
            setUpload(a.id, { pct: STAGE_PCT[stage], ms: estimateMs ?? 250, state: stage === 'done' ? 'done' : 'uploading' }),
          );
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
    if (job) for (const a of job.files) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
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

  // Resolve full location paths (cached tree) so the Where row can show them.
  useEffect(() => {
    if (!selectedList || listPaths[selectedList.id]) return;
    let alive = true;
    void loadPickableLists()
      .then((ls) => {
        if (!alive) return;
        const next: Record<string, string> = {};
        for (const l of ls) next[l.id] = [l.spaceName, l.folderName, l.name].filter(Boolean).join(' › ');
        setListPaths(next);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedList?.id]);

  // ── chips: My Tasks + all recents (+ current selection if off-list) ─────────
  // The row scrolls horizontally, so every recent location is reachable.
  const personalId = cachedPersonal?.id;
  const chips: SelectedList[] = [];
  if (defaultListRef.current) {
    chips.push({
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
    chips.push({
      id: r.id,
      name: r.name,
      spaceId: match?.spaceId,
      defaultTaskTypeId: match?.defaultTaskTypeId,
    });
  }
  if (selectedList && !chips.some((c) => c.id === selectedList.id)) {
    chips.splice(1, 0, selectedList);
  }

  const pathFor = (l: SelectedList) => listPaths[l.id] || (l.id === personalId ? 'My Tasks' : l.name);
  const selectedPath = selectedList ? pathFor(selectedList) : 'My Tasks';
  const uploading = attachments.some((a) => uploadState[a.id]?.state === 'uploading');

  const selectedPriority = PRIORITIES.find((p) => p.value === priority)!;
  const loggedMinutes = loggedInput.trim() ? parseDuration(loggedInput) : null;
  const estimateMinutes = estimateInput.trim() ? parseDuration(estimateInput) : null;
  const assigneeLabel =
    assigneeIds.length === 0
      ? 'Assignee'
      : assigneeIds.length === 1
        ? assignable.find((u) => u.id === assigneeIds[0])?.display_name ||
          assignable.find((u) => u.id === assigneeIds[0])?.email ||
          '1 assignee'
        : `${assigneeIds.length} assignees`;

  const labelCount = selectedLabels.length;
  const labelButtonText =
    labelCount === 0 ? 'Labels' : labelCount === 1 ? selectedLabels[0].name : `${labelCount} labels`;

  // ── goal picker (derived) ──────────────────────────────────────────────────
  const selectedGoalsList = (goals || []).filter((g) => selectedGoalIds.includes(g.id));
  const goalCount = selectedGoalsList.length;
  const goalButtonText =
    goalCount === 0 ? 'Goal' : goalCount === 1 ? selectedGoalsList[0].name : `${goalCount} goals`;
  const gq = goalQuery.trim().toLowerCase();
  const goalProjectById = new Map(goalProjects.map((p) => [p.id, p]));
  const filteredGoals = (goals || []).filter(
    (g) => !gq || g.name.toLowerCase().includes(gq) || (goalProjectById.get(g.project_id)?.name || '').toLowerCase().includes(gq),
  );
  const goalGroupsByProject = filteredGoals.reduce<Map<string, GoalLite[]>>((map, g) => {
    const key = goalProjectById.get(g.project_id)?.name || 'Goals';
    const hit = map.get(key);
    if (hit) hit.push(g);
    else map.set(key, [g]);
    return map;
  }, new Map());

  // Tray badge: queued-but-not-yet-uploaded attachments + in-flight/failed jobs.
  const activeBgJobs = bgJobs.filter((j) => j.active || j.files.length > 0);
  const trayCount = attachments.length + activeBgJobs.length;

  // ── task type + status (derived) ──────────────────────────────────────────
  const currentType = taskTypes?.find((t) => t.id === taskTypeId) ?? null;
  const isTaskCatalogType = true;
  const typeGroups = groupTaskTypes(taskTypes || [], typeSearch);
  const typeFlat = typeGroups.flatMap((g) => g.items);
  const pickType = (id: string) => {
    setTaskTypeId(id);
    const defaultKey = catalogStatuses.find((c) => c.is_default)?.key || 'open';
    setStatus((cur) => (catalogStatuses.some((c) => c.key === cur) ? cur : defaultKey));
    setOpenMenu(null);
  };
  const onTypeKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setTypeHi((i) => (typeFlat.length ? (i + 1) % typeFlat.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setTypeHi((i) => (typeFlat.length ? (i - 1 + typeFlat.length) % typeFlat.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (typeFlat[typeHi]) pickType(typeFlat[typeHi].id);
    } else if (e.key === 'Escape') {
      setOpenMenu(null);
    }
  };
  const statusDef = isTaskCatalogType
    ? (catalogStatuses.find((c) => c.key === status)
      || TASK_STATUS_BY_KEY[status]
      || (LEGACY_STATUS_TO_KEY[status]
        ? (catalogStatuses.find((c) => c.key === LEGACY_STATUS_TO_KEY[status]) || TASK_STATUS_BY_KEY[LEGACY_STATUS_TO_KEY[status]])
        : undefined))
    : spaceStatuses.find((s) => s.name === status);
  const spaceStatusDef = !isTaskCatalogType && typeof status === 'string' ? catalogDefForSpaceStatus(status, catalogStatuses) : null;
  const statusLabel = isTaskCatalogType ? (statusDef as { label: string } | undefined)?.label ?? status : status;
  const statusColor = ((statusDef as { color: string } | undefined)?.color ?? spaceStatusDef?.color ?? '#6b7280');

  // ── status menu (web parity: searchable, grouped, described) ──────────────
  const catalogGroups = groupCatalogStatuses(catalogStatuses, statusSearch);
  const catalogFlat = catalogGroups.flatMap((g) => g.items);
  const spaceGroups = groupSpaceStatuses(spaceStatuses, catalogStatuses, statusSearch);
  const spaceFlat = spaceGroups.flatMap((g) => g.items);
  const statusFlatCount = isTaskCatalogType ? catalogFlat.length : spaceFlat.length;
  const pickStatus = (value: string) => {
    setStatus(value);
    setOpenMenu(null);
  };
  const onStatusKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setStatusHi((i) => (statusFlatCount ? (i + 1) % statusFlatCount : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setStatusHi((i) => (statusFlatCount ? (i - 1 + statusFlatCount) % statusFlatCount : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (isTaskCatalogType) {
        const hit = catalogFlat[statusHi];
        if (hit) pickStatus(hit.key);
      } else {
        const hit = spaceFlat[statusHi];
        if (hit) pickStatus(hit.status.name);
      }
    } else if (e.key === 'Escape') {
      setOpenMenu(null);
    }
  };

  // ── self-assign circle ────────────────────────────────────────────────────
  const selfId = useAuthStore.getState().userId;
  const isSelfAssigned = !!selfId && assigneeIds.includes(selfId);
  const toggleSelfAssign = () => {
    if (!selfId) return;
    setAssigneeIds((cur) => (cur.includes(selfId) ? cur.filter((x) => x !== selfId) : [...cur, selfId]));
  };
  const selfName =
    (selfId && assignable.find((u) => u.id === selfId)?.display_name) ||
    (selfId && assignable.find((u) => u.id === selfId)?.email) ||
    'you';
  const lq = labelQuery.trim().toLowerCase();
  const filteredLabelGroups = (labelGroups || [])
    .map((g) => ({
      ...g,
      labels: g.labels.filter((l) => !lq || l.name.toLowerCase().includes(lq)),
    }))
    .filter((g) => g.labels.length > 0);

  if (authHydrated && !isAuthenticated) {
    return (
      <div className="qa-scroll" onKeyDown={onContainerKeyDown}>
        <div className="qa" ref={cardRef}>
          <button
            type="button"
            className="qa-close"
            onClick={() => hideAnimated()}
            title="Close (Esc)"
            aria-label="Close"
          >
            ×
          </button>
          <div className="qa-row">
            <span className="qa-icon">⚡</span>
            <div className="qa-signin-title">Sign in to SquadHub</div>
          </div>
          <p className="qa-signin-sub">
            {unified ? 'Sign in in the workspace to add tasks here.' : 'Use your SquadHub account to add tasks from here.'}
          </p>
          {loginError && <div className="qa-err">{loginError}</div>}
          {unified ? (
            <button type="button" className="qa-add-btn" onClick={() => {
              hideAnimated();
              void openWorkspaceSignIn();
            }}>Open SquadHub</button>
          ) : <form className="qa-signin-form" onSubmit={(e) => void handleQuickSignIn(e)}>
            <input
              className="qa-signin-input"
              type="email"
              placeholder="you@company.com"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              autoFocus
              required
            />
            <input
              className="qa-signin-input"
              type="password"
              placeholder="Enter your password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              required
            />
            <button type="submit" className="qa-add-btn" disabled={loginLoading || !loginEmail.trim() || !loginPassword}>
              {loginLoading ? 'Signing in…' : 'Sign In'}
            </button>
          </form>}
          <div className="qa-hint">Task title, labels and completion unlock after sign-in.</div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="qa-scroll"
      onKeyDown={onContainerKeyDown}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className={`qa${dragOver ? ' qa-drop-active' : ''}`} ref={cardRef}>
        {dragOver && <div className="qa-drop-overlay">Drop files to attach</div>}

        {/* Header: Add task / Tray tabs + hotkey keycaps + close */}
        <div className="qa-head">
          <div className="qa-tabs" role="tablist" aria-label="Quick add views">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'add'}
              className={`qa-tab${tab === 'add' ? ' active' : ''}`}
              onClick={() => setTab('add')}
            >
              <PanelIcon name="add" />
              Add task
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'tray'}
              className={`qa-tab${tab === 'tray' ? ' active' : ''}`}
              onClick={() => setTab('tray')}
            >
              <PanelIcon name="tray" /> Tray
              {trayCount > 0 && <span className="qa-tab-badge">{trayCount}</span>}
            </button>
          </div>
          <div className="qa-head-right">
            <span className="qa-keys" aria-hidden>
              <kbd className="qa-keycap">⌘</kbd>
              <kbd className="qa-keycap">⇧</kbd>
              <kbd className="qa-keycap">T</kbd>
            </span>
            <button
              type="button"
              className="qa-close"
              onClick={() => hideAnimated()}
              title="Close (Esc)"
              aria-label="Close"
            >
              <PanelIcon name="close" />
            </button>
          </div>
        </div>

        {tab === 'add' ? (
          <>
            <div className="qa-cols">
              {/* LEFT: title, description, where */}
              <div className="qa-col qa-col-left">
                <input
                  ref={inputRef}
                  className="qa-input"
                  placeholder="Add a task…"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={onTitleKeyDown}
                  autoFocus
                  disabled={phase === 'saving'}
                />
                {(hasReminderIntent(title) || currentType?.key === 'reminders') && <label style={{ display: 'block', margin: '10px 0', fontSize: 13 }}>
                  Remind me at <input id="qa-reminder-time" aria-label="Reminder date and time" type="datetime-local" value={dueDate && dueDate.includes('T') ? new Date(Date.parse(dueDate) - new Date(dueDate).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}
                    onChange={e => setDueDate(e.target.value ? new Date(e.target.value).toISOString() : null)} />
                  <small style={{ display: 'block', opacity: .7 }}>{hasReminderIntent(title) ? `Saved title: ${parseReminderTitle(title).title}` : 'Saved as the due date'}</small>
                </label>}
                <textarea
                  className="qa-textarea"
                  placeholder="Add a description…"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  disabled={phase === 'saving'}
                />
                <div className="qa-sec-label">Where</div>
                <div className="qa-chips qa-where">
                  {chips.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`qa-chip${selectedList?.id === c.id ? ' active' : ''}`}
                      onClick={() => pickList(c)}
                      title={pathFor(c)}
                    >
                      {c.id === personalId ? '★ ' : ''}
                      {c.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`qa-chip qa-locsearch${openMenu === 'list' ? ' active' : ''}`}
                    onClick={() => toggleMenu('list')}
                    title="Search all locations"
                    aria-label="Search locations"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="11" cy="11" r="8" />
                      <path d="m21 21-4.3-4.3" />
                    </svg>
                  </button>
                </div>
                <div className="qa-where-path" title={selectedPath}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                  </svg>
                  <span>{selectedPath}</span>
                </div>
                {labelCount > 0 && (
                  <div className="qa-labelsel">
                    {selectedLabels.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className="qa-labelchip"
                        onClick={() => toggleLabel(t)}
                        title="Remove label"
                      >
                        <span className="qa-dot" style={{ background: t.color || '#6b7280' }} />
                        <span className="qa-labelchip-name">{t.name}</span>
                        <span aria-hidden>×</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="qa-upload-row">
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
                  <button
                    type="button"
                    className="qa-upload-btn"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={phase === 'saving'}
                  >
                    <span aria-hidden>+</span> Upload images
                  </button>
                  {attachments.map((a) => {
                    const up = uploadState[a.id];
                    const state = up?.state;
                    return (
                      <div key={a.id} className={`qa-upitem${state ? ` ${state}` : ''}`} title={a.file.name}>
                        <span className="qa-upitem-thumb">
                          {a.previewUrl ? <img src={a.previewUrl} alt="" /> : <span aria-hidden>📎</span>}
                          {state === 'done' && (
                            <span className="qa-upitem-check" aria-hidden>
                              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                            </span>
                          )}
                        </span>
                        <span className="qa-upitem-body">
                          <span className="qa-upitem-name">{a.file.name}</span>
                          <span className="qa-upitem-sub">
                            {state === 'uploading' ? `Uploading… ${up!.pct}%` : state === 'done' ? 'Uploaded' : state === 'failed' ? 'Failed' : fileSizeLabel(a.file.size)}
                          </span>
                          <span className="qa-upitem-bar" aria-hidden>
                            <span style={{ width: `${up ? up.pct : 0}%`, transitionDuration: `${up ? up.ms : 0}ms` }} />
                          </span>
                        </span>
                        {!state && (
                          <button type="button" className="qa-att-remove" onClick={() => removeAttachment(a.id)} aria-label={`Remove ${a.file.name}`}>
                            <PanelIcon name="close" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* MIDDLE: 2-column grid of attribute pills */}
              <div className="qa-col qa-col-mid">
                <div className="qa-grid">
                  <span className="qa-assign-wrap">
                    <button
                      type="button"
                      className={`qa-mecircle${isSelfAssigned ? ' on' : ''}`}
                      title={isSelfAssigned ? `Assigned to ${selfName} — click to remove` : 'Assign to me'}
                      aria-label={isSelfAssigned ? 'Remove self assignment' : 'Assign to me'}
                      onClick={toggleSelfAssign}
                    >
                      {isSelfAssigned ? (
                        <span className="qa-mecircle-initials">
                          {initials(assignable.find((u) => u.id === selfId)?.display_name, assignable.find((u) => u.id === selfId)?.email)}
                        </span>
                      ) : (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                          <circle cx="12" cy="7" r="4" />
                        </svg>
                      )}
                    </button>
                    <button
                      type="button"
                      className={`qa-pill${assigneeIds.length ? ' active' : ' muted'}`}
                      onClick={() => toggleMenu('assignee')}
                    >
                      <span className="qa-pill-label">{assigneeLabel}</span>
                    </button>
                  </span>

                  <button
                    type="button"
                    className={`qa-pill${taskTypeId ? ' active' : ' muted'}`}
                    onClick={() => toggleMenu('type')}
                  >
                    <span className="qa-dot" style={{ background: currentType?.color || '#6b7280' }} />
                    <span className="qa-pill-label">{currentType?.name || 'Type'}</span>
                  </button>

                  <button
                    type="button"
                    className="qa-pill active"
                    onClick={() => toggleMenu('status')}
                  >
                    <span className="qa-dot" style={{ background: statusColor }} />
                    <span className="qa-pill-label">{statusLabel}</span>
                  </button>

                  <button
                    type="button"
                    className={`qa-pill${priority !== 'none' ? ' active' : ' muted'}`}
                    onClick={() => toggleMenu('priority')}
                  >
                    <span className="qa-dot" style={{ background: selectedPriority.color }} />
                    <span className="qa-pill-label">{priority === 'none' ? 'Priority' : selectedPriority.label}</span>
                  </button>

                  <button
                    type="button"
                    className={`qa-pill${workDate ? ' active' : ' muted'}`}
                    onClick={() => toggleMenu('date')}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" />
                      <path d="M16 2v4M8 2v4M3 10h18" />
                    </svg>
                    <span className="qa-pill-label">{workDate ? dateLabel(workDate) : 'Work date'}</span>
                  </button>

                  <button
                    type="button"
                    className={`qa-pill${startDate || dueDate ? ' active' : ' muted'}`}
                    onClick={() => toggleMenu('rangedate')}
                  >
                    <span aria-hidden>▶</span>
                    <span className="qa-pill-label">
                      {(startDate ? dateLabel(startDate) : 'Start')} → {(dueDate ? dateLabel(dueDate) : 'Due')}
                    </span>
                  </button>

                  <button type="button" className={`qa-pill${estimateInput.trim() ? ' active' : ' muted'}`} onClick={() => toggleMenu('estimate')}>
                    <span aria-hidden>◷</span>
                    <span className="qa-pill-label">{estimateMinutes && estimateMinutes > 0 ? `Estimate ${formatDuration(estimateMinutes)}` : 'Estimate'}</span>
                  </button>

                  <button
                    type="button"
                    className={`qa-pill${labelCount ? ' active' : ' muted'}`}
                    onClick={() => toggleMenu('labels')}
                    title={selectedList ? `Labels in ${selectedList.name}` : 'Labels'}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20.59 13.41 11 3.83A2 2 0 0 0 9.59 3.24H4a1 1 0 0 0-1 1v5.59a2 2 0 0 0 .59 1.41l9.58 9.59a2 2 0 0 0 2.83 0l4.59-4.59a2 2 0 0 0 0-2.83z" />
                      <circle cx="7.5" cy="7.5" r="1" fill="currentColor" />
                    </svg>
                    <span className="qa-pill-label">{labelButtonText}</span>
                  </button>

                  <button
                    type="button"
                    className={`qa-pill${goalCount ? ' active' : ' muted'}`}
                    onClick={() => toggleMenu('goal')}
                    title={goals && goals.length ? 'Add this task to a goal' : 'No goals yet — create one in Goals first'}
                  >
                    <span className="qa-dot" style={{ background: goalCount ? (goalProjectById.get(selectedGoalsList[0]?.project_id)?.color || '#7c5cff') : '#6b7280' }} />
                    <span className="qa-pill-label">{goalButtonText}</span>
                  </button>


                </div>
              </div>

              {/* RIGHT: big circular Add + focus / complete / timer toggles */}
              <div className="qa-col qa-col-right">
                <button
                  type="button"
                  className={`qa-add-circle${phase === 'done' ? ' done' : ''}${phase === 'saving' ? ' saving' : ''}`}
                  onPointerDown={() => setPressKey((k) => k + 1)}
                  onClick={() => void submit()}
                  disabled={!title.trim() || phase === 'saving' || submittingRef.current}
                  title="Add task (Enter)"
                >
                  {pressKey > 0 && <span key={pressKey} className="qa-add-ripple" aria-hidden />}
                  <span className="qa-add-plus" aria-hidden>{phase === 'done' ? '✓' : '+'}</span>
                  <span className="qa-add-text">{phase === 'saving' ? (uploading ? 'Uploading' : 'Adding') : phase === 'done' ? 'Added' : 'Add'}</span>
                </button>
                <div className="qa-toggles">
                  <button
                    type="button"
                    className={`qa-toggle${focused ? ' on qa-toggle-star' : ''}`}
                    onClick={() => setFocused((v) => !v)}
                    aria-pressed={focused}
                    title={focused ? 'Focused — in your focus list' : 'Focus this task'}
                  >
                    {focused ? '★' : '☆'}
                  </button>
                  <button
                    type="button"
                    className={`qa-toggle${completeOnCreate ? ' on qa-toggle-done' : ''}`}
                    onClick={() => {
                      setCompleteOnCreate((v) => !v);
                      setStartTimerOnCreate(false);
                    }}
                    aria-pressed={completeOnCreate}
                    title="Create this task already completed"
                  >
                    ✓
                  </button>
                  <button
                    type="button"
                    className={`qa-toggle${startTimerOnCreate ? ' on qa-toggle-timer' : ''}`}
                    onClick={() => {
                      setStartTimerOnCreate((v) => !v);
                      setCompleteOnCreate(false);
                    }}
                    aria-pressed={startTimerOnCreate}
                    title="Start tracking as soon as this task is added"
                  >
                    ▶
                  </button>
                </div>
                <label
                  className={`qa-logchip${loggedInput.trim() ? ' on' : ''}${loggedInput.trim() && !(loggedMinutes && loggedMinutes > 0) ? ' invalid' : ''}`}
                  title="Time already spent — e.g. 1h 20m, 90m or 1.5"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                  <input
                    value={loggedInput}
                    placeholder="Log time"
                    aria-label="Time logged"
                    onChange={(e) => {
                      setLoggedInput(e.target.value);
                      if (phase === 'error') { setPhase('idle'); setError(''); }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        void submit();
                      }
                    }}
                    disabled={phase === 'saving'}
                  />
                </label>
                {loggedMinutes && loggedMinutes > 0 && loggedInput.trim() !== formatDuration(loggedMinutes) ? (
                  <span className="qa-logchip-readback">= {formatDuration(loggedMinutes)}</span>
                ) : null}
              </div>
            </div>

      {/* Inline menus (one at a time; they push content down so nothing clips) */}
      {openMenu === 'list' && <ListPicker onPick={pickList} cachedLists={pickableLists} />}

      {(openMenu === 'logged' || openMenu === 'estimate') && (
        <div className="qa-menu qa-duration-menu">
          <label className="qa-duration-label" htmlFor="qa-duration-input">
            {openMenu === 'logged' ? 'Time already logged' : 'Time estimate'}
          </label>
          <input
            id="qa-duration-input"
            className="qa-search qa-duration-input"
            value={openMenu === 'logged' ? loggedInput : estimateInput}
            onChange={(e) => {
              if (openMenu === 'logged') setLoggedInput(e.target.value);
              else setEstimateInput(e.target.value);
              if (phase === 'error') { setPhase('idle'); setError(''); }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setOpenMenu(null); } }}
            placeholder="1 hour 20 minutes"
            aria-invalid={!!(openMenu === 'logged' ? loggedInput.trim() && !loggedMinutes : estimateInput.trim() && !estimateMinutes)}
            autoFocus
          />
          <div className="qa-duration-hint">
            {openMenu === 'logged'
              ? 'Adds a time entry when you create the task.'
              : '1d = 8h · 1w = 5d'}
            {' · '}Try 1h 20m or 1:20.
          </div>
          <div className="qa-duration-readback">
            {openMenu === 'logged'
              ? loggedInput.trim() && (loggedMinutes && loggedMinutes > 0 ? formatDuration(loggedMinutes) : 'Enter a positive duration')
              : estimateInput.trim() && (estimateMinutes && estimateMinutes > 0 ? formatDuration(estimateMinutes) : 'Enter a positive duration')}
          </div>
        </div>
      )}

      {openMenu === 'priority' && (
        <div className="qa-menu">
          <div className="qa-menu-scroll">
            {PRIORITIES.map((p) => (
              <button
                key={p.value}
                type="button"
                className="qa-opt-row"
                onClick={() => {
                  setPriority(p.value);
                  setOpenMenu(null);
                }}
              >
                <span className="qa-dot" style={{ background: p.color }} />
                <span className="qa-opt-main">{p.label}</span>
                {priority === p.value && <span className="qa-check">✓</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {openMenu === 'assignee' && (
        <div className="qa-menu">
          <div className="qa-menu-scroll">
            {assignable.length === 0 ? (
              <div className="qa-menu-empty">No assignable members</div>
            ) : (
              assignable.map((u) => {
                const on = assigneeIds.includes(u.id);
                return (
                  <button key={u.id} type="button" className="qa-opt-row" onClick={() => toggleAssignee(u.id)}>
                    <span className="qa-avatar">{initials(u.display_name, u.email)}</span>
                    <span className="qa-opt-main">{u.display_name || u.email}</span>
                    {on && <span className="qa-check">✓</span>}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {openMenu === 'date' && (
        <div className="qa-menu">
          <div className="qa-quickchips">
            {[
              { label: 'Today', value: todayYmd() },
              { label: 'Tomorrow', value: tomorrowYmd() },
              { label: 'This weekend', value: weekendYmd() },
              { label: 'Next week', value: nextWeekYmd() },
            ].map((c) => (
              <button
                key={c.label}
                type="button"
                className={`qa-chip qa-qchip${workDate === c.value ? ' active' : ''}`}
                onClick={() => {
                  setWorkDate(c.value);
                  setOpenMenu(null);
                }}
              >
                <span className="qa-qchip-label">{c.label}</span>
                <span className="qa-qchip-sub">{shortDay(c.value)}</span>
              </button>
            ))}
          </div>
          <MiniCalendar
            value={workDate}
            onPick={(s) => {
              setWorkDate(s);
              setOpenMenu(null);
            }}
          />
          <div className="qa-menu-foot">
            <span>{workDate ? dateLabel(workDate) : 'No date set'}</span>
            <button
              type="button"
              className="qa-linkbtn"
              onClick={() => {
                setWorkDate(null);
                setOpenMenu(null);
              }}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {openMenu === 'rangedate' && (
        <div className="qa-menu">
          <div className="qa-quickchips">
            <button
              type="button"
              className="qa-chip"
              onClick={() => {
                setStartDate(todayYmd());
                setDueDate(tomorrowYmd());
                setOpenMenu(null);
              }}
            >
              <span className="qa-qchip-label">Today → Tomorrow</span>
            </button>
            <button
              type="button"
              className="qa-chip"
              onClick={() => {
                setStartDate(null);
                setDueDate(null);
                setOpenMenu(null);
              }}
            >
              <span className="qa-qchip-label">Clear dates</span>
            </button>
          </div>
          <div className="qa-range">
            <label>
              Start
              <input
                type="date"
                className="qa-date-input"
                value={startDate || ''}
                onChange={(e) => setStartDate(e.target.value || null)}
              />
            </label>
            <label>
              Due
              <input
                type="date"
                className="qa-date-input"
                value={dueDate || ''}
                onChange={(e) => setDueDate(e.target.value || null)}
              />
            </label>
          </div>
        </div>
      )}

      {openMenu === 'type' && (
        <div className="qa-menu">
          <input
            className="qa-search"
            autoFocus
            placeholder="Search task types (e.g. Focus, Plan, Call)…"
            value={typeSearch}
            onChange={(e) => {
              setTypeSearch(e.target.value);
              setTypeHi(0);
            }}
            onKeyDown={onTypeKeyDown}
          />
          <div className="qa-menu-scroll qa-type-scroll">
            {!taskTypes && <div className="qa-menu-empty">Loading task types…</div>}
            {taskTypes && typeGroups.length === 0 && (
              <div className="qa-menu-empty">No task types found — try a different term</div>
            )}
            {typeGroups.map((g) => (
              <div key={g.group}>
                <div className="qa-grouphead qa-type-group">
                  {g.group}
                  <span className="qa-type-count">{g.items.length}</span>
                </div>
                {g.items.map((t) => {
                  const flatIdx = typeFlat.indexOf(t);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`qa-opt-row qa-type-row${flatIdx === typeHi ? ' hi' : ''}`}
                      onClick={() => pickType(t.id)}
                      onMouseEnter={() => setTypeHi(flatIdx)}
                    >
                      <span className="qa-type-badge" style={{ backgroundColor: `${t.color}22`, color: t.color }}>
                        <span className="qa-dot" style={{ background: t.color }} />
                      </span>
                      <span className="qa-type-main">
                        <span className="qa-type-name">
                          {t.name}
                          {t.is_default && <span className="qa-type-default">Default</span>}
                        </span>
                        {!!t.description && <span className="qa-type-desc">{t.description}</span>}
                      </span>
                      {t.id === taskTypeId && <span className="qa-check">✓</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="qa-menu-foot">
            <span>{typeFlat.length} task type{typeFlat.length !== 1 ? 's' : ''}</span>
            <span>↑↓ navigate · ↵ pick</span>
          </div>
        </div>
      )}

      {openMenu === 'status' && (
        <div className="qa-menu">
          <div className="qa-status-search">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              className="qa-status-search-input"
              autoFocus
              placeholder="Search statuses (e.g. Front burner, Starting today)…"
              value={statusSearch}
              onChange={(e) => {
                setStatusSearch(e.target.value);
                setStatusHi(0);
              }}
              onKeyDown={onStatusKeyDown}
            />
            {statusSearch && (
              <button
                type="button"
                className="qa-status-search-clear"
                onClick={() => setStatusSearch('')}
                aria-label="Clear search"
              >
                <PanelIcon name="close" />
              </button>
            )}
          </div>
          <div className="qa-menu-hint">
            {isTaskCatalogType
              ? (statusGroupName ? `Stage workflow · ${statusGroupName}` : 'Task workflow statuses')
              : `Space statuses · ${currentType?.name || ''}`}
          </div>
          <div className="qa-menu-scroll qa-status-scroll">
            {isTaskCatalogType ? (
              catalogGroups.length === 0 ? (
                <div className="qa-menu-empty">
                  <div className="qa-empty-title">No statuses match “{statusSearch}”</div>
                  <div className="qa-empty-sub">Try searching with a different term</div>
                </div>
              ) : (
                catalogGroups.map((g) => (
                  <div key={g.group}>
                    <div className="qa-grouphead qa-status-group">
                      <span className="qa-status-group-label">
                        <span>{g.label}</span>
                      </span>
                      <span className="qa-type-count">{g.items.length}</span>
                    </div>
                    {g.items.map((s) => {
                      const flatIdx = catalogFlat.indexOf(s);
                      const selected = status === s.key;
                      return (
                        <button
                          key={s.key}
                          type="button"
                          title={s.description}
                          className={`qa-opt-row qa-status-row${selected ? ' selected' : ''}${flatIdx === statusHi ? ' hi' : ''}`}
                          onClick={() => pickStatus(s.key)}
                          onMouseEnter={() => setStatusHi(flatIdx)}
                        >
                          <span className="qa-status-badge" style={{ backgroundColor: `${s.color}29`, color: s.color }}>
                            <span className="qa-dot" style={{ background: s.color }} />
                          </span>
                          <span className="qa-status-main">
                            <span className="qa-status-name">{s.label}</span>
                            {!!s.description && <span className="qa-status-desc">{s.description}</span>}
                          </span>
                          {selected && (
                            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                              <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                            </svg>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )
            ) : spaceStatuses.length === 0 ? (
              <div className="qa-menu-empty">Loading statuses…</div>
            ) : spaceGroups.length === 0 ? (
              <div className="qa-menu-empty">
                <div className="qa-empty-title">No statuses found</div>
                <div className="qa-empty-sub">Try searching with a different term</div>
              </div>
            ) : (
              spaceGroups.map((g) => (
                <div key={g.groupName}>
                  <div className="qa-grouphead qa-status-group">
                    <span className="qa-status-group-label">
                      <span>{g.groupName}</span>
                    </span>
                    <span className="qa-type-count">{g.items.length}</span>
                  </div>
                  {g.items.map(({ status: s, description }) => {
                    const flatIdx = spaceFlat.findIndex((f) => f.status.id === s.id);
                    const selected = status === s.name;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`qa-opt-row qa-status-row${selected ? ' selected' : ''}${flatIdx === statusHi ? ' hi' : ''}`}
                        onClick={() => pickStatus(s.name)}
                        onMouseEnter={() => setStatusHi(flatIdx)}
                      >
                        <span className="qa-status-badge" style={{ backgroundColor: `${s.color}29`, color: s.color }}>
                          <span className="qa-dot" style={{ background: s.color }} />
                        </span>
                        <span className="qa-status-main">
                          <span className="qa-status-name">
                            {s.name}
                            {s.is_default && <span className="qa-type-default">Default</span>}
                          </span>
                          {!!description && <span className="qa-status-desc">{description}</span>}
                        </span>
                        {selected && (
                          <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                            <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
          <div className="qa-menu-foot">
            <span>{statusFlatCount} status{statusFlatCount !== 1 ? 'es' : ''} available</span>
            <span>↑↓ navigate · ↵ pick</span>
          </div>
        </div>
      )}

      {openMenu === 'labels' && (
        <div className="qa-menu">
          <input
            className="qa-search"
            autoFocus
            placeholder={selectedList ? `Search labels in ${selectedList.name}…` : 'Search labels…'}
            value={labelQuery}
            onChange={(e) => setLabelQuery(e.target.value)}
          />
          <div className="qa-menu-scroll">
            {!selectedList && <div className="qa-menu-empty">Pick a list to see its labels</div>}
            {selectedList && filteredLabelGroups.length === 0 && (
              <div className="qa-menu-empty">{lq ? 'No labels match' : 'No labels in this workspace yet'}</div>
            )}
            {filteredLabelGroups.map((g) => (
              <div key={g.group.id}>
                <div className="qa-grouphead">{g.group.name}</div>
                {g.labels.map((tag) => {
                  const on = selectedLabels.some((t) => t.id === tag.id);
                  return (
                    <button key={tag.id} type="button" className="qa-opt-row" onClick={() => toggleLabel(tag)}>
                      <span className="qa-dot" style={{ background: tag.color || '#6b7280' }} />
                      <span className="qa-opt-main">{tag.name}</span>
                      {on && <span className="qa-check">✓</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {openMenu === 'goal' && (
        <div className="qa-menu">
          <input
            className="qa-search"
            autoFocus
            placeholder="Search goals…"
            value={goalQuery}
            onChange={(e) => setGoalQuery(e.target.value)}
          />
          <div className="qa-menu-scroll">
            {goals === null && <div className="qa-menu-empty">Loading goals…</div>}
            {goals !== null && goals.length === 0 && (
              <div className="qa-menu-empty">No goals yet — create one in Goals first</div>
            )}
            {goals !== null && goals.length > 0 && filteredGoals.length === 0 && (
              <div className="qa-menu-empty">No goals match</div>
            )}
            {[...goalGroupsByProject.entries()].map(([projectName, projectGoals]) => (
              <div key={projectName}>
                <div className="qa-grouphead">{projectName}</div>
                {projectGoals.map((g) => {
                  const on = selectedGoalIds.includes(g.id);
                  const color = goalProjectById.get(g.project_id)?.color || '#7c5cff';
                  return (
                    <button key={g.id} type="button" className="qa-opt-row" onClick={() => toggleGoal(g.id)}>
                      <span className="qa-dot" style={{ background: color }} />
                      <span className="qa-opt-main">{g.name}</span>
                      <span className="qa-opt-sub">
                        {g.completed_count}/{g.task_count} done · {Math.round(g.progress || 0)}%
                      </span>
                      {on && <span className="qa-check">✓</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {goalCount > 0 && (
            <div className="qa-menu-foot">
              <span>{goalCount} goal{goalCount !== 1 ? 's' : ''} selected</span>
              <button
                type="button"
                className="qa-linkbtn"
                onClick={() => {
                  setSelectedGoalIds([]);
                  setOpenMenu(null);
                }}
              >
                Clear
              </button>
            </div>
          )}
        </div>
      )}

            {/* Footer: keyboard hint + current list */}
            <div className="qa-footer">
              <div className="qa-hint">
                {phase === 'saving' && <span>{uploading ? 'Uploading attachments…' : 'Adding…'}</span>}
                {phase === 'done' && <span className="qa-ok">{attachments.length ? 'Added · attachments uploaded ✓' : 'Added ✓'}</span>}
                {phase === 'error' && <span className="qa-err">{error}</span>}
                {phase === 'idle' && (
                  <span>
                    <b>Enter</b> to add · <b>Esc</b> to dismiss · drop files anywhere to attach
                  </span>
                )}
              </div>
              <div className="qa-footer-list" title={selectedPath}>
                {selectedPath}
              </div>
            </div>
          </>
        ) : (
          <div className="qa-tray">
            {attachments.length === 0 && activeBgJobs.length === 0 ? (
              <div className="qa-tray-empty">
                Nothing in the tray yet. Drop files anywhere to attach them to your next task.
              </div>
            ) : (
              <>
                {attachments.length > 0 && (
                  <div className="qa-attachments">
                    {attachments.map((a) => (
                      <div key={a.id} className="qa-att" title={a.file.name}>
                        {a.previewUrl ? (
                          <img className="qa-att-thumb" src={a.previewUrl} alt={a.file.name} />
                        ) : (
                          <div className="qa-att-thumb qa-att-file">📎</div>
                        )}
                        <span className="qa-att-name">{a.file.name}</span>
                        <button
                          type="button"
                          className="qa-att-remove"
                          onClick={() => removeAttachment(a.id)}
                          title="Remove"
                          aria-label={`Remove ${a.file.name}`}
                        >
                          <PanelIcon name="close" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {activeBgJobs.length > 0 && (
                  <div className="qa-bgjobs">
                    {activeBgJobs.map((j) => (
                      <div key={j.key} className="qa-bgjob">
                        {j.active ? (
                          <span className="qa-bg-note">
                            Uploading {j.files.length} {j.files.length === 1 ? 'attachment' : 'attachments'} · “{j.taskTitle}”
                          </span>
                        ) : (
                          <>
                            <span className="qa-err">
                              “{j.taskTitle}” — {j.files.length} {j.files.length === 1 ? 'file' : 'files'} failed to upload
                            </span>
                            <button type="button" className="qa-chip" onClick={() => retryBgJob(j.key)}>
                              Retry
                            </button>
                            <button
                              type="button"
                              className="qa-att-remove"
                              onClick={() => dismissBgJob(j.key)}
                              title="Dismiss"
                              aria-label="Dismiss failed uploads"
                            >
                              <PanelIcon name="close" />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── list picker (search across all spaces/folders the user can post to) ───────
function ListPicker({ onPick, cachedLists }: { onPick: (l: SelectedList) => void; cachedLists?: PickableList[] }) {
  const [query, setQuery] = useState('');
  const [lists, setLists] = useState<PickableList[] | null>((cachedLists && cachedLists.length > 0) ? cachedLists : pickCache);
  const [err, setErr] = useState('');

  useEffect(() => {
    // Show cached lists instantly but always re-validate in the background —
    // otherwise lists created since this window last opened never appear.
    let alive = true;
    loadPickableLists()
      .then((r) => alive && setLists(r))
      .catch((e) => {
        if (alive && !pickCache) setErr(e instanceof Error ? e.message : 'Failed to load lists');
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = query.trim().toLowerCase();
  const matches = (lists || []).filter(
    (l) =>
      !q ||
      l.name.toLowerCase().includes(q) ||
      l.spaceName.toLowerCase().includes(q) ||
      (l.folderName || '').toLowerCase().includes(q),
  );

  return (
    <div className="qa-menu">
      <input
        className="qa-search"
        autoFocus
        placeholder="Search lists…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="qa-menu-scroll">
        {err && <div className="qa-menu-empty">{err}</div>}
        {!err && !lists && <div className="qa-menu-empty">Loading lists…</div>}
        {!err && lists && matches.length === 0 && <div className="qa-menu-empty">No lists found</div>}
        {matches.map((l) => (
          <button key={l.id} type="button" className="qa-opt" onClick={() => onPick({ id: l.id, name: l.name, spaceId: l.spaceId, defaultTaskTypeId: l.defaultTaskTypeId })}>
            <span className="qa-opt-main">{l.name}</span>
            <span className="qa-opt-sub">{l.folderName ? `${l.spaceName} / ${l.folderName}` : l.spaceName}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
