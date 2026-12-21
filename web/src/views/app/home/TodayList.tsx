import TaskLocation from '../../../components/pm/TaskLocation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '@squadhub/shared';
import { useTaskSnoozes } from '../../../hooks/useTaskSnoozes';
import { SnoozedTaskList, TaskSnoozeButton } from '../pm/TaskSnooze';
import { useMyTasks, useUpdateTask } from '../../../hooks/useTasks';
import { useCompletionGate } from '../../../hooks/useCompletionGate';
import { useAuthStore } from '../../../stores/authStore';
import { useMyTimeEntries } from '../../../hooks/useTaskTimeEntries';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { useActiveWorkBlockRun, useStopWorkBlockRun } from '../../../hooks/useWorkBlocks';
import { usePMStore, todayKey, effectiveFocusBucket, type FocusBucket } from '../../../stores/pmStore';
import { avatarColor, initialOf, formatTaskDates } from '../pm/taskHelpers';
import AssigneePicker from '../pm/AssigneePicker';
import IncompleteItemsDialog from '../pm/IncompleteItemsDialog';
import NoAssigneeCompleteDialog from '../pm/NoAssigneeCompleteDialog';
import { formatTracked, toLocalDateKey } from '../../../lib/formatDuration';
import { groupTasks, isTaskFocused, collapseGroupedTasks, isGroupedRow, GROUP_BY_OPTIONS, isTaskCompleted } from '../../../lib/taskGrouping';
import GroupedTaskRow from './GroupedTaskRow';
import { buildFocusTasks, buildInProgressTasks, isDeferredWorkedTask } from '../../../lib/inProgressTasks';
import { useTopPriorityTasks } from '../../../hooks/useTopPriorityTasks';
import DayCalendar from '../day-planner/DayCalendar';
import { GoalTaskFlag, HomeTopPriorityGoals } from '../goals/GoalIntegration';
import TaskRelationshipsButton from '../../../components/pm/TaskRelationshipsButton';
import { planDateKey, computeSnoozeTargets, useFocusTask } from '../../../hooks/useDayPlanner';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { isCollapsibleFocusSectionCollapsed } from '../../../lib/focusBuckets';

// Full group-by set shared with Home tabs + Space/Folder views (None, Work
// date, Due date, Priority, Status, Space, Folder, List) so the Focus list
// groups exactly like every other surface.
const SECONDARY_GROUP_SCOPE = 'home:focus-list:secondary';

// Hold rows that are mid-completion-animation in the list until their slide-out
// finishes. The My Home task lists come from a query that DROPS done tasks, and
// completing a task triggers a refetch that would otherwise unmount the row
// before its (.35s-delayed) slide can play — so no animation is ever seen.
// Given the fresh server list and the set of fading task ids, this re-inserts
// any fading task the refetch already dropped — at its previous position so it
// doesn't jump — until the row's transitionend clears it via unmarkFading.
function useRetainFading(fresh: Task[], fadingTaskIds: ReadonlyMap<string, string>): Task[] {
  const cacheRef = useRef(new Map<string, Task>());
  const orderRef = useRef<string[]>([]);
  return useMemo(() => {
    const cache = cacheRef.current;
    for (const t of fresh) cache.set(t.id, t);
    const freshIds = new Set(fresh.map((t) => t.id));
    const dropped = [...fadingTaskIds.keys()].filter((id) => !freshIds.has(id) && cache.has(id));

    let result: Task[];
    if (dropped.length === 0) {
      result = fresh;
    } else {
      const byId = new Map<string, Task>(fresh.map((t) => [t.id, t] as const));
      for (const id of dropped) byId.set(id, cache.get(id)!);
      const ordered: Task[] = [];
      const used = new Set<string>();
      // Previous render's order keeps the retained (fading) rows in their slot.
      for (const id of orderRef.current) {
        const t = byId.get(id);
        if (t && !used.has(id)) { ordered.push(t); used.add(id); }
      }
      // Any genuinely new task not seen last render lands at the end.
      for (const t of fresh) if (!used.has(t.id)) { ordered.push(t); used.add(t.id); }
      result = ordered;
    }

    orderRef.current = result.map((t) => t.id);
    // Forget tasks that are neither present nor animating so the cache can't
    // grow without bound across a long session.
    for (const id of [...cache.keys()]) {
      if (!freshIds.has(id) && !fadingTaskIds.has(id)) cache.delete(id);
    }
    return result;
  }, [fresh, fadingTaskIds]);
}

export default function TodayList({
  renderCards,
}: {
  renderCards: (listedTaskIds: ReadonlySet<string>) => ReactNode;
}) {
  const { data, isLoading, isError, refetch } = useMyTasks();
  const isMobile = useIsMobile();
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setActiveDashboardTab = usePMStore((s) => s.setActiveDashboardTab);
  const focusBuckets = usePMStore((s) => s.focusBuckets);
  const recurringFocusBuckets = usePMStore((s) => s.recurringFocusBuckets);
  const rolloverFocusBuckets = usePMStore((s) => s.rolloverFocusBuckets);
  const removedFromFocusIds = usePMStore((s) => s.removedFromFocusIds);
  const dismissedInProgressIds = usePMStore((s) => s.dismissedInProgressIds);
  const rolloverDismissedInProgress = usePMStore((s) => s.rolloverDismissedInProgress);
  const groupedExpanded = usePMStore((s) => s.groupedExpanded);
  const toggleGroupedExpanded = usePMStore((s) => s.toggleGroupedExpanded);
  const focusBucketCollapsed = usePMStore((s) => s.focusBucketCollapsed);
  const setFocusBucketCollapsed = usePMStore((s) => s.setFocusBucketCollapsed);
  const setActiveSpace = usePMStore((s) => s.setActiveSpace);
  const setActiveSpacePage = usePMStore((s) => s.setActiveSpacePage);
  const setActiveList = usePMStore((s) => s.setActiveList);
  const setActiveFolder = usePMStore((s) => s.setActiveFolder);
  const fadingTaskIds = usePMStore((s) => s.fadingTaskIds);

  const openTask = (id: string) => {
    setActiveDashboardTab(null);
    setActiveTask(id);
  };

  // Open a grouped container in the PM module. Setting the active id triggers
  // MainLayout's nav effects, which switch the view to that list/folder/space.
  const openContainer = (c: { type: 'list' | 'folder' | 'space'; id: string }) => {
    setActiveDashboardTab(null);
    if (c.type === 'list') setActiveList(c.id);
    else if (c.type === 'folder') setActiveFolder(c.id);
    else { setActiveSpace(c.id); setActiveSpacePage(c.id); }
  };

  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const [today, setToday] = useState(() => planDateKey());
  const workedTaskContext = useMemo(() => ({
    workedAtByTask: data?.worked_at_by_task ?? {}, timeZone: tz, today, removedFromFocusIds,
  }), [data?.worked_at_by_task, tz, today, removedFromFocusIds]);

  // Starred tasks and tasks rescheduled after their last worked day return to
  // Focus when their work date arrives. Saved history is caller-specific and
  // complete, rather than relying on the Time Sheet's most recent 500 entries.
  const rawTasks: Task[] = useMemo(() => {
    if (!data) return [];
    return buildFocusTasks([
      ...data.overdue, ...data.today, ...(data.focused ?? []), ...(data.in_progress_today ?? []),
    ], workedTaskContext, dismissedInProgressIds);
  }, [data, workedTaskContext, dismissedInProgressIds]);
  // Keep just-completed rows rendered until their slide-out finishes. The
  // my-tasks query DROPS done tasks, and completing one triggers a refetch —
  // without this the row unmounts (~250ms) before the .35s-delayed slide even
  // starts, so no animation is ever seen. useRetainFading re-inserts a task
  // that's mid-fade but already gone from the server data, at its prior slot,
  // until the row's transitionend clears it via unmarkFading. See TodayRow.
  const { active: awakeFocusTasks, snoozed: snoozedFocusTasks } = useTaskSnoozes(rawTasks);
  const tasks = useRetainFading(awakeFocusTasks, fadingTaskIds);

  const { data: activeWB } = useActiveWorkBlockRun();
  const timers = usePMStore((s) => s.timers);
  const timerSegmentStart = usePMStore((s) => s.timerSegmentStart);

  // Check if a task is actively being timed right now (timer running or active work-block run).
  // Actively timed tasks stay in "In progress" — unless they're showing in the
  // Top Priority card, which owns the task (see topPriorityIds below).
  const isActivelyTimed = useCallback(
    (id: string) =>
      timers.some((rt) => rt.taskId === id) || (activeWB?.task?.id === id && !activeWB.run?.ended_at),
    [timers, activeWB],
  );

  const [viewDate, setViewDate] = useState<string>(today);

  // Time tracked TODAY, per task and in total, from saved time entries plus the
  // live elapsed of any running timer. Drives the per-row "tracked today" chip
  // and the total on the In progress header. We only tick the clock while a
  // timer is actually running so the figures advance live without a permanent
  // 1s interval.
  const { data: timeEntries } = useMyTimeEntries();
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const isWbRunning = !!activeWB && !activeWB.run.ended_at;
    if (!timers.length && !isWbRunning) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timers.length, activeWB]);
  const { secondsTodayByTask, totalTodaySeconds, liveByTask } = useMemo(() => {
    // Net seconds tracked today per task. We sum the SIGNED duration of every
    // entry — real timer sessions AND negative manual "Time logged" corrections
    // — so this uses the same signed accounting as the task's own logged total
    // (tasks.time_tracked = sum of all its entries). Summing positive entries
    // only (the old behaviour) silently dropped a downward correction, leaving
    // Home showing more time than the task detail's "Time logged". We floor each
    // task's net at 0 below, so a correction still can't push a row or the
    // header total negative — the concern the old `dur <= 0` skip addressed.
    const net = new Map<string, number>();
    for (const e of timeEntries ?? []) {
      if (toLocalDateKey(e.started_at) !== today) continue;
      net.set(e.task_id, (net.get(e.task_id) || 0) + (e.duration_seconds || 0));
    }
    // Live add-on per running task = its equal split of the CURRENT segment
    // only — earlier segments were already flushed into today's entries above,
    // so this can't double-count. Tracked separately in liveByTask so rows can
    // show TOTAL Time logged (task.time_tracked + live) while the header keeps
    // showing today-only.
    const liveByTask = new Map<string, number>();
    if (timers.length && timerSegmentStart != null) {
      const live = Math.max(0, Math.floor((nowTick - timerSegmentStart) / 1000 / timers.length));
      if (live > 0) {
        for (const rt of timers) {
          net.set(rt.taskId, (net.get(rt.taskId) || 0) + live);
          liveByTask.set(rt.taskId, (liveByTask.get(rt.taskId) || 0) + live);
        }
      }
    }
    if (activeWB?.task?.id && activeWB.run?.started_at && !activeWB.run.ended_at) {
      const wbStart = new Date(activeWB.run.started_at).getTime();
      const liveWb = Math.max(0, Math.floor((nowTick - wbStart) / 1000));
      if (liveWb > 0) {
        net.set(activeWB.task.id, (net.get(activeWB.task.id) || 0) + liveWb);
        liveByTask.set(activeWB.task.id, (liveByTask.get(activeWB.task.id) || 0) + liveWb);
      }
    }
    const map = new Map<string, number>();
    let total = 0;
    for (const [taskId, secs] of net) {
      const clamped = Math.max(0, secs);
      map.set(taskId, clamped);
      total += clamped;
    }
    return { secondsTodayByTask: map, totalTodaySeconds: total, liveByTask };
  }, [timeEntries, today, timers, timerSegmentStart, nowTick, activeWB]);

  // The server carries unfinished tasks worked on any date. Running timers
  // also surface immediately, before their first saved time entry arrives.
  const rawInProgress: Task[] = useMemo(() => {
    const allAvailable = [
      ...(data?.in_progress_today ?? []),
      ...(data?.today ?? []),
      ...(data?.overdue ?? []),
      ...(data?.tomorrow ?? []),
      ...(data?.upcoming ?? []),
      ...(data?.later ?? []),
      ...(data?.focused ?? []),
      ...(data?.day_planner ?? []),
      ...(data?.unscheduled ?? []),
    ];
    const activeIds = timers.map((rt) => rt.taskId);
    if (activeWB?.task && !activeWB.run.ended_at) activeIds.push(activeWB.task.id);
    return buildInProgressTasks(data?.in_progress_today ?? [], allAvailable, activeIds, workedTaskContext);
  }, [data, activeWB, timers, workedTaskContext]);
  const { active: awakeInProgress } = useTaskSnoozes(rawInProgress);
  const inProgressTasks = useRetainFading(awakeInProgress, fadingTaskIds);
  // Every open Top Priority task across all my-tasks buckets, deduped —
  // surfaced together with Top Priority goals in the Home "Top Priority" card.
  const topPriorityCandidates = useMemo(() => {
    if (!data) return [];
    const merged = [
      ...(data.in_progress_today ?? []), ...(data.focused ?? []),
      ...data.overdue, ...data.today, ...data.tomorrow, ...data.upcoming, ...data.later,
      ...(data.day_planner ?? []), ...(data.unscheduled ?? []),
    ];
    const seen = new Set<string>();
    return merged.filter((t) =>
      t.priority === 'top' && !isTaskCompleted(t) && !seen.has(t.id) && (seen.add(t.id), true));
  }, [data]);
  const inProgressIds = useMemo(() => new Set(inProgressTasks.map((t) => t.id)), [inProgressTasks]);
  // Time gate: a Top Priority task waits for its work day, and waits for its
  // Evening / Night slot, before it surfaces — the same rules the rest of My
  // Home applies. A held-back task reappears in the card the moment it is due.
  const { active: awakeTopPriority } = useTaskSnoozes(topPriorityCandidates);
  const topPriorityTasks = useTopPriorityTasks(awakeTopPriority, inProgressIds);

  // A task showing in the Top Priority card is owned by that card: it is
  // removed from every other Home section (In progress, Focus list, Evening,
  // Night) so one task never appears twice on My Home. A Top Priority task
  // that is still time-gated (future work day, Evening / Night not yet due)
  // isn't in the card yet, so it stays in its normal section until it becomes
  // due. Fading ids are kept in the set so a task completed from the Top
  // Priority card can't pop into the Focus list for its slide-out.
  const topPriorityIds = useMemo(() => {
    const ids = new Set(topPriorityTasks.map((t) => t.id));
    for (const t of topPriorityCandidates) {
      if (fadingTaskIds.has(t.id)) ids.add(t.id);
    }
    return ids;
  }, [topPriorityTasks, topPriorityCandidates, fadingTaskIds]);

  // In-progress tasks that have NOT been assigned a bucket — these stay in the
  // "In progress" card. Those with a bucket ('evening', 'night', 'focus') flow
  // into their respective section below. A task actively running a timer stays
  // in In progress unless it's showing in the Top Priority card, which owns it.
  // Tasks the user explicitly hid via "Remove from focus list" stay out for
  // the rest of today (unless a timer is running on them right now).
  const unbucketedInProgress = useMemo(
    () => inProgressTasks.filter((t) => !topPriorityIds.has(t.id)
      && (isActivelyTimed(t.id) || (!effectiveFocusBucket(t, focusBuckets, recurringFocusBuckets, true) && !dismissedInProgressIds.includes(t.id)))),
    [inProgressTasks, topPriorityIds, focusBuckets, recurringFocusBuckets, dismissedInProgressIds, timers, activeWB],
  );

  // Union of regular starred tasks + any in-progress tasks that have an explicit bucket.
  const allFocusCandidates = useMemo(() => {
    const list = [...tasks];
    const seen = new Set(list.map((t) => t.id));
    for (const t of inProgressTasks) {
      if (!seen.has(t.id) && !isActivelyTimed(t.id)) {
        const b = effectiveFocusBucket(t, focusBuckets, recurringFocusBuckets, true);
        if (b) {
          list.push(t);
          seen.add(t.id);
        }
      }
    }
    return list;
  }, [tasks, inProgressTasks, focusBuckets, recurringFocusBuckets, timers, activeWB]);

  // Split the focus list into the main list plus the manual Evening / Night
  // triage buckets that render as their own sections below it. Any in-progress
  // task without a bucket stays in the "In progress" section above.
  const focusTasks = useMemo(() => allFocusCandidates.filter((t) => {
    if (topPriorityIds.has(t.id)) return false;
    if (isActivelyTimed(t.id)) return false;
    const b = effectiveFocusBucket(t, focusBuckets, recurringFocusBuckets, inProgressIds.has(t.id));
    if (!inProgressIds.has(t.id)) return true;
    return !!b;
  }), [allFocusCandidates, topPriorityIds, inProgressIds, focusBuckets, recurringFocusBuckets, timers, activeWB]);

  // Persist automatic returns and explicit bucket placements as real stars so
  // the task panel offers the same removal control as manually focused tasks.
  const { mutate: autoFocusTask } = useFocusTask();
  const autoFocusedIds = useRef(new Set<string>());
  useEffect(() => {
    for (const task of focusTasks) {
      if (isTaskCompleted(task) || isTaskFocused(task) || autoFocusedIds.current.has(task.id)) continue;
      autoFocusedIds.current.add(task.id);
      autoFocusTask({ id: task.id, focused: true });
    }
  }, [focusTasks, autoFocusTask]);

  const mainTasks = useMemo(
    () => focusTasks.filter((t) => {
      const b = effectiveFocusBucket(t, focusBuckets, recurringFocusBuckets, inProgressIds.has(t.id));
      return !b || b === 'focus';
    }),
    [focusTasks, focusBuckets, recurringFocusBuckets, inProgressIds],
  );
  const eveningTasks = useMemo(
    () => focusTasks.filter((t) => effectiveFocusBucket(t, focusBuckets, recurringFocusBuckets, inProgressIds.has(t.id)) === 'evening'),
    [focusTasks, focusBuckets, recurringFocusBuckets, inProgressIds],
  );
  const nightTasks = useMemo(
    () => focusTasks.filter((t) => effectiveFocusBucket(t, focusBuckets, recurringFocusBuckets, inProgressIds.has(t.id)) === 'night'),
    [focusTasks, focusBuckets, recurringFocusBuckets, inProgressIds],
  );

  const groupBy = usePMStore((s) => s.todayListGroupBy);
  const setTodayListGroupBy = usePMStore((s) => s.setTodayListGroupBy);
  const secondaryGroup = usePMStore((s) => s.groupByScope[SECONDARY_GROUP_SCOPE] ?? 'none');
  const setScopedGroupBy = usePMStore((s) => s.setScopedGroupBy);
  const secondaryGroupBy = groupBy === 'none' || groupBy === secondaryGroup ? 'none' : secondaryGroup;
  const view = usePMStore((s) => s.todayListView);
  const setTodayListView = usePMStore((s) => s.setTodayListView);
  const { data: taskTypes } = useTaskTypes();
  const [menuOpen, setMenuOpen] = useState(false);
  const groupingId = useId();
  const [mobileFocusExpanded, setMobileFocusExpanded] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Auto-expand the Evening / Night buckets once their time of day arrives
  // (Evening ≥ 3 PM, Night ≥ 7 PM). Fires at most once per local day per bucket
  // — autoOpenFocusBucket stamps focusBucketAutoOpenedDate — so a user who
  // re-collapses a section after its threshold isn't fought by the next tick.
  // Reads from getState() inside the interval to avoid stale closures, so the
  // interval is set up only once.
  useEffect(() => {
    const THRESHOLDS: [FocusBucket, number][] = [['evening', 15], ['night', 19]];
    const check = () => {
      const hour = new Date().getHours();
      const dateKey = todayKey();
      const st = usePMStore.getState();
      for (const [bucket, startHour] of THRESHOLDS) {
        if (hour >= startHour && st.focusBucketAutoOpenedDate[bucket] !== dateKey) {
          st.autoOpenFocusBucket(bucket, dateKey);
        }
      }
    };
    check();
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
  }, []);

  // Roll the Evening / Night buckets back to the main Focus list at local
  // midnight. Explicit main Focus placements stay put; recurring tasks keep their section
  // (remembered per template in recurringFocusBuckets, so the next spawned copy
  // reappears there). rolloverFocusBuckets no-ops until the day flips, so the
  // mount call + once-a-minute tick fire it exactly once when midnight passes,
  // even with the app left open. Dated tasks can come back; undated,
  // unstarred removals stay hidden.
  useEffect(() => {
    rolloverFocusBuckets();
    rolloverDismissedInProgress();
    const id = setInterval(() => {
      setToday(planDateKey());
      rolloverFocusBuckets();
      rolloverDismissedInProgress();
    }, 60_000);
    return () => clearInterval(id);
  }, [rolloverFocusBuckets, rolloverDismissedInProgress]);

  const currentLabel = GROUP_BY_OPTIONS.find((o) => o.value === groupBy)?.label ?? 'None';
  const secondaryLabel = GROUP_BY_OPTIONS.find((o) => o.value === secondaryGroupBy)?.label;

  // Render a section's rows, collapsing any tasks whose container has Group Tasks
  // ON into one expandable "Grouped tasks under {name}" row. Plain tasks render
  // as normal TodayRows. All Home sections (In progress, Focus list, Evening, Night)
  // share this grouped task rendering.
  const renderTaskRows = (list: Task[]) =>
    collapseGroupedTasks(list).map((item) =>
      isGroupedRow(item) ? (
        <GroupedTaskRow
          key={`grp:${item.key}`}
          row={item}
          expanded={!!groupedExpanded[item.key]}
          onToggle={() => toggleGroupedExpanded(item.key)}
          onOpenContainer={openContainer}
          renderChild={(t) => (
            <TodayRow key={t.id} task={t} onOpen={openTask} secondsToday={secondsTodayByTask.get(t.id) || 0} liveSecs={liveByTask.get(t.id) || 0} isInProgress={inProgressIds.has(t.id)} isDeferredFocus={isDeferredWorkedTask(t, workedTaskContext)} />
          )}
        />
      ) : (
        <TodayRow key={item.id} task={item} onOpen={openTask} secondsToday={secondsTodayByTask.get(item.id) || 0} liveSecs={liveByTask.get(item.id) || 0} isInProgress={inProgressIds.has(item.id)} isDeferredFocus={isDeferredWorkedTask(item, workedTaskContext)} />
      ),
    );

  const renderTaskGroups = (list: Task[], by: typeof groupBy, secondary = false): ReactNode =>
    groupTasks(list, by, tz, fadingTaskIds, taskTypes).map((group) => (
      <div key={group.key} className={secondary ? 'hm-group hm-subgroup' : 'hm-group'}>
        <div className="hm-group-head">
          {group.color && (
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: group.color, flex: 'none' }} />
          )}
          <span>{group.label}</span>
          <span className="count">· {group.tasks.length}</span>
        </div>
        {!secondary && secondaryGroupBy !== 'none' ? (
          renderTaskGroups(group.tasks, secondaryGroupBy, true)
        ) : (
          <div className="hm-list" style={{ paddingTop: 0 }}>
            {renderTaskRows(group.tasks)}
          </div>
        )}
      </div>
    ));

  const renderTaskCollection = (list: Task[]) =>
    groupBy === 'none' ? <div className="hm-list">{renderTaskRows(list)}</div> : renderTaskGroups(list, groupBy);

  const listedTaskIds = useMemo(() => new Set([
    ...snoozedFocusTasks.map((task) => task.id),
    ...topPriorityIds,
    ...unbucketedInProgress.map((task) => task.id),
    ...focusTasks.map((task) => task.id),
  ]), [snoozedFocusTasks, topPriorityIds, unbucketedInProgress, focusTasks]);

  const hasMobileFocusOverflow = isMobile && mainTasks.length > 3;
  const primaryFocusTasks = hasMobileFocusOverflow ? mainTasks.slice(0, 3) : mainTasks;
  const remainingFocusTasks = hasMobileFocusOverflow ? mainTasks.slice(3) : [];

  useEffect(() => {
    if (!hasMobileFocusOverflow) setMobileFocusExpanded(false);
  }, [hasMobileFocusOverflow]);

  return (
    <>
    {renderCards(listedTaskIds)}
    {view === 'list' && !isLoading && !isError && unbucketedInProgress.length > 0 && (
      <div className="hm-card hm-inprogress-card">
        <div className="hm-card-head">
          <span className="hm-live-dot" aria-hidden="true" />
          <h3>In progress</h3>
          <span className="hm-count">· {unbucketedInProgress.length}</span>
          <span className="hm-tracked-total" title="Total time tracked today">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
            </svg>
            {formatTracked(totalTodaySeconds) || '0m'}
          </span>
        </div>
        {renderTaskCollection(unbucketedInProgress)}
      </div>
    )}
    <HomeTopPriorityGoals tasks={topPriorityTasks} />
    <div className="hm-card">
      <div className="hm-card-head">
        <h3>Focus list</h3>
        {view === 'list' && !isLoading && !isError && (
          <span className="hm-count">· {mainTasks.length}</span>
        )}
        <div className="hm-head-actions">
          {view === 'list' && (
            <div ref={anchorRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="hm-pill"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
              >
                <span className="dim">Group:</span>
                {currentLabel}
                {secondaryGroupBy !== 'none' && ` / ${secondaryLabel}`}
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
              {menuOpen && (
                <div className="hm-menu hm-group-settings" role="group" aria-label="Task grouping">
                  <div>
                    <label htmlFor={groupingId + '-primary'}>Group by</label>
                    <select id={groupingId + '-primary'} value={groupBy} onChange={(e) => {
                      const option = GROUP_BY_OPTIONS.find(({ value }) => value === e.target.value);
                      if (!option) return;
                      setTodayListGroupBy(option.value);
                      if (option.value === secondaryGroup) setScopedGroupBy(SECONDARY_GROUP_SCOPE, 'none');
                    }}>
                      {GROUP_BY_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={groupingId + '-secondary'}>Then group by</label>
                    <select id={groupingId + '-secondary'} value={secondaryGroupBy} disabled={groupBy === 'none'} onChange={(e) => {
                      const option = GROUP_BY_OPTIONS.find(({ value }) => value === e.target.value);
                      if (option) setScopedGroupBy(SECONDARY_GROUP_SCOPE, option.value);
                    }}>
                      {GROUP_BY_OPTIONS.filter(({ value }) => value === 'none' || value !== groupBy).map(({ value, label }) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            className="hm-pill"
            onClick={() => setTodayListView(view === 'list' ? 'calendar' : 'list')}
            aria-label={view === 'list' ? 'Switch to calendar view' : 'Switch to list view'}
            title={view === 'list' ? 'Switch to calendar view' : 'Switch to list view'}
            style={{ padding: '0 8px' }}
          >
            {view === 'list' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {view === 'calendar' ? (
        <div className="td-cal-embed" style={{ height: 'calc(100vh - 180px)', minHeight: 600 }}>
          <DayCalendar date={viewDate} today={today} onDateChange={setViewDate} />
        </div>
      ) : (
        <>
          {isLoading && (
            <div className="hm-list" aria-hidden="true">
              <div className="hm-skel" />
              <div className="hm-skel" style={{ animationDelay: '0.15s' }} />
              <div className="hm-skel" style={{ animationDelay: '0.3s' }} />
            </div>
          )}

          {isError && !isLoading && (
            <div className="hm-state">
              Couldn't load today's list.{' '}
              <span className="retry" role="button" tabIndex={0} onClick={() => refetch()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); refetch(); } }}>Retry</span>
            </div>
          )}

          {!isLoading && !isError && focusTasks.length === 0 && (
            <div className="hm-empty">
              <div className="rule" />
              {topPriorityTasks.length > 0 ? (
                <>
                  <div className="h">Nothing else in your focus list.</div>
                  <div className="p">Your Top Priority tasks are in the card above.</div>
                </>
              ) : tasks.length > 0 ? (
                <>
                  <div className="h">All caught up here.</div>
                  <div className="p">Your starred tasks are in progress above.</div>
                </>
              ) : (
                <>
                  <div className="h">Nothing starred yet.</div>
                  <div className="p">Star a task (★) and it shows up here.</div>
                </>
              )}
            </div>
          )}

          {!isLoading && !isError && mainTasks.length > 0 && (
            <div className="hm-focus-tasks" data-expanded={mobileFocusExpanded || undefined}>
              {renderTaskCollection(primaryFocusTasks)}
              {hasMobileFocusOverflow && (
                <div
                  className="hm-focus-more"
                  aria-hidden={!mobileFocusExpanded}
                  // Keep the hidden task controls out of keyboard navigation.
                  inert={!mobileFocusExpanded ? true : undefined}
                >
                  <div className="hm-focus-more-inner">
                    {renderTaskCollection(remainingFocusTasks)}
                  </div>
                </div>
              )}
              {hasMobileFocusOverflow && (
                <button
                  type="button"
                  className="hm-focus-expand"
                  aria-expanded={mobileFocusExpanded}
                  onClick={() => setMobileFocusExpanded((expanded) => !expanded)}
                >
                  <span>{mobileFocusExpanded ? 'Show fewer tasks' : `Show ${remainingFocusTasks.length} more`}</span>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}
            </div>
          )}

        </>
      )}
    </div>

      {view === 'list' && !isLoading && !isError && eveningTasks.length > 0 && (
        <BucketSection
          title="Evening"
          hint="after 3 PM"
          tasks={eveningTasks}
          collapsed={isCollapsibleFocusSectionCollapsed(focusBucketCollapsed, 'evening')}
          onToggle={() => setFocusBucketCollapsed('evening', !isCollapsibleFocusSectionCollapsed(focusBucketCollapsed, 'evening'))}
          renderCollection={renderTaskCollection}
        />
      )}

      {view === 'list' && !isLoading && !isError && nightTasks.length > 0 && (
        <BucketSection
          title="Night"
          hint="after 7 PM"
          tasks={nightTasks}
          collapsed={isCollapsibleFocusSectionCollapsed(focusBucketCollapsed, 'night')}
          onToggle={() => setFocusBucketCollapsed('night', !isCollapsibleFocusSectionCollapsed(focusBucketCollapsed, 'night'))}
          renderCollection={renderTaskCollection}
        />
      )}

      {/* Snoozed mirrors the Evening / Night card design and sits at the very
          bottom of My Home. It starts collapsed (see the helper's default) so
          hidden tasks don't push the rest of the page down until asked for. */}
      {view === 'list' && !isLoading && !isError && snoozedFocusTasks.length > 0 && (
        <BucketSection
          title="Snoozed"
          tasks={snoozedFocusTasks}
          collapsed={isCollapsibleFocusSectionCollapsed(focusBucketCollapsed, 'snoozed')}
          onToggle={() => setFocusBucketCollapsed('snoozed', !isCollapsibleFocusSectionCollapsed(focusBucketCollapsed, 'snoozed'))}
          renderCollection={() => <SnoozedTaskList tasks={snoozedFocusTasks} onOpen={openTask} />}
        />
      )}
    </>
  );
}

// A collapsible "later today" bucket card (Evening / Night) on the Focus list.
// The whole header toggles the section; the chevron rotates and the rows hide
// when collapsed. Auto-expands at its time of day — see the effect in TodayList.
function BucketSection({
  title,
  hint,
  tasks,
  collapsed,
  onToggle,
  renderCollection,
}: {
  title: string;
  hint?: string;
  tasks: Task[];
  collapsed: boolean;
  onToggle: () => void;
  renderCollection: (list: Task[]) => React.ReactNode;
}) {
  return (
    <div className="hm-card hm-bucket-card" data-collapsed={collapsed || undefined}>
      <div
        className="hm-card-head hm-bucket-head"
        role="button"
        tabIndex={0}
        aria-expanded={!collapsed}
        onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
      >
        <span className="hm-bucket-chevron" data-expanded={!collapsed || undefined} aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </span>
        <h3>{title}</h3>
        <span className="hm-count">· {tasks.length}</span>
        {hint && <span className="hm-bucket-hint">{hint}</span>}
      </div>
      {!collapsed && renderCollection(tasks)}
    </div>
  );
}

function TodayRow({ task: t, onOpen, secondsToday = 0, liveSecs = 0, isInProgress = false, isDeferredFocus = false }: { task: Task; onOpen: (id: string) => void; secondsToday?: number; liveSecs?: number; isInProgress?: boolean; isDeferredFocus?: boolean }) {
  const updateTask = useUpdateTask(null);
  const setFocusBucket = usePMStore((s) => s.setFocusBucket);
  const ownBucket = usePMStore((s) => s.focusBuckets[t.id]);
  const recurringFocusBuckets = usePMStore((s) => s.recurringFocusBuckets);
  // Effective section: an explicit per-instance bucket wins; a recurring task
  // otherwise inherits its template's sticky section (unless it's in progress today).
  const bucket = ownBucket ?? (isInProgress ? undefined : (t.recurring_parent_id ? recurringFocusBuckets[t.recurring_parent_id] : undefined));
  const markFading = usePMStore((s) => s.markFading);
  const unmarkFading = usePMStore((s) => s.unmarkFading);
  const isFading = usePMStore((s) => s.fadingTaskIds.has(t.id));
  const { timers, requestStartTimer, stopTimer } = useParallelTimers();
  const isTracking = timers.some((x) => x.taskId === t.id);
  // Work-block tasks are timed via runs, never per-task timers (the timer
  // hook redirects them). The button below therefore stops the run when one
  // is active on this task.
  const { data: taskTypes } = useTaskTypes();
  const isWorkBlockTask =
    (t as any).task_type?.key === 'work_block' ||
    (!!(t as any).task_type_id && !!taskTypes?.some((x) => x.id === (t as any).task_type_id && (x as any).key === 'work_block'));
  const { data: activeWB } = useActiveWorkBlockRun();
  const stopWBRun = useStopWorkBlockRun();
  const isWBRunForThisTask = !!activeWB && !activeWB.run.ended_at && activeWB.task.id === t.id;
  const isTiming = isTracking || isWBRunForThisTask;

  const onTimerClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isWBRunForThisTask && activeWB) {
      try {
        await stopWBRun.mutateAsync({ run_id: activeWB.run.id, task_id: t.id });
      } catch (err) {
        console.error('Failed to stop work-block run:', err);
      }
      return;
    }
    if (isTracking) {
      await stopTimer(t.id);
      return;
    }
    // With nothing running this starts the primary timer; otherwise it opens
    // the global conflict dialog offering to add this task as a secondary.
    // Work-block tasks start a run instead (handled inside the timer hook).
    await requestStartTimer({ taskId: t.id, taskTitle: t.title, listId: t.list_id || '', baseTracked: t.time_tracked || 0, isWorkBlock: isWorkBlockTask });
  };
  const [isHidden, setIsHidden] = useState(false);
  // Tomorrow / This Saturday / Next Monday at local midnight — shared with the
  // dashboard panels so every surface moves dates identically.
  const snoozeTargets = useMemo(() => computeSnoozeTargets(), []);
  // Fixed-viewport coordinates for the bucket menu (null = closed). The menu is
  // portaled to <body> and positioned via getBoundingClientRect so it can't be
  // clipped by `.hm-card { overflow: hidden }`.
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const bucketRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (menuPos) { setMenuPos(null); return; }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const MENU_W = 188;
    const MENU_H = 331;
    const MARGIN = 6;
    const flipUp = rect.bottom + MARGIN + MENU_H > window.innerHeight;
    setMenuPos({
      left: Math.max(8, rect.right - MENU_W),
      top: flipUp ? rect.top - MENU_H - MARGIN : rect.bottom + MARGIN,
    });
  };

  useEffect(() => {
    if (!menuPos) return;
    const onDown = (e: MouseEvent) => {
      const tgt = e.target as Node;
      if (bucketRef.current?.contains(tgt) || menuRef.current?.contains(tgt)) return;
      setMenuPos(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuPos(null); };
    const onScroll = () => setMenuPos(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [menuPos]);

  const moveTo = (e: React.MouseEvent, next: FocusBucket | null) => {
    e.stopPropagation();
    // For a recurring task, also persist the section against its template so
    // future copies inherit it and it survives the midnight rollover.
    setFocusBucket(t.id, next, t.recurring_parent_id ?? undefined);
    setMenuPos(null);
  };

  // "Remove from focus list" — drop the task from the Home focus list. Clears
  // any Evening/Night/Focus bucket (including an inherited template bucket so
  // a recurring task doesn't reappear there), and when the task carries a
  // focus star, clears the star server-side too. A task sitting in the
  // In progress section is additionally hidden from there for the rest of
  // today; undated, unstarred tasks stay hidden across days. The project task
  // is untouched. Running timers keep the task visible while tracked.
  const focusTask = useFocusTask();
  const dismissInProgressTask = usePMStore((s) => s.dismissInProgressTask);
  const isStarred = isTaskFocused(t);
  const removeFromFocus = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuPos(null);
    setFocusBucket(t.id, null, t.recurring_parent_id ?? undefined);
    if (isStarred) focusTask.mutate({ id: t.id, focused: false });
    if (!isTiming) dismissInProgressTask(t.id);
  };

  // Date moves — push the task's work_date to the target local-midnight. A
  // future work_date drops the task from the focus list (see TodayList's
  // `!isFutureDay` filter), so hide the row immediately for instant feedback;
  // the refetch then unmounts it for good. Clear any Evening/Night bucket so
  // it doesn't linger client-side if the task comes back.
  const moveWorkDate = (e: React.MouseEvent, iso: string) => {
    e.stopPropagation();
    setMenuPos(null);
    if (bucket) setFocusBucket(t.id, null);
    setIsHidden(true);
    updateTask.mutate(
      { id: t.id, work_date: iso, focused_at: t.focused_at ?? new Date().toISOString() } as any,
      { onError: () => setIsHidden(false) },
    );
  };

  const when = formatTaskDates(t);
  const whenText = when.text;
  const whenOverdue = when.overdue;
  const assignee = t.assignees?.[0];
  const isSubtask = !!t.parent_task_id;
  const parentTitle = t.parent_task?.title || null;
  const status = (t as any).status as string | undefined;
  const isDone = isTaskCompleted(t);
  const displayDone = isDone || isFading;
  // Inline subtask dropdown — hydrated by GET /pm/tasks/my (direct children,
  // done ones included so they render struck-through). Chevron + N/M done
  // counter sit before the title; expanding reveals the child rows below.
  const { active: subtasks } = useTaskSnoozes(t.subtasks);
  const [subsExpanded, setSubsExpanded] = useState(false);
  const subsDone = subtasks.filter((s) => isTaskCompleted(s as any)).length;

  // Completion writes go through the shared gate so checking off here runs
  // the same subtask/checklist + no-assignee prompts as the list view.
  const completeTask = useCallback((taskId: string, assigneeIds?: string[]) => {
    // markFading both celebrates this row and keeps it rendered (via the parent's
    // useRetainFading) through the slide, even after the completion refetch drops
    // the now-done task from the my-tasks list.
    markFading(taskId, status ?? '');
    const payload: Record<string, unknown> = { id: taskId, status: 'done' };
    if (assigneeIds) {
      payload.assignee_ids = assigneeIds;
      if (t.list_id) payload.list_id = t.list_id;
    }
    updateTask.mutate(
      payload as any,
      { onError: () => { unmarkFading(t.id); setIsHidden(false); } },
    );
  }, [markFading, status, t.id, t.list_id, unmarkFading, updateTask]);
  const gate = useCompletionGate({ onComplete: completeTask });
  const currentUser = useAuthStore((s) => s.user);

  const onToggleDone = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Re-opening a completed task: flip straight back, no prompt.
    if (isDone) {
      updateTask.mutate(
        { id: t.id, status: 'todo' } as any,
        { onError: () => { setIsHidden(false); } },
      );
      return;
    }
    void gate.requestComplete(t, e);
  };

  const onRowTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    // Clean up when the slide (transform) OR the fade (opacity) finishes. Under
    // prefers-reduced-motion the transform transition is disabled, so without the
    // opacity fallback the row would stay retained (invisible) forever.
    if ((e.propertyName === 'transform' || e.propertyName === 'opacity') && isFading) {
      setIsHidden(true);
      unmarkFading(t.id);
    }
  };

  if (isHidden) return null;

  return (
    <>
    <div
      className="hm-task"
      data-done={displayDone}
      data-fading={isFading}
      data-subtask={isSubtask || undefined}
      data-tracking={isTiming || undefined}
      onClick={() => onOpen(t.id)}
      onTransitionEnd={onRowTransitionEnd}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(t.id); } }}
      style={isSubtask ? { paddingLeft: 26 } : undefined}
    >
      <div
        className="checkbox"
        data-done={displayDone}
        data-celebrating={isFading}
        role="button"
        aria-label={isDone ? 'Mark incomplete' : 'Mark complete'}
        onClick={onToggleDone}
      />
      <div className="t">
        {subtasks.length > 0 && (
          <button
            type="button"
            className="hm-sub-chevron"
            data-expanded={subsExpanded || undefined}
            aria-label={subsExpanded ? 'Collapse subtasks' : 'Expand subtasks'}
            aria-expanded={subsExpanded}
            title={subsExpanded ? 'Collapse subtasks' : `Subtasks · ${subsDone}/${subtasks.length} done`}
            onClick={(e) => { e.stopPropagation(); setSubsExpanded((v) => !v); }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
        )}
        <span className="title">
          {isSubtask && <span style={{ color: 'var(--sh-ink-4)', marginRight: 4 }}>↳</span>}
          {t.title}
        </span>
        {subtasks.length > 0 && (
          <span className="hm-sub-count" title={`${subsDone} of ${subtasks.length} subtasks done`}>
            {subsDone}/{subtasks.length}
          </span>
        )}
        <GoalTaskFlag taskId={t.id} size={14} />
        <TaskRelationshipsButton task={t} />
        {isSubtask && parentTitle && <span className="hm-parent">↳ {parentTitle}</span>}
        <TaskLocation task={t} />
      </div>
      {whenText && (
        <span className="hm-when" data-overdue={whenOverdue || undefined}>
          {whenText}
        </span>
      )}
      {(() => {
        // Show TOTAL Time logged (all days + live running), not just today's
        // slice — matches the task detail's "Time logged" and the list view.
        const totalSecs = (t.time_tracked || 0) + liveSecs;
        if (totalSecs <= 0) return null;
        const totalText = formatTracked(totalSecs) || '<1m';
        const todayText = secondsToday > 0 ? formatTracked(secondsToday) : '';
        const title = todayText && totalSecs !== secondsToday
          ? `Time logged ${totalText} total · ${todayText} today`
          : todayText
            ? `Time logged ${totalText} · today`
            : `Time logged ${totalText} total`;
        return (
          <span className="hm-tracked" data-live={isTiming || undefined} title={title}>
            {totalText}
          </span>
        );
      })()}
      <button
        type="button"
        className="hm-timer-btn"
        data-active={isTiming || undefined}
        aria-label={isTiming ? 'Stop timer' : 'Start timer'}
        title={isTiming ? 'Stop timer' : 'Start timer'}
        onClick={onTimerClick}
      >
        {isTiming ? (
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6" y="6" width="12" height="12" rx="2" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="9.5" y1="2.5" x2="14.5" y2="2.5" />
            <line x1="12" y1="2.5" x2="12" y2="5" />
            <circle cx="12" cy="14" r="7.5" />
            <line x1="12" y1="14" x2="14.5" y2="11.5" />
          </svg>
        )}
      </button>
      {!displayDone && <TaskSnoozeButton task={t} />}
      <div className="hm-bucket" ref={bucketRef}>
        <button
          type="button"
          className="hm-bucket-btn"
          data-open={menuPos ? true : undefined}
          aria-label="Move to later today"
          aria-haspopup="menu"
          aria-expanded={!!menuPos}
          title="Move to later today"
          onClick={openMenu}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
      {assignee ? (
        <div
          className="hm-ava"
          style={{ background: avatarColor(assignee.id || assignee.email) }}
          title={assignee.display_name || assignee.email}
        >
          {initialOf(assignee.display_name || assignee.email)}
        </div>
      ) : (
        <div className="hm-ava" data-empty="true" title="Unassigned">
          –
        </div>
      )}
      {menuPos && createPortal(
        <div
          ref={menuRef}
          className="hm-bucket-menu"
          role="menu"
          style={{ left: menuPos.left, top: menuPos.top }}
          onClick={(e) => e.stopPropagation()}
        >
          {isInProgress && bucket && (
            <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveTo(e, null)}>
              <span>Move to In progress</span>
            </button>
          )}
          {isInProgress && bucket !== 'focus' && (
            <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveTo(e, 'focus')}>
              <span>Move to Focus list</span>
            </button>
          )}
          {!isInProgress && (bucket === 'evening' || bucket === 'night') && (
            <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveTo(e, null)}>
              <span>Move to Focus list</span>
            </button>
          )}
          <button type="button" role="menuitem" className="hm-bucket-menu-item" data-active={bucket === 'evening'} onClick={(e) => moveTo(e, 'evening')}>
            <span>Evening</span>
            <span className="dim">after 3 PM</span>
          </button>
          <button type="button" role="menuitem" className="hm-bucket-menu-item" data-active={bucket === 'night'} onClick={(e) => moveTo(e, 'night')}>
            <span>Night</span>
            <span className="dim">after 7 PM</span>
          </button>
          <div className="hm-bucket-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, snoozeTargets.today.iso)}>
            <span>Today</span>
            <span className="dim">{snoozeTargets.today.date}</span>
          </button>
          <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, snoozeTargets.tomorrow.iso)}>
            <span>To tomorrow</span>
            <span className="dim">{snoozeTargets.tomorrow.date}</span>
          </button>
          <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, snoozeTargets.saturday.iso)}>
            <span>This weekend</span>
            <span className="dim">{snoozeTargets.saturday.date}</span>
          </button>
          <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveWorkDate(e, snoozeTargets.nextMonday.iso)}>
            <span>Next week</span>
            <span className="dim">{snoozeTargets.nextMonday.date}</span>
          </button>
          <div className="hm-bucket-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={removeFromFocus}>
            <span>Remove from focus list</span>
          </button>
        </div>,
        document.body,
      )}
    </div>
    {subsExpanded && subtasks.length > 0 && (
      <div className="hm-subtask-list">
        {subtasks.map((s) => (
          <HomeSubtaskRow key={s.id} sub={s} onOpen={onOpen} />
        ))}
      </div>
    )}
    {/* Portaled to <body> so the .hm-card's overflow-hidden (and any
        transformed ancestor) can't clip these fixed-position popups. */}
    {gate.incomplete && createPortal(
      <IncompleteItemsDialog
        anchorRect={gate.incomplete.rect}
        openSubtasks={gate.incomplete.subtasks}
        openChecklistItems={gate.incomplete.checklist}
        onViewTask={() => { gate.closeIncomplete(); onOpen(t.id); }}
        onClose={gate.closeIncomplete}
      />,
      document.body,
    )}
    {gate.noAssignee && createPortal(
      <NoAssigneeCompleteDialog
        anchorRect={gate.noAssignee.rect}
        canAssignToMe={!!currentUser?.id}
        onAssignToMe={() => gate.assignToMe(t.id, currentUser?.id)}
        onAssignOther={gate.moveToAssignOther}
        onCompleteAnyway={() => gate.completeAnyway(t.id)}
        onClose={gate.closeNoAssignee}
      />,
      document.body,
    )}
    {gate.assignAnchor && createPortal(
      <AssigneePicker
        taskId={t.id}
        currentAssigneeIds={[]}
        anchorRect={gate.assignAnchor.rect}
        onChange={(ids) => gate.completeWithAssignees(t.id, ids)}
        onClose={gate.closeAssign}
      />,
      document.body,
    )}
    </>
  );
}

// One subtask inside a Home row's expanded dropdown: checkbox + title (+ due
// date + assignee). Clicking the row opens the subtask; the checkbox toggles
// completion. Kept deliberately lighter than a full TodayRow.
function HomeSubtaskRow({ sub: s, onOpen }: { sub: Task; onOpen: (id: string) => void }) {
  const updateTask = useUpdateTask(null);
  const status = (s as any).status as string | undefined;
  const isDone = isTaskCompleted(s);
  const when = formatTaskDates(s);
  const assignee = s.assignees?.[0];
  const completeTask = useCallback((taskId: string, assigneeIds?: string[]) => {
    const payload: Record<string, unknown> = { id: taskId, status: 'done' };
    if (assigneeIds) {
      payload.assignee_ids = assigneeIds;
      if (s.list_id) payload.list_id = s.list_id;
    }
    updateTask.mutate(payload as any);
  }, [s.id, s.list_id, updateTask]);
  const gate = useCompletionGate({ onComplete: completeTask });
  const currentUser = useAuthStore((st) => st.user);
  return (
    <>
      <div
        className="hm-subtask"
        data-done={isDone || undefined}
        onClick={() => onOpen(s.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(s.id); } }}
      >
        <div
          className="checkbox"
          data-done={isDone || undefined}
          role="button"
          aria-label={isDone ? 'Mark incomplete' : 'Mark complete'}
          onClick={(e) => {
            e.stopPropagation();
            if (isDone) {
              updateTask.mutate({ id: s.id, status: 'todo' } as any);
              return;
            }
            void gate.requestComplete(s, e);
          }}
        />
        <span className="t"><span className="title">{s.title}</span><TaskLocation task={s} /></span>
        <GoalTaskFlag taskId={s.id} size={13} />
        <TaskRelationshipsButton task={s} />
        {when.text && (
          <span className="hm-when" data-overdue={when.overdue || undefined}>
            {when.text}
          </span>
        )}
        {assignee ? (
          <div
            className="hm-ava"
            style={{ background: avatarColor(assignee.id || assignee.email) }}
            title={assignee.display_name || assignee.email}
          >
            {initialOf(assignee.display_name || assignee.email)}
          </div>
        ) : (
          <div className="hm-ava" data-empty="true" title="Unassigned">–</div>
        )}
      </div>
      {gate.incomplete && createPortal(
        <IncompleteItemsDialog
          anchorRect={gate.incomplete.rect}
          openSubtasks={gate.incomplete.subtasks}
          openChecklistItems={gate.incomplete.checklist}
          onViewTask={() => { gate.closeIncomplete(); onOpen(s.id); }}
          onClose={gate.closeIncomplete}
        />,
        document.body,
      )}
      {gate.noAssignee && createPortal(
        <NoAssigneeCompleteDialog
          anchorRect={gate.noAssignee.rect}
          canAssignToMe={!!currentUser?.id}
          onAssignToMe={() => gate.assignToMe(s.id, currentUser?.id)}
          onAssignOther={gate.moveToAssignOther}
          onCompleteAnyway={() => gate.completeAnyway(s.id)}
          onClose={gate.closeNoAssignee}
        />,
        document.body,
      )}
      {gate.assignAnchor && createPortal(
        <AssigneePicker
          taskId={s.id}
          currentAssigneeIds={[]}
          anchorRect={gate.assignAnchor.rect}
          onChange={(ids) => gate.completeWithAssignees(s.id, ids)}
          onClose={gate.closeAssign}
        />,
        document.body,
      )}
    </>
  );
}
