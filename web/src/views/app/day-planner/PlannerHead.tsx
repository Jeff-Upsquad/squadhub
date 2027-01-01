import { useMemo, useState } from 'react';
import { usePMStore } from '../../../stores/pmStore';
import { useDayPlans } from '../../../hooks/useDayPlanner';
import { flag, QIcon, QSegments, useDismiss } from '../../../components/qx';
import { addMonths, buildMonthCells, cellKey, weekdayLabels } from '../calendar/calendarUtils';
import { fromKey, isoWeek, PLANNER_MODES, rangeDays, rangeTitle, stepAnchor, type PlannerMode } from './PlannerRangeCalendar';

/** Mini month for jumping to a day. */
export function MonthPicker({ date, today, onSelect }: { date: string; today: string; onSelect: (key: string) => void }) {
  const weekStartsOn = usePMStore((s) => s.calendarWeekStart) ?? 0;
  const [month, setMonth] = useState(() => { const d = fromKey(date); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const cells = useMemo(() => buildMonthCells(month, weekStartsOn), [month, weekStartsOn]);
  return (
    <div className="dpp" role="dialog" aria-label="Jump to date">
      <div>
        <b>{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(month)}</b>
        <button type="button" className="ic sm" title="Previous month" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><QIcon n="left" s={16} w={2} /></button>
        <button type="button" className="ic sm" title="Next month" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><QIcon n="right" s={16} w={2} /></button>
      </div>
      <div className="dgr">
        {weekdayLabels(weekStartsOn).map((w, i) => <small key={i}>{w[0]}</small>)}
        {cells.map((d) => {
          const key = cellKey(d);
          return (
            <button
              key={key} type="button" data-o={flag(d.getMonth() !== month.getMonth())} data-on={flag(key === date)}
              data-td={flag(key === today)} aria-current={key === today ? 'date' : undefined} onClick={() => onSelect(key)}
            >{d.getDate()}</button>
          );
        })}
      </div>
    </div>
  );
}

const UNIT: Record<PlannerMode, string> = { day: 'day', '3day': '3 days', weekdays: 'week', week: 'week', month: 'month' };

/** Desktop header above the My Day calendar: date jump, view switch, previous and next. */
export default function PlannerHead({ mode, date, today, onMode, onDate }: {
  mode: PlannerMode; date: string; today: string; onMode: (m: PlannerMode) => void; onDate: (key: string) => void;
}) {
  const weekStartsOn = usePMStore((s) => s.calendarWeekStart);
  const { data: plans = [], isLoading } = useDayPlans(date);
  const [picking, setPicking] = useState(false);
  const ref = useDismiss(picking, () => setPicking(false));

  let title: string;
  let sub: string;
  if (mode === 'day') {
    const d = fromKey(date);
    const away = Math.round((d.getTime() - fromKey(today).getTime()) / 86_400_000);
    const short = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(d);
    const rel = away === 0 ? 'Today, ' : away === 1 ? 'Tomorrow, ' : away === -1 ? 'Yesterday, ' : '';
    const blocks = plans.filter((p) => !p.all_day && !(p.start_minute === 0 && p.duration_minutes === 1440)).length;
    title = rel + short;
    sub = `${new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(d)} · Week ${isoWeek(d)} · ${isLoading ? 'Loading…' : `${blocks} ${blocks === 1 ? 'block' : 'blocks'}`}`;
  } else {
    ({ title, sub } = rangeTitle(mode, date, mode === 'month' ? [] : rangeDays(mode, date, weekStartsOn)));
  }
  const unit = UNIT[mode];

  return (
    <header className="ch">
      <div className="jw" ref={ref}>
        <button type="button" className="jt" title="Jump to date" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <span><b>{title}<QIcon n="down" s={17} w={2.2} /></b><small>{sub}</small></span>
        </button>
        {picking && <MonthPicker date={date} today={today} onSelect={(k) => { onDate(k); setPicking(false); }} />}
      </div>
      <QSegments label="Calendar view" value={mode} onChange={onMode} options={PLANNER_MODES.map((m) => ({ key: m.key, label: m.label }))} />
      <div className="nv">
        <button type="button" className="ic" title={`Previous ${unit} (←)`} aria-label={`Previous ${unit}`} onClick={() => onDate(stepAnchor(mode, date, -1))}><QIcon n="left" s={16} w={2} /></button>
        <button type="button" data-on={flag(date === today)} title="Jump to today (T)" onClick={() => onDate(today)}>Today</button>
        <button type="button" className="ic" title={`Next ${unit} (→)`} aria-label={`Next ${unit}`} onClick={() => onDate(stepAnchor(mode, date, 1))}><QIcon n="right" s={16} w={2} /></button>
      </div>
    </header>
  );
}
