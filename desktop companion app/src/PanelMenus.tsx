import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PanelIcon } from './PanelIcon';
import { dateLabel, nextWeekYmd, shortDate, todayYmd, tomorrowYmd, weekendYmd, ymd } from './dates';
import { formatDuration, parseDuration } from './timeDuration';

// The inline menus that open under the Add task field pills.

/** Keep the keyboard-highlighted row in view. */
export function useHighlightScroll(index: number) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('[data-hi="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  return ref;
}

export function MenuSearch({ placeholder, value, onChange, onKeyDown, onClose }: {
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onClose: () => void;
}) {
  return (
    <div className="cw-search">
      <PanelIcon name="search" size={15} />
      <input type="text" autoFocus placeholder={placeholder} aria-label={placeholder} value={value}
        onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
      <button type="button" className="cw-round" onClick={onClose} title="Close" aria-label="Close">
        <PanelIcon name="close" size={15} />
      </button>
    </div>
  );
}

export interface MenuOption {
  id: string;
  label: string;
  color: string;
  selected: boolean;
  note?: string;
  description?: string | null;
}
export interface MenuGroup {
  label: string;
  options: MenuOption[];
}

export function OptionMenu({ groups, placeholder, empty, onPick, onClose }: {
  groups: MenuGroup[];
  placeholder: string;
  /** Shown when there is nothing to choose from, before any search. */
  empty: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [hi, setHi] = useState(0);
  const scrollRef = useHighlightScroll(hi);

  const q = query.trim().toLowerCase();
  const shown = groups
    .map((g) => ({
      ...g,
      options: g.options.filter((o) => [o.label, o.description, g.label].some((text) => text?.toLowerCase().includes(q))),
    }))
    .filter((g) => g.options.length > 0);
  const flat = shown.flatMap((g) => g.options);
  const wide = groups.length > 1;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      if (flat.length) setHi((hi + step + flat.length) % flat.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[hi]) onPick(flat[hi].id);
    }
  };

  return (
    <div className="cw-menu">
      <MenuSearch placeholder={placeholder} value={query} onKeyDown={onKeyDown} onClose={onClose}
        onChange={(value) => { setQuery(value); setHi(0); }} />
      {flat.length === 0 ? (
        <p className="cw-none">{q ? 'Nothing matches. Try another word.' : empty}</p>
      ) : (
        <div className="cw-options" ref={scrollRef}>
          <div className={wide ? 'cw-options-wide' : 'cw-options-grid'}>
            {shown.map((g) => (
              <div key={g.label}>
                <small>{g.label}</small>
                {g.options.map((o) => (
                  <button key={o.id} type="button" className="cw-option" title={o.description || o.label}
                    aria-pressed={o.selected} data-hi={flat[hi] === o} onClick={() => onPick(o.id)}>
                    <i className="cw-dot" style={{ background: o.color }} />
                    <b>{o.label}</b>
                    {o.note && <em>{o.note}</em>}
                    {o.selected && <PanelIcon name="check" size={14} weight={2.8} />}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Monday-first month grid. `end` marks the far side of a start → due range. */
function Calendar({ start, end, onPick }: { start: string | null; end?: string | null; onPick: (day: string) => void }) {
  const [month, setMonth] = useState(() => {
    const seed = new Date(`${start || end || todayYmd()}T00:00:00`);
    return new Date(seed.getFullYear(), seed.getMonth(), 1);
  });
  const year = month.getFullYear();
  const index = month.getMonth();
  const lead = (month.getDay() + 6) % 7;
  const count = new Date(year, index + 1, 0).getDate();
  const today = todayYmd();

  return (
    <div>
      <div className="cw-month">
        <b>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
        <button type="button" className="cw-round" aria-label="Previous month" onClick={() => setMonth(new Date(year, index - 1, 1))}>
          <PanelIcon name="previous" size={15} />
        </button>
        <button type="button" className="cw-round" aria-label="Next month" onClick={() => setMonth(new Date(year, index + 1, 1))}>
          <PanelIcon name="next" size={15} />
        </button>
      </div>
      <div className="cw-days">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <i key={i}>{d}</i>)}
        {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const day = ymd(new Date(year, index, i + 1));
          return (
            <button key={day} type="button" aria-label={shortDate(day)} aria-pressed={day === start || day === end}
              data-today={day === today} data-mid={!!start && !!end && day > start && day < end} onClick={() => onPick(day)}>
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DateMenu({ value, onPick }: { value: string | null; onPick: (day: string | null) => void }) {
  const quick = [
    ['Today', todayYmd()],
    ['Tomorrow', tomorrowYmd()],
    ['This weekend', weekendYmd()],
    ['Next week', nextWeekYmd()],
  ];
  return (
    <div className="cw-menu cw-dates">
      <Calendar start={value} onPick={onPick} />
      <div className="cw-quick">
        {quick.map(([label, day]) => (
          <button key={label} type="button" aria-pressed={value === day} onClick={() => onPick(day)}>
            {label}<em>{shortDate(day)}</em>
          </button>
        ))}
        <button type="button" className="clear" onClick={() => onPick(null)}>Clear</button>
      </div>
    </div>
  );
}

export function RangeMenu({ start, due, onChange, onClose }: {
  start: string | null;
  due: string | null;
  onChange: (start: string | null, due: string | null) => void;
  onClose: () => void;
}) {
  const [side, setSide] = useState<'start' | 'due'>(start && !due ? 'due' : 'start');
  // Picking a day that would put the range backwards drops the other side.
  const pick = (day: string) => {
    if (side === 'start') {
      onChange(day, due && due < day ? null : due);
      setSide('due');
    } else {
      onChange(start && start > day ? null : start, day);
    }
  };
  return (
    <div className="cw-menu cw-dates">
      <Calendar start={start} end={due} onPick={pick} />
      <div className="cw-quick">
        <button type="button" aria-pressed={side === 'start'} onClick={() => setSide('start')}>
          Start<em>{start ? dateLabel(start) : 'Pick a day'}</em>
        </button>
        <button type="button" aria-pressed={side === 'due'} onClick={() => setSide('due')}>
          Due<em>{due ? dateLabel(due) : 'Pick a day'}</em>
        </button>
        <button type="button" onClick={() => { onChange(todayYmd(), tomorrowYmd()); onClose(); }}>Today → Tomorrow</button>
        <button type="button" className="clear" onClick={() => { onChange(null, null); setSide('start'); }}>Clear</button>
      </div>
    </div>
  );
}

export function DurationMenu({ label, value, onChange, onClose }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
}) {
  const minutes = parseDuration(value);
  const readback = !value.trim()
    ? 'Try 1h 20m, 90m or 1:20'
    : minutes && minutes > 0 ? `= ${formatDuration(minutes)}` : 'Enter a positive duration';
  return (
    <div className="cw-menu cw-duration">
      <label>
        <small>{label}</small>
        <input type="text" autoFocus placeholder="1h 20m" value={value} onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onClose(); }
          }} />
      </label>
      <em>{readback}</em>
      <div>
        {['15m', '30m', '1h', '2h'].map((v) => (
          <button key={v} type="button" onClick={() => { onChange(v); onClose(); }}>{v}</button>
        ))}
      </div>
    </div>
  );
}
