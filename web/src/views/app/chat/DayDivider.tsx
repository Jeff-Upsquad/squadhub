import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ChatIcon from './ChatIcon';

export function startOfDay(value: string | number | Date): Date {
  const d = new Date(value);
  d.setHours(0, 0, 0, 0);
  return d;
}

function shiftDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

/** "Today" / "Yesterday" / "Wednesday, December 23rd" (+ year when it isn't this one). */
export function formatDayLabel(day: Date): string {
  const today = startOfDay(Date.now());
  if (day.getTime() === today.getTime()) return 'Today';
  if (day.getTime() === shiftDays(today, -1).getTime()) return 'Yesterday';
  const weekday = day.toLocaleDateString('en-US', { weekday: 'long' });
  const month = day.toLocaleDateString('en-US', { month: 'long' });
  const year = day.getFullYear() === today.getFullYear() ? '' : `, ${day.getFullYear()}`;
  return `${weekday}, ${month} ${ordinal(day.getDate())}${year}`;
}

const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

interface JumpProps {
  /** Start-of-day timestamps that have loaded messages. */
  loadedDays: Set<number>;
  /** Older history exists that hasn't been loaded yet. */
  hasMore: boolean;
  /** Go to the first message on or after this start-of-day timestamp. */
  onJump: (dayStart: number) => void;
}

function JumpMenu({
  anchor,
  day,
  loadedDays,
  hasMore,
  onJump,
  onClose,
}: JumpProps & { anchor: HTMLElement; day: Date; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [month, setMonth] = useState<Date | null>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' });

  // Fixed + portaled so neither the scroller nor the card's rounded corners
  // clip it. Opens upward when the pill sits low in the window.
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const h = ref.current?.offsetHeight || 0;
    const below = window.innerHeight - r.bottom;
    const top = below < h + 16 && r.top > below ? r.top - h - 8 : r.bottom + 8;
    const left = Math.min(window.innerWidth - 300, Math.max(8, r.left + r.width / 2 - 146));
    setStyle({ top: Math.max(8, top), left });
  }, [anchor, month]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  const go = (d: Date | number) => {
    onJump(typeof d === 'number' ? d : d.getTime());
    onClose();
  };

  const today = startOfDay(Date.now());
  const yesterday = shiftDays(today, -1);
  // Weeks run Monday–Sunday, matching the calendar below.
  const lastWeek = shiftDays(today, -((today.getDay() + 6) % 7) - 7);
  const lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const first = loadedDays.size && !hasMore ? new Date(Math.min(...loadedDays)) : null;

  let body: React.ReactNode;
  if (!month) {
    const options: [string, string, Date | number][] = [
      ['Today', short(today), today],
      ['Yesterday', short(yesterday), yesterday],
      ['Last week', `From ${short(lastWeek)}`, lastWeek],
      ['Last month', lastMonth.toLocaleDateString('en-US', { month: 'long' }), lastMonth],
      ['First message', first ? short(first) : '', 0],
    ];
    body = (
      <>
        <small className="sqc-jump__title">Jump to</small>
        {options.map(([label, hint, target]) => (
          <button key={label} type="button" className="sqc-jump__option" onClick={() => go(target)}>
            <b>{label}</b>
            <em>{hint}</em>
          </button>
        ))}
        <hr />
        <button
          type="button"
          className="sqc-jump__option"
          onClick={() => setMonth(new Date(day.getFullYear(), day.getMonth(), 1))}
        >
          <b>Pick a specific date</b>
          <ChatIcon name="right" size={15} stroke={2.1} />
        </button>
      </>
    );
  } else {
    const blanks = (month.getDay() + 6) % 7;
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const isCurrentMonth = month.getFullYear() === today.getFullYear() && month.getMonth() === today.getMonth();
    const shiftMonth = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
    body = (
      <>
        <div className="sqc-jump__head">
          <button type="button" className="sqc-iconbtn" onClick={() => setMonth(null)} title="Back" aria-label="Back">
            <ChatIcon name="left" size={16} stroke={2.1} />
          </button>
          <b>{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</b>
          <button type="button" className="sqc-iconbtn" onClick={() => shiftMonth(-1)} title="Previous month" aria-label="Previous month">
            <ChatIcon name="left" size={16} stroke={2.1} />
          </button>
          <button type="button" className="sqc-iconbtn" onClick={() => shiftMonth(1)} disabled={isCurrentMonth} title="Next month" aria-label="Next month">
            <ChatIcon name="right" size={16} stroke={2.1} />
          </button>
        </div>
        <div className="sqc-jump__week" aria-hidden>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <i key={i}>{d}</i>)}
        </div>
        <div className="sqc-jump__grid">
          {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
          {Array.from({ length: count }, (_, i) => {
            const d = new Date(month.getFullYear(), month.getMonth(), i + 1);
            const has = loadedDays.has(d.getTime());
            return (
              <button
                key={i}
                type="button"
                disabled={d > today}
                data-today={d.getTime() === today.getTime() || undefined}
                data-has={has || undefined}
                aria-label={`${d.toLocaleDateString('en-US', { dateStyle: 'long' })}${has ? ', has messages' : ''}`}
                onClick={() => go(d)}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        <p>{hasMore ? 'A dot marks days with messages loaded so far.' : 'A dot marks days with messages.'}</p>
      </>
    );
  }

  return createPortal(
    <div ref={ref} className="sqc-portal sqc-jump" style={style} role="dialog" aria-label="Jump to a date" data-sqc-pop>
      {body}
    </div>,
    document.body,
  );
}

/** Sticky date pill at the top of each day; opens the "Jump to a date" menu. */
export default function DayDivider({ day, flash, ...jump }: JumpProps & { day: Date; flash?: boolean }) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="sqc-day-divider">
      <button
        ref={btnRef}
        type="button"
        className="sqc-day-divider__label"
        data-flash={flash || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Jump to a date"
        onClick={() => setOpen((v) => !v)}
      >
        {formatDayLabel(day)}
        <ChatIcon name="down" size={13} stroke={2.2} />
      </button>
      {open && btnRef.current && (
        <JumpMenu anchor={btnRef.current} day={day} {...jump} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
