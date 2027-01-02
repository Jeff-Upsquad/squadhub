'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TaskTimeEntry, TimerSession } from '@squadhub/shared';
import { QIcon, QMenu, QSegments, flag } from '../qx';
import {
  KINDS, clipActivity, clockShort, combineTaskSegments, dateLabel, dayKey, dayScale, dayStart, dayTitle, duration,
  groupDayPlanActivities, HOUR_PX, isAttendance, kindOf, layoutActivities, shiftDay, timeRange, weekStart, weekTitle,
  type Activity, type ActivityKind,
} from './activityModel';
import TimeDetails from './TimeDetails';
import { useTimeEditing } from './useTimeEditing';
import '../../styles/screens/time.css';
import './time-activity.css';

type View = 'day' | 'week';
type CalendarState = { date: string; view: View; openDay: (date: string) => void; now: number; from: number; to: number; days: string[] };
const CalendarContext = createContext<CalendarState | null>(null);

const MIN_CARD = 26;
/** Short cards are at least this tall, so they take this much room when laid out side by side. */
const MIN_CARD_MS = (MIN_CARD + 4) / HOUR_PX * 3600000;

type ShellProps = {
  renderData: (from: number, to: number, now: number, days: string[]) => ReactNode;
  demo?: boolean;
  /** Missing when the overview is a page of its own rather than a panel. */
  onClose?: () => void;
  closing?: boolean;
  onOpenInTab?: () => void;
};

/** Time overview: attendance, plan and tracked time on one calendar, as a side panel or a page. */
function TimeActivityCalendar({ closing, onClose, onOpenInTab, renderData, demo = false }: ShellProps) {
  const [date, setDate] = useState(() => dayKey());
  const [view, setView] = useState<View>('day');
  const [now, setNow] = useState(Date.now());
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const first = view === 'day' ? date : weekStart(date);
  const days = Array.from({ length: view === 'day' ? 1 : 7 }, (_, i) => shiftDay(first, i));
  const from = dayStart(first), to = dayStart(shiftDay(first, days.length));
  const step = view === 'day' ? 1 : 7;
  const openDay = useCallback((key: string) => { setDate(key); setView('day'); }, []);

  const panel = (
    <section className="to-tp" data-x={flag(wide)} aria-label="Time overview">
      <header className="to-th">
        <QMenu
          className="to-mw" menuClassName="mn to-pkr" left
          trigger={p => <button type="button" className="to-dtt" title="Pick a date" {...p}><span>{view === 'day' ? dayTitle(date, now) : weekTitle(first, days[6])}</span><QIcon n="down" s={17} w={2.2} /></button>}
        >
          {close => <DatePicker date={date} today={dayKey(now)} onPick={key => { setDate(key); close(); }} />}
        </QMenu>
        <span className="to-lv0" title={demo ? undefined : 'Updates by itself'}><u />{demo ? 'Sample data' : 'Live'}</span>
        <div className="to-nv">
          <button type="button" className="ic" title={`Previous ${view}`} aria-label={`Previous ${view}`} onClick={() => setDate(shiftDay(date, -step))}><QIcon n="left" s={16} w={2} /></button>
          <button type="button" onClick={() => setDate(dayKey(now))}>Today</button>
          <button type="button" className="ic" title={`Next ${view}`} aria-label={`Next ${view}`} onClick={() => setDate(shiftDay(date, step))}><QIcon n="right" s={16} w={2} /></button>
        </div>
        <QSegments label="Calendar view" value={view} options={[{ key: 'day', label: 'Day' }, { key: 'week', label: 'Week' }]} onChange={setView} />
        {onOpenInTab && <button type="button" className="ic to-wide" title="Open in a new tab" aria-label="Open in a new tab" onClick={onOpenInTab}><QIcon n="external" s={18} w={1.7} /></button>}
        {onClose && <button type="button" className="ic to-wide" title={wide ? 'Make narrower' : 'Make wider'} aria-label={wide ? 'Make narrower' : 'Make wider'} onClick={() => setWide(v => !v)}><QIcon n="expand" s={17} /></button>}
        {onClose && <button type="button" className="ic" data-close title="Close" aria-label="Close time overview" onClick={onClose}><QIcon n="close" s={17} w={2} /></button>}
      </header>
      <CalendarContext.Provider value={{ date, view, openDay, now, from, to, days }}>
        {renderData(from, to, now, days)}
      </CalendarContext.Provider>
    </section>
  );
  return onClose
    ? <PanelDialog closing={closing} onClose={onClose}>{panel}</PanelDialog>
    : <div className="qx qx-pane qx-tm"><div className="to-rt">{panel}</div></div>;
}

function PanelDialog({ closing, onClose, children }: { closing?: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLElement>('[data-close]')?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  return createPortal(
    <dialog
      ref={dialog} className="qx qx-tm to-dlg" data-closing={flag(closing)} aria-label="Time overview"
      onKeyDown={e => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
        // Cancel the keydown itself so the desktop webview keeps the window open.
        e.preventDefault();
        if (!closing && !e.repeat) onClose();
      }}
      onCancel={e => { e.preventDefault(); if (!closing) onClose(); }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      {children}
    </dialog>, document.body);
}

const hourLabel = (hour: number) => `${(hour + 11) % 12 + 1} ${hour % 24 < 12 ? 'AM' : 'PM'}`;

function tileHint(kind: ActivityKind, shown: boolean, commitment: number) {
  const more: Partial<Record<ActivityKind, string>> = {
    overtime: commitment ? `Work beyond your daily ${duration(commitment)}` : 'Work beyond your daily hours',
    task: 'Task time can overlap with work and time blocks',
    block: 'Time spent inside time blocks',
    day_plan: 'From your day planner',
  };
  return `${shown ? 'Hide' : 'Show'} ${kindOf(kind).label.toLowerCase()}${more[kind] ? `. ${more[kind]}` : ''}`;
}

const NO_SESSIONS: TimerSession[] = [], NO_ENTRIES: TaskTimeEntry[] = [];

function CalendarData({ events, commitment, loading = false, error = false, onRetry, onOpenTask, sessions = NO_SESSIONS, entries = NO_ENTRIES, canEdit = false, editWindowHours = 0 }: {
  events: Activity[]; commitment: number; loading?: boolean; error?: boolean; onRetry?: () => void; onOpenTask?: (id: string) => void;
  sessions?: TimerSession[]; entries?: TaskTimeEntry[]; canEdit?: boolean; editWindowHours?: number;
}) {
  const { view, openDay, now, from, to, days } = useContext(CalendarContext)!;
  const [hidden, setHidden] = useState<ActivityKind[]>([]);
  const [unfolded, setUnfolded] = useState<number[]>([]);
  const [selected, setSelected] = useState<{ id: string; error: string | null } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const closeDetails = useCallback(() => setSelected(null), []);
  const isDay = view === 'day', today = dayKey(now), hasToday = days.includes(today);

  const visible = useMemo(
    () => combineTaskSegments(events.map(e => clipActivity(e, from, to)).filter((e): e is Activity => !!e)),
    [events, from, to],
  );
  const isShown = (kind: ActivityKind) => !hidden.includes(kind);
  // A week has one lane per day, so past plans give way to what was really tracked.
  const showsPlan = (e: Activity) => isDay || e.end > now || (!isShown('task') && !isShown('block'));
  const shown = visible.filter(e => isShown(e.kind) && (e.kind !== 'day_plan' || showsPlan(e)));

  const total = (kind: ActivityKind) => visible.reduce((sum, e) => (e.kind === kind ? sum + e.seconds : sum), 0);
  const isWork = (e: Activity) => e.kind === 'work' || e.kind === 'overtime';
  const work = total('work') + total('overtime');
  const goal = commitment * (isDay ? 1 : new Set(visible.filter(isWork).map(e => dayKey(e.start))).size);
  const percent = goal ? Math.round(work / goal * 100) : 0;
  const toggle = (kind: ActivityKind) => {
    setHidden(list => (list.includes(kind) ? list.filter(k => k !== kind) : [...list, kind]));
    setSelected(null);
  };

  const dayLanes = days.map(key => {
    const start = dayStart(key);
    const items = groupDayPlanActivities(
      shown.map(e => clipActivity(e, start, start + 86400000)).filter((e): e is Activity => !!e), MIN_CARD_MS,
    );
    const other = items.filter(e => !isAttendance(e.kind));
    const lanes = isDay ? [other.filter(e => e.kind === 'day_plan'), other.filter(e => e.kind !== 'day_plan')] : [other];
    return {
      key, start, items, attendance: items.filter(e => isAttendance(e.kind)),
      lanes: lanes.map(lane => layoutActivities(lane, MIN_CARD_MS)),
      worked: visible.filter(e => isWork(e) && dayKey(e.start) === key).reduce((sum, e) => sum + e.seconds, 0),
    };
  });

  const open = new Set(unfolded);
  for (const { start, items } of dayLanes) {
    for (const e of items) {
      const end = isAttendance(e.kind) ? e.end : Math.max(e.end, e.start + MIN_CARD_MS);
      for (let h = Math.floor((e.start - start) / 3600000); h < Math.min(24, (end - start) / 3600000); h++) open.add(h);
    }
  }
  const nowMinute = (now - dayStart(today)) / 60000;
  if (hasToday) open.add(Math.floor(nowMinute / 60));
  if (!shown.length) for (let h = 9; h < 18; h++) open.add(h);
  const openKey = [...open].sort((a, b) => a - b).join();
  const scale = useMemo(() => dayScale(new Set(openKey ? openKey.split(',').map(Number) : [])), [openKey]);

  const editing = useTimeEditing({
    events: visible, sessions, entries, canEdit, editWindowHours, scale,
    onError: (id, message) => setSelected({ id, error: message }),
  });

  useEffect(() => { setSelected(null); setUnfolded([]); }, [from, to]);
  const nowTop = scale.y(nowMinute);
  const ready = !loading && !error;
  useEffect(() => {
    const el = scroller.current;
    if (!el || !ready) return;
    el.scrollTop = hasToday ? Math.max(0, nowTop - el.clientHeight * 0.6) : 0;
    // Only when another day or view opens; the clock must not scroll the calendar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, ready]);

  const selectedEvent = selected && (visible.find(e => e.id === selected.id) ?? dayLanes.flatMap(d => d.items).find(e => e.id === selected.id));
  const select = (event: Activity) => {
    if (editing.endedDrag()) return;
    setSelected(cur => (cur?.id === event.id ? null : { id: event.id, error: null }));
  };
  const press = (event: Activity) => {
    if (editing.endedDrag()) return;
    if (event.taskId && !event.plannerTasks && onOpenTask) onOpenTask(event.taskId);
    else select(event);
  };

  /** Where an event sits; while it is dragged, where it would land. */
  const place = (event: Activity, day: number, min: number) => {
    const drag = editing.drag?.id === event.id ? editing.drag : null;
    const start = drag?.start ?? event.start, end = drag?.end ?? event.end;
    const top = scale.y((start - day) / 60000);
    return { start, end, top: top + 2, height: Math.max(min, scale.y((end - day) / 60000) - top - 4), dragging: !!drag?.moved };
  };
  const handles = (event: Activity, can: ReturnType<typeof editing.controls>) => (['onStart', 'onEnd'] as const).map(edge => can[edge] && (
    <span
      key={edge} className={edge === 'onStart' ? 'to-gr to-u' : 'to-gr to-d'} aria-hidden="true"
      title={edge === 'onStart' ? `Change when ${event.title} starts` : `Change when ${event.title} ends`}
      onPointerDown={can[edge]} onClick={e => e.stopPropagation()}
    />
  ));

  const attendance = (event: Activity, day: number) => {
    const at = place(event, day, isDay ? 5 : 4);
    const label = kindOf(event.kind).label, time = duration((at.end - at.start) / 1000);
    const style = { top: at.top, height: at.height, '--k': kindOf(event.kind).color } as CSSProperties;
    const hint = `${label}, ${timeRange(at.start, at.end, event.live)}, ${duration(event.seconds)}`;
    if (!isDay) return <button key={event.id} type="button" className="to-wk1" style={style} title={hint} aria-label={hint} onClick={() => select(event)} />;
    const short = at.height < 36;
    return (
      <button
        key={event.id} type="button" className="to-wbk" style={style} title={hint} aria-label={hint} onClick={() => select(event)}
        data-z={flag(short)} data-l={flag(event.live)} data-s={flag(event.id === selected?.id)}
      >
        <i />
        {at.height >= 11 && <span><b>{label}</b><small>{time}{at.height >= 54 && ` · ${clockShort(at.start)}`}</small></span>}
        {handles(event, editing.controls(event, day))}
      </button>
    );
  };

  const card = ({ event, column, columns }: ReturnType<typeof layoutActivities>[number], day: number) => {
    const at = place(event, day, MIN_CARD), plan = event.kind === 'day_plan', short = at.height < 48, pad = isDay ? 12 : 0;
    const can = editing.controls(event, day);
    const time = event.plannerTasks && isDay ? 'View' : duration(event.seconds);
    const hint = `${event.title}, ${timeRange(at.start, at.end, event.live)}, ${duration(event.seconds)}${event.isManual ? ', added by hand' : ''}`;
    const opensTask = !!event.taskId && !event.plannerTasks && !!onOpenTask;
    return (
      <div
        key={event.id} className={plan ? 'to-e1 to-pl' : 'to-e1 to-tr'} title={hint}
        data-z={flag(short)} data-l={flag(event.live)} data-s={flag(event.id === selected?.id)} data-c={flag(!isDay && columns > 1)}
        data-mv={flag(can.onMove)} data-dg={flag(at.dragging)}
        style={{
          top: at.top, height: at.height, '--k': kindOf(event.kind).color,
          left: `calc(${column / columns * 100}% + ${pad}px)`, width: `calc(${100 / columns}% - ${pad + 4}px)`,
        } as CSSProperties}
        onPointerDown={can.onMove}
      >
        <h4>
          {!(plan && isDay) && <u />}
          <span className={isDay ? 'el' : undefined}>{event.title}</span>
          {isDay && event.isManual && <em>manual</em>}
          {isDay && <b>{time}</b>}
        </h4>
        <p>{isDay ? `${timeRange(at.start, at.end, event.live)}${event.project ? ` · ${event.project}` : ''}` : time}</p>
        {isDay && at.height > 110 && !!event.children?.length && (
          <div className="to-kd">{event.children.map(c => <span key={c.task_id}><span className="el">{c.title}</span><i>{duration(c.seconds)}</i></span>)}</div>
        )}
        <button type="button" className="to-ov" aria-label={opensTask ? `Open ${hint}` : hint} onClick={() => press(event)} />
        {handles(event, can)}
        {opensTask && <button type="button" className="to-mo" title="Details" aria-label={`Details of ${event.title}`} onPointerDown={e => e.stopPropagation()} onClick={() => select(event)}><QIcon n="dotsH" s={15} /></button>}
      </div>
    );
  };

  return <>
    <div className="to-ks">
      <button type="button" className="to-kt to-h" aria-pressed={isShown('work')} title={tileHint('work', isShown('work'), commitment)} style={{ '--k': kindOf('work').color } as CSSProperties} onClick={() => toggle('work')}>
        <span>{isDay ? 'Work' : 'Work this week'}{goal > 0 && <em>{percent}%</em>}</span>
        <div><b>{duration(work)}</b><small>{goal ? `of ${duration(goal)}` : !commitment && 'No daily hours set'}</small></div>
        <i><i style={{ width: `${Math.min(100, percent)}%` }} /></i>
      </button>
      {KINDS.filter(k => k.kind !== 'work').map(k => (
        <button key={k.kind} type="button" className="to-kt" aria-pressed={isShown(k.kind)} title={tileHint(k.kind, isShown(k.kind), commitment)} style={{ '--k': k.color } as CSSProperties} onClick={() => toggle(k.kind)}>
          <span><u />{k.label}</span><b>{duration(total(k.kind))}</b>
        </button>
      ))}
    </div>
    <div className="to-tg sc" ref={scroller} data-w={flag(!isDay)} tabIndex={0} aria-label="Time calendar">
      {!ready ? (
        <div className="to-nn" role={error ? 'alert' : 'status'}>
          <b>{error ? 'Your time could not be loaded' : 'Loading your time…'}</b>
          {error && onRetry && <button type="button" className="pi" onClick={onRetry}>Try again</button>}
        </div>
      ) : <>
        {isDay ? (
          <div className="to-lh"><span className="to-tz" title="Times are in IST, GMT+5:30">IST</span><span className="to-a">Work and break</span><span className="to-p">Planned</span><span>Tracked</span></div>
        ) : (
          <div className="to-lh to-w">
            <span className="to-tz" title="Times are in IST, GMT+5:30">IST</span>
            {dayLanes.map(d => (
              <button key={d.key} type="button" title="Open this day" data-t={flag(d.key === today)} onClick={() => openDay(d.key)}>
                <span>{dateLabel(d.start, { weekday: 'short' })}<b>{Number(d.key.slice(8))}</b></span><small>{d.worked ? duration(d.worked) : '–'}</small>
              </button>
            ))}
          </div>
        )}
        <div className="to-gb" style={{ height: scale.height }}>
          {scale.hours.map(h => <span key={h.hour} className="to-hr1" style={{ top: h.top }} />)}
          {scale.hours.map(h => !(hasToday && Math.abs(h.top - nowTop) < 15) && <span key={h.hour} className="to-hr2" style={{ top: h.top }}>{hourLabel(h.hour)}</span>)}
          <div className="to-dc">
            {dayLanes.map(d => isDay ? (
              <div className="to-dy1" key={d.key}>
                <div className="to-ln1 to-a">{d.attendance.map(e => attendance(e, d.start))}</div>
                <div className="to-ln1 to-p">{d.lanes[0].map(e => card(e, d.start))}</div>
                <div className="to-ln1 to-t">{d.lanes[1].map(e => card(e, d.start))}</div>
              </div>
            ) : (
              <div className="to-dy1 to-w" key={d.key}>
                {d.attendance.map(e => attendance(e, d.start))}
                <div className="to-ln1">{d.lanes[0].map(e => card(e, d.start))}</div>
              </div>
            ))}
          </div>
          {scale.folds.map(f => (
            <button key={f.from} type="button" className="to-fo" style={{ top: f.top + 6 }} title="Show these hours" onClick={() => setUnfolded(list => [...list, ...Array.from({ length: f.to - f.from }, (_, i) => f.from + i)])}>
              {hourLabel(f.from)} to {f.to === 24 ? 'midnight' : hourLabel(f.to)}, nothing here<QIcon n="down" s={13} w={2.2} />
            </button>
          ))}
          {hasToday && <><span className="to-nt" style={{ top: nowTop }}>{clockShort(now)}</span><span className="to-nw" style={{ top: nowTop }} /></>}
          {!shown.length && <div className="to-nn"><b>{visible.length ? 'Everything is hidden' : 'No time tracked'}</b>{visible.length ? 'Turn a type back on above.' : 'Start a timer and it shows up here.'}</div>}
        </div>
      </>}
    </div>
    {selected && selectedEvent && (
      <TimeDetails
        event={selectedEvent} commitment={commitment} error={selected.error}
        movable={editing.canMove(selectedEvent)} session={editing.trimmableSession(selectedEvent)}
        onOpenTask={onOpenTask} onClose={closeDetails}
        onSaved={() => { closeDetails(); void editing.refresh(); }}
      />
    )}
  </>;
}

function DatePicker({ date, today, onPick }: { date: string; today: string; onPick: (date: string) => void }) {
  const [month, setMonth] = useState(date.slice(0, 7));
  const first = `${month}-01`, start = weekStart(first);
  const changeMonth = (amount: number) => { const d = new Date(`${month}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + amount); setMonth(d.toISOString().slice(0, 7)); };
  return <>
    <div>
      <b>{dateLabel(dayStart(first), { month: 'long', year: 'numeric' })}</b>
      <button type="button" className="ic sm" title="Previous month" aria-label="Previous month" onClick={() => changeMonth(-1)}><QIcon n="left" s={15} w={2} /></button>
      <button type="button" className="ic sm" title="Next month" aria-label="Next month" onClick={() => changeMonth(1)}><QIcon n="right" s={15} w={2} /></button>
    </div>
    <div>
      {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <small key={i}>{d}</small>)}
      {Array.from({ length: 42 }, (_, i) => {
        const key = shiftDay(start, i);
        return (
          <button
            key={key} type="button" aria-label={dateLabel(dayStart(key), { dateStyle: 'full' })} aria-pressed={key === date}
            data-o={flag(!key.startsWith(month))} data-t={flag(key === today)} data-s={flag(key === date)} onClick={() => onPick(key)}
          >{Number(key.slice(-2))}</button>
        );
      })}
    </div>
  </>;
}

TimeActivityCalendar.Data = CalendarData;
export default TimeActivityCalendar;
