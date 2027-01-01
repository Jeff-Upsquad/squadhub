import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { GroupBy, SortBy } from '../lib/taskGrouping';
import type { TaskFilterState } from '../lib/filters';
import { isFilterEmpty } from '../lib/filters';
import type { QuickFilterState } from '../lib/quickFilters';
import { cleanQuickFilter, isQuickFilterEmpty } from '../lib/quickFilters';

export type ViewMode = 'list' | 'board' | 'whiteboard';
export type DashboardTab = 'today' | 'overdue' | 'tomorrow' | 'all';
export type HomeCardReturn = { card: Exclude<DashboardTab, 'all'>; through: string };
export type ListGroupBy = GroupBy;
export type TodayListView = 'list' | 'calendar';
// Calendar app view mode + which weekday the Week/Month grids start on (0=Sun…6=Sat).
// Synced cross-device via the view-preferences payload.
export type CalendarMode = 'month' | 'week' | '5day' | '4day' | 'day';
// Bucket constants live in lib/focusBuckets so non-store code (e.g. the
// Top Priority gate) can use them without pulling in the persisted store.
import {
  EVENING_START_HOUR,
  NIGHT_START_HOUR,
  focusBucketForMinute,
  effectiveFocusBucket,
  type CollapsibleFocusSection,
  type FocusBucket,
  type FocusPlan,
} from '../lib/focusBuckets';

export { EVENING_START_HOUR, NIGHT_START_HOUR, focusBucketForMinute, effectiveFocusBucket };
export type { CollapsibleFocusSection, FocusBucket };
export type HomeView = 'hub' | 'chat' | 'tasks' | 'inbox' | 'my-tasks' | 'goals' | 'mentions' | 'later' | 'checkin' | 'checkin-partners' | 'time-management' | 'sales-leads' | 'leads' | 'cashbook' | 'opportunities' | 'subscription-cards' | 'job-cards' | 'day-planner';

export interface TimerState {
  taskId: string;
  taskTitle: string;
  listId: string;
  startedAt: number;
  baseTracked: number;
  elapsedBefore?: number;
  allowDetachedStop?: boolean;
  sessionId?: string;
}

// Parallel timers: 1 primary + up to 5 secondary. `timers[0]` is always the
// earliest-started running timer — that's the primary by definition; when it
// stops, the next-earliest secondary is promoted implicitly.
export const MAX_SECONDARY_TIMERS = 5;
export const MAX_PARALLEL_TIMERS = MAX_SECONDARY_TIMERS + 1;

// A task timer session stops itself after this long, so a forgotten timer can't
// log days of time. Mirrored on the server by MAX_TIMER_ENTRY_SECONDS.
export const MAX_TIMER_SESSION_MS = 8 * 60 * 60 * 1000;

// One task's slice of a closed timer segment. Wall-clock time between two
// timer start/stop events is divided evenly among every timer that was running
// through that segment; callers persist each share as a task time entry.
export interface TimerShare {
  exclusiveSegment?: boolean;
  /** How many timers shared this segment; set when the phone could have stopped it. */
  managedSegment?: number;
  taskId: string;
  listId: string;
  /** Segment start (ms epoch) — becomes the time entry's started_at. */
  startedAt: number;
  stoppedAt?: number;
  seconds: number;
}

export interface ManualSplitResult {
  effectiveManualDuration: number;
  shares: TimerShare[];
  overlapSec: number;
}

export interface PendingTimeSyncItem {
  exclusiveSegment?: boolean;
  /** How many timers shared this segment; set when the phone could have stopped it. */
  managedSegment?: number;
  id: string;
  taskId: string;
  listId: string;
  startedAt: number;
  stoppedAt?: number;
  seconds: number;
  createdAt: number;
}

// A start request that hit the "another timer is already running" gate. Held
// here (not persisted) so the global TimerConflictDialog can render it from
// any surface that starts timers.
export interface PendingTimerStart {
  taskId: string;
  taskTitle: string;
  listId: string;
  baseTracked: number;
  // True when the target is a work-block task: starting "a timer" on it must
  // start a work-block run instead of a per-task timer, so the run-based
  // completions system engages no matter which client completes work inside it
  // (including the companion app's complete-on-add, which only the server sees).
  isWorkBlock?: boolean;
}

// Close the running segment: every currently running timer gets an equal split
// of the wall-clock elapsed since the segment opened.
function closeSegmentShares(timers: TimerState[], segmentStart: number | null, now: number): TimerShare[] {
  if (!timers.length || segmentStart === null) return [];
  const elapsed = (now - segmentStart) / 1000;
  const managed = timers.every(timer => timer.allowDetachedStop);
  if (timers.length === 1) {
    const [timer] = timers;
    const seconds = Math.round(elapsed);
    return seconds < 1 ? [] : [{ taskId: timer.taskId, listId: timer.listId, startedAt: segmentStart, seconds,
      ...(managed ? { managedSegment: timers.length } : {}),
      ...(timer.allowDetachedStop && segmentStart === timer.startedAt && !timer.elapsedBefore
        ? { exclusiveSegment: true } : {}) }];
  }

  const wholeSeconds = Math.floor(elapsed);
  const perTimer = Math.floor(wholeSeconds / timers.length);
  const remainder = wholeSeconds % timers.length;
  return timers.map((timer, index) => ({
    taskId: timer.taskId,
    listId: timer.listId,
    startedAt: segmentStart,
    stoppedAt: now,
    ...(managed ? { managedSegment: timers.length } : {}),
    seconds: perTimer + (index < remainder ? 1 : 0),
  })).filter((share) => share.seconds > 0);
}

const timerExpiresAt = (t: TimerState) =>
  t.startedAt + MAX_TIMER_SESSION_MS - (t.elapsedBefore || 0) * 1000;

// Close every timer that has passed the session limit, as of the moment it hit
// the limit rather than now. Survivors keep the equal-split accounting up to
// each expiry, and only the time before it is ever logged.
function settleExpiredTimers(timers: TimerState[], segmentStart: number | null, now: number) {
  let running = timers;
  let segment = segmentStart;
  const shares: TimerShare[] = [];
  const expired: TimerState[] = [];
  while (running.length) {
    const nextExpiry = Math.min(...running.map(timerExpiresAt));
    if (nextExpiry > now) break;
    const at = segment === null ? nextExpiry : Math.max(segment, nextExpiry);
    shares.push(...closeSegmentShares(running, segment, at));
    expired.push(...running.filter((t) => timerExpiresAt(t) <= at));
    running = running.filter((t) => timerExpiresAt(t) > at);
    segment = running.length ? at : null;
  }
  return { timers: running, segmentStart: segment, shares, expired };
}

/** Broadcast live timer changes across browser tabs/windows to prevent concurrent drift. */
export function broadcastTimerState(timers: TimerState[], timerSegmentStart: number | null): void {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel('squadhub_timer_sync');
      bc.postMessage({ type: 'SYNC_TIMERS', timers, timerSegmentStart, pausedTimers: usePMStore.getState().pausedTimers });
      bc.close();
    } catch {}
  }
}

// Target for the grouped-task detail panel (the work-block-style view opened by
// clicking a "Grouped tasks under …" row's name). A group is virtual, so we
// carry its stable run key, label, a list-id hint for time attribution, and a
// lightweight snapshot of its child tasks for the "Tasks in this group" list.
export interface GroupRunPanelTarget {
  key: string;
  label: string;
  listId: string | null;
  tasks: { id: string; title: string }[];
}

interface PMState {
  activeSpaceId: string | null;
  activeListId: string | null;
  activeFolderId: string | null;
  activeSpacePageId: string | null;
  activeTaskId: string | null;
  activeDesignFolderId: string | null;
  activeDashboardTab: DashboardTab | null;
  // Which Home "disappearing card" (Urgent / Recordings / Meetings / Calls) has
  // its slide-in list panel open. Keyed by the card's config key; null = closed.
  // Not persisted — a panel shouldn't reopen on reload (mirrors newTasksOpen).
  activeSecondaryCard: string | null;
  // The full-page "New Tasks" review popup (My Home). Separate from
  // activeDashboardTab — that drives the right-sliding bucket panel; this is a
  // distinct full-screen overlay. Not persisted (a modal shouldn't reopen on reload).
  newTasksOpen: boolean;
  // True while a list/board view is showing its own floating "New task" button.
  // The global top-bar "+" create button hides itself when this is set, so the
  // two create affordances don't both show at once. Transient (not persisted) —
  // set by ListPage on mount/unmount, mirrors newTasksOpen.
  newTaskFabVisible: boolean;
  homeView: HomeView;
  contextListId: string | null;
  viewMode: ViewMode;
  // The active named view (tab) per list, keyed by list id. Persisted + synced so
  // the last-opened tab is restored across reloads and devices. Falls back to the
  // list's default view when absent.
  activeViewIdByList: Record<string, string>;
  listGroupBy: ListGroupBy;
  myTasksOnly: boolean;
  collapsedGroups: Record<string, boolean>;
  // Per-container expand state for Home's "Grouped tasks under {name}" rows
  // (keyed by container id). Default (absent) = collapsed.
  groupedExpanded: Record<string, boolean>;
  // Collapse state for Home's Evening / Night Focus-list buckets and the
  // Snoozed section (keyed by section). Evening/Night default (absent) =
  // expanded; each auto-expands once when its time of day arrives, and
  // focusBucketAutoOpenedDate records the local date that last happened, so the
  // auto-open fires once per day and doesn't override a user who deliberately
  // re-collapses the section afterward. The Snoozed section defaults collapsed.
  focusBucketCollapsed: Partial<Record<CollapsibleFocusSection, boolean>>;
  focusBucketAutoOpenedDate: Partial<Record<FocusBucket, string>>;
  sidebarSectionsExpanded: Record<string, boolean>;
  expandedSpaces: Record<string, boolean>;
  expandedFolders: Record<string, boolean>;
  expandedClients: Record<string, boolean>;
  favoriteItemsOrder: string[];
  appFavoritesOrder: string[];
  sidebarSectionOrder: string[];
  selectedTasks: string[];
  // Map of task IDs currently animating out → their pre-fade raw status string.
  // The snapshot lets grouping functions (groupTasksByStatus, groupByStatus) keep
  // the row in its original status bucket while the CSS slide plays, instead of
  // re-bucketing it the same render tick the optimistic status patch lands.
  fadingTaskIds: Map<string, string>;
  // Secondary task displayed in a side-peek next to the main detail panel.
  // Used when the user clicks a task reference inside another task's panel
  // (e.g. from the work-block "Activity during this run" section) and wants
  // to view it without losing the host panel's context.
  peekTaskId: string | null;
  /** Subtasks opened over the main task panel, outermost first. */
  subtaskTrail: string[];
  // The grouped-task ("Grouped tasks under …") detail panel target, opened by
  // clicking the grouped row's name. Mirrors the work-block task type view but
  // for a virtual group (no task row). Not persisted.
  groupRunPanel: GroupRunPanelTarget | null;
  // Running per-task timers, ordered by start time (timers[0] = primary).
  // A shared segment clock (timerSegmentStart) marks the last start/stop event;
  // the wall-clock since then is what gets split evenly across `timers` when
  // the next event closes the segment.
  timers: TimerState[];
  timerSegmentStart: number | null;
  pausedTimers: TimerState[];
  pendingTimerStart: PendingTimerStart | null;
  pendingTimeSync: PendingTimeSyncItem[];
  filtersByScope: Record<string, TaskFilterState>;
  /** Per-scope quick filter (priority / stage / task type / labels), keyed like filtersByScope. */
  quickFiltersByScope: Record<string, QuickFilterState>;
  /** Per-view column show/hide + order, keyed by scope (`listview:<viewId>`, `list:<id>`, `folder:<id>`, `space:<id>`). */
  columnPrefsByScope: Record<string, import('@squadhub/shared').ListViewColumnState[]>;
  focusedTodayIds: string[];
  focusedTodayDate: string;
  focusBuckets: Record<string, FocusBucket>;
  // Sticky Evening/Night section per recurrence template id. Unlike
  // focusBuckets it survives the midnight rollover, so each day's freshly
  // spawned copy of a recurring task reappears in the same section.
  recurringFocusBuckets: Record<string, FocusBucket>;
  // Sections chosen for a later day; applied by rolloverFocusBuckets.
  focusPlans: Record<string, FocusPlan>;
  // Local date (todayKey) the per-instance focusBuckets were last rolled over.
  // When it goes stale, rolloverFocusBuckets moves Evening/Night tasks to Focus.
  // Explicit main Focus placements and recurringFocusBuckets stay untouched.
  focusBucketsRolloverDate: string;
  // Persistent removal history: undated, unstarred tasks stay out of Home.
  removedFromFocusIds: string[];
  // Same-day dismissal also hides dated tasks until the next day.
  dismissedInProgressIds: string[];
  dismissedInProgressDate: string;
  groupByScope: Record<string, GroupBy>;
  sortByScope: Record<string, SortBy>;
  focusTodayScope: Record<string, boolean>;
  /** Group order per scope (Space / Folder pages); absent = ascending. */
  groupDirByScope: Record<string, 'asc' | 'desc'>;
  // Group-by selection for each Home "disappearing card" panel, keyed by card
  // key ('urgent' | 'recordings' | 'meetings' | 'calls'). Persisted so it sticks
  // across refresh and syncs across devices.
  secondaryCardGroupBy: Record<string, GroupBy>;
  todayListGroupBy: GroupBy;
  todayListView: TodayListView;
  /** Hand-set order of the Top Priority card (see lib/topPriorityOrder). */
  topPriorityOrder: string[];
  homeDeferredUntil: Record<string, number>;
  homeCardReturns: Record<string, HomeCardReturn>;
  setHomeCardReturn: (taskId: string, placement: HomeCardReturn | null) => void;
  setHomeDeferredUntil: (taskId: string, until: number | null) => void;
  setTopPriorityOrder: (keys: string[]) => void;
  calendarMode: CalendarMode;
  calendarWeekStart: number;
  // Last in-app view (MainLayout's section + home sub-view), persisted so a
  // full-page refresh restores where the user was instead of resetting to My
  // Home. Stored as plain strings to avoid a store→layout import cycle;
  // MainLayout casts on read and its render switch falls back to My Home for
  // any unknown value.
  lastActiveSection: string;
  lastHomeView: string;
  setActiveSpace: (id: string | null) => void;
  setActiveList: (id: string | null) => void;
  setActiveFolder: (id: string | null) => void;
  setActiveSpacePage: (id: string | null) => void;
  setActiveTask: (id: string | null) => void;
  setPeekTask: (id: string | null) => void;
  /** Open a subtask over the panel at `depth` (0 = the main panel). */
  openSubtask: (depth: number, id: string) => void;
  /** Go back to the panel at `depth`, closing every subtask above it. */
  backToDepth: (depth: number) => void;
  setGroupRunPanel: (target: GroupRunPanelTarget | null) => void;
  setActiveDesignFolder: (id: string | null) => void;
  setContextListId: (id: string | null) => void;
  setActiveDashboardTab: (tab: DashboardTab | null) => void;
  setActiveSecondaryCard: (key: string | null) => void;
  setNewTasksOpen: (open: boolean) => void;
  setNewTaskFabVisible: (visible: boolean) => void;
  setHomeView: (v: HomeView) => void;
  setViewMode: (mode: ViewMode) => void;
  setActiveView: (listId: string, viewId: string) => void;
  setListGroupBy: (g: ListGroupBy) => void;
  setMyTasksOnly: (v: boolean) => void;
  toggleGroupCollapse: (statusId: string) => void;
  setGroupCollapsed: (groupKey: string, collapsed: boolean) => void;
  toggleTaskSelection: (taskId: string) => void;
  selectAllTasks: (taskIds: string[]) => void;
  clearSelection: () => void;
  markFading: (taskId: string, prevStatus: string) => void;
  unmarkFading: (taskId: string) => void;
  startParallelTimer: (taskId: string, taskTitle: string, listId: string, baseTracked: number) => { shares: TimerShare[] } | null;
  adoptCompanionTimer: (taskId: string, taskTitle: string, listId: string, baseTracked: number, startedAt: number) => { shares: TimerShare[] } | null;
  stopParallelTimer: (taskId: string) => { stopped: TimerState; shares: TimerShare[] } | null;
  expireLongRunningTimers: () => { expired: TimerState[]; shares: TimerShare[] };
  splitRunningTimersForManualEntry: (manualTaskId: string, manualStartMs: number, manualDurationSec: number) => ManualSplitResult;
  setPendingTimerStart: (pending: PendingTimerStart | null) => void;
  enqueueTimeShares: (shares: TimerShare[]) => void;
  removePendingTimeSyncItem: (id: string) => void;
  checkpointRunningTimers: (minElapsedSeconds?: number) => TimerShare[];
  setScopeFilters: (scopeKey: string, next: TaskFilterState) => void;
  clearScopeFilters: (scopeKey: string) => void;
  setScopeQuickFilter: (scopeKey: string, next: QuickFilterState) => void;
  clearScopeQuickFilter: (scopeKey: string) => void;
  setScopeColumns: (scopeKey: string, next: import('@squadhub/shared').ListViewColumnState[]) => void;
  resetScopeColumns: (scopeKey: string) => void;
  setScopedGroupBy: (scopeKey: string, value: GroupBy) => void;
  setScopedGroupDir: (scopeKey: string, value: 'asc' | 'desc') => void;
  setScopedSortBy: (scopeKey: string, value: SortBy) => void;
  setScopedFocusToday: (scopeKey: string, value: boolean) => void;
  setSecondaryCardGroupBy: (cardKey: string, value: GroupBy) => void;
  setTodayListGroupBy: (value: GroupBy) => void;
  setTodayListView: (value: TodayListView) => void;
  toggleGroupedExpanded: (containerId: string) => void;
  setFocusBucketCollapsed: (bucket: CollapsibleFocusSection, collapsed: boolean) => void;
  autoOpenFocusBucket: (bucket: FocusBucket, dateKey: string) => void;
  toggleSidebarSection: (sectionKey: string) => void;
  setSidebarSectionExpanded: (sectionKey: string, expanded: boolean) => void;
  toggleSpaceExpanded: (spaceId: string) => void;
  setSpaceExpanded: (spaceId: string, expanded: boolean) => void;
  toggleFolderExpanded: (folderId: string) => void;
  setFolderExpanded: (folderId: string, expanded: boolean) => void;
  toggleClientExpanded: (clientId: string) => void;
  setClientExpanded: (clientId: string, expanded: boolean) => void;
  setFavoriteItemsOrder: (order: string[]) => void;
  setAppFavoritesOrder: (order: string[]) => void;
  setSidebarSectionOrder: (order: string[]) => void;
  setCalendarMode: (value: CalendarMode) => void;
  setCalendarWeekStart: (value: number) => void;
  setLastView: (section: string, homeView: string) => void;
  toggleFocusToday: (taskId: string) => void;
  setFocusBucket: (taskId: string, bucket: FocusBucket | null, recurringParentId?: string | null) => void;
  setFocusPlan: (taskId: string, plan: FocusPlan | null) => void;
  rolloverFocusBuckets: () => void;
  dismissInProgressTask: (taskId: string) => void;
  rolloverDismissedInProgress: () => void;
  isFocusedToday: (taskId: string) => boolean;
  resetFocusTodayIfStale: () => void;
  _hydrateFromServer: (prefs: Record<string, unknown>) => void;
  _getServerPayload: () => Record<string, unknown>;
  reset: () => void;
}

export const DEFAULT_SIDEBAR_SECTIONS: Record<string, boolean> = {
  unread: true,
  apps: true,
  favorites: true,
  sharedWithMe: true,
  workspaces: true,
  spaces: true,
  channels: true,
  dms: true,
  crmChats: true,
};

export const DEFAULT_SIDEBAR_SECTION_ORDER: string[] = [
  'unread',
  'apps',
  'favorites',
  'sharedWithMe',
  'workspaces',
  'spaces',
  'channels',
  'dms',
  'crmChats',
];

export const todayKey = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

let _debouncedSave: (() => void) | null = null;
export function _setDebouncedSave(fn: () => void) {
  _debouncedSave = fn;
}
function triggerSave() {
  _debouncedSave?.();
}

export const usePMStore = create<PMState>()(
  persist(
    (set, get) => ({
      activeSpaceId: null,
      activeListId: null,
      activeFolderId: null,
      activeSpacePageId: null,
      activeTaskId: null,
      activeDesignFolderId: null,
      activeDashboardTab: null,
      activeSecondaryCard: null,
      newTasksOpen: false,
      newTaskFabVisible: false,
      homeView: 'hub',
      contextListId: null,
      viewMode: 'list',
      activeViewIdByList: {},
      listGroupBy: 'status',
      myTasksOnly: false,
      collapsedGroups: {},
      groupedExpanded: {},
      focusBucketCollapsed: {},
      focusBucketAutoOpenedDate: {},
      sidebarSectionsExpanded: DEFAULT_SIDEBAR_SECTIONS,
      expandedSpaces: {},
      expandedFolders: {},
      expandedClients: {},
      favoriteItemsOrder: [],
      appFavoritesOrder: [],
      sidebarSectionOrder: DEFAULT_SIDEBAR_SECTION_ORDER,
      selectedTasks: [],
      fadingTaskIds: new Map<string, string>(),
      peekTaskId: null,
      subtaskTrail: [],
      groupRunPanel: null,
      timers: [],
      timerSegmentStart: null,
      pausedTimers: [],
      pendingTimerStart: null,
      pendingTimeSync: [],
      filtersByScope: {},
      quickFiltersByScope: {},
      columnPrefsByScope: {},
      focusedTodayIds: [],
      focusedTodayDate: todayKey(),
      focusBuckets: {},
      recurringFocusBuckets: {},
      focusPlans: {},
      focusBucketsRolloverDate: todayKey(),
      removedFromFocusIds: [],
      dismissedInProgressIds: [],
      dismissedInProgressDate: todayKey(),
      groupByScope: {},
      sortByScope: {},
      focusTodayScope: {},
      groupDirByScope: {},
      secondaryCardGroupBy: {},
      todayListGroupBy: 'none',
      todayListView: 'list',
      topPriorityOrder: [],
      homeDeferredUntil: {},
      homeCardReturns: {},
      calendarMode: 'month',
      calendarWeekStart: 0,
      lastActiveSection: 'home',
      lastHomeView: 'hub',

      setActiveSpace: (id) => set({ activeSpaceId: id }),
      setActiveList: (id) => set({ activeListId: id, contextListId: id, selectedTasks: [], activeDesignFolderId: null, activeFolderId: null, activeSpacePageId: null }),
      setActiveFolder: (id) => set({ activeFolderId: id, activeListId: null, activeDesignFolderId: null, activeSpacePageId: null, contextListId: null, selectedTasks: [] }),
      setActiveSpacePage: (id) => set({ activeSpacePageId: id, activeListId: null, activeFolderId: null, activeDesignFolderId: null, contextListId: null, selectedTasks: [] }),
      // Opening the main task clears any open peek so the user doesn't lose
      // track of which is which.
      setActiveTask: (id) => set({ activeTaskId: id, peekTaskId: null, subtaskTrail: [] }),
      setPeekTask: (id) => set({ peekTaskId: id }),
      openSubtask: (depth, id) => set((s) => ({ subtaskTrail: [...s.subtaskTrail.slice(0, depth), id] })),
      backToDepth: (depth) => set((s) => ({ subtaskTrail: s.subtaskTrail.slice(0, depth) })),
      setGroupRunPanel: (target) => set({ groupRunPanel: target }),
      setActiveDesignFolder: (id) => set({ activeDesignFolderId: id, activeListId: null, activeFolderId: null, activeSpacePageId: null, contextListId: null, selectedTasks: [] }),
      setContextListId: (id) => set({ contextListId: id }),
      setActiveDashboardTab: (tab) => set({ activeDashboardTab: tab }),
      setActiveSecondaryCard: (key) => set({ activeSecondaryCard: key }),
      setNewTasksOpen: (open) => set({ newTasksOpen: open }),
      setNewTaskFabVisible: (visible) => set({ newTaskFabVisible: visible }),
      setHomeView: (v) => set({ homeView: v }),
      setViewMode: (mode) => set({ viewMode: mode }),
      setActiveView: (listId, viewId) => {
        set((s) => ({ activeViewIdByList: { ...s.activeViewIdByList, [listId]: viewId } }));
        triggerSave();
      },
      setListGroupBy: (g) => { set({ listGroupBy: g }); triggerSave(); },
      setMyTasksOnly: (v) => { set({ myTasksOnly: v }); triggerSave(); },
      toggleGroupCollapse: (statusId) => {
        set((state) => ({
          collapsedGroups: {
            ...state.collapsedGroups,
            [statusId]: !state.collapsedGroups[statusId],
          },
        }));
        triggerSave();
      },
      // Explicitly set a group's collapsed state. Prefer this over
      // toggleGroupCollapse when the caller knows the effective state but the
      // stored value may be undefined (e.g. a group with defaultCollapsed) —
      // flipping `undefined` would make the first click a no-op.
      setGroupCollapsed: (groupKey, collapsed) => {
        set((state) => ({
          collapsedGroups: { ...state.collapsedGroups, [groupKey]: collapsed },
        }));
        triggerSave();
      },
      toggleGroupedExpanded: (containerId) => {
        set((state) => ({
          groupedExpanded: {
            ...state.groupedExpanded,
            [containerId]: !state.groupedExpanded[containerId],
          },
        }));
        triggerSave();
      },
      setFocusBucketCollapsed: (bucket, collapsed) => {
        set((state) => ({
          focusBucketCollapsed: { ...state.focusBucketCollapsed, [bucket]: collapsed },
        }));
        triggerSave();
      },
      // Mark a bucket's time-of-day threshold as reached for `dateKey` and expand
      // it if collapsed. Stamping the date makes this a once-per-day event, so a
      // user re-collapsing the section afterward isn't overridden on the next tick.
      autoOpenFocusBucket: (bucket, dateKey) =>
        set((state) => ({
          focusBucketCollapsed: { ...state.focusBucketCollapsed, [bucket]: false },
          focusBucketAutoOpenedDate: { ...state.focusBucketAutoOpenedDate, [bucket]: dateKey },
        })),
      toggleSidebarSection: (key) => {
        set((state) => ({
          sidebarSectionsExpanded: {
            ...state.sidebarSectionsExpanded,
            [key]: !(state.sidebarSectionsExpanded[key] ?? true),
          },
        }));
        triggerSave();
      },
      setSidebarSectionExpanded: (key, expanded) => {
        set((state) => ({
          sidebarSectionsExpanded: {
            ...state.sidebarSectionsExpanded,
            [key]: expanded,
          },
        }));
        triggerSave();
      },
      toggleSpaceExpanded: (spaceId) => {
        set((state) => ({
          expandedSpaces: {
            ...state.expandedSpaces,
            [spaceId]: !(state.expandedSpaces[spaceId] ?? false),
          },
        }));
        triggerSave();
      },
      setSpaceExpanded: (spaceId, expanded) => {
        set((state) => ({
          expandedSpaces: {
            ...state.expandedSpaces,
            [spaceId]: expanded,
          },
        }));
        triggerSave();
      },
      toggleFolderExpanded: (folderId) => {
        set((state) => ({
          expandedFolders: {
            ...state.expandedFolders,
            [folderId]: !(state.expandedFolders[folderId] ?? true),
          },
        }));
        triggerSave();
      },
      setFolderExpanded: (folderId, expanded) => {
        set((state) => ({
          expandedFolders: {
            ...state.expandedFolders,
            [folderId]: expanded,
          },
        }));
        triggerSave();
      },
      toggleClientExpanded: (clientId) => {
        set((state) => ({
          expandedClients: {
            ...state.expandedClients,
            [clientId]: !(state.expandedClients[clientId] ?? true),
          },
        }));
        triggerSave();
      },
      setClientExpanded: (clientId, expanded) => {
        set((state) => ({
          expandedClients: {
            ...state.expandedClients,
            [clientId]: expanded,
          },
        }));
        triggerSave();
      },
      setFavoriteItemsOrder: (order) => {
        set({ favoriteItemsOrder: order });
        triggerSave();
      },
      setAppFavoritesOrder: (order) => {
        set({ appFavoritesOrder: order });
        triggerSave();
      },
      setSidebarSectionOrder: (order) => {
        set({ sidebarSectionOrder: order });
        triggerSave();
      },
      toggleTaskSelection: (taskId) =>
        set((state) => ({
          selectedTasks: state.selectedTasks.includes(taskId)
            ? state.selectedTasks.filter((id) => id !== taskId)
            : [...state.selectedTasks, taskId],
        })),
      selectAllTasks: (taskIds) => set({ selectedTasks: taskIds }),
      clearSelection: () => set({ selectedTasks: [] }),
      markFading: (taskId, prevStatus) =>
        set((state) => {
          // Existing-key short-circuit: re-clicks (e.g. user toggles done off
          // and on again before the first animation finishes) must NOT overwrite
          // the pre-fade snapshot — keep the first remembered status so the row
          // stays in its original bucket through the whole animation.
          if (state.fadingTaskIds.has(taskId)) return state;
          const next = new Map(state.fadingTaskIds);
          next.set(taskId, prevStatus);
          return { fadingTaskIds: next };
        }),
      unmarkFading: (taskId) =>
        set((state) => {
          if (!state.fadingTaskIds.has(taskId)) return state;
          const next = new Map(state.fadingTaskIds);
          next.delete(taskId);
          return { fadingTaskIds: next };
        }),
      startParallelTimer: (taskId, taskTitle, listId, baseTracked) => {
        const now = Date.now();
        const settled = settleExpiredTimers(get().timers, get().timerSegmentStart, now);
        const timers = settled.timers;
        if (timers.some((t) => t.taskId === taskId)) return null;
        if (timers.length >= MAX_PARALLEL_TIMERS) return null;
        const shares = [...settled.shares, ...closeSegmentShares(timers, settled.segmentStart, now)];
        const nextTimers = [...timers, { taskId, taskTitle, listId, startedAt: now, baseTracked, allowDetachedStop: true }];
        set({
          timers: nextTimers,
          pausedTimers: get().pausedTimers.filter(t => t.taskId !== taskId),
          timerSegmentStart: now,
        });
        broadcastTimerState(nextTimers, now);
        return { shares };
      },
      adoptCompanionTimer: (taskId, taskTitle, listId, baseTracked, startedAt) => {
        const now = Date.now();
        const settled = settleExpiredTimers(get().timers, get().timerSegmentStart, now);
        const timers = settled.timers;
        if (timers.some((t) => t.taskId === taskId) || timers.length >= MAX_PARALLEL_TIMERS) return null;
        const start = Math.min(now, startedAt);
        const shares = [...settled.shares, ...closeSegmentShares(timers, settled.segmentStart, now)];
        // When another web timer was already running, close its segment and
        // record the companion's time before the handoff separately. From this
        // point forward the existing parallel-timer split applies.
        if (timers.length && now - start >= 1000) {
          shares.push({ taskId, listId, startedAt: start, seconds: Math.floor(Math.min(now - start, MAX_TIMER_SESSION_MS) / 1000) });
        }
        const nextTimers = [...timers, { taskId, taskTitle, listId, startedAt: start, baseTracked }];
        const nextSegment = timers.length ? now : start;
        set({
          timers: nextTimers,
          timerSegmentStart: nextSegment,
        });
        broadcastTimerState(nextTimers, nextSegment);
        return { shares };
      },
      stopParallelTimer: (taskId) => {
        const { timers, timerSegmentStart } = get();
        const stopped = timers.find((t) => t.taskId === taskId);
        if (!stopped) return null;
        const now = Date.now();
        const settled = settleExpiredTimers(timers, timerSegmentStart, now);
        // Stopped after it had already hit the limit: nothing past the limit counts.
        const alreadyExpired = !settled.timers.some((t) => t.taskId === taskId);
        // The stopping timer ran through this segment too, so it takes its
        // equal split alongside the survivors.
        const shares = alreadyExpired
          ? settled.shares
          : [...settled.shares, ...closeSegmentShares(settled.timers, settled.segmentStart, now)];
        const remaining = settled.timers.filter((t) => t.taskId !== taskId);
        const nextSegment = alreadyExpired ? settled.segmentStart : remaining.length ? now : null;
        set({
          timers: remaining,
          timerSegmentStart: nextSegment,
        });
        broadcastTimerState(remaining, nextSegment);
        return { stopped, shares };
      },
      expireLongRunningTimers: () => {
        const settled = settleExpiredTimers(get().timers, get().timerSegmentStart, Date.now());
        if (settled.expired.length) {
          set({ timers: settled.timers, timerSegmentStart: settled.segmentStart });
          broadcastTimerState(settled.timers, settled.segmentStart);
        }
        return { expired: settled.expired, shares: settled.shares };
      },
      splitRunningTimersForManualEntry: (manualTaskId, manualStartMs, manualDurationSec) => {
        const { timers, timerSegmentStart } = get();
        if (!timers.length || timerSegmentStart === null || manualDurationSec <= 0) {
          return { effectiveManualDuration: manualDurationSec, shares: [], overlapSec: 0 };
        }

        const now = Date.now();
        const manualEndMs = manualStartMs + manualDurationSec * 1000;
        const segmentStart = timerSegmentStart;

        // Overlap with the unclosed running segment [segmentStart, now]
        const overlapStart = Math.max(segmentStart, manualStartMs);
        const overlapEnd = Math.min(now, manualEndMs);

        if (overlapEnd <= overlapStart) {
          return { effectiveManualDuration: manualDurationSec, shares: [], overlapSec: 0 };
        }

        const overlapMs = overlapEnd - overlapStart;
        const overlapSec = Math.round(overlapMs / 1000);
        if (overlapSec < 1) {
          return { effectiveManualDuration: manualDurationSec, shares: [], overlapSec: 0 };
        }

        // Running timers + the manual task = total concurrent tasks during overlap
        const isManualInTimers = timers.some((t) => t.taskId === manualTaskId);
        const numConcurrent = timers.length + (isManualInTimers ? 0 : 1);
        const perTaskOverlapShare = Math.max(1, Math.round(overlapSec / numConcurrent));

        const shares: TimerShare[] = [];

        // 1. Portion before overlap (if any): only the running timers were active
        if (overlapStart > segmentStart) {
          const beforeSec = Math.round((overlapStart - segmentStart) / 1000);
          if (beforeSec >= 1) {
            const perTimerBefore = Math.max(1, Math.round(beforeSec / timers.length));
            for (const t of timers) {
              shares.push({ taskId: t.taskId, listId: t.listId, startedAt: segmentStart, seconds: perTimerBefore });
            }
          }
        }

        // 2. Portion during overlap: running timers get their split share
        for (const t of timers) {
          shares.push({ taskId: t.taskId, listId: t.listId, startedAt: overlapStart, seconds: perTaskOverlapShare });
        }

        // 3. Portion after overlap: advances timerSegmentStart to overlapEnd
        const nextSegmentStart = overlapEnd;
        set({ timerSegmentStart: nextSegmentStart });
        broadcastTimerState(timers, nextSegmentStart);

        // 4. Calculate effective duration for the manual entry:
        // (non-overlapping portion) + (split share of overlap)
        const nonOverlapSec = Math.max(0, manualDurationSec - overlapSec);
        const effectiveManualDuration = nonOverlapSec + perTaskOverlapShare;

        return { effectiveManualDuration, shares, overlapSec };
      },
      setPendingTimerStart: (pending) => set({ pendingTimerStart: pending }),
      enqueueTimeShares: (shares) => {
        const real = shares.filter((s) => s.seconds >= 1);
        if (!real.length) return;
        const now = Date.now();
        set((state) => {
          const existing = state.pendingTimeSync || [];
          const additions: PendingTimeSyncItem[] = real.map((s, idx) => ({
            id: `${s.taskId}-${s.startedAt}-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
            taskId: s.taskId,
            listId: s.listId,
            startedAt: s.startedAt,
            stoppedAt: s.stoppedAt,
            exclusiveSegment: s.exclusiveSegment,
            managedSegment: s.managedSegment,
            seconds: s.seconds,
            createdAt: now,
          }));
          return { pendingTimeSync: [...existing, ...additions] };
        });
      },
      removePendingTimeSyncItem: (id) => {
        set((state) => ({
          pendingTimeSync: (state.pendingTimeSync || []).filter((item) => item.id !== id),
        }));
      },
      checkpointRunningTimers: (_minElapsedSeconds = 120) => [],
      setScopeFilters: (scopeKey, next) => {
        set((state) => {
          if (isFilterEmpty(next)) {
            if (!(scopeKey in state.filtersByScope)) return state;
            const { [scopeKey]: _removed, ...rest } = state.filtersByScope;
            return { filtersByScope: rest };
          }
          return { filtersByScope: { ...state.filtersByScope, [scopeKey]: next } };
        });
        triggerSave();
      },
      clearScopeFilters: (scopeKey) => {
        set((state) => {
          if (!(scopeKey in state.filtersByScope)) return state;
          const { [scopeKey]: _removed, ...rest } = state.filtersByScope;
          return { filtersByScope: rest };
        });
        triggerSave();
      },
      setScopeQuickFilter: (scopeKey, next) => {
        const cleaned = cleanQuickFilter(next);
        set((state) => {
          if (isQuickFilterEmpty(cleaned)) {
            if (!(scopeKey in state.quickFiltersByScope)) return state;
            const { [scopeKey]: _removed, ...rest } = state.quickFiltersByScope;
            return { quickFiltersByScope: rest };
          }
          return { quickFiltersByScope: { ...state.quickFiltersByScope, [scopeKey]: cleaned } };
        });
        triggerSave();
      },
      clearScopeQuickFilter: (scopeKey) => {
        set((state) => {
          if (!(scopeKey in state.quickFiltersByScope)) return state;
          const { [scopeKey]: _removed, ...rest } = state.quickFiltersByScope;
          return { quickFiltersByScope: rest };
        });
        triggerSave();
      },
      setScopeColumns: (scopeKey, next) => {
        set((state) => ({
          columnPrefsByScope: { ...state.columnPrefsByScope, [scopeKey]: next },
        }));
        triggerSave();
      },
      resetScopeColumns: (scopeKey) => {
        set((state) => {
          if (!(scopeKey in state.columnPrefsByScope)) return state;
          const { [scopeKey]: _removed, ...rest } = state.columnPrefsByScope;
          return { columnPrefsByScope: rest };
        });
        triggerSave();
      },
      setScopedGroupBy: (scopeKey, value) => {
        set((state) => ({
          groupByScope: { ...state.groupByScope, [scopeKey]: value },
        }));
        triggerSave();
      },
      setScopedSortBy: (scopeKey, value) => {
        set((state) => ({
          sortByScope: { ...state.sortByScope, [scopeKey]: value },
        }));
        triggerSave();
      },
      setScopedGroupDir: (scopeKey, value) => {
        set((state) => ({
          groupDirByScope: { ...state.groupDirByScope, [scopeKey]: value },
        }));
        triggerSave();
      },
      setScopedFocusToday: (scopeKey, value) => {
        set((state) => ({
          focusTodayScope: { ...state.focusTodayScope, [scopeKey]: value },
        }));
        triggerSave();
      },
      setSecondaryCardGroupBy: (cardKey, value) => {
        set((state) => ({
          secondaryCardGroupBy: { ...state.secondaryCardGroupBy, [cardKey]: value },
        }));
        triggerSave();
      },
      setTodayListGroupBy: (value) => {
        set((state) => ({
          todayListGroupBy: value,
          groupByScope: {
            ...state.groupByScope,
            'dashboard:today': value,
            'dashboard:overdue': value,
            'dashboard:tomorrow': value,
            'dashboard:all': value,
            'home:new-tasks': value,
          },
          secondaryCardGroupBy: Object.keys(state.secondaryCardGroupBy).reduce(
            (acc, key) => ({ ...acc, [key]: value }),
            {} as Record<string, GroupBy>,
          ),
        }));
        triggerSave();
      },
      setHomeCardReturn: (taskId, placement) => {
        const today = todayKey();
        set((state) => {
          const next = Object.fromEntries(Object.entries(state.homeCardReturns)
            .filter(([id, value]) => id !== taskId && value.through >= today));
          if (placement) next[taskId] = placement;
          return { homeCardReturns: next };
        });
        triggerSave();
      },
      setHomeDeferredUntil: (taskId, until) => {
        set((state) => {
          const next = Object.fromEntries(Object.entries(state.homeDeferredUntil)
            .filter(([id, time]) => id !== taskId && time > Date.now()));
          if (until != null && until > Date.now()) next[taskId] = until;
          return { homeDeferredUntil: next };
        });
        triggerSave();
      },
      setTopPriorityOrder: (keys) => {
        set({ topPriorityOrder: keys });
        triggerSave();
      },
      setTodayListView: (value) => {
        set({ todayListView: value });
        triggerSave();
      },
      setCalendarMode: (value) => {
        set({ calendarMode: value });
        triggerSave();
      },
      setCalendarWeekStart: (value) => {
        set({ calendarWeekStart: value });
        triggerSave();
      },
      setLastView: (section, homeView) => set({ lastActiveSection: section, lastHomeView: homeView }),
      // Focus stars are persistent now — they no longer clear overnight. Kept
      // as a no-op so existing callers (e.g. useDayPlanner) stay valid.
      resetFocusTodayIfStale: () => {},
      toggleFocusToday: (taskId) => {
        set((state) => {
          const removing = state.focusedTodayIds.includes(taskId);
          const next = removing
            ? state.focusedTodayIds.filter((id) => id !== taskId)
            : [...state.focusedTodayIds, taskId];
          // Unstarring a task drops it from the Focus list entirely, so clear
          // any Evening/Night bucket it had — otherwise a stale entry lingers.
          let focusBuckets = state.focusBuckets;
          if (removing && focusBuckets[taskId]) {
            const fb = { ...focusBuckets };
            delete fb[taskId];
            focusBuckets = fb;
          }
          // focusedTodayDate is no longer used for gating; keep it as a
          // "last changed" marker on the persisted payload.
          return { focusedTodayIds: next, focusedTodayDate: todayKey(), focusBuckets };
        });
        triggerSave();
      },
      setFocusBucket: (taskId, bucket, recurringParentId) => {
        set((state) => {
          const next = { ...state.focusBuckets };
          if (bucket === null) delete next[taskId];
          else next[taskId] = bucket;
          // Recurring tasks also record the section against their template so
          // future spawned copies inherit it — and it survives the midnight
          // rollover (see rolloverFocusBuckets / effectiveFocusBucket).
          let recurringFocusBuckets = state.recurringFocusBuckets;
          if (recurringParentId) {
            const r = { ...recurringFocusBuckets };
            if (bucket === null) delete r[recurringParentId];
            else r[recurringParentId] = bucket;
            recurringFocusBuckets = r;
          }
          // A new placement replaces one waiting for a later day.
          const { [taskId]: _replaced, ...focusPlans } = state.focusPlans;
          return {
            focusBuckets: next, recurringFocusBuckets, focusPlans,
            ...(bucket !== null ? {
              removedFromFocusIds: state.removedFromFocusIds.filter((id) => id !== taskId),
              dismissedInProgressIds: state.dismissedInProgressIds.filter((id) => id !== taskId),
            } : {}),
          };
        });
        triggerSave();
      },
      setFocusPlan: (taskId, plan) => {
        if (!plan && !get().focusPlans[taskId]) return;
        set((state) => {
          const { [taskId]: _previous, ...focusPlans } = state.focusPlans;
          if (plan) focusPlans[taskId] = plan;
          return { focusPlans };
        });
        triggerSave();
      },
      // Move per-instance Evening/Night tasks to Focus once the local day flips.
      // Explicit Focus placements keep previously worked tasks from returning
      // to In progress overnight. Recurring sections remain in their templates.
      // A no-op until the
      // stored date is stale, so the mount call + once-a-minute tick fire it
      // exactly once when midnight passes, even with the app left open.
      rolloverFocusBuckets: () => {
        const today = todayKey();
        let changed = false;
        set((state) => {
          if (state.focusBucketsRolloverDate === today) return state;
          changed = true;
          const focusBuckets: Record<string, FocusBucket> = Object.fromEntries(
            Object.keys(state.focusBuckets).map((id) => [id, 'focus' as const]),
          );
          // Sections planned for today take effect; ones for a missed day lapse.
          const focusPlans: Record<string, FocusPlan> = {};
          for (const [id, plan] of Object.entries(state.focusPlans)) {
            if (plan.date === today) focusBuckets[id] = plan.bucket;
            else if (plan.date > today) focusPlans[id] = plan;
          }
          return { focusBuckets, focusPlans, focusBucketsRolloverDate: today };
        });
        if (changed) triggerSave();
      },
      // Hide a task from Home's In progress section for the rest of today.
      // The task itself is untouched — it stays in its project list.
      dismissInProgressTask: (taskId) => {
        set((state) => {
          if (state.dismissedInProgressIds.includes(taskId)) return state;
          return {
            removedFromFocusIds: [...new Set([...state.removedFromFocusIds, taskId])],
            dismissedInProgressIds: [...state.dismissedInProgressIds, taskId],
            dismissedInProgressDate: todayKey(),
          };
        });
        triggerSave();
      },
      // Clear today's In progress hides once the local day flips. No-op until
      // the stored date is stale, so the mount call + once-a-minute tick fire
      // it exactly once when midnight passes, even with the app left open.
      rolloverDismissedInProgress: () => {
        const today = todayKey();
        let changed = false;
        set((state) => {
          if (state.dismissedInProgressDate === today) return state;
          changed = true;
          return {
            removedFromFocusIds: [...new Set([...state.removedFromFocusIds, ...state.dismissedInProgressIds])],
            dismissedInProgressIds: [], dismissedInProgressDate: today,
          };
        });
        if (changed) triggerSave();
      },
      isFocusedToday: (taskId) => get().focusedTodayIds.includes(taskId),
      _hydrateFromServer: (prefs) => {
        const patch: Partial<PMState> = {};
        if (prefs.activeViewIdByList && typeof prefs.activeViewIdByList === 'object') patch.activeViewIdByList = prefs.activeViewIdByList as Record<string, string>;
        if (prefs.listGroupBy !== undefined) patch.listGroupBy = prefs.listGroupBy as ListGroupBy;
        if (prefs.myTasksOnly !== undefined) patch.myTasksOnly = prefs.myTasksOnly as boolean;
        if (prefs.filtersByScope !== undefined) patch.filtersByScope = prefs.filtersByScope as Record<string, TaskFilterState>;
        if (prefs.quickFiltersByScope && typeof prefs.quickFiltersByScope === 'object') {
          patch.quickFiltersByScope = prefs.quickFiltersByScope as Record<string, QuickFilterState>;
        }
        if (prefs.columnPrefsByScope !== undefined) patch.columnPrefsByScope = prefs.columnPrefsByScope as Record<string, import('@squadhub/shared').ListViewColumnState[]>;
        if (prefs.groupByScope !== undefined) patch.groupByScope = prefs.groupByScope as Record<string, GroupBy>;
        if (prefs.sortByScope !== undefined) patch.sortByScope = prefs.sortByScope as Record<string, SortBy>;
        if (prefs.focusTodayScope !== undefined) patch.focusTodayScope = prefs.focusTodayScope as Record<string, boolean>;
        if (prefs.groupDirByScope !== undefined) patch.groupDirByScope = prefs.groupDirByScope as Record<string, 'asc' | 'desc'>;
        if (prefs.secondaryCardGroupBy !== undefined) patch.secondaryCardGroupBy = prefs.secondaryCardGroupBy as Record<string, GroupBy>;
        if (prefs.todayListGroupBy !== undefined) patch.todayListGroupBy = prefs.todayListGroupBy as GroupBy;
        if (prefs.todayListView === 'list' || prefs.todayListView === 'calendar') {
          patch.todayListView = prefs.todayListView;
        }
        if (prefs.homeCardReturns && typeof prefs.homeCardReturns === 'object') {
          patch.homeCardReturns = prefs.homeCardReturns as Record<string, HomeCardReturn>;
        }
        if (prefs.homeDeferredUntil && typeof prefs.homeDeferredUntil === 'object') {
          patch.homeDeferredUntil = prefs.homeDeferredUntil as Record<string, number>;
        }
        if (Array.isArray(prefs.topPriorityOrder)) {
          patch.topPriorityOrder = prefs.topPriorityOrder as string[];
        }
        if (
          prefs.calendarMode === 'month' || prefs.calendarMode === 'week' ||
          prefs.calendarMode === '5day' || prefs.calendarMode === '4day' || prefs.calendarMode === 'day'
        ) {
          patch.calendarMode = prefs.calendarMode;
        }
        if (typeof prefs.calendarWeekStart === 'number' && prefs.calendarWeekStart >= 0 && prefs.calendarWeekStart <= 6) {
          patch.calendarWeekStart = prefs.calendarWeekStart;
        }
        // Focus is persistent — always restore the saved stars (no overnight
        // reset / staleness check).
        if (Array.isArray(prefs.focusedTodayIds)) {
          patch.focusedTodayIds = prefs.focusedTodayIds as string[];
        }
        if (typeof prefs.focusedTodayDate === 'string') {
          patch.focusedTodayDate = prefs.focusedTodayDate as string;
        }
        if (prefs.focusBuckets && typeof prefs.focusBuckets === 'object') {
          patch.focusBuckets = prefs.focusBuckets as Record<string, FocusBucket>;
        }
        if (prefs.recurringFocusBuckets && typeof prefs.recurringFocusBuckets === 'object') {
          patch.recurringFocusBuckets = prefs.recurringFocusBuckets as Record<string, FocusBucket>;
        }
        if (prefs.focusPlans && typeof prefs.focusPlans === 'object') {
          patch.focusPlans = prefs.focusPlans as Record<string, FocusPlan>;
        }
        if (typeof prefs.focusBucketsRolloverDate === 'string') {
          patch.focusBucketsRolloverDate = prefs.focusBucketsRolloverDate as string;
        }
        if (Array.isArray(prefs.removedFromFocusIds)) {
          patch.removedFromFocusIds = prefs.removedFromFocusIds as string[];
        }
        if (Array.isArray(prefs.dismissedInProgressIds)) {
          patch.dismissedInProgressIds = prefs.dismissedInProgressIds as string[];
        }
        if (typeof prefs.dismissedInProgressDate === 'string') {
          patch.dismissedInProgressDate = prefs.dismissedInProgressDate as string;
        }
        if (prefs.collapsedGroups && typeof prefs.collapsedGroups === 'object') {
          patch.collapsedGroups = prefs.collapsedGroups as Record<string, boolean>;
        }
        if (prefs.groupedExpanded && typeof prefs.groupedExpanded === 'object') {
          patch.groupedExpanded = prefs.groupedExpanded as Record<string, boolean>;
        }
        if (prefs.focusBucketCollapsed && typeof prefs.focusBucketCollapsed === 'object') {
          patch.focusBucketCollapsed = prefs.focusBucketCollapsed as Partial<Record<CollapsibleFocusSection, boolean>>;
        }
        if (prefs.sidebarSectionsExpanded && typeof prefs.sidebarSectionsExpanded === 'object') {
          patch.sidebarSectionsExpanded = {
            ...DEFAULT_SIDEBAR_SECTIONS,
            ...(prefs.sidebarSectionsExpanded as Record<string, boolean>),
          };
        }
        if (prefs.expandedSpaces && typeof prefs.expandedSpaces === 'object') {
          patch.expandedSpaces = prefs.expandedSpaces as Record<string, boolean>;
        }
        if (prefs.expandedFolders && typeof prefs.expandedFolders === 'object') {
          patch.expandedFolders = prefs.expandedFolders as Record<string, boolean>;
        }
        if (prefs.expandedClients && typeof prefs.expandedClients === 'object') {
          patch.expandedClients = prefs.expandedClients as Record<string, boolean>;
        }
        if (Array.isArray(prefs.favoriteItemsOrder)) {
          patch.favoriteItemsOrder = prefs.favoriteItemsOrder as string[];
        }
        if (Array.isArray(prefs.appFavoritesOrder)) {
          patch.appFavoritesOrder = prefs.appFavoritesOrder as string[];
        }
        if (Array.isArray(prefs.sidebarSectionOrder)) {
          patch.sidebarSectionOrder = prefs.sidebarSectionOrder as string[];
        }
        if (Object.keys(patch).length > 0) set(patch);
      },
      _getServerPayload: () => {
        const s = get();
        return {
          activeViewIdByList: s.activeViewIdByList,
          listGroupBy: s.listGroupBy,
          myTasksOnly: s.myTasksOnly,
          filtersByScope: s.filtersByScope,
          quickFiltersByScope: s.quickFiltersByScope,
          columnPrefsByScope: s.columnPrefsByScope,
          groupByScope: s.groupByScope,
          sortByScope: s.sortByScope,
          focusTodayScope: s.focusTodayScope,
          groupDirByScope: s.groupDirByScope,
          secondaryCardGroupBy: s.secondaryCardGroupBy,
          todayListGroupBy: s.todayListGroupBy,
          todayListView: s.todayListView,
          topPriorityOrder: s.topPriorityOrder,
          homeDeferredUntil: s.homeDeferredUntil,
          homeCardReturns: s.homeCardReturns,
          calendarMode: s.calendarMode,
          calendarWeekStart: s.calendarWeekStart,
          focusedTodayIds: s.focusedTodayIds,
          focusedTodayDate: s.focusedTodayDate,
          focusBuckets: s.focusBuckets,
          recurringFocusBuckets: s.recurringFocusBuckets,
          focusPlans: s.focusPlans,
          focusBucketsRolloverDate: s.focusBucketsRolloverDate,
          removedFromFocusIds: s.removedFromFocusIds,
          dismissedInProgressIds: s.dismissedInProgressIds,
          dismissedInProgressDate: s.dismissedInProgressDate,
          collapsedGroups: s.collapsedGroups,
          groupedExpanded: s.groupedExpanded,
          focusBucketCollapsed: s.focusBucketCollapsed,
          sidebarSectionsExpanded: s.sidebarSectionsExpanded,
          expandedSpaces: s.expandedSpaces,
          expandedFolders: s.expandedFolders,
          expandedClients: s.expandedClients,
          favoriteItemsOrder: s.favoriteItemsOrder,
          appFavoritesOrder: s.appFavoritesOrder,
          sidebarSectionOrder: s.sidebarSectionOrder,
        };
      },
      reset: () => set({ activeSpaceId: null, activeListId: null, activeFolderId: null, activeSpacePageId: null, activeTaskId: null, activeDesignFolderId: null, activeDashboardTab: null, activeSecondaryCard: null, newTasksOpen: false, newTaskFabVisible: false, homeView: 'hub', contextListId: null, viewMode: 'list', activeViewIdByList: {}, listGroupBy: 'status', myTasksOnly: false, collapsedGroups: {}, groupedExpanded: {}, focusBucketCollapsed: {}, focusBucketAutoOpenedDate: {}, sidebarSectionsExpanded: DEFAULT_SIDEBAR_SECTIONS, expandedSpaces: {}, expandedFolders: {}, expandedClients: {}, favoriteItemsOrder: [], appFavoritesOrder: [], sidebarSectionOrder: DEFAULT_SIDEBAR_SECTION_ORDER, selectedTasks: [], fadingTaskIds: new Map<string, string>(), peekTaskId: null, subtaskTrail: [], groupRunPanel: null, timers: [], timerSegmentStart: null, pausedTimers: [], pendingTimerStart: null, pendingTimeSync: [], filtersByScope: {}, quickFiltersByScope: {}, columnPrefsByScope: {}, focusedTodayIds: [], focusedTodayDate: todayKey(), focusBuckets: {}, recurringFocusBuckets: {}, focusPlans: {}, focusBucketsRolloverDate: todayKey(), removedFromFocusIds: [], dismissedInProgressIds: [], dismissedInProgressDate: todayKey(), groupByScope: {}, sortByScope: {}, focusTodayScope: {}, groupDirByScope: {}, secondaryCardGroupBy: {}, todayListGroupBy: 'none', todayListView: 'list', topPriorityOrder: [], homeDeferredUntil: {}, homeCardReturns: {}, lastActiveSection: 'home', lastHomeView: 'hub' }),
    }),
    {
      name: 'squadhub-pm',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        activeSpaceId: state.activeSpaceId,
        activeListId: state.activeListId,
        activeFolderId: state.activeFolderId,
        activeSpacePageId: state.activeSpacePageId,
        activeDesignFolderId: state.activeDesignFolderId,
        activeDashboardTab: state.activeDashboardTab,
        homeView: state.homeView,
        contextListId: state.contextListId,
        timers: state.timers,
        pausedTimers: state.pausedTimers,
        timerSegmentStart: state.timerSegmentStart,
        pendingTimeSync: state.pendingTimeSync,
        activeViewIdByList: state.activeViewIdByList,
        listGroupBy: state.listGroupBy,
        myTasksOnly: state.myTasksOnly,
        filtersByScope: state.filtersByScope,
        quickFiltersByScope: state.quickFiltersByScope,
        columnPrefsByScope: state.columnPrefsByScope,
        focusedTodayIds: state.focusedTodayIds,
        focusedTodayDate: state.focusedTodayDate,
        focusBuckets: state.focusBuckets,
        recurringFocusBuckets: state.recurringFocusBuckets,
        focusPlans: state.focusPlans,
        focusBucketsRolloverDate: state.focusBucketsRolloverDate,
        removedFromFocusIds: state.removedFromFocusIds,
        dismissedInProgressIds: state.dismissedInProgressIds,
        dismissedInProgressDate: state.dismissedInProgressDate,
        groupByScope: state.groupByScope,
        sortByScope: state.sortByScope,
        focusTodayScope: state.focusTodayScope,
        groupDirByScope: state.groupDirByScope,
        secondaryCardGroupBy: state.secondaryCardGroupBy,
        todayListGroupBy: state.todayListGroupBy,
        todayListView: state.todayListView,
        topPriorityOrder: state.topPriorityOrder,
        homeDeferredUntil: state.homeDeferredUntil,
        homeCardReturns: state.homeCardReturns,
        collapsedGroups: state.collapsedGroups,
        groupedExpanded: state.groupedExpanded,
        focusBucketCollapsed: state.focusBucketCollapsed,
        focusBucketAutoOpenedDate: state.focusBucketAutoOpenedDate,
        sidebarSectionsExpanded: state.sidebarSectionsExpanded,
        expandedSpaces: state.expandedSpaces,
        expandedFolders: state.expandedFolders,
        expandedClients: state.expandedClients,
        favoriteItemsOrder: state.favoriteItemsOrder,
        appFavoritesOrder: state.appFavoritesOrder,
        sidebarSectionOrder: state.sidebarSectionOrder,
        calendarMode: state.calendarMode,
        calendarWeekStart: state.calendarWeekStart,
        lastActiveSection: state.lastActiveSection,
        lastHomeView: state.lastHomeView,
      }),
      version: 5,
      migrate: (persisted: unknown, fromVersion: number) => {
        let p = (persisted ?? {}) as Partial<PMState> & { timer?: TimerState | null };
        if (fromVersion < 2) {
          p = { ...p, filtersByScope: {}, groupByScope: {}, sortByScope: {}, focusTodayScope: {}, todayListGroupBy: 'none' };
        } else if (fromVersion < 3) {
          p = { ...p, groupByScope: {}, sortByScope: {}, focusTodayScope: {}, todayListGroupBy: 'none' };
        }
        if (fromVersion < 4) {
          // v3 kept a single running timer; carry it over as the primary. Its
          // segment opens at its own start, so stopping it logs the full
          // elapsed exactly like the old model did.
          const legacy = p.timer ?? null;
          p = { ...p, timers: legacy ? [legacy] : [], timerSegmentStart: legacy ? legacy.startedAt : null };
          delete p.timer;
        }
        if (fromVersion < 5) {
          // Reset focusBuckets so tasks with logged time move up to In progress.
          p = { ...p, focusBuckets: {} };
        }
        if (!p.pendingTimeSync) {
          p = { ...p, pendingTimeSync: [] };
        }
        return p;
      },
    }
  )
);
