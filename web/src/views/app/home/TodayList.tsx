import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Task } from '@squadhub/shared';
import { useTaskSnoozes } from '../../../hooks/useTaskSnoozes';
import { useMyTasks } from '../../../hooks/useTasks';
import { useMyTimeEntries } from '../../../hooks/useTaskTimeEntries';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { useActiveWorkBlockRun } from '../../../hooks/useWorkBlocks';
import { usePMStore, todayKey, effectiveFocusBucket, type FocusBucket } from '../../../stores/pmStore';
import { formatTracked, toLocalDateKey } from '../../../lib/formatDuration';
import { groupTasks, isTaskFocused, collapseGroupedTasks, isGroupedRow, isTaskCompleted } from '../../../lib/taskGrouping';
import { buildFocusTasks, buildInProgressTasks } from '../../../lib/inProgressTasks';
import { useTopPriorityTasks } from '../../../hooks/useTopPriorityTasks';
import { planDateKey, useFocusTask, useSnoozeTask } from '../../../hooks/useDayPlanner';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { isCollapsibleFocusSectionCollapsed } from '../../../lib/focusBuckets';
import { showToast } from '../../../components/Toast';
import { HomeTopPriorityGoals } from '../goals/GoalIntegration';
import GroupedTaskRow from './GroupedTaskRow';
import HomeCalendar from './HomeCalendar';
import HomeUndoBar from './HomeUndoBar';
import { HomeLeadTask, HomeListRow, HomeTrayRow } from './HomeTaskRow';
import HomeViewControls, { SECONDARY_GROUP_SCOPE } from './HomeViewControls';
import { ChevronIcon, ClockIcon, WakeIcon } from './homeUi';
import { openProps } from './useHomeTask';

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
  const { data, isLoading, isError, refetch } = useMyTasks({ includeOwnUnassigned: true });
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
  const secondaryGroup = usePMStore((s) => s.groupByScope[SECONDARY_GROUP_SCOPE] ?? 'none');
  const secondaryGroupBy = groupBy === 'none' || groupBy === secondaryGroup ? 'none' : secondaryGroup;
  const view = usePMStore((s) => s.todayListView);
  const { data: taskTypes } = useTaskTypes();
  const [mobileFocusExpanded, setMobileFocusExpanded] = useState(false);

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

  // One task leads the In progress tray: the one being timed, else the one
  // worked on most recently. The rest list beside it.
  const leadTask = useMemo(() => {
    const timedTask = unbucketedInProgress.find((t) => isActivelyTimed(t.id));
    if (timedTask) return timedTask;
    const workedAt = (t: Task) => Date.parse(data?.worked_at_by_task?.[t.id] ?? '') || 0;
    return unbucketedInProgress.reduce<Task | undefined>((best, t) => (!best || workedAt(t) > workedAt(best) ? t : best), undefined);
  }, [unbucketedInProgress, isActivelyTimed, data?.worked_at_by_task]);
  const trayTasks = useMemo(() => unbucketedInProgress.filter((t) => t.id !== leadTask?.id), [unbucketedInProgress, leadTask]);

  const rowProps = (t: Task) => ({
    task: t, onOpen: () => openTask(t.id), openSubtask: openTask, liveSecs: liveByTask.get(t.id) || 0,
    isInProgress: inProgressIds.has(t.id), retain: true, moves: 'focus' as const,
  });
  const hideList = groupBy === 'list' || secondaryGroupBy === 'list';

  // Render a section's rows, collapsing any tasks whose container has Group Tasks
  // ON into one expandable row. Focus list, Evening and Night share the light
  // rows; the In progress tray uses its own dark ones.
  const renderTaskRows = (list: Task[], tray = false) => {
    const Row = tray ? HomeTrayRow : HomeListRow;
    return collapseGroupedTasks(list).map((item) =>
      isGroupedRow(item) ? (
        <GroupedTaskRow
          key={`grp:${item.key}`}
          variant={tray ? 'tray' : 'row'}
          row={item}
          expanded={!!groupedExpanded[item.key]}
          onToggle={() => toggleGroupedExpanded(item.key)}
          onOpenContainer={openContainer}
          renderChild={(t) => <Row key={t.id} {...rowProps(t)} child />}
        />
      ) : (
        <Row key={item.id} {...rowProps(item)} hideList={hideList} />
      ),
    );
  };

  // The second grouping level sits in a narrow rail to the left of its rows.
  const renderTaskCollection = (list: Task[], tray = false): ReactNode => {
    if (groupBy === 'none') return renderTaskRows(list, tray);
    const c = tray
      ? { group: undefined, head: 'op-gh', sub: 'op-sub', rail: 'op-rl' }
      : { group: 'hs-g', head: 'hs-gh', sub: 'hs-sub', rail: 'hs-rail' };
    return groupTasks(list, groupBy, tz, fadingTaskIds, taskTypes).map((group) => (
      <div key={group.key} className={c.group}>
        <h3 className={c.head}>
          <span aria-hidden="true" className="hs-dot" style={group.color ? { background: group.color } : undefined} />
          {group.label}<span className="t-num hr-n">{group.tasks.length}</span>
        </h3>
        {secondaryGroupBy === 'none'
          ? renderTaskRows(group.tasks, tray)
          : groupTasks(group.tasks, secondaryGroupBy, tz, fadingTaskIds, taskTypes).map((sub) => (
            <div key={sub.key} className={c.sub} data-rail="true">
              <div className={c.rail} title={sub.label}><span>{sub.label}</span><span className="t-num hr-n">{sub.tasks.length}</span></div>
              <div className="hr-min">{renderTaskRows(sub.tasks, tray)}</div>
            </div>
          ))}
      </div>
    ));
  };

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

  const loaded = !isLoading && !isError;
  const showLists = view === 'list' && loaded;
  const [emptyTitle, emptySub] = topPriorityTasks.length > 0
    ? ['Nothing else in your focus list', 'Your Top Priority tasks are in the card above.']
    : tasks.length > 0
      ? ['All caught up here', 'Your starred tasks are in progress above.']
      : ['Nothing starred yet', 'Star a task (★) and it shows up here.'];
  const fold = (key: 'evening' | 'night' | 'snoozed') => {
    const collapsed = isCollapsibleFocusSectionCollapsed(focusBucketCollapsed, key);
    return { collapsed, onToggle: () => setFocusBucketCollapsed(key, !collapsed) };
  };

  return (
    <>
      {renderCards(listedTaskIds)}
      {loaded && leadTask && (
        <section className="op-tray" aria-label="In progress">
          <HomeLeadTask key={leadTask.id} {...rowProps(leadTask)} />
          {trayTasks.length > 0 && (
            <div className="op-side">
              <div className="op-side-head">
                <h2 className="t-h4">In progress</h2><span className="t-num">{trayTasks.length}</span>
                <span className="t-num" title="Total time tracked today"><b>{formatTracked(totalTodaySeconds) || '0m'}</b> today</span>
              </div>
              {renderTaskCollection(trayTasks, true)}
            </div>
          )}
        </section>
      )}
      {view === 'calendar' && isMobile && <div className="hs-head mh-calhead"><h2 className="t-h4">Calendar</h2><HomeViewControls /></div>}
      {view === 'calendar' && <HomeCalendar date={viewDate} today={today} onDateChange={setViewDate} tasks={focusTasks} onOpen={openTask} />}
      <HomeTopPriorityGoals tasks={topPriorityTasks} liveByTask={liveByTask} />

      {view === 'list' && (
        <section className="hs-card" aria-label="Focus list">
          <div className="hs-head">
            <h2 className="t-h4">Focus list</h2>
            {loaded && <span className="t-num hr-n">{mainTasks.length}</span>}
            {isMobile && <HomeViewControls />}
          </div>
          {isLoading && <div className="hr-skels" role="status" aria-label="Loading tasks"><div className="tp-skel" /><div className="tp-skel" /><div className="tp-skel" /></div>}
          {isError && !isLoading && (
            <div className="hr-empty" role="alert"><b>Couldn’t load today’s list</b><button type="button" onClick={() => refetch()}>Retry</button></div>
          )}
          {loaded && mainTasks.length === 0 && <div className="hr-empty"><b>{focusTasks.length > 0 ? 'Nothing left for now' : emptyTitle}</b><span>{focusTasks.length > 0 ? 'The rest is waiting for this evening or tonight.' : emptySub}</span></div>}
          {loaded && mainTasks.length > 0 && (
            <div className="hm-focus-tasks" data-expanded={mobileFocusExpanded || undefined}>
              {renderTaskCollection(primaryFocusTasks)}
              {hasMobileFocusOverflow && (
                <>
                  {/* inert keeps the hidden task controls out of keyboard navigation. */}
                  <div className="hm-focus-more" aria-hidden={!mobileFocusExpanded} inert={!mobileFocusExpanded ? true : undefined}>
                    <div className="hm-focus-more-inner">{renderTaskCollection(remainingFocusTasks)}</div>
                  </div>
                  <button type="button" className="hm-focus-expand" aria-expanded={mobileFocusExpanded} onClick={() => setMobileFocusExpanded((expanded) => !expanded)}>
                    <span>{mobileFocusExpanded ? 'Show fewer tasks' : `Show ${remainingFocusTasks.length} more`}</span>
                    <ChevronIcon size={15} down />
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      )}

      {showLists && eveningTasks.length > 0 && (
        <FoldSection title="Evening" hint="after 3 PM" count={eveningTasks.length} {...fold('evening')}>{renderTaskCollection(eveningTasks)}</FoldSection>
      )}
      {showLists && nightTasks.length > 0 && (
        <FoldSection title="Night" hint="after 7 PM" count={nightTasks.length} {...fold('night')}>{renderTaskCollection(nightTasks)}</FoldSection>
      )}
      {/* Snoozed sits at the very bottom and starts collapsed, so hidden tasks
          don't push the page down until asked for. */}
      {showLists && snoozedFocusTasks.length > 0 && (
        <FoldSection title="Snoozed" count={snoozedFocusTasks.length} {...fold('snoozed')}>
          {[...snoozedFocusTasks]
            .sort((a, b) => Date.parse(a.snoozed_until!) - Date.parse(b.snoozed_until!))
            .map((t) => <SnoozedRow key={t.id} task={t} onOpen={() => openTask(t.id)} />)}
        </FoldSection>
      )}
      <HomeUndoBar />
    </>
  );
}

// A collapsible card (Evening / Night / Snoozed) under the Focus list. The whole
// header toggles it. Evening and Night open themselves at their time of day —
// see the effect in TodayList.
function FoldSection({ title, hint, count, collapsed, onToggle, children }: {
  title: string; hint?: string; count: number; collapsed: boolean; onToggle: () => void; children: ReactNode;
}) {
  return (
    <section className="hs-card" aria-label={title} data-shut={collapsed}>
      <button type="button" className="hs-fold" aria-expanded={!collapsed} onClick={onToggle}>
        <span className="t-h4">{title}</span><span className="t-num hr-n">{count}</span>
        {hint && <span className="hs-hint t-num">{hint}</span>}
        <ChevronIcon size={16} down className="hs-chev" />
      </button>
      {!collapsed && children}
    </section>
  );
}

const wakeTime = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function SnoozedRow({ task: t, onOpen }: { task: Task; onOpen: () => void }) {
  const snooze = useSnoozeTask();
  const wake = (e: React.MouseEvent) => {
    e.stopPropagation();
    snooze.mutate({ id: t.id, until: null, notify: false }, { onError: () => showToast('Could not wake the task. Try again.', 'error') });
  };
  return (
    <div className="hs-item">
      <div className="hs-row hs-snoozed" {...openProps(onOpen, t.title)}>
        <span className="hr-check" aria-hidden="true"><ClockIcon size={16} /></span>
        <span className="hr-title">{t.title}</span>
        <time className="hs-when t-num" dateTime={t.snoozed_until!}>Back {wakeTime.format(new Date(t.snoozed_until!))}</time>
        <button type="button" className="tl-act" disabled={snooze.isPending} title="Wake now" aria-label={`Wake ${t.title} now`} onClick={wake}><WakeIcon /></button>
      </div>
    </div>
  );
}
