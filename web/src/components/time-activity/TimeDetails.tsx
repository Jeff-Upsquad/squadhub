import { useEffect, useState } from 'react';
import type { TimerSession } from '@squadhub/shared';
import api from '../../services/api';
import { QIcon, flag } from '../qx';
import { clock, dayKey, dayStart, duration, isAttendance, kindOf, shiftDay, timeRange, type Activity } from './activityModel';
import { boundsOf } from './useTimeEditing';

function sourceLabel(event: Activity, commitment: number) {
  if (event.plannerTasks || event.kind === 'day_plan') return event.source ?? 'Day planner';
  if (event.live) return event.kind === 'task' || event.kind === 'block' ? 'Timer running' : 'Tracking now';
  if (event.isManual) return 'Added by hand';
  if (event.kind === 'overtime') return commitment ? `Beyond your daily ${duration(commitment)}` : 'Overtime';
  return event.kind === 'block' ? 'Time block' : event.kind === 'task' ? 'Task timer' : 'Attendance';
}

/** The card in the corner with everything about one piece of time. */
export default function TimeDetails({ event, commitment, error, movable, session, onOpenTask, onClose, onSaved }: {
  event: Activity; commitment: number; error: string | null; movable: boolean;
  /** The attendance timer, when it can still be trimmed. */
  session: TimerSession | null;
  onOpenTask?: (id: string) => void; onClose: () => void; onSaved: () => void;
}) {
  useEffect(() => {
    // Escape closes this card first, not the panel behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const rows = event.children?.length
    ? event.children.map(c => ({ key: c.task_id, name: c.title, time: duration(c.seconds), done: c.completed }))
    : (event.segments ?? []).map(s => ({
      key: `${s.id}:${s.start}`, name: `${timeRange(s.start, s.end, s.live)}${s.note ? `, ${s.note}` : ''}`, time: duration(s.seconds), done: false,
    }));
  const taskId = event.plannerTasks ? undefined : event.taskId;

  return (
    <aside className="to-dcd" aria-label="Details" aria-live="polite" style={{ '--k': kindOf(event.kind).color } as React.CSSProperties}>
      <header>
        <u />{sourceLabel(event, commitment)}
        <button type="button" className="ic sm" title="Close details" aria-label="Close details" onClick={onClose}><QIcon n="close" s={15} w={2.1} /></button>
      </header>
      <h3>{isAttendance(event.kind) ? kindOf(event.kind).label : event.title}</h3>
      {event.project && <p className="to-sb">{event.project}</p>}
      <div className="to-q"><b>{duration(event.seconds)}</b>{timeRange(event.start, event.end, event.live)}</div>
      {error && <p className="to-edh" data-b="true" role="alert">{error}</p>}
      {event.note && <p className="to-edh">{event.note}</p>}
      {rows.length > 0 && (
        <div className="to-li">
          {rows.map(r => <div key={r.key}>{r.done && <QIcon n="check" s={15} w={2.6} />}<b className="el">{r.name}</b><span>{r.time}</span></div>)}
        </div>
      )}
      {event.plannerTasks && (
        <div className="to-li">
          {event.plannerTasks.map(p => (
            <button key={p.id} type="button" disabled={!p.taskId || !onOpenTask} onClick={() => p.taskId && onOpenTask?.(p.taskId)}>
              <b className="el">{p.title}</b><span>{p.note === 'All day task' ? 'All day' : clock(p.start)}</span>
            </button>
          ))}
        </div>
      )}
      {movable && <p className="to-edh">Drag it on the calendar to change when it happened.</p>}
      {session
        ? <AttendanceEdit key={`${session.id}:${session.start_time}:${session.end_time}`} session={session} onSaved={onSaved} />
        : taskId && onOpenTask && <footer><button type="button" className="pi k" onClick={() => onOpenTask(taskId)}>Open task</button></footer>}
    </aside>
  );
}

const IST_MS = 330 * 60000;
const timeInput = (stamp: number) => new Date(stamp + IST_MS).toISOString().slice(11, 16);

/** Shorten a finished work, break or no-work timer. It can go back to its first length, never past it. */
function AttendanceEdit({ session, onSaved }: { session: TimerSession; onSaved: () => void }) {
  const start = Date.parse(session.start_time), end = Date.parse(session.end_time!), bounds = boundsOf(session);
  const [from, setFrom] = useState(timeInput(start));
  const [to, setTo] = useState(timeInput(end));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // The field holds only a time, so find the day it belongs to: a timer can run past midnight.
  const resolve = (value: string, original: number) => {
    if (value === timeInput(original)) return original;
    if (!/^\d\d:\d\d$/.test(value)) return NaN;
    const [h, m] = value.split(':').map(Number);
    const on = (key: string) => dayStart(key) + (h * 60 + m) * 60000;
    const first = dayKey(bounds.start);
    const inside = [first, shiftDay(first, 1)].map(on).find(at => at > bounds.start - 60000 && at <= bounds.end);
    // The first recorded minute counts as the exact first second.
    return Math.max(inside ?? on(dayKey(original)), inside === undefined ? -Infinity : bounds.start);
  };
  const nextStart = resolve(from, start), nextEnd = resolve(to, end);
  const seconds = Math.round((nextEnd - nextStart) / 1000);
  const same = nextStart === start && nextEnd === end;
  const problem = !Number.isFinite(seconds) ? 'Pick a start and an end'
    : nextStart < bounds.start || nextEnd > bounds.end || (!same && seconds > bounds.seconds) ? 'Time can only be reduced, not added'
    : seconds < 60 ? 'Keep at least 1 minute' : null;
  const blocked = !!problem || same || saving;

  const save = async () => {
    if (blocked) return;
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/timer/sessions/${session.id}`, { start_time: new Date(nextStart).toISOString(), end_time: new Date(nextEnd).toISOString() });
      onSaved();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not save that change');
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="to-edt">
        <label>Start<input type="time" value={from} onChange={e => { setFrom(e.target.value); setError(null); }} /></label>
        <label>End<input type="time" value={to} onChange={e => { setTo(e.target.value); setError(null); }} /></label>
      </div>
      <p className="to-edh" data-b={flag(error || problem)}>{error ?? problem ?? (same ? 'You can only make it shorter' : `${duration(seconds)} will be left`)}</p>
      <footer><button type="submit" className="pi k" aria-disabled={blocked}>{saving ? 'Saving…' : 'Save'}</button></footer>
    </form>
  );
}
