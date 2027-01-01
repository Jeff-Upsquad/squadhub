import TaskLocation from '../../../components/pm/TaskLocation';
import { useMemo, useState } from 'react';
import type { Task } from '@squadhub/shared';
import { usePMStore } from '../../../stores/pmStore';
import { useFocusTask, planDateKey } from '../../../hooks/useDayPlanner';
import { flag, PRIORITY, QIcon } from '../../../components/qx';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/calendar.css';
import { DND_TASK_ID, DND_TASK_ESTIMATE, DND_TASK_RECURRING_PARENT, setSlimDragImage } from './calendarUtils';

type Filter = 'unscheduled' | 'all';

function fmtShort(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(iso));
}

/**
 * Left rail of the Calendar — the same focus/today/overdue tasks Home surfaces,
 * each draggable onto the calendar. Dropping a row on a day sets its work_date;
 * the "Unscheduled" filter then drops it from this list (it now lives on the
 * grid). The drag payload matches the Day Planner's, so rows also drop straight
 * onto the embedded day grid's hour slots.
 */
export default function CalendarTaskPalette({
  tasks,
  isLoading,
  scheduledIds,
}: {
  tasks: Task[];
  isLoading: boolean;
  /** Tasks already placed on the calendar (work_date or a timed day-plan). */
  scheduledIds: Set<string>;
}) {
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const focusTask = useFocusTask();
  // Default to the "to schedule" list so a task drops out the moment it's
  // dragged onto the calendar; switch to All to see (and re-drag) everything.
  const [filter, setFilter] = useState<Filter>('unscheduled');

  const todayStr = useMemo(() => planDateKey(), []);

  const visible = useMemo(() => {
    const list = filter === 'unscheduled' ? tasks.filter((t) => !scheduledIds.has(t.id)) : tasks;
    // Unscheduled / overdue first, then scheduled, by date.
    return [...list].sort((a, b) => {
      const aw = scheduledIds.has(a.id) ? 1 : 0;
      const bw = scheduledIds.has(b.id) ? 1 : 0;
      if (aw !== bw) return aw - bw;
      const ad = a.work_date || a.due_date || '';
      const bd = b.work_date || b.due_date || '';
      return ad.localeCompare(bd);
    });
  }, [tasks, filter, scheduledIds]);

  return (
    <div className="qx qx-rail qx-cal side-list">
      <nav className="zs" aria-label="Tasks to place">
        <div className="zsh"><h2>Tasks{visible.length > 0 && <i>{visible.length}</i>}</h2></div>
        <div className="sg w" role="tablist" aria-label="Which tasks">
          <button type="button" role="tab" aria-selected={filter === 'unscheduled'} data-on={flag(filter === 'unscheduled')} onClick={() => setFilter('unscheduled')}>To schedule</button>
          <button type="button" role="tab" aria-selected={filter === 'all'} data-on={flag(filter === 'all')} onClick={() => setFilter('all')}>All</button>
        </div>
        <div className="zsb">
          {visible.length === 0 && (
            <div className="zn" style={{ padding: '40px 10px' }}>
              {isLoading ? 'Loading…' : filter === 'unscheduled'
                ? <><b>Everything is scheduled</b>Switch to All to see every task.</>
                : <><b>Nothing here yet</b>Star a task or give it a date and it shows up here.</>}
            </div>
          )}
          {visible.map((t) => {
            const color = PRIORITY[t.priority || 'none']?.color;
            const focused = !!t.focused_at;
            const late = !!t.due_date && planDateKey(new Date(t.due_date)) < todayStr;
            const star = focused ? 'Remove from Focus' : 'Mark as Focus';
            return (
              <div
                key={t.id} className="pc" role="button" tabIndex={0} draggable
                title="Click to open, drag onto a day"
                onClick={() => setActiveTask(t.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setActiveTask(t.id); }}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DND_TASK_ID, t.id);
                  e.dataTransfer.setData(DND_TASK_ESTIMATE, String(t.time_estimate ?? 30));
                  e.dataTransfer.setData(DND_TASK_RECURRING_PARENT, t.recurring_parent_id ?? '');
                  e.dataTransfer.effectAllowed = 'copyMove';
                  setSlimDragImage(e, t.title);
                }}
              >
                <b>{t.title}</b>
                <TaskLocation task={t} />
                {(color || t.due_date || t.work_date) && (
                  <p>
                    {color && <u style={{ background: color }} title={PRIORITY[t.priority || 'none']?.label} />}
                    {t.due_date ? <span data-l={flag(late)}>Due {fmtShort(t.due_date)}</span> : !t.work_date && <span>{PRIORITY[t.priority || 'none']?.label}</span>}
                    {t.work_date && <i>Work {fmtShort(t.work_date)}</i>}
                  </p>
                )}
                <button
                  type="button" className="ic xs" title={star} aria-label={star} aria-pressed={focused}
                  onClick={(e) => { e.stopPropagation(); focusTask.mutate({ id: t.id, focused: !focused }); }}
                >
                  <QIcon n="star" s={14} />
                </button>
              </div>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
