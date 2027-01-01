'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMyTasks, useUpdateTask } from '../../../hooks/useTasks';
import { usePMStore } from '../../../stores/pmStore';
import { useTabsStore } from '../../../stores/tabsStore';
import { buildHomeSnapshot } from '../../../lib/tabSnapshots';
import { planDateKey, useDayPlans } from '../../../hooks/useDayPlanner';
import DayCalendar from '../day-planner/DayCalendar';
import { formatWhen, shortWhen } from '../pm/taskHelpers';
import { flag, PRIORITY, QSegments } from '../../../components/qx';
import RailCard from '../../../components/qx/RailCard';
import {
  buildMonthCells,
  cellKey,
  dayToWorkDateISO,
  flattenMyTasks,
  groupTasksByDay,
  weekdayLabels,
} from './calendarUtils';
import '../../../styles/screens/rail-calendar.css';
import '../../../styles/screens/planner-grid.css';

/**
 * Calendar card, opened by hovering the rail's Cal button. The default Today tab embeds
 * the exact Day Planner day grid (all-day strip + timed blocks + now-line);
 * Days keeps the mini-month days view and To schedule the unscheduled tasks.
 */
export default function CalendarRailPreview({
  onClose,
  onHoverEnter,
  onHoverLeave,
  onOpenSection,
  onOpenPlanner,
}: {
  onClose: () => void;
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
  onOpenSection: () => void;
  onOpenPlanner: () => void;
}) {
  const { data, isLoading } = useMyTasks();
  const weekStartsOn = usePMStore((s) => s.calendarWeekStart) ?? 0;
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const [tab, setTab] = useState<'today' | 'days' | 'to-schedule'>('today');

  // Hover-close guard: a drag inside the Today grid (mousedown move/resize,
  // slot-create, or native HTML5 all-day chip drag) fires pointerleave on this
  // panel, which would arm the 260ms hover-close timer and yank the panel away
  // mid-drag. Hold the close open while any interaction is active.
  const pointerInside = useRef(false);
  const interactCount = useRef(0);
  const nativeDragging = useRef(false);

  const handlePointerEnter = useCallback(() => {
    pointerInside.current = true;
    onHoverEnter?.();
  }, [onHoverEnter]);

  const handlePointerLeave = useCallback((e?: React.PointerEvent) => {
    pointerInside.current = false;
    // A pressed mouse button means a mousedown-drag (block move/resize,
    // slot-create) is in flight — don't arm the hover-close timer.
    if (e && e.buttons !== 0) return;
    if (interactCount.current > 0 || nativeDragging.current) return;
    onHoverLeave?.();
  }, [onHoverLeave]);

  const handleInteractChange = useCallback((active: boolean) => {
    interactCount.current = Math.max(0, interactCount.current + (active ? 1 : -1));
    const any = interactCount.current > 0;
    // Starting an interaction cancels an armed close; ending re-arms it only
    // if the pointer really left (pointerenter cancels again when the panel is
    // back under the cursor).
    if (any) onHoverEnter?.();
    else if (!pointerInside.current && !nativeDragging.current) onHoverLeave?.();
  }, [onHoverEnter, onHoverLeave]);

  // Native HTML5 drags (all-day chips) don't fire pointerenter to cancel the
  // close timer, so track them explicitly: hold open on dragstart, release on
  // dragend/drop. The document-level listeners catch drags cancelled outside.
  useEffect(() => {
    const onDragStart = () => {
      nativeDragging.current = true;
      onHoverEnter?.();
    };
    const onEnd = () => {
      if (!nativeDragging.current) return;
      nativeDragging.current = false;
      if (interactCount.current === 0) {
        if (!pointerInside.current) onHoverLeave?.();
      }
    };
    document.addEventListener('dragstart', onDragStart);
    document.addEventListener('dragend', onEnd);
    document.addEventListener('drop', onEnd);
    return () => {
      document.removeEventListener('dragstart', onDragStart);
      document.removeEventListener('dragend', onEnd);
      document.removeEventListener('drop', onEnd);
    };
  }, [onHoverEnter, onHoverLeave]);

  const todayKey = useMemo(() => planDateKey(), []);
  const today = useMemo(() => new Date(), []);
  const monthAnchor = today;

  const allTasks = useMemo(() => flattenMyTasks(data), [data]);
  const byDay = useMemo(() => groupTasksByDay(allTasks), [allTasks]);
  const cells = useMemo(() => buildMonthCells(monthAnchor, weekStartsOn), [monthAnchor, weekStartsOn]);
  const labels = useMemo(() => weekdayLabels(weekStartsOn), [weekStartsOn]);

  const unscheduled = useMemo(() => allTasks.filter((t) => !t.work_date), [allTasks]);

  const weekAhead = useMemo(() => {
    const out: { key: string; date: Date; count: number }[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      const key = cellKey(d);
      out.push({ key, date: d, count: byDay.get(key)?.length ?? 0 });
    }
    return out;
  }, [today, byDay]);

  const openTask = (id: string) => {
    useTabsStore.getState().openInNewTab(buildHomeSnapshot('my-tasks'));
    setActiveTask(id);
    onClose();
  };

  // Today's block count for the tab badge (same query the grid uses).
  const updateTask = useUpdateTask(null);
  const { data: dayPlans = [] } = useDayPlans(todayKey);

  return (
    <RailCard
      title="Calendar" look="qx-rcal" className="zcal" onClose={onClose}
      onPointerEnter={handlePointerEnter} onPointerLeave={handlePointerLeave}
      actions={[tab === 'today'
        ? { icon: 'open', label: 'Open My Day', onClick: onOpenPlanner }
        : { icon: 'open', label: 'Open the calendar', onClick: onOpenSection }]}
    >
      <div className="zt">
        <QSegments
          value={tab} onChange={setTab} label="Calendar"
          options={[
            { key: 'today', label: 'Today', count: dayPlans.length },
            { key: 'days', label: 'Days' },
            { key: 'to-schedule', label: 'To schedule', count: unscheduled.length },
          ]}
        />
      </div>
      {tab === 'today' && (
        <div className="zday sh-view">
          <DayCalendar hideHead date={todayKey} today={todayKey} onDateChange={() => {}} onInteractChange={handleInteractChange} />
        </div>
      )}
      {tab === 'days' && (
        <div className="zb sc" data-l="1">
          <div className="mm">
            <div>
              {labels.map((w, i) => <small key={i}>{w[0]}</small>)}
              {cells.map((day) => {
                const key = cellKey(day);
                const count = byDay.get(key)?.length ?? 0;
                return (
                  <button
                    key={key} type="button" data-o={flag(day.getMonth() !== today.getMonth())} data-t={flag(key === todayKey)}
                    title={`${count} ${count === 1 ? 'task' : 'tasks'}`} onClick={onOpenSection}
                  >
                    <span>{day.getDate()}</span>
                    <span>{Array.from({ length: Math.min(3, count) }, (_, d) => <u key={d} />)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <section className="wk7">
            <h3>Next 7 days</h3>
            {weekAhead.map(({ key, date, count }) => (
              <div key={key} className="dy">
                <span>{date.toLocaleDateString(undefined, { weekday: 'short' })}<b>{date.getDate()}</b></span>
                <div>
                  {(byDay.get(key) ?? []).slice(0, 2).map(({ task }) => (
                    <button key={task.id} type="button" title={task.title} onClick={() => openTask(task.id)}>
                      <u style={{ background: PRIORITY[task.priority || 'none']?.color }} /><span className="el">{task.title}</span>
                    </button>
                  ))}
                  {count > 2 && <small>{count - 2} more</small>}
                  {count === 0 && <small>Nothing planned</small>}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}
      {tab === 'to-schedule' && (
        <div className="zb sc" data-l="1">
          {unscheduled.map((t) => {
            const pri = PRIORITY[t.priority || 'none'];
            return (
              <div key={t.id} className="us" role="button" tabIndex={0} onClick={() => openTask(t.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openTask(t.id); }}>
                {pri && <u style={{ background: pri.color }} title={pri.label} />}
                <div><b className="el">{t.title}</b>{t.list?.name && <small className="el">{t.list.name}</small>}</div>
                {t.due_date && <em data-l={flag(formatWhen(t.due_date).state === 'overdue')}>Due {shortWhen(formatWhen(t.due_date).text)}</em>}
                <button type="button" className="pi" onClick={(e) => { e.stopPropagation(); updateTask.mutate({ id: t.id, work_date: dayToWorkDateISO(today) }); }}>
                  Add to today
                </button>
              </div>
            );
          })}
          {unscheduled.length === 0 && (
            <div className="zn">{isLoading ? 'Loading…' : <><b>Everything is scheduled</b>New tasks with no date show up here.</>}</div>
          )}
        </div>
      )}
    </RailCard>
  );
}
