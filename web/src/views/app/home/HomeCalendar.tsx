import { useMemo, useState } from 'react';
import type { Task } from '@squadhub/shared';
import { planDateKey, useDayPlans } from '../../../hooks/useDayPlanner';
import { formatTracked } from '../../../lib/formatDuration';
import DayCalendar from '../day-planner/DayCalendar';
import DayPlannerDatePopup from '../day-planner/DayPlannerDatePopup';
import { ChevronIcon, HomeAvatar } from './homeUi';

function weekNumber(d: Date) {
  const day = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  return Math.ceil(((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
}

/**
 * My Home's calendar view: the Day Planner grid under a large date header, with
 * the focus tasks that have no time yet in a rail, ready to drag onto the day.
 */
export default function HomeCalendar({ date, today, onDateChange, tasks, onOpen }: {
  date: string; today: string; onDateChange: (date: string) => void; tasks: Task[]; onOpen: (id: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const { data: plans = [] } = useDayPlans(date);
  const day = useMemo(() => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d); }, [date]);
  const timed = useMemo(() => plans.filter((p) => !p.all_day), [plans]);
  const plannedMin = timed.reduce((sum, p) => sum + (p.duration_minutes || 0), 0);
  const waiting = useMemo(() => {
    const placed = new Set(timed.map((p) => p.task_id));
    return tasks.filter((t) => !placed.has(t.id));
  }, [tasks, timed]);
  const shift = (days: number) => onDateChange(planDateKey(new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)));

  return (
    <section className="hcal" aria-label="Calendar">
      <div className="hcal-top">
        <span className="t-stat hcal-day">{day.getDate()}</span>
        <div className="hcal-name">
          <button type="button" title="Jump to date" aria-haspopup="dialog" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
            <span>{day.toLocaleDateString('en-US', { weekday: 'long' })}<ChevronIcon size={13} down /></span>
            <small className="t-num">{day.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })} · Week {weekNumber(day)}</small>
          </button>
          {picking && <DayPlannerDatePopup anchorKey={date} today={today} onSelect={onDateChange} onClose={() => setPicking(false)} />}
        </div>
        <span className="hcal-planned t-num"><b>{formatTracked(plannedMin * 60) || '0m'}</b>planned</span>
        <div className="hcal-nav" role="group" aria-label="Change day">
          <button type="button" aria-label="Previous day" onClick={() => shift(-1)}><ChevronIcon size={15} className="hcal-back" /></button>
          <button type="button" disabled={date === today} onClick={() => onDateChange(today)}>Today</button>
          <button type="button" aria-label="Next day" onClick={() => shift(1)}><ChevronIcon size={15} /></button>
        </div>
      </div>
      <div className="hcal-body">
        <aside className="hcal-rail" aria-label="Tasks without a time">
          <h3>Not on the calendar <span className="t-num">{waiting.length}</span></h3>
          {waiting.map((t) => (
            <button
              key={t.id}
              type="button"
              className="cr"
              title="Drag onto the calendar to give it a time"
              draggable
              onClick={() => onOpen(t.id)}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-task-id', t.id);
                e.dataTransfer.setData('application/x-task-estimate', String(t.time_estimate ?? 30));
                // Lets a drop into Evening / Night stick for future copies.
                e.dataTransfer.setData('application/x-task-recurring-parent', t.recurring_parent_id ?? '');
                // Must allow the grid's dropEffect='move' — see DayCalendar.
                e.dataTransfer.effectAllowed = 'copyMove';
              }}
            >
              <span className="cr-grip" aria-hidden="true" />
              <span className="cr-text"><b>{t.title}</b><small className="t-num">{[t.time_estimate ? formatTracked(t.time_estimate * 60) : '', t.list?.name].filter(Boolean).join(' · ') || 'No estimate'}</small></span>
              <HomeAvatar task={t} size={20} />
            </button>
          ))}
          {waiting.length === 0 && <p>Everything has a time.</p>}
        </aside>
        <div className="td-cal-embed hcal-grid"><DayCalendar date={date} today={today} onDateChange={onDateChange} /></div>
      </div>
    </section>
  );
}
