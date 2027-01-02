'use client';

import {
  useCallback, useEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type ReactNode,
} from 'react';
import '../../styles/screens/kit.css';

// Shared pieces of the redesigned screens: icons, avatars, menus and the
// expanding search. Styles live in styles/screens/kit.css under `.qx`.

const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20.5 20.5l-4.3-4.3',
  close: 'M6 6l12 12M18 6 6 18',
  checks: 'm2.5 12.5 4.5 4.5L15 8M12 16l1 1 8.5-9',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9M10 20a2.3 2.3 0 0 0 4 0',
  screen: 'M5 4.5h14A1.5 1.5 0 0 1 20.5 6v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5zM9 20h6M12 16.5V20',
  chat: 'M21 11.5a8.38 8.38 0 0 1-9 8.36 8.5 8.5 0 0 1-3.4-.7L3 20l.84-5.6A8.38 8.38 0 0 1 12 3.14a8.38 8.38 0 0 1 9 8.36z',
  task: 'M8 3.5h8A4.5 4.5 0 0 1 20.5 8v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5zM8.5 12.2l2.4 2.4 4.6-5',
  flag: 'M5.5 21V4M5.5 5c4-2.5 8 2 13 0v9c-5 2-9-2.5-13 0',
  horn: 'M4 10v4a1 1 0 0 0 1 1h3l8 4V5L8 9H5a1 1 0 0 0-1 1zM19 9.5a4 4 0 0 1 0 5',
  smile: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM8.5 14s1.3 1.8 3.5 1.8 3.5-1.8 3.5-1.8M9 9.5h.01M15 9.5h.01',
  check: 'm5 12.5 4.5 4.5L19 7',
  open: 'M7 17 17 7M8.5 7H17v8.5',
  plus: 'M12 5v14M5 12h14',
  star: 'M12 3l2.75 5.6 6.15.9-4.45 4.35 1.05 6.15L12 17.1 6.5 20l1.05-6.15L3.1 9.5l6.15-.9z',
  alarm: 'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9v4l2.5 1.5M5 3 2.5 5.5M19 3l2.5 2.5',
  archive: 'M5 6.5h14M5 6.5v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-11M9 13h6',
  calendar: 'M7 4.5h10A3.5 3.5 0 0 1 20.5 8v9a3.5 3.5 0 0 1-3.5 3.5H7A3.5 3.5 0 0 1 3.5 17V8A3.5 3.5 0 0 1 7 4.5zM3.5 9.5h17M8 2.5v4M16 2.5v4',
  down: 'm6 9 6 6 6-6',
  up: 'm6 15 6-6 6 6',
  upload: 'M12 19V5M5.5 11.5 12 5l6.5 6.5',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  trash: 'M4.5 7h15M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6.5 7l.8 11.5A1.5 1.5 0 0 0 8.8 20h6.4a1.5 1.5 0 0 0 1.5-1.5L17.5 7M10 11v5M14 11v5',
  lock: 'M7.5 11h9a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  filter: 'M4 6.5h16M7 12h10M10 17.5h4',
  sliders: 'M4 7.5h10M18 7.5h2M4 16.5h2M10 16.5h10M16 5.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM8 14.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  pencil: 'M4 20l1-4L16.5 4.5a1.8 1.8 0 0 1 2.5 0l.5.5a1.8 1.8 0 0 1 0 2.5L8 19z',
  grid: 'M5 4.5h4.5V9H4.5V5zM14.5 4.5h5V9h-5zM4.5 14.5h5v5h-5zM14.5 14.5h5v5h-5z',
  folder: 'M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z',
  list: 'M8.5 6.5h12M8.5 12h12M8.5 17.5h12M4 6.5h.01M4 12h.01M4 17.5h.01',
  side: 'M6 4.5h12A2.5 2.5 0 0 1 20.5 7v10a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V7A2.5 2.5 0 0 1 6 4.5zM14.5 4.5v15',
  tray: 'M4 13.5 6.5 6h11l2.5 7.5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18zM4 13.5h4.5l1 2h5l1-2H20',
  link: 'M10 14a4 4 0 0 0 6 .4l2.5-2.5a4 4 0 0 0-5.6-5.6l-1 1M14 10a4 4 0 0 0-6-.4l-2.5 2.5a4 4 0 0 0 5.6 5.6l1-1',
  people: 'M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 19.5a6 6 0 0 1 12 0M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5a6 6 0 0 1 3 5',
  collapse: 'm11 7-5 5 5 5M18 7l-5 5 5 5',
  external: 'M11 5H7a2.5 2.5 0 0 0-2.5 2.5V17A2.5 2.5 0 0 0 7 19.5h9.5A2.5 2.5 0 0 0 19 17v-4M14.5 4.5h5v5M19.5 4.5l-8 8',
  expand: 'M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5l-6 6M4.5 19.5l6-6',
  home: 'M4 10.2a2 2 0 0 1 .75-1.56l6-4.8a2 2 0 0 1 2.5 0l6 4.8A2 2 0 0 1 20 10.2V17a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zM10 16h4',
  repeat: 'M16.5 3l3 3-3 3M4.5 12v-1a5 5 0 0 1 5-5h10M7.5 21l-3-3 3-3M19.5 12v1a5 5 0 0 1-5 5h-10',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2',
  doc: 'M8 3.5h6L19 8.5V18a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5M14 3.5v5h5M9 13h6M9 16.5h4',
  move: 'M5 12h14M13 6l6 6-6 6',
  copy: 'M9 8.5h9a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H9A1.5 1.5 0 0 1 7.5 19v-9A1.5 1.5 0 0 1 9 8.5zM16 8.5V5A1.5 1.5 0 0 0 14.5 3.5H6A1.5 1.5 0 0 0 4.5 5v9A1.5 1.5 0 0 0 6 15.5h1.5',
} as const;

const SOLID = {
  dots: 'M12 3.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM12 10.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM12 17.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z',
  dotsH: 'M5.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM18.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  play: 'M8 5.4v13.2a1 1 0 0 0 1.520.85l10.5-6.6a1 1 0 0 0 0-1.7L9.52 4.55A1 1 0 0 0 8 5.4z',
  stop: 'M8 4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z',
  pause: 'M7.5 5h1A1.5 1.5 0 0 1 10 6.5v11A1.5 1.5 0 0 1 8.5 19h-1A1.5 1.5 0 0 1 6 17.5v-11A1.5 1.5 0 0 1 7.5 5zM15.5 5h1A1.5 1.5 0 0 1 18 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-1a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 15.5 5z',
  caret: 'M5 7h8L9 11z',
} as const;

export type QIconName = keyof typeof PATHS | keyof typeof SOLID;

export function QIcon({ n, s = 18, w = 1.8, fill = false }: { n: QIconName; s?: number; w?: number; fill?: boolean }) {
  if (n in SOLID) {
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={SOLID[n as keyof typeof SOLID]} />
      </svg>
    );
  }
  return (
    <svg
      width={s} height={s} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor"
      strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d={PATHS[n as keyof typeof PATHS]} />
    </svg>
  );
}

/** Priority dot colours and names. Tasks without a priority have no dot. */
export const PRIORITY: Record<string, { label: string; color: string } | undefined> = {
  emergency: { label: 'Emergency', color: '#D6336C' },
  urgent: { label: 'Urgent', color: '#E5484D' },
  high: { label: 'High', color: '#F0A030' },
  normal: { label: 'Normal', color: '#4C82F7' },
  low: { label: 'Low', color: '#8A8A8A' },
};

/** Marks an element with a value-less data attribute only while `on`. */
export const flag = (on: unknown) => (on ? 'true' : undefined);

const PEOPLE_COLORS = ['#5B7BC0', '#A8658C', '#4E8A74', '#B07A45', '#6D6A8C', '#8A6B52', '#4C8296', '#9A5F5F'];

export function personColor(seed: string) {
  return PEOPLE_COLORS[Array.from(seed).reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) >>> 0, 7) % PEOPLE_COLORS.length];
}

export function QAvatar({
  name, seed, url, small = false, title, style,
}: { name?: string | null; seed?: string | null; url?: string | null; small?: boolean; title?: string; style?: CSSProperties }) {
  const label = name || 'Someone';
  return (
    <span className={small ? 'av s' : 'av'} title={title ?? label} style={{ background: personColor(seed || label), ...style }}>
      {url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} />
        : (label.trim()[0] || '?').toUpperCase()}
    </span>
  );
}

/** Closes on an outside press or Escape. Escape is swallowed so it does not also close the screen behind. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) closeRef.current();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return ref;
}

export type QMenuTrigger = { onClick: (e: React.MouseEvent) => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu' };

export function QMenu({
  trigger, children, left = false, className, menuClassName = 'mn', style, onOpenChange,
}: {
  trigger: (props: QMenuTrigger, open: boolean) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  left?: boolean;
  className?: string;
  menuClassName?: string;
  style?: CSSProperties;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const setOpen = useCallback((next: boolean) => { setOpenState(next); onOpenChange?.(next); }, [onOpenChange]);
  const close = useCallback(() => setOpen(false), [setOpen]);
  const ref = useDismiss(open, close);
  return (
    <div className={className ? `mw ${className}` : 'mw'} ref={ref}>
      {trigger({ onClick: (e) => { e.stopPropagation(); setOpen(!open); }, 'aria-expanded': open, 'aria-haspopup': 'menu' }, open)}
      {open && (
        <div className={left ? `${menuClassName} l` : menuClassName} style={style} onClick={(e) => e.stopPropagation()}>
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}

export function QMenuItem({
  icon, children, onClick, danger, selected, disabled,
}: { icon?: QIconName; children: ReactNode; onClick: () => void; danger?: boolean; selected?: boolean; disabled?: boolean }) {
  return (
    <button type="button" className={danger ? 'mi r' : 'mi'} onClick={onClick} disabled={disabled} aria-pressed={selected}>
      {icon && <QIcon n={icon} s={17} />}
      <span style={{ flex: 1, textAlign: 'left' }}>{children}</span>
      {selected && <QIcon n="check" s={16} w={2.2} />}
    </button>
  );
}

/** Search icon that opens into a field. `viewSearch` makes it the target of the "/" shortcut. */
export function QSearch({
  value, onChange, placeholder, size = 17, viewSearch = true,
}: { value: string; onChange: (v: string) => void; placeholder: string; size?: number; viewSearch?: boolean }) {
  const [openState, setOpen] = useState(false);
  const open = openState || !!value;
  const input = useRef<HTMLInputElement>(null);
  const reset = () => { onChange(''); setOpen(false); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    reset();
    input.current?.blur();
  };
  return (
    <div className="sr" data-o={flag(open)}>
      <button
        type="button" className="ic" title="Search" aria-label="Search"
        onClick={() => {
          if (open && !value) { setOpen(false); return; }
          setOpen(true);
          requestAnimationFrame(() => input.current?.focus());
        }}
      >
        <QIcon n="search" s={size} w={1.9} />
      </button>
      {/* Stays mounted while closed so the "/" shortcut can focus it open. */}
      <input
        ref={input}
        data-view-search={viewSearch ? 'true' : undefined}
        className={open ? undefined : 'shut'}
        placeholder={placeholder} aria-label={placeholder} value={value}
        tabIndex={open ? 0 : -1}
        onFocus={() => setOpen(true)}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {open && (
        <button type="button" className="ic xs" title="Clear search" aria-label="Clear search" onClick={reset}>
          <QIcon n="close" s={13} w={2.2} />
        </button>
      )}
    </div>
  );
}

export function QSegments<T extends string>({
  value, options, onChange, label,
}: { value: T; options: { key: T; label: ReactNode; count?: ReactNode }[]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="sg" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" role="tab" aria-selected={value === o.key} data-on={flag(value === o.key)} onClick={() => onChange(o.key)}>
          {o.label}{o.count !== undefined && <i>{o.count}</i>}
        </button>
      ))}
    </div>
  );
}
