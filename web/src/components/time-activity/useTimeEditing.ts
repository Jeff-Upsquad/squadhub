import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TaskTimeEntry, TimerSession } from '@squadhub/shared';
import api from '../../services/api';
import { dayKey, dayStart, isAttendance, type Activity, type DayScale } from './activityModel';

// Changing tracked time by dragging. Two rules:
//  • attendance (work, break…) can only be trimmed, never past its first length;
//  • task and time-block entries can be moved, and a single entry resized.

const MINUTE = 60000, DAY = 86400000;
type Edge = 'start' | 'end';
type Entry = { taskId: string; entryId: string; start: number; end: number; seconds: number };
type Drag = { id: string; mode: 'move' | Edge; start: number; end: number; moved: boolean };

const errorText = (err: any) => err?.response?.data?.error || 'Could not save that change';

/** The attendance timer behind an event; work can be split into work and overtime. */
export function sessionIdOf(event: Activity): string | null {
  if (!isAttendance(event.kind)) return null;
  const id = event.id.slice(0, Math.max(0, event.id.indexOf(':')));
  return id.length >= 32 && id.includes('-') ? id : null;
}

/** The session as first recorded. Trimmed time can be put back up to this, never further. */
export function boundsOf(session: TimerSession) {
  const start = Date.parse(session.original_start_time ?? session.start_time);
  const end = Date.parse(session.original_end_time ?? session.end_time ?? '');
  const seconds = session.original_duration_seconds ?? session.duration_seconds ?? Math.round((end - start) / 1000);
  return { start, end, seconds };
}

export function useTimeEditing({ events, sessions, entries, canEdit, editWindowHours, scale, onError }: {
  events: Activity[]; sessions: TimerSession[]; entries: TaskTimeEntry[];
  canEdit: boolean; editWindowHours: number; scale: DayScale;
  onError: (eventId: string, message: string) => void;
}) {
  const qc = useQueryClient();
  const [drag, setDrag] = useState<Drag | null>(null);
  const suppressClick = useRef(false);
  const stopListening = useRef<(() => void) | null>(null);
  useEffect(() => () => stopListening.current?.(), []);

  const sessionById = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions]);
  const entryById = useMemo(() => new Map(entries.map(e => [e.id, e])), [entries]);

  const refresh = () => Promise.all(['timer-sessions', 'timer-stats', 'timer-active', 'task-time-entries']
    .map(key => qc.invalidateQueries({ queryKey: [key] })));

  const trimmableSession = (event: Activity): TimerSession | null => {
    const session = sessionById.get(sessionIdOf(event) ?? '');
    if (!session?.end_time || event.live || !canEdit) return null;
    const age = Date.now() - Date.parse(session.end_time);
    return editWindowHours > 0 && age > editWindowHours * 3600000 ? null : session;
  };

  /** The saved entries behind a card, or null when it cannot be changed here. */
  const entriesOf = (event: Activity): Entry[] | null => {
    if (event.live || (event.kind !== 'task' && event.kind !== 'block')) return null;
    const day = dayStart(dayKey(event.start));
    const ids = event.entryId ? [event.entryId]
      : event.id.startsWith('entry:') ? [event.id.slice(6)]
      : (event.segments ?? []).map(s => s.id.startsWith('entry:') ? s.id.slice(6) : '');
    const items: Entry[] = [];
    for (const id of ids) {
      const row = entryById.get(id);
      if (!row) return null;
      const start = Date.parse(row.started_at), end = Date.parse(row.stopped_at);
      // A card cut off at midnight cannot change the whole entry behind it.
      if (!(row.duration_seconds > 0) || !(end > start) || start < day || end > day + DAY) return null;
      items.push({ taskId: row.task_id, entryId: id, start, end, seconds: row.duration_seconds });
    }
    return items.length ? items : null;
  };

  const begin = (
    e: ReactPointerEvent, event: Activity, mode: Drag['mode'], day: number,
    limits: { min: number; max: number }, save: (value: number) => Promise<unknown>,
  ) => {
    e.stopPropagation();
    if (mode !== 'move') e.preventDefault();
    stopListening.current?.();
    const from = mode === 'end' ? event.end : event.start, length = event.end - event.start, startY = e.clientY;
    const fromY = scale.y((from - day) / MINUTE);
    let value = from, moved = false;
    const show = () => setDrag({
      id: event.id, mode, moved,
      start: mode === 'end' ? event.start : value,
      end: mode === 'move' ? value + length : mode === 'end' ? value : event.end,
    });
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - startY) < 4) return;
      moved = true;
      const target = day + scale.minuteAt(fromY + ev.clientY - startY) * MINUTE;
      const stepped = from + Math.round((target - from) / MINUTE) * MINUTE;
      value = Math.max(limits.min, Math.min(limits.max, stepped));
      show();
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      stopListening.current = null;
    };
    const onCancel = () => { stop(); setDrag(null); };
    const onUp = async () => {
      stop();
      if (moved) {
        // The click that ends a drag must not also open the task.
        suppressClick.current = true;
        window.setTimeout(() => { suppressClick.current = false; }, 50);
      }
      if (value === from) { setDrag(null); return; }
      try {
        await save(value);
      } catch (err) {
        onError(event.id, errorText(err));
      } finally {
        // The card stays where it was dropped until the saved times are back.
        await refresh().catch(() => undefined);
        setDrag(null);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    stopListening.current = stop;
    if (mode !== 'move') show();
  };

  const resizeEntry = (item: Entry, start: number, end: number) =>
    api.patch(`/pm/tasks/${item.taskId}/time-entries/${item.entryId}`, {
      started_at: new Date(start).toISOString(), stopped_at: new Date(end).toISOString(),
      // Parallel timers share time, so credited seconds shrink and grow in proportion.
      duration_seconds: Math.max(1, Math.round(item.seconds * (end - start) / (item.end - item.start))),
    });

  /** What a card lets you do: `onMove` for the card itself, `onStart`/`onEnd` for its edges. */
  const controls = (event: Activity, day: number): Partial<Record<'onMove' | 'onStart' | 'onEnd', (e: ReactPointerEvent) => void>> => {
    const session = trimmableSession(event);
    if (session) {
      const start = Date.parse(session.start_time), end = Date.parse(session.end_time!), bounds = boundsOf(session);
      if (start < day - 1000 || end > day + DAY + 1000) return {};
      const save = (edge: Edge) => (value: number) => api.patch(`/timer/sessions/${session.id}`, { [`${edge}_time`]: new Date(value).toISOString() });
      // Work split into work and overtime can only be trimmed at its outer edges.
      const pieces = events.filter(e => sessionIdOf(e) === session.id).sort((a, b) => a.start - b.start);
      return {
        onStart: !pieces.length || pieces[0].id === event.id
          ? e => begin(e, event, 'start', day, { min: bounds.start, max: end - MINUTE }, save('start')) : undefined,
        onEnd: !pieces.length || pieces[pieces.length - 1].id === event.id
          ? e => begin(e, event, 'end', day, { min: start + MINUTE, max: bounds.end }, save('end')) : undefined,
      };
    }
    const items = entriesOf(event);
    if (!items) return {};
    const latest = () => Math.min(day + DAY, Date.now() + MINUTE);
    const single = items.length === 1 ? items[0] : null;
    return {
      onMove: e => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey) return;
        begin(e, event, 'move', day, { min: day, max: latest() - (event.end - event.start) }, async value => {
          const shift = value - event.start;
          const results = await Promise.allSettled(items.map(item => api.patch(`/pm/tasks/${item.taskId}/time-entries/${item.entryId}`, {
            started_at: new Date(item.start + shift).toISOString(), stopped_at: new Date(item.end + shift).toISOString(),
          })));
          const failed = results.find(r => r.status === 'rejected');
          if (failed) throw failed.reason;
        });
      },
      onStart: single ? e => begin(e, event, 'start', day, { min: day, max: event.end - MINUTE }, value => resizeEntry(single, value, event.end)) : undefined,
      onEnd: single ? e => begin(e, event, 'end', day, { min: event.start + MINUTE, max: latest() }, value => resizeEntry(single, event.start, value)) : undefined,
    };
  };

  return {
    drag, controls, trimmableSession, refresh,
    canMove: (event: Activity) => !!entriesOf(event),
    /** True once, right after a drag, so the click it ends with can be ignored. */
    endedDrag: () => suppressClick.current,
  };
}
