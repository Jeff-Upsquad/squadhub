import { useMemo, useState } from 'react';
import type { Task } from '@squadhub/shared';
import { usePMStore } from '../../../stores/pmStore';
import { useDayPlannerTasks, useUnscheduledTasks, useDayPlans, useFocusTask, planDateKey } from '../../../hooks/useDayPlanner';
import { useUpdateTask } from '../../../hooks/useTasks';
import { dayToWorkDateISO } from '../calendar/calendarUtils';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { groupTasks, type GroupBy } from '../../../lib/taskGrouping';

// Persisted under its own scope key so the planner's grouping is independent of
// Home's Focus list (both ride the shared, server-synced groupByScope map).
export const GROUP_SCOPE = 'day-planner';
// Status grouping wants a fading-status map for completion animations; the
// palette has none, so a stable empty map keeps the memo dependency constant.
const NO_FADING: ReadonlyMap<string, string> = new Map();

// Capacity the "planned today" meter measures against — a standard 8h workday.
export const DAY_CAPACITY_MIN = 8 * 60;

function fmtDate(iso: string | null): string | null {
  if (!iso) return null;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(iso));
}

// 90 → "1h 30m", 45 → "45m", 120 → "2h".
export function fmtDuration(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/** What the planner's task tray shows, shared by the phone list and the desktop tray. */
export function useDayTray() {
  const { data: tasks = [], isLoading } = useDayPlannerTasks();
  const { data: unscheduled = [], isLoading: unscheduledLoading } = useUnscheduledTasks();
  const { data: taskTypes } = useTaskTypes();
  const focusTask = useFocusTask();
  const updateTask = useUpdateTask(null);
  const setActiveTask = usePMStore((s) => s.setActiveTask);

  // Group-by preference (persisted, planner-scoped) + multi-home expand state.
  const groupBy = (usePMStore((s) => s.groupByScope[GROUP_SCOPE]) ?? 'none') as GroupBy;
  const setScopedGroupBy = usePMStore((s) => s.setScopedGroupBy);
  const groupedExpanded = usePMStore((s) => s.groupedExpanded);
  const toggleGroupedExpanded = usePMStore((s) => s.toggleGroupedExpanded);

  // Setters used to open a grouped container in the PM module (group-row icon).
  const setActiveDashboardTab = usePMStore((s) => s.setActiveDashboardTab);
  const setActiveSpace = usePMStore((s) => s.setActiveSpace);
  const setActiveSpacePage = usePMStore((s) => s.setActiveSpacePage);
  const setActiveList = usePMStore((s) => s.setActiveList);
  const setActiveFolder = usePMStore((s) => s.setActiveFolder);

  const [snoozeAnchor, setSnoozeAnchor] = useState<{ taskId: string; snoozedUntil: string | null; timed: boolean; rect: DOMRect } | null>(null);
  const [query, setQuery] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);

  // Bottom "No date" section — off by default, persisted per browser.
  const [showUnscheduled, setShowUnscheduled] = useState(() => {
    try {
      return localStorage.getItem('dp-show-unscheduled') === '1';
    } catch {
      return false;
    }
  });
  const toggleUnscheduled = () => {
    setShowUnscheduled((v) => {
      try {
        localStorage.setItem('dp-show-unscheduled', v ? '0' : '1');
      } catch { /* ignore */ }
      return !v;
    });
  };

  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);

  const { todayStr, yesterdayStr, tomorrowStr, todayLabel } = useMemo(() => {
    const now = new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    return {
      todayStr: planDateKey(now),
      yesterdayStr: planDateKey(new Date(now.getTime() - dayMs)),
      tomorrowStr: planDateKey(new Date(now.getTime() + dayMs)),
      todayLabel: new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(now),
    };
  }, []);

  // Tasks already on today's calendar are hidden from this list. The query
  // invalidates whenever a plan is created / moved / deleted, so the row
  // reappears automatically when a block is removed from the calendar.
  // Work-based all-day rows count as placed too — a task in the All-day strip
  // leaves this list (its chip stays draggable onto the grid for a time).
  // All-day rows derived from due/start dates don't hide: those tasks still
  // need a work slot chosen.
  const { data: todayPlans = [] } = useDayPlans(todayStr);
  const scheduledTaskIds = useMemo(
    () => new Set(todayPlans.filter((p) => !p.all_day || p.date_field === 'work').map((p) => p.task_id)),
    [todayPlans],
  );
  // Containers already dropped as a combined group block today — hide those
  // grouped rows from the palette (mirrors how a scheduled single task vanishes).
  const scheduledContainerIds = useMemo(
    () => new Set(todayPlans.filter((p) => p.kind === 'group_block' && p.container).map((p) => p.container!.id)),
    [todayPlans],
  );
  const matchesQuery = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return () => true;
    return (t: Task) =>
      t.title.toLowerCase().includes(q) ||
      !!t.list?.name?.toLowerCase().includes(q) ||
      !!t.space?.name?.toLowerCase().includes(q);
  }, [query]);
  const unplannedTasks = useMemo(
    () => tasks.filter((t) => !scheduledTaskIds.has(t.id)),
    [tasks, scheduledTaskIds],
  );
  const visibleTasks = useMemo(() => unplannedTasks.filter(matchesQuery), [unplannedTasks, matchesQuery]);
  const visibleUnscheduled = useMemo(
    () => unscheduled.filter((t) => !scheduledTaskIds.has(t.id)).filter(matchesQuery),
    [unscheduled, scheduledTaskIds, matchesQuery],
  );

  // Day summary — what's already on today's grid vs. what's still waiting.
  const plannedMin = useMemo(
    () => todayPlans
      .filter((p) => !p.all_day && !(p.start_minute === 0 && p.duration_minutes === 1440))
      .reduce((sum, p) => sum + p.duration_minutes, 0),
    [todayPlans],
  );
  const toPlanMin = useMemo(
    () => unplannedTasks.reduce((sum, t) => sum + (t.time_estimate ?? 0), 0),
    [unplannedTasks],
  );
  const plannedPct = Math.min(100, Math.round((plannedMin / DAY_CAPACITY_MIN) * 100));
  const overCapacity = plannedMin > DAY_CAPACITY_MIN;

  const groups = useMemo(
    () => (groupBy === 'none' ? [] : groupTasks(visibleTasks, groupBy, tz, NO_FADING, taskTypes)),
    [visibleTasks, groupBy, tz, taskTypes],
  );

  const openContainer = (c: { type: 'list' | 'folder' | 'space'; id: string }) => {
    setActiveDashboardTab(null);
    if (c.type === 'list') setActiveList(c.id);
    else if (c.type === 'folder') setActiveFolder(c.id);
    else { setActiveSpace(c.id); setActiveSpacePage(c.id); }
  };

  const openSnooze = (e: React.MouseEvent, t: Task) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setSnoozeAnchor({
      taskId: t.id,
      snoozedUntil: t.snoozed_until,
      timed: !!t.snooze_notify_user_id,
      rect,
    });
  };

  // One-click "Add to All-Day": set a date-only work_date for today (local
  // midnight, no time-of-day). The server surfaces it as an `all_day` virtual
  // row in the calendar's All-day strip — no timed block is created. Mirrors
  // the all-day strip's drag-drop handler in DayCalendar (handleAllDayDrop).
  // Idempotent: clicking again on an already-all-day task is a harmless no-op.
  const addToAllDay = (e: React.MouseEvent, t: Task) => {
    e.stopPropagation();
    const [y, m, d] = todayStr.split('-').map(Number);
    updateTask.mutate({ id: t.id, work_date: dayToWorkDateISO(new Date(y, m - 1, d)) });
  };

  const isAllDayToday = (t: Task): boolean => {
    if (!t.work_date) return false;
    const dt = new Date(t.work_date);
    return planDateKey(dt) === todayStr && dt.getHours() === 0 && dt.getMinutes() === 0;
  };

  // Relative day label: "Today", "Tomorrow", "Yesterday", else "Sep 25".
  const relDay = (iso: string): string => {
    const k = planDateKey(new Date(iso));
    if (k === todayStr) return 'Today';
    if (k === tomorrowStr) return 'Tomorrow';
    if (k === yesterdayStr) return 'Yesterday';
    return fmtDate(iso) ?? '';
  };

  return {
    tasks, isLoading, unscheduledLoading, focusTask, setActiveTask, groupBy, setScopedGroupBy, groupedExpanded, toggleGroupedExpanded, snoozeAnchor, setSnoozeAnchor, query, setQuery, draggingId, setDraggingId, showUnscheduled, toggleUnscheduled, todayStr, yesterdayStr, tomorrowStr, todayLabel, todayPlans, scheduledContainerIds, unplannedTasks, visibleTasks, visibleUnscheduled, plannedMin, toPlanMin, plannedPct, overCapacity, groups, openContainer, openSnooze, addToAllDay, isAllDayToday, relDay,
  };
}
