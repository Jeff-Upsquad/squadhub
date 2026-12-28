import { justStarted } from '../../../hooks/justStarted';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '@squadhub/shared';
import type { GroupedRow } from '../../../lib/taskGrouping';
import { usePMStore, effectiveFocusBucket, type FocusBucket } from '../../../stores/pmStore';
import { useUpdateTask } from '../../../hooks/useTasks';
import { computeSnoozeTargets, useFocusTask } from '../../../hooks/useDayPlanner';
import { useActiveGroupRun, useStartGroupRun, useStopGroupRun } from '../../../hooks/useGroupRuns';
import DatePicker from '../pm/DatePicker';
import { MovePicker, type MoveAction } from './HomeDays';
import { currentPlace, moveDays, placeName, useMoveTask, type MoveDay, type MoveSlot } from './homeMove';
import { offerHomeUndo } from './homeUndo';
import { showToast } from '../../../components/Toast';
import { openProps } from './useHomeTask';
import { ChevronIcon, MoveIcon, OpenIcon, PlayIcon, StopIcon } from './homeUi';
import {
  DND_GROUP_CONTAINER_ID,
  DND_GROUP_CONTAINER_TYPE,
  DND_GROUP_CONTAINER_NAME,
  DND_GROUP_ESTIMATE_TOTAL,
} from '../calendar/calendarUtils';

// A single collapsed "Grouped tasks under {name}" row on Home. Renders like a
// task row (so it sits naturally in a .hm-list). Affordances:
//   - the chevron toggles the inline child task list,
//   - the group icon opens the underlying container in PM (onOpenContainer),
//   - clicking the name/row opens the work-block-style group detail panel,
//     where you can run a focus session on the whole group.
//   - on hover, a timer button toggles a group focus session (same Start/Stop
//     run surfaced in the detail panel) and a "move to later" button opens a
//     menu that applies Evening/Night/Tomorrow/Set-work-date to EVERY task in
//     the group at once — the per-task hover actions, lifted to the group.
//
// Generic over `renderChild` so both Home surfaces reuse it: the Focus list
// passes <TodayRow>, the dashboard panel passes <DashboardTaskRow>.
export default function GroupedTaskRow({
  row,
  expanded,
  onToggle,
  onOpenContainer,
  renderChild,
  draggable = false,
  variant,
}: {
  row: GroupedRow;
  expanded: boolean;
  onToggle: () => void;
  onOpenContainer?: (container: GroupedRow['container']) => void;
  renderChild: (task: Task) => ReactNode;
  // When true (Day Planner), the collapsed header is draggable onto the
  // calendar, where it becomes ONE combined block sized to the summed estimate.
  draggable?: boolean;
  // My Home looks: a list row, a row in the dark In progress tray, or a slider
  // tile. Left out, the row keeps the compact Day Planner look.
  variant?: 'row' | 'tray' | 'tile';
}) {
  const [moveOpen, setMoveOpen] = useState(false);
  const setGroupRunPanel = usePMStore((s) => s.setGroupRunPanel);
  const setFocusBucket = usePMStore((s) => s.setFocusBucket);
  const focusBuckets = usePMStore((s) => s.focusBuckets);
  const focusPlans = usePMStore((s) => s.focusPlans);
  const moveTask = useMoveTask();
  const recurringFocusBuckets = usePMStore((s) => s.recurringFocusBuckets);
  const updateTask = useUpdateTask(null);
  const focusTask = useFocusTask();
  const dismissInProgressTask = usePMStore((s) => s.dismissInProgressTask);
  const runningTimers = usePMStore((s) => s.timers);

  // Mirror GroupRunDetailPanel.openPanel's key so the timer here and the
  // Start/Stop in the detail panel drive the same server-side group run.
  const groupKey = `group-container:${row.container.type}:${row.container.id}`;
  const groupLabel = row.container.name;
  const listId = row.container.type === 'list' ? row.container.id : null;

  const { data: activeRun } = useActiveGroupRun();
  const startRun = useStartGroupRun();
  const stopRun = useStopGroupRun();
  const isFresh = (!!activeRun?.run && activeRun.run.group_key === groupKey && !activeRun.run.ended_at && justStarted(new Date(activeRun.run.started_at).getTime())) || undefined;
  const isRunningHere = !!activeRun?.run && activeRun.run.group_key === groupKey && !activeRun.run.ended_at;

  // All tasks in a rendered group share a focus bucket (collapseGroupedTasks
  // runs within a single section's list), so the first task's bucket is the
  // group's bucket — used to mark the active menu item and offer "back to Focus".
  const groupBucket: FocusBucket | null =
    (row.tasks[0] && effectiveFocusBucket(row.tasks[0], focusBuckets, recurringFocusBuckets)) || null;

  const openPanel = () => {
    setGroupRunPanel({
      key: groupKey,
      label: groupLabel,
      listId,
      tasks: row.tasks.map((t) => ({ id: t.id, title: t.title })),
    });
  };

  const toggleTimer = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isRunningHere && activeRun?.run) {
      stopRun.mutate({ run_id: activeRun.run.id, group_key: groupKey });
    } else {
      startRun.mutate({ group_key: groupKey, group_label: groupLabel, list_id: listId });
    }
  };

  // ----- "Move to later" menu (applies to every task in the group) -----
  // Fixed-viewport coordinates for the menu (null = closed). Portaled to <body>
  // so it can't be clipped by `.hm-card { overflow: hidden }`. Same pattern as
  // the per-task bucket menu in TodayList.
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  // Anchor rect for the work-date picker (null = closed).
  const [dateAnchor, setDateAnchor] = useState<DOMRect | null>(null);
  const bucketRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (menuPos) { setMenuPos(null); return; }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const MENU_W = 200;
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
    // Recurring tasks also record the section against their template so future
    // copies inherit it and it survives the midnight rollover.
    for (const t of row.tasks) setFocusBucket(t.id, next, t.recurring_parent_id ?? undefined);
    setMenuPos(null);
  };

  // "Remove from focus list" — drop the whole group from the Home focus list.
  // Clears any bucket (including inherited template buckets) and clears the
  // focus star on any starred task. Tasks sitting in the In progress section
  // are hidden for today; undated, unstarred removals stay hidden across days
  // (untouched in their project list), except while a timer or group session is running,
  // when they keep showing.
  const removeFromFocus = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuPos(null);
    for (const t of row.tasks) {
      setFocusBucket(t.id, null, t.recurring_parent_id ?? undefined);
      if (t.focused_at != null) focusTask.mutate({ id: t.id, focused: false });
      if (!isRunningHere && !runningTimers.some((rt) => rt.taskId === t.id)) dismissInProgressTask(t.id);
    }
  };

  // Date moves — push every task's work_date to the target local-midnight. A
  // future work_date drops a task from the focus list, so the whole group
  // slides off after the refetch.
  const snoozeTargets = useMemo(() => computeSnoozeTargets(), []);
  const dayChoices = useMemo(() => moveDays(), [moveOpen]);
  const moveWorkDate = (e: React.MouseEvent, iso: string) => {
    e.stopPropagation();
    setMenuPos(null);
    for (const t of row.tasks) {
      if (focusBuckets[t.id]) setFocusBucket(t.id, null);
      updateTask.mutate({ id: t.id, work_date: iso, focused_at: t.focused_at ?? new Date().toISOString() } as any);
    }
  };

  // "Set work date…" — open the shared DatePicker anchored to the move button,
  // then write the chosen date onto EVERY task in the group.
  const openDatePicker = (e: React.MouseEvent) => {
    e.stopPropagation();
    const rect = bucketRef.current?.getBoundingClientRect() ?? null;
    setMenuPos(null);
    setDateAnchor(rect);
  };

  const applyWorkDate = (next: string | null) => {
    for (const t of row.tasks) {
      updateTask.mutate({
        id: t.id,
        work_date: next,
        ...(next && !t.focused_at ? { focused_at: new Date().toISOString() } : {}),
      } as any);
    }
  };

  if (variant) {
    const name = row.container.name;
    const pick = (day: MoveDay, slot: MoveSlot | null) => {
      setMoveOpen(false);
      const done = row.tasks.map((t) => moveTask(t, day, slot, { inFocus: true, isInProgress: variant === 'tray' }));
      Promise.all(done.map((d) => d.saved)).then(
        () => offerHomeUndo(`Moved ${name} to ${placeName(day, slot)}`, () => done.forEach((d) => d.undo())),
        () => showToast('Some tasks could not be moved. Try again.', 'error'),
      );
    };
    // Marked only when the whole group sits in the same place.
    const places = variant === 'tray' ? [] : row.tasks.map((t) => currentPlace(t, effectiveFocusBucket(t, focusBuckets, recurringFocusBuckets), focusPlans[t.id], true));
    const shared = places.length > 0 && places.every((p) => p?.key === places[0]?.key && p?.slot === places[0]?.slot) ? places[0] : null;
    const actions: MoveAction[] = [
      { label: 'Pick a date', title: `Pick a date for all ${row.count} tasks`, onPick: (e) => { e.stopPropagation(); setDateAnchor(e.currentTarget.getBoundingClientRect()); } },
      { label: 'Remove', title: 'Remove from focus list', onPick: (e) => { removeFromFocus(e); setMoveOpen(false); } },
    ];
    const count = `${row.count} ${row.count === 1 ? 'task' : 'tasks'}`;
    const chevron = (className: string) => (
      <button type="button" className={className} aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${name}`}
        onClick={(e) => { e.stopPropagation(); onToggle(); }}><ChevronIcon className="hr-turn" /></button>
    );
    const open = (className: string) => onOpenContainer && (
      <button type="button" className={className} title={`Open ${name}`} aria-label={`Open ${row.container.type} ${name}`}
        onClick={(e) => { e.stopPropagation(); onOpenContainer(row.container); }}><OpenIcon /></button>
    );
    const move = (className: string) => (
      <button type="button" className={className} title="Move group" aria-label={`Move group ${name}`} aria-expanded={moveOpen}
        onClick={(e) => { e.stopPropagation(); setMoveOpen((v) => !v); }}><MoveIcon /></button>
    );
    const play = (className: string) => (
      <button type="button" className={className} title={isRunningHere ? 'Stop group session' : 'Start group session'}
        aria-label={`${isRunningHere ? 'Stop' : 'Start'} group session for ${name}`} onClick={toggleTimer}>{isRunningHere ? <StopIcon /> : <PlayIcon />}</button>
    );
    const days = moveOpen && <MovePicker days={dayChoices} current={shared} onPick={pick} actions={actions} label={`Move group ${name}`} />;
    const opens = openProps(openPanel, `${name} group session`);
    return (
      <>
        {variant === 'row' && (
          <div className="hs-item" data-open={moveOpen}>
            <div className="hs-row" data-live={isRunningHere} data-fresh={isFresh} {...opens}>
              {chevron('hr-check')}
              <div className="tl-main">
                <div className="hr-text hr-line"><span className="hr-title" data-group>{name}</span><span className="hr-parent t-num">{count}</span></div>
                <span className="tl-acts">{move('tl-act')}</span>
              </div>
              <div /><span className="hs-when" /><span className="hs-time" />
              {play('tl-play')}
              {open('tl-act hs-open')}
            </div>
            {days && <div className="hs-days">{days}</div>}
          </div>
        )}
        {variant === 'tray' && (
          <div className="op-item op-host" data-live={isRunningHere} data-fresh={isFresh} data-open={moveOpen}>
            <div className="op-r" {...opens}>
              {chevron('op-box op-chev')}
              <span className="hr-line op-line"><span className="hr-title" data-group>{name}</span><span className="hr-parent t-num">{count}</span></span>
              <span className="op-swap" />
              <span className="op-hov">{open('op-ic')}{move('op-ic')}</span>
              {play('op-play')}
              <span className="hr-ava-gap" />
            </div>
            {days}
          </div>
        )}
        {variant === 'tile' && (
          <div className={expanded ? 'tp-wrap' : 'tp-wrap tp-stack'}>
            <div className="tp-tile" data-live={isRunningHere} data-fresh={isFresh} data-open={moveOpen}>
              <div className="tp-row" {...opens}>
                {chevron('nw-ok tp-chev')}
                <div className="tp-main"><span className="tp-title hr-ell">{name}</span><div className="tp-by t-num">{count} grouped</div></div>
                <span className="tp-acts">{open('tp-act')}{move('tp-act')}</span>
                {play('tp-play')}
              </div>
              {days}
            </div>
          </div>
        )}
        {dateAnchor && createPortal(
          <DatePicker anchorRect={dateAnchor} value={row.tasks[0]?.work_date ?? null} mode="datetime" onChange={applyWorkDate}
            onClose={() => { setDateAnchor(null); setMoveOpen(false); }} />,
          document.body,
        )}
        {expanded && row.tasks.map((t) => renderChild(t))}
      </>
    );
  }

  return (
    <>
      <div
        className="hm-task hm-grouped"
        data-expanded={expanded || undefined}
        data-tracking={isRunningHere || undefined}
        draggable={draggable || undefined}
        onDragStart={
          draggable
            ? (e) => {
                const total = row.tasks.reduce((s, t) => s + (t.time_estimate ?? 30), 0);
                e.dataTransfer.setData(DND_GROUP_CONTAINER_ID, row.container.id);
                e.dataTransfer.setData(DND_GROUP_CONTAINER_TYPE, row.container.type);
                e.dataTransfer.setData(DND_GROUP_CONTAINER_NAME, row.container.name);
                e.dataTransfer.setData(DND_GROUP_ESTIMATE_TOTAL, String(total));
                e.dataTransfer.effectAllowed = 'copyMove';
              }
            : undefined
        }
        onClick={openPanel}
        role="button"
        tabIndex={0}
        aria-label={`Open ${row.container.name} group session`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPanel(); }
        }}
      >
        <span
          className="hm-grouped-chevron"
          data-expanded={expanded || undefined}
          role="button"
          tabIndex={0}
          aria-label={expanded ? 'Collapse' : 'Expand'}
          title={expanded ? 'Collapse' : 'Expand'}
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onToggle(); }
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </span>
        <span
          className="hm-grouped-icon"
          role={onOpenContainer ? 'button' : undefined}
          tabIndex={onOpenContainer ? 0 : undefined}
          aria-hidden={onOpenContainer ? undefined : 'true'}
          aria-label={onOpenContainer ? `Open ${row.container.name}` : undefined}
          title={onOpenContainer ? `Open ${row.container.name}` : undefined}
          onClick={(e) => {
            if (!onOpenContainer) return;
            e.stopPropagation();
            onOpenContainer(row.container);
          }}
          onKeyDown={(e) => {
            if (!onOpenContainer) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onOpenContainer(row.container); }
          }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m12 2 9 4.5-9 4.5-9-4.5L12 2Z" />
            <path d="m3 12 9 4.5 9-4.5" />
            <path d="m3 17 9 4.5 9-4.5" />
          </svg>
        </span>
        <div className="t">
          <span className="title hm-grouped-title">
            {row.container.name}
          </span>
        </div>
        <button
          type="button"
          className="hm-timer-btn"
          data-active={isRunningHere || undefined}
          aria-label={isRunningHere ? 'Stop group session' : 'Start group session'}
          title={isRunningHere ? 'Stop group session' : 'Start group session'}
          onClick={toggleTimer}
        >
          {isRunningHere ? (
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
        <div className="hm-bucket" ref={bucketRef}>
          <button
            type="button"
            className="hm-bucket-btn"
            data-open={menuPos ? true : undefined}
            aria-label="Move group to later today"
            aria-haspopup="menu"
            aria-expanded={!!menuPos}
            title="Move group to later today"
            onClick={openMenu}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
        </div>
        <span className="hm-count">· {row.count}</span>
      </div>
      {menuPos && createPortal(
        <div
          ref={menuRef}
          className="hm-bucket-menu"
          role="menu"
          style={{ left: menuPos.left, top: menuPos.top }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" role="menuitem" className="hm-bucket-menu-item" data-active={groupBucket === 'evening'} onClick={(e) => moveTo(e, 'evening')}>
            <span>Evening</span>
            <span className="dim">after 3 PM</span>
          </button>
          <button type="button" role="menuitem" className="hm-bucket-menu-item" data-active={groupBucket === 'night'} onClick={(e) => moveTo(e, 'night')}>
            <span>Night</span>
            <span className="dim">after 7 PM</span>
          </button>
          <div className="hm-bucket-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={openDatePicker}>
            <span>Set work date…</span>
            <span className="dim">all {row.count} tasks</span>
          </button>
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
          {groupBucket && (
            <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={(e) => moveTo(e, null)}>
              <span>Move to Focus list</span>
            </button>
          )}
          <div className="hm-bucket-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="hm-bucket-menu-item" onClick={removeFromFocus}>
            <span>Remove from focus list</span>
          </button>
        </div>,
        document.body,
      )}
      {dateAnchor && createPortal(
        <DatePicker
          anchorRect={dateAnchor}
          value={row.tasks[0]?.work_date ?? null}
          mode="datetime"
          onChange={applyWorkDate}
          onClose={() => setDateAnchor(null)}
        />,
        document.body,
      )}
      {expanded && (
        <div className="hm-list hm-grouped-children" style={{ paddingTop: 0 }}>
          {row.tasks.map((t) => renderChild(t))}
        </div>
      )}
    </>
  );
}
