import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toLocalDateKey } from '../../../lib/formatDuration';
import { focusBucketForMinute } from '../../../lib/focusBuckets';
import { placeName, shortDate, slotOf, type MoveDay, type MovePlace, type MoveSlot } from './homeMove';
import { ChevronIcon } from './homeUi';

const SLOTS: { slot: MoveSlot; name: string; hint: string }[] = [
  { slot: 'evening', name: 'Evening', hint: 'after 3 PM' },
  { slot: 'night', name: 'Night', hint: 'after 7 PM' },
];
const TIMES: { slot: MoveSlot | null; name: string; hint: string }[] = [{ slot: null, name: 'Any time', hint: 'Focus list' }, ...SLOTS];
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const WIDTH = 256;
const GAP = 4;
const EDGE = 8;

export interface MoveAction { label: string; danger?: boolean; onPick: () => void }

interface CalendarDraft { date: Date | null; slot: MoveSlot | null; time: string }

/** The calendar's choice as a day to move to. An exact time also decides Evening or Night. */
function draftPlace({ date, slot, time }: CalendarDraft): { day: MoveDay; slot: MoveSlot | null } | null {
  if (!date) return null;
  const at = new Date(date);
  let name = shortDate(at);
  if (time) {
    const [hours, minutes] = time.split(':').map(Number);
    at.setHours(hours, minutes, 0, 0);
    name += ` · ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    slot = slotOf(focusBucketForMinute(hours * 60 + minutes));
  }
  const iso = at.toISOString();
  return { day: { name, iso, key: toLocalDateKey(iso), timed: !!time }, slot };
}

/**
 * The Move menu, opened at the button that was clicked: a day, that day's
 * Evening or Night, or any date and time.
 */
export default function MovePicker({ anchor, days, current, onPick, onAim, onClose, slots = true, actions = [], label }: {
  anchor: HTMLElement; days: MoveDay[]; current: MovePlace | null;
  onPick: (day: MoveDay, slot: MoveSlot | null) => void;
  /** Names the place being pointed at, so the row can preview it. */
  onAim?: (name: string | null) => void;
  onClose: () => void;
  /** Off for rows that only reschedule. */
  slots?: boolean; actions?: MoveAction[]; label: string;
}) {
  const today = days[0].key;
  // Tomorrow and Weekend can be the same date; mark only the first.
  const at = days.find((d) => d.key === current?.key);
  const elsewhere = !!current && !at && current.key > today;

  const popRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<'menu' | 'calendar'>('menu');
  const [turned, setTurned] = useState(false);
  const [height, setHeight] = useState<number>();
  const [closing, setClosing] = useState(false);
  const [aim, setAim] = useState<{ day: MoveDay; slot: MoveSlot | null } | null>(null);
  const [chosen, setChosen] = useState<{ day: MoveDay; slot: MoveSlot | null } | null>(null);
  const [draft, setDraft] = useState<CalendarDraft>(() => ({
    date: elsewhere ? new Date(`${current.key}T00:00:00`) : null, slot: elsewhere ? current.slot : null, time: '',
  }));
  const [month, setMonth] = useState(() => {
    const d = draft.date ?? new Date(`${today}T00:00:00`);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  // ── closing ──
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pending = useRef<(() => void) | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const isClosing = useRef(false);
  // The choice is saved once the menu has gone, because saving can unmount the row.
  const finish = useCallback(() => {
    const act = pending.current;
    pending.current = null;
    closeRef.current();
    act?.();
  }, []);
  const close = useCallback((act: (() => void) | null = null) => {
    if (isClosing.current) return;
    isClosing.current = true;
    pending.current = act;
    if (popRef.current?.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }
    // After a choice, hold a beat so its mark is seen.
    const wait = act ? 130 : 0;
    timers.current = [setTimeout(() => setClosing(true), wait), setTimeout(finish, wait + 150)];
  }, [anchor, finish]);
  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    // Unmounted mid-animation: the choice still counts.
    const act = pending.current;
    pending.current = null;
    act?.();
  }, []);

  useEffect(() => {
    popRef.current?.focus({ preventScroll: true });
    const width = window.innerWidth;
    const inside = (e: Event) => e.target instanceof Node && !!popRef.current?.contains(e.target);
    const onAnchor = (e: Event) => e.target instanceof Node && anchor.contains(e.target);
    const onDown = (e: Event) => { if (!inside(e) && !onAnchor(e)) close(); };
    // The button that opened the menu closes it, with the same animation.
    const onClick = (e: Event) => { if (onAnchor(e)) { e.stopPropagation(); close(); } };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    const onScroll = (e: Event) => { if (!inside(e)) close(); };
    // A phone keyboard changes only the height.
    const onResize = () => { if (window.innerWidth !== width) close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [anchor, close]);

  // ── placement ──
  // Room is measured for the taller calendar, so switching views never moves the menu.
  const [place] = useState(() => {
    const rect = anchor.getBoundingClientRect();
    const tallest = window.matchMedia('(pointer: coarse)').matches ? 432 : 320;
    const left = Math.max(EDGE, Math.min(rect.left - 10, window.innerWidth - WIDTH - EDGE));
    const originX = rect.left + rect.width / 2 - left;
    const below = rect.bottom + GAP;
    if (below + tallest + EDGE <= window.innerHeight) return { left, top: below, transformOrigin: `${originX}px 0` };
    if (rect.top - GAP - tallest >= EDGE) return { left, bottom: window.innerHeight - rect.top + GAP, transformOrigin: `${originX}px 100%` };
    return { left, top: Math.max(EDGE, window.innerHeight - tallest - EDGE), transformOrigin: `${originX}px 0` };
  });
  // Padding and border sit outside the measured view.
  useLayoutEffect(() => { if (viewRef.current) setHeight(viewRef.current.offsetHeight + 14); }, [view]);

  // ── preview in the row ──
  const picked = draftPlace(draft);
  const aimed = chosen ?? (view === 'menu' ? aim : picked);
  const aimName = aimed ? placeName(aimed.day, aimed.slot) : null;
  const aimRef = useRef(onAim);
  aimRef.current = onAim;
  useEffect(() => { aimRef.current?.(aimName); }, [aimName]);
  useEffect(() => () => aimRef.current?.(null), []);

  const choose = (day: MoveDay, slot: MoveSlot | null) => {
    if (isClosing.current) return;
    setChosen({ day, slot });
    close(() => onPick(day, slot));
  };
  const turnTo = (next: 'menu' | 'calendar') => {
    setView(next);
    setTurned(true);
    setAim(null);
    // The button that was pressed goes away with its view.
    popRef.current?.focus({ preventScroll: true });
  };
  const on = (day: MoveDay, slot: MoveSlot | null) => (chosen ? chosen.day === day && chosen.slot === slot : day === at && current?.slot === slot);
  const spot = (day: MoveDay, slot: MoveSlot | null) => ({
    type: 'button' as const,
    'aria-pressed': on(day, slot),
    onClick: () => choose(day, slot),
    onMouseEnter: () => setAim({ day, slot }),
    onFocus: () => setAim({ day, slot }),
  });

  const lead = (month.getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - lead + i));
  const turnMonth = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const firstMonth = toLocalDateKey(month.toISOString()).slice(0, 7) <= today.slice(0, 7);
  const draftKey = draft.date && toLocalDateKey(draft.date.toISOString());

  return createPortal(
    <div
      ref={popRef} tabIndex={-1} role="dialog" aria-label={label} className="tl mv-pop" data-closing={closing || undefined}
      style={{ ...place, width: WIDTH, height }}
      // React events still bubble to the row that rendered this.
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
    >
      {view === 'menu' ? (
        <div key="menu" ref={viewRef} className="mv-view" data-turn={turned ? 'back' : undefined}>
          {days.map((day) => (
            <div key={day.name} role="group" aria-label={day.name} className="mv-row" data-here={day === at || undefined}
              data-aim={aim?.day === day || undefined} onMouseLeave={() => setAim(null)}>
              <button {...spot(day, null)} className="mv-pick mv-day">{day.name}<span className="mv-date t-num">{shortDate(new Date(day.iso))}</span></button>
              {slots && SLOTS.map(({ slot, name, hint }) => (
                <button key={slot} {...spot(day, slot)} className="mv-pick mv-slot" title={hint} aria-label={`${day.name} ${slot}, ${hint}`}>{name}</button>
              ))}
            </div>
          ))}
          <button type="button" className="mv-pick mv-day mv-more" aria-pressed={elsewhere && !chosen} onFocus={() => setAim(null)} onClick={() => turnTo('calendar')}>
            Pick date &amp; time<ChevronIcon />
          </button>
          {actions.length > 0 && <div className="mv-rule" />}
          {actions.map((a) => (
            <button key={a.label} type="button" className="mv-pick mv-act" data-danger={a.danger || undefined} onFocus={() => setAim(null)} onClick={() => close(a.onPick)}>{a.label}</button>
          ))}
        </div>
      ) : (
        <div key="calendar" ref={viewRef} className="mv-view" data-turn="in">
          <div className="mv-head">
            <button type="button" className="mv-pick mv-back" onClick={() => turnTo('menu')}><ChevronIcon className="mv-flip" />Back</button>
            <span aria-live="polite">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
            <button type="button" className="mv-pick mv-turn" aria-label="Previous month" disabled={firstMonth} onClick={() => turnMonth(-1)}><ChevronIcon className="mv-flip" /></button>
            <button type="button" className="mv-pick mv-turn" aria-label="Next month" onClick={() => turnMonth(1)}><ChevronIcon /></button>
          </div>
          <div aria-hidden="true" className="mv-cal mv-week">{WEEKDAYS.map((d, i) => <span key={i}>{d}</span>)}</div>
          <div className="mv-cal t-num">
            {cells.map((d) => {
              const key = toLocalDateKey(d.toISOString());
              return (
                <button key={key} type="button" className="mv-pick mv-cell" disabled={key < today} aria-pressed={key === draftKey}
                  aria-current={key === today ? 'date' : undefined} data-out={d.getMonth() !== month.getMonth() || undefined}
                  aria-label={d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                  onClick={() => { setDraft((p) => ({ ...p, date: d })); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>{d.getDate()}</button>
              );
            })}
          </div>
          <div className="mv-rule" />
          {slots && (
            <div role="group" aria-label="Time of day" className="mv-times">
              {TIMES.map(({ slot, name, hint }) => (
                <button key={name} type="button" className="mv-pick mv-time" title={hint} aria-pressed={!draft.time && draft.slot === slot}
                  onClick={() => setDraft((p) => ({ ...p, slot, time: '' }))}>{name}</button>
              ))}
            </div>
          )}
          <div className="mv-set">
            <input type="time" aria-label="Exact time" value={draft.time} data-set={!!draft.time || undefined} onChange={(e) => { const time = e.target.value; setDraft((p) => ({ ...p, time })); }} />
            <button type="button" className="mv-go" disabled={!picked} onClick={() => picked && choose(picked.day, picked.slot)}>Move</button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
