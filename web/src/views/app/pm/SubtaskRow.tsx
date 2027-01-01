import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import type { Task, User } from '@squadhub/shared';
import { usePMStore } from '../../../stores/pmStore';
import { useAssignableUsers } from '../../../hooks/useAssignableUsers';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useSnoozeTask } from '../../../hooks/useDayPlanner';
import { isTaskSnoozed } from '../../../hooks/useTaskSnoozes';
import { useCreateTaskTimeEntry, useTaskTimeEntries } from '../../../hooks/useTaskTimeEntries';
import { formatClock } from '../../../lib/formatDuration';
import {
  backLabel, hoursMinutes, isPastDay, monthCells, moveToDay, parseTaskDate, shortDay, shortTime, subtaskCode, timeByDay,
} from '../../../lib/subtasks';
import { SubtaskMoveButton } from '../home/SubtaskMovePicker';
import { snoozePresets } from '../day-planner/SnoozeMenu';
import { avatarColor, initialOf } from './taskPeople';
import { PanelIcon } from './taskPanelUi';

// One subtask in the desktop task panel: tick, title, snooze, dates, timer and
// people, each changed from a small popover. Styles: styles/task-panel.css.

const CALENDAR = 'M5.5 5h13A2.5 2.5 0 0 1 21 7.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-11A2.5 2.5 0 0 1 5.5 5zM3 10h18M8 3v4M16 3v4';
const MOON = 'M20.4 14.2A8.4 8.4 0 1 1 10.6 3.7a6.8 6.8 0 0 0 9.8 10.5zM15 4h4.5L15 9h4.5';
const PERSON = 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4 21a8 8 0 0 1 16 0';
const TICK = 'm5 12.5 4.5 4.5L19 7';
const NEXT = 'm9 6 6 6-6 6';

type DateMode = 'due' | 'work' | 'snooze';
export type RowPopup = 'assign' | 'time' | 'snooze' | `date-${DateMode}`;
export type PanelSubtask = Task & { task_type_key?: string | null; assignee_ids?: string[] };

export function Equaliser() {
  return <span className="tx-eq" aria-hidden><i /><i /><i /></span>;
}

function PlayGlyph({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.6c0-1.2 1.3-1.9 2.3-1.3l11 7.4c.9.6.9 2 0 2.6l-11 7.4c-1 .6-2.3-.1-2.3-1.3z" /></svg>;
}
function StopGlyph({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="5" y="5" width="14" height="14" rx="3" /></svg>;
}

/** Seconds each running timer has gained in the current segment, ticking. */
function useSegmentSeconds(active: boolean): number {
  const start = usePMStore((s) => s.timerSegmentStart);
  const count = usePMStore((s) => s.timers.length);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [active]);
  return active && start != null && count ? Math.max(0, Math.floor((Date.now() - start) / 1000 / count)) : 0;
}

/** Time tracked on every subtask together, in the section header. */
export function SubtaskTotalTime({ subtasks }: { subtasks: Task[] }) {
  const timers = usePMStore((s) => s.timers);
  const running = subtasks.filter((st) => timers.some((t) => t.taskId === st.id)).length;
  const live = useSegmentSeconds(running > 0);
  const total = subtasks.reduce((sum, st) => sum + (st.time_tracked || 0), 0) + running * live;
  return (
    <span className="tx-n tx-total" title="Time tracked on all subtasks">
      <PanelIcon d="M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0zM12 7v5l3 2" size={13} />{hoursMinutes(total)}
    </span>
  );
}

export default function SubtaskRow({ subtask, done, canEdit, runStartedAt, popup, onPopup, onToggle, onOpen, onTimer, onUpdate }: {
  subtask: PanelSubtask;
  done: boolean;
  canEdit: boolean;
  /** Set while a time block run is going on this subtask. */
  runStartedAt: string | null;
  popup: RowPopup | null;
  onPopup: (next: RowPopup | null) => void;
  onToggle: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onTimer: () => void;
  onUpdate: (patch: { assignee_ids?: string[]; due_date?: string | null; work_date?: string | null }) => void;
}) {
  const st = subtask;
  const isMobile = useIsMobile();
  const timed = usePMStore((s) => s.timers.some((t) => t.taskId === st.id));
  const live = timed || !!runStartedAt;
  const segment = useSegmentSeconds(live);
  const gained = runStartedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(runStartedAt)) / 1000)) : segment;
  const seconds = (st.time_tracked || 0) + (live ? gained : 0);
  const time = live ? formatClock(seconds) : hoursMinutes(seconds);
  const loggedTime = hoursMinutes(st.time_tracked || 0);
  const runningTime = live ? formatClock(gained) : null;

  // Ask who can be assigned once the list has been opened, and keep the answer
  // so a newly picked face shows before the server replies.
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (popup === 'assign') setAsked(true); }, [popup]);
  const { data: people, isLoading: loadingPeople } = useAssignableUsers(asked ? st.id : null);
  const chosen = st.assignee_ids ?? (st.assignees || []).map((p) => p.id);
  const faces = chosen
    .map((id) => st.assignees?.find((p) => p.id === id) ?? people?.find((p) => p.id === id))
    .filter((p): p is User => !!p);
  const names = faces.map((p) => p.display_name || p.email).join(', ') || 'Not assigned';

  const snoozed = isTaskSnoozed(st);
  const due = parseTaskDate(st.due_date);
  const close = () => onPopup(null);
  const opener = (kind: RowPopup) => ({
    'data-pop-trigger': true,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': popup === kind,
    onClick: () => onPopup(popup === kind ? null : kind),
  });

  // Phones show when and how long under the title; everything else is changed
  // inside the subtask itself.
  if (isMobile) {
    const work = parseTaskDate(st.work_date);
    const when = due ? `Due ${shortDay(due)}` : work ? `Work ${shortDay(work)}` : '';
    return (
      <div className="tx-tr tx-sr" data-subtask={st.id} data-done={done || undefined} data-live={live || undefined} data-snz={snoozed || undefined}>
        <button type="button" className="tx-okb" disabled={!canEdit} aria-label={done ? `Reopen ${st.title}` : `Complete ${st.title}`} onClick={onToggle}>
          <span className="tx-ok" data-done={done || undefined}><PanelIcon d={TICK} size={13} weight={2.6} /></span>
        </button>
        <button type="button" className="tx-t" onClick={onOpen}>
          <span>{st.title}</span>
          <small className="t-num">
            {snoozed && <>Back {backLabel(st.snoozed_until!)} · </>}
            {when && <><span data-late={(!done && isPastDay(due ? st.due_date : st.work_date)) || undefined}>{when}</span> · </>}
            {time}
          </small>
        </button>
        {canEdit && (
          <>
            <SubtaskMoveButton task={st} className="tx-ib" />
            <button type="button" className="tx-pb" aria-label={`${live ? 'Stop' : 'Start'} timer on ${st.title}`} onClick={onTimer}>
              {live ? <StopGlyph size={17} /> : <PlayGlyph size={15} />}
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="tx-tr tx-sr" tabIndex={-1} data-subtask={st.id} data-done={done || undefined} data-live={live || undefined} data-on={popup ? true : undefined} data-snz={snoozed || undefined}>
      <button type="button" className="tx-ok" data-done={done || undefined} disabled={!canEdit} aria-label={done ? `Reopen ${st.title}` : `Complete ${st.title}`} onClick={onToggle}>
        <PanelIcon d={TICK} size={13} weight={2.6} />
      </button>
      <button type="button" className="tx-t" title="Open subtask" onClick={onOpen}>{st.title}</button>

      {snoozed && (
        <button type="button" className="tx-zz" title="Change snooze" disabled={!canEdit} {...opener('snooze')}>
          <PanelIcon d={MOON} size={12} weight={1.8} />Back {backLabel(st.snoozed_until!)}
        </button>
      )}
      <span className="tx-hv" data-edit={canEdit || undefined}>
        <span className="tx-c">{subtaskCode(st.display_number)}</span>
        {canEdit && (
          <span className="tx-ha">
            <SubtaskMoveButton task={st} className="tx-ib" />
            <button type="button" className="tx-ib" title="Snooze" aria-label={`Snooze ${st.title}`} {...opener('snooze')}><PanelIcon d={MOON} size={15} weight={1.7} /></button>
            <button type="button" className="tx-ib" title="Change date" aria-label={`Change date of ${st.title}`} {...opener('date-due')}><PanelIcon d={CALENDAR} size={15} weight={1.7} /></button>
          </span>
        )}
      </span>

      <span className="tx-tc" data-live={live || undefined} data-zero={(!seconds && !live) || undefined}>
        <button type="button" className="tx-pb" disabled={!canEdit} title={live ? 'Stop timer' : 'Start timer'} aria-label={`${live ? 'Stop' : 'Start'} timer on ${st.title}`} onClick={onTimer}>
          {live ? <><Equaliser /><span className="tx-sp"><StopGlyph size={11} /></span></> : <PlayGlyph size={10} />}
        </button>
        <button type="button" className="tx-tx t-num" title="Time tracked" aria-label={`Time logged on ${st.title}: ${loggedTime}${runningTime ? `, timer running: ${runningTime}` : ''}`} {...opener('time')}>
          {loggedTime}{runningTime && <span title="Timer running"> +{runningTime}</span>}
        </button>
      </span>
      <button type="button" className="tx-dt" title="Change due date" aria-label={`Due date of ${st.title}: ${due ? shortDay(due) : 'none'}`} disabled={!canEdit} data-late={(!done && isPastDay(st.due_date)) || undefined} {...opener('date-due')}>
        {due ? shortDay(due) : '—'}
      </button>
      <button type="button" className="tx-wh" title={names} aria-label={`Change who ${st.title} is assigned to (${names})`} disabled={!canEdit} {...opener('assign')}>
        {faces.slice(0, 2).map((p) => <Face key={p.id} person={p} />)}
        {faces.length > 2 && <span className="tx-av tx-xt">+{faces.length - 2}</span>}
        {!faces.length && <span className="tx-av tx-no"><PanelIcon d={PERSON} size={12} /></span>}
      </button>

      {popup === 'assign' && (
        <Popover label="Assign" width={246} onClose={close}>
          <AssignList people={people} loading={loadingPeople} chosen={chosen} onChange={(assignee_ids) => onUpdate({ assignee_ids })} />
        </Popover>
      )}
      {popup === 'time' && (
        <Popover label="Time tracked" width={276} onClose={close}>
          <TimeTracked taskId={st.id} time={time} live={live} gained={live ? gained : 0} canEdit={canEdit} onTimer={onTimer} />
        </Popover>
      )}
      {popup === 'snooze' && (
        <Popover label="Snooze" width={250} onClose={close}>
          <SnoozeList subtask={st} snoozed={snoozed} onPickDate={() => onPopup('date-snooze')} onClose={close} />
        </Popover>
      )}
      {popup?.startsWith('date-') && (
        <Popover label={popup === 'date-snooze' ? 'Snooze until' : 'Change date'} width={304} onClose={close}>
          <DateChooser key={popup} subtask={st} mode={popup.slice(5) as DateMode} onMode={(m) => onPopup(`date-${m}`)} onUpdate={onUpdate} onClose={close} />
        </Popover>
      )}
    </div>
  );
}

function Face({ person }: { person: User }) {
  return <span className="tx-av" style={{ background: avatarColor(person.id || person.email) }}>{initialOf(person.display_name || person.email)}</span>;
}

/** Hangs under the row, or over it when the panel has no room left below. */
function Popover({ label, width, onClose, children }: { label: string; width: number; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current;
    const row = el?.parentElement;
    if (!el || !row) return;
    let box: HTMLElement | null = row.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const view = (box ?? document.documentElement).getBoundingClientRect();
    const at = row.getBoundingClientRect();
    const need = el.offsetHeight + 8;
    setUp(need > view.bottom - at.bottom && at.top - view.top >= need);
  });

  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest' });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // the panel's own Escape would close the panel
      close.current();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element;
      if (el?.contains(target) || target.closest?.('[data-pop-trigger]')) return;
      close.current();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <div ref={ref} className="tx-pv" role="dialog" aria-label={label} tabIndex={-1} data-up={up || undefined} style={{ width }}>{children}</div>;
}

function AssignList({ people, loading, chosen, onChange }: { people: User[] | undefined; loading: boolean; chosen: string[]; onChange: (ids: string[]) => void }) {
  const [query, setQuery] = useState('');
  const all = people || [];
  const q = query.trim().toLowerCase();
  const shown = q ? all.filter((p) => `${p.display_name || ''} ${p.email || ''}`.toLowerCase().includes(q)) : all;
  return (
    <>
      <h5>Assign to</h5>
      {all.length > 8 && <input className="tx-find" autoFocus aria-label="Find someone" placeholder="Find someone" value={query} onChange={(e) => setQuery(e.target.value)} />}
      <div className="tx-ls">
        {shown.map((p) => {
          const on = chosen.includes(p.id);
          return (
            <button key={p.id} type="button" className="tx-li" aria-pressed={on} onClick={() => onChange(on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id])}>
              <Face person={p} /><span className="tx-ell">{p.display_name || p.email}</span>
              {on && <span className="tx-r"><PanelIcon d={TICK} size={15} weight={2.2} /></span>}
            </button>
          );
        })}
        {!shown.length && <p className="tx-pn">{loading || !people ? 'Loading…' : q ? 'No one by that name' : 'No one to assign'}</p>}
      </div>
    </>
  );
}

function TimeTracked({ taskId, time, live, gained, canEdit, onTimer }: { taskId: string; time: string; live: boolean; gained: number; canEdit: boolean; onTimer: () => void }) {
  const { data: entries, isLoading, isError } = useTaskTimeEntries(taskId);
  const add = useCreateTaskTimeEntry();
  const [error, setError] = useState('');
  const days = timeByDay(entries || [], live ? gained : 0);
  const addMinutes = (minutes: number) => {
    setError('');
    add.mutate({ taskId, startedAt: new Date(Date.now() - minutes * 60_000).toISOString(), durationSeconds: minutes * 60, source: 'manual' }, {
      onError: (err) => setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Could not add that time. Try again.'),
    });
  };
  return (
    <>
      <h5>Time tracked</h5>
      <div className="tx-tot">
        <b className="t-num">{time}</b>
        {live && <Equaliser />}
        {canEdit && <button type="button" className="tx-go" onClick={onTimer}>{live ? <StopGlyph size={12} /> : <PlayGlyph size={11} />}{live ? 'Stop' : 'Start'}</button>}
      </div>
      <div className="tx-ls">
        {days.map((d) => <div key={d.key} className="tx-lo"><span>{d.label}</span><b className="t-num">{d.live ? formatClock(d.seconds) : hoursMinutes(d.seconds)}</b></div>)}
        {!days.length && <div className="tx-lo"><span>{isLoading ? 'Loading…' : isError ? 'Could not load the log' : 'Nothing tracked yet'}</span></div>}
      </div>
      {error && <p className="tx-pn tx-late" role="alert">{error}</p>}
      {canEdit && (
        <div className="tx-qk">
          <span>Add</span>
          {([[15, '+15m'], [30, '+30m'], [60, '+1h']] as const).map(([minutes, label]) => (
            <button key={minutes} type="button" disabled={add.isPending} onClick={() => addMinutes(minutes)}>{label}</button>
          ))}
        </div>
      )}
    </>
  );
}

const PRESET_NAMES: Record<string, string> = { 'Today night': 'Tonight', Tomorrow: 'Tomorrow', 'This weekend': 'Weekend', 'Next week': 'Next week' };

function SnoozeList({ subtask, snoozed, onPickDate, onClose }: { subtask: Task; snoozed: boolean; onPickDate: () => void; onClose: () => void }) {
  const snooze = useSnoozeTask();
  const now = new Date();
  const set = (until: Date | null, notify: boolean) =>
    snooze.mutate({ id: subtask.id, until: until?.toISOString() ?? null, notify }, { onSuccess: onClose });
  const presets = snoozePresets(now).filter((p) => PRESET_NAMES[p.label] && p.date > now);
  return (
    <>
      <h5>Snooze</h5>
      {snoozed && <><button type="button" className="tx-li" disabled={snooze.isPending} onClick={() => set(null, false)}>Wake now<span className="tx-r">back {backLabel(subtask.snoozed_until!)}</span></button><hr /></>}
      {([[10, 'In 10 min'], [30, 'In 30 min'], [60, 'In 1 hour']] as const).map(([minutes, label]) => (
        <button key={minutes} type="button" className="tx-li" disabled={snooze.isPending} onClick={() => set(new Date(Date.now() + minutes * 60_000), true)}>{label}<span className="tx-r">then notify</span></button>
      ))}
      {presets.map(({ label, date, timed }) => (
        <button key={label} type="button" className="tx-li" disabled={snooze.isPending} onClick={() => set(date, timed)}>
          {PRESET_NAMES[label]}<span className="tx-r">{timed || label === 'Tomorrow' ? shortTime(date) : `${shortDay(date)}, ${shortTime(date)}`}</span>
        </button>
      ))}
      <hr />
      <button type="button" className="tx-li" onClick={onPickDate}>Pick a date<span className="tx-r"><PanelIcon d={CALENDAR} size={14} weight={1.7} /></span></button>
      {snooze.isError && <p className="tx-pn tx-late" role="alert">Could not change the snooze. Try again.</p>}
    </>
  );
}

function pad2(n: number) { return String(n).padStart(2, '0'); }
function nextSnoozeTime(now: Date) {
  const next = new Date(now.getTime() + 30 * 60_000);
  if (next.toDateString() !== now.toDateString()) return `${pad2(now.getHours())}:55`;
  next.setMinutes(Math.ceil(next.getMinutes() / 5) * 5, 0, 0);
  return `${pad2(next.getHours())}:${pad2(next.getMinutes())}`;
}
function timeParts(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return { hour12: hours % 12 || 12, minute: minutes, meridiem: hours >= 12 ? 'PM' : 'AM' };
}
function formatSnoozeTime(hour12: number, minute: number, meridiem: string) {
  const hours = meridiem === 'AM' ? (hour12 === 12 ? 0 : hour12) : (hour12 === 12 ? 12 : hour12 + 12);
  return `${pad2(hours)}:${pad2(minute)}`;
}

function DateChooser({ subtask, mode, onMode, onUpdate, onClose }: {
  subtask: Task;
  mode: DateMode;
  onMode: (mode: DateMode) => void;
  onUpdate: (patch: { due_date?: string | null; work_date?: string | null }) => void;
  onClose: () => void;
}) {
  const snooze = useSnoozeTask();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const value = mode === 'due' ? subtask.due_date : mode === 'work' ? subtask.work_date : isTaskSnoozed(subtask) ? subtask.snoozed_until : null;
  const savedDate = parseTaskDate(value);
  const [snoozeDay, setSnoozeDay] = useState(() => savedDate ?? today);
  const [snoozeTime, setSnoozeTime] = useState(() => savedDate
    ? `${pad2(savedDate.getHours())}:${pad2(savedDate.getMinutes())}`
    : nextSnoozeTime(now));
  const [timeError, setTimeError] = useState('');
  const { hour12, minute, meridiem } = timeParts(snoozeTime);
  const setTime = (next: { hour12?: number; minute?: number; meridiem?: string }) => {
    setSnoozeTime(formatSnoozeTime(next.hour12 ?? hour12, next.minute ?? minute, next.meridiem ?? meridiem));
    setTimeError('');
  };
  const selected = mode === 'snooze' ? snoozeDay : savedDate;
  const [month, setMonth] = useState(() => new Date((selected ?? today).getFullYear(), (selected ?? today).getMonth(), 1));
  const day = (offset: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const nextMonday = day((8 - today.getDay()) % 7 || 7);
  const quick: [string, Date][] = [['Today', today], ['Tomorrow', day(1)], ['Next week', nextMonday]];

  const pick = (date: Date | null) => {
    if (mode === 'snooze') {
      if (!date) return;
      setSnoozeDay(date);
      setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
      setTimeError('');
      return;
    }
    const next = date && moveToDay(date, value);
    onUpdate(mode === 'due' ? { due_date: next } : { work_date: next });
    onClose();
  };
  const saveSnooze = () => {
    if (snooze.isPending) return;
    const [hours, minutes] = snoozeTime.split(':').map(Number);
    const until = new Date(snoozeDay.getFullYear(), snoozeDay.getMonth(), snoozeDay.getDate(), hours, minutes);
    if (until.getHours() !== hours || until.getMinutes() !== minutes) {
      setTimeError('That time is unavailable on the selected date.');
      return;
    }
    if (until.getTime() <= Date.now()) {
      setTimeError('Choose a time that is still in the future.');
      return;
    }
    setTimeError('');
    snooze.mutate({ id: subtask.id, until: until.toISOString(), notify: false }, { onSuccess: onClose });
  };
  const step = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));

  return (
    <>
      {mode === 'snooze' ? <h5>Snooze until</h5> : (
        <div className="tx-tabs">
          <button type="button" aria-pressed={mode === 'due'} onClick={() => onMode('due')}>Due date</button>
          <button type="button" aria-pressed={mode === 'work'} onClick={() => onMode('work')}>Work date</button>
        </div>
      )}
      <div className="tx-mh">
        <b>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</b>
        <button type="button" className="tx-ib" aria-label="Previous month" onClick={() => step(-1)}><PanelIcon d="m15 6-6 6 6 6" size={14} /></button>
        <button type="button" className="tx-ib" aria-label="Next month" onClick={() => step(1)}><PanelIcon d={NEXT} size={14} /></button>
      </div>
      <div className="tx-cgr">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <i key={i} aria-hidden>{d}</i>)}
        {monthCells(month.getFullYear(), month.getMonth()).map((d) => (
          <button
            key={d.getTime()}
            type="button"
            className="t-num"
            aria-label={d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
            aria-pressed={selected?.toDateString() === d.toDateString()}
            disabled={mode === 'snooze' && (d < today || snooze.isPending)}
            data-out={d.getMonth() !== month.getMonth() || undefined}
            data-td={d.getTime() === today.getTime() || undefined}
            onClick={() => pick(d)}
          >{d.getDate()}</button>
        ))}
      </div>
      <div className="tx-qk">
        {quick.map(([label, date]) => (
          <button key={label} type="button" disabled={snooze.isPending} onClick={() => pick(date)}>{label}</button>
        ))}
        {mode !== 'snooze' && <button type="button" className="tx-cz" disabled={!value} onClick={() => pick(null)}>Clear</button>}
      </div>
      {mode === 'snooze' && (
        <form className="tx-snooze-time" onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          saveSnooze();
        }}>
          <div className="tx-snooze-pick">
            <span>Time for {snoozeDay.toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
            <div className="tx-snooze-fields">
              <select
                aria-label="Hour"
                value={hour12}
                disabled={snooze.isPending}
                onChange={(event) => setTime({ hour12: Number(event.target.value) })}
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{pad2(h)}</option>)}
              </select>
              <span className="tx-snooze-sep" aria-hidden>:</span>
              <select
                aria-label="Minute"
                value={minute}
                disabled={snooze.isPending}
                onChange={(event) => setTime({ minute: Number(event.target.value) })}
              >
                {Array.from({ length: 60 }, (_, m) => m).map((m) => <option key={m} value={m}>{pad2(m)}</option>)}
              </select>
              <select
                aria-label="AM or PM"
                value={meridiem}
                disabled={snooze.isPending}
                onChange={(event) => setTime({ meridiem: event.target.value })}
              >
                <option value="AM">AM</option>
                <option value="PM">PM</option>
              </select>
            </div>
          </div>
          <button type="submit" className="tx-go" disabled={snooze.isPending}>Snooze</button>
        </form>
      )}
      {timeError && <p className="tx-pn tx-late" role="alert">{timeError}</p>}
      {snooze.isError && <p className="tx-pn tx-late" role="alert">Could not change the snooze. Try again.</p>}
    </>
  );
}
