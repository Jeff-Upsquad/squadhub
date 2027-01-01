'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import DatePicker from '../../views/app/pm/DatePicker';
import { askConfirm } from './ask';
import { flag, QAvatar, QIcon, QMenu } from './index';

// Property controls used inside the redesigned windows.

export type PickOption<T extends string> = { key: T; label: string; color?: string; note?: string };

/** One labelled line of the property card. */
export function Prop({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return <div className={wide ? 'gw-p w' : 'gw-p'}><small>{label}</small>{children}</div>;
}

export function PickRow<T extends string>({ option: o, selected, onPick }: { option: PickOption<T>; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" className="mi" role="menuitemradio" aria-checked={selected} onClick={onPick}>
      {o.color && <u style={{ background: o.color }} />}
      {o.note
        ? <span className="gw-two" style={{ flex: 1 }}><b>{o.label}</b><small>{o.note}</small></span>
        : <span className="el" style={{ flex: 1 }}>{o.label}</span>}
      {selected && <QIcon n="check" s={15} w={2.4} />}
    </button>
  );
}

/** A value that opens a short list of choices. */
export function QPick<T extends string>({ value, options, onChange, label, placeholder = 'Choose', disabled, note }: {
  value: T | null;
  options: PickOption<T>[];
  onChange: (v: T) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  /** A line above the choices. */
  note?: string | null;
}) {
  const current = options.find((o) => o.key === value);
  return (
    <QMenu left menuClassName="mn gw-mx" trigger={(p) => (
      <button type="button" className="gw-v" data-e={flag(!current)} disabled={disabled} aria-label={`${label}: ${current?.label || placeholder}`} {...p}>
        {current?.color && <u style={{ background: current.color }} />}
        <span className="el">{current?.label || placeholder}</span>
      </button>
    )}>
      {(close) => (
        <>
          <InView />
          {note && <p className="gw-no">{note}</p>}
          {options.map((o) => <PickRow key={o.key} option={o} selected={o.key === value} onPick={() => { onChange(o.key); close(); }} />)}
        </>
      )}
    </QMenu>
  );
}

export type PriorityKey = 'emergency' | 'top' | 'urgent' | 'high' | 'normal' | 'low' | 'none';
const PRIORITIES: PickOption<PriorityKey>[] = [
  { key: 'emergency', label: 'Emergency', color: '#C4282D' },
  { key: 'top', label: 'Top priority', color: '#F5B400' },
  { key: 'urgent', label: 'Urgent', color: '#E5484D' },
  { key: 'high', label: 'High', color: '#F0A030' },
  { key: 'normal', label: 'Normal', color: '#4C82F7' },
  { key: 'low', label: 'Low', color: '#8F8F8F' },
  { key: 'none', label: 'No priority', color: '#5E5E5E' },
];

/** Priority, with a question before anything becomes an emergency. */
export function QPriority({ value, onChange, title }: { value: PriorityKey; onChange: (p: PriorityKey) => void; title?: string }) {
  return (
    <QPick label="Priority" value={value} options={PRIORITIES} onChange={async (p) => {
      if (p === 'emergency' && value !== 'emergency') {
        const ok = await askConfirm({
          title: 'Mark as EMERGENCY?',
          body: `Use only for critical incidents requiring immediate attention${title?.trim() ? ` on “${title.trim()}”` : ''}. This will appear in the EMERGENCY banner for everyone with access to this task.`,
          action: 'Mark EMERGENCY',
        });
        if (!ok) return;
      }
      onChange(p);
    }} />
  );
}

export type Person = { id: string; name: string; email?: string | null; url?: string | null };

export function PeopleNames({ people, max = 4 }: { people: Person[]; max?: number }) {
  return (
    <>
      <span className="avs">{people.slice(0, max).map((p) => <QAvatar key={p.id} small name={p.name} seed={p.id} url={p.url} />)}</span>
      <span className="el">{people.length === 1 ? people[0].name : `${people.length} people`}</span>
    </>
  );
}

/** Choose any number of people, with search. */
export function QPeople({ people, value, onChange, placeholder = 'Assign people', loading = false, me }: {
  people: Person[];
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  loading?: boolean;
  /** Offers "Assign to me" while nobody is chosen. */
  me?: string;
}) {
  const [q, setQ] = useState('');
  const chosen = value.map((id) => people.find((p) => p.id === id)).filter((p): p is Person => !!p);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return people
      .filter((p) => !needle || p.name.toLowerCase().includes(needle) || !!p.email?.toLowerCase().includes(needle))
      .sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id)) || a.name.localeCompare(b.name));
  }, [people, q, value]);
  return (
    <QMenu left onOpenChange={() => setQ('')} trigger={(p) => (
      <button type="button" className="gw-v" data-e={flag(!chosen.length)} {...p}>
        {chosen.length ? <PeopleNames people={chosen} /> : placeholder}
      </button>
    )}>
      <InView />
      <label className="gw-sr"><QIcon n="search" s={15} w={2} /><input autoFocus placeholder="Search people" aria-label="Search people" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="gw-mx">
        {me && !value.length && !q && <button type="button" className="mi" onClick={() => onChange([me])}><QIcon n="plus" s={16} w={2} /><span>Assign to me</span></button>}
        {shown.map((p) => {
          const on = value.includes(p.id);
          return (
            <button key={p.id} type="button" className="mi" role="checkbox" aria-checked={on}
              onClick={() => onChange(on ? value.filter((id) => id !== p.id) : [...value, p.id])}>
              <QAvatar small name={p.name} seed={p.id} url={p.url} />
              <span className="el" style={{ flex: 1 }} title={p.email || undefined}>{p.name}</span>
              <i className="gw-ck" data-on={flag(on)}><QIcon n="check" s={12} w={3} /></i>
            </button>
          );
        })}
        {!shown.length && <p className="gw-no">{loading ? 'Loading…' : 'No one matches'}</p>}
      </div>
      {value.length > 0 && <><hr /><button type="button" className="mi" onClick={() => onChange([])}><span>Unassign all</span></button></>}
    </QMenu>
  );
}

/** Free-text labels: Enter or a comma adds one, Backspace removes the last. */
export function QLabels({ value, onChange, suggestions = [] }: { value: string[]; onChange: (labels: string[]) => void; suggestions?: string[] }) {
  const [text, setText] = useState('');
  const [focus, setFocus] = useState(false);
  const add = (raw: string) => {
    const label = raw.trim().replace(/,$/, '').trim();
    setText('');
    if (!label || value.some((v) => v.toLowerCase() === label.toLowerCase()) || value.length >= 20) return;
    onChange([...value, label.slice(0, 60)]);
  };
  const open = suggestions.filter((s) => !value.includes(s) && s.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 6);
  return (
    <div className="gw-lb">
      {value.map((l) => (
        <span key={l}>{l}<button type="button" title="Remove" aria-label={`Remove ${l}`} onClick={() => onChange(value.filter((v) => v !== l))}><QIcon n="close" s={10} w={2.6} /></button></span>
      ))}
      <input
        type="text" aria-label="Add labels" value={text} placeholder={value.length ? '' : 'Add labels…'}
        onFocus={() => setFocus(true)}
        onBlur={() => { setTimeout(() => setFocus(false), 120); if (text.trim()) add(text); }}
        onChange={(e) => { if (e.target.value.endsWith(',')) add(e.target.value); else setText(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); add(text); }
          if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }}
      />
      {focus && open.length > 0 && (
        <div className="mn l">
          {open.map((s) => <button key={s} type="button" className="mi" onMouseDown={(e) => { e.preventDefault(); add(s); }}><span>{s}</span></button>)}
        </div>
      )}
    </div>
  );
}

const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The calendar day of a stored date or date and time, as YYYY-MM-DD in this time zone. */
function dayKey(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "4 Jan", with the year when it is not this one and the time when one is set. */
export function dayText(value: string) {
  const [y, m, d] = dayKey(value).split('-').map(Number);
  const day = (y === new Date().getFullYear() ? short : long).format(new Date(y, m - 1, d));
  if (value.length <= 10) return day;
  const at = new Date(value);
  if (!at.getHours() && !at.getMinutes()) return day;
  return `${day}, ${at.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })}`;
}

/** Gives the app's shared pickers the look of the redesigned windows. */
export function PickerLayer({ children }: { children: ReactNode }) {
  return typeof document === 'undefined' ? null : createPortal(<div className="qx gw-pick">{children}</div>, document.body);
}

/** One day, or nothing. With `time`, the picker also offers a time and stays open. */
export function QDay({ value, onChange, placeholder, label, range, time = false, late = false }: {
  value: string | null;
  onChange: (day: string | null) => void;
  placeholder: string;
  label: string;
  range?: [string | null, string | null];
  time?: boolean;
  late?: boolean;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return (
    <>
      <button type="button" className="gw-v" data-e={flag(!value)} data-late={flag(late)} title={label}
        aria-label={`${label}: ${value ? dayText(value) : 'not set'}`} aria-expanded={!!anchor}
        onClick={(e) => { e.stopPropagation(); setAnchor(e.currentTarget.getBoundingClientRect()); }}>
        {value ? dayText(value) : placeholder}
      </button>
      {anchor && (
        <PickerLayer>
          <DatePicker anchorRect={anchor} mode={time ? 'datetime' : 'date'} value={value} dialogLabel={label}
            range={range && [range[0] && dayKey(range[0]), range[1] && dayKey(range[1])]}
            onClose={() => setAnchor(null)}
            onChange={(next) => {
              if (time) { onChange(next); return; }
              onChange(next ? dayKey(next) : null);
              setAnchor(null);
            }} />
        </PickerLayer>
      )}
    </>
  );
}

/** Start → end. Without times, choosing a day past the other end moves that end along. */
export function QDayRange({ start, end, onChange, startText, endText, startLabel, endLabel, clearLabel = 'Clear dates', time = false, late = false }: {
  start: string | null;
  end: string | null;
  onChange: (start: string | null, end: string | null) => void;
  startText: string;
  endText: string;
  startLabel: string;
  endLabel: string;
  clearLabel?: string;
  time?: boolean;
  late?: boolean;
}) {
  return (
    <div className="gw-dt">
      <QDay value={start} placeholder={startText} label={startLabel} range={[start, end]} time={time}
        onChange={(day) => onChange(day, !time && end && day && end < day ? day : end)} />
      <QIcon n="move" s={14} w={1.9} />
      <QDay value={end} placeholder={endText} label={endLabel} range={[start, end]} time={time} late={late}
        onChange={(day) => onChange(!time && start && day && day < start ? day : start, day)} />
      {(start || end) && (
        <button type="button" className="ic xs" title={clearLabel} aria-label={clearLabel} onClick={() => onChange(null, null)}><QIcon n="close" s={13} w={2.2} /></button>
      )}
    </div>
  );
}

/** Scrolls a menu that opened past the edge of its panel into view. */
export function InView() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const menu = ref.current?.parentElement;
    if (!menu) return;
    // Keep it inside a scrolling panel, which it would otherwise push sideways.
    const panel = menu.closest('.gw-bd');
    if (panel) panel.scrollLeft = 0;
    const edge = Math.min(window.innerWidth - 8, (panel?.getBoundingClientRect().right ?? Infinity) - 12);
    const over = menu.getBoundingClientRect().right - edge;
    if (over > 0) menu.style.marginLeft = `${-over}px`;
    menu.scrollIntoView({ block: 'nearest' });
  }, []);
  return <span ref={ref} hidden />;
}
