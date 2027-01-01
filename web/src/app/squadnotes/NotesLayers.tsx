'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { personColor } from '@/components/qx';
import NotesIcon from './NotesIcon';

// Menus and sheets. Both are mounted on the app root, so they take its colours
// and are never cut off by a scrolling pane.

const root = () => document.querySelector('.sn-app') ?? document.body;
const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled)';

/** True while a menu, sheet or question is open and should get Escape first. */
export const layerOpen = () => !!document.querySelector('.sn-pop, .sn-sheet, .qx-win, .sh-slash-menu, .sh-url-chooser');

function useLayer(close: () => void, modal = false) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const box = panel.current;
    if (box && !box.contains(document.activeElement)) {
      (modal ? box : box.querySelector<HTMLElement>(FOCUSABLE) ?? box).focus({ preventScroll: true });
    }
    const key = (event: KeyboardEvent) => {
      // A question opened from here sits on top and answers first.
      if (document.querySelector('.qx-win')) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
      } else if (event.key === 'Tab' && modal && box) {
        const controls = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE));
        const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
        if (!controls.length || document.activeElement === edge || !box.contains(document.activeElement)) {
          event.preventDefault();
          controls[event.shiftKey ? controls.length - 1 : 0]?.focus();
        }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      const active = document.activeElement;
      if (before?.isConnected && (!active || active === document.body || box?.contains(active))) {
        before.focus({ preventScroll: true });
      }
    };
  }, [modal]);
  return panel;
}

type PopoverTrigger = { onClick: () => void; 'aria-expanded': boolean };

export function NotesPopover({ label, width, align = 'left', trigger, children }: {
  label: string;
  width: number;
  align?: 'left' | 'right';
  trigger: (props: PopoverTrigger) => ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  // The wrapper has no box of its own, so the button inside is what gets measured.
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <span ref={anchor} className="sn-anchor" data-open={open || undefined}>
      {trigger({ onClick: () => setOpen((value) => !value), 'aria-expanded': open })}
      {open && (
        <PopoverPanel label={label} width={width} align={align} anchor={anchor.current?.firstElementChild ?? null} onClose={() => setOpen(false)}>
          {children(() => setOpen(false))}
        </PopoverPanel>
      )}
    </span>
  );
}

function PopoverPanel({ label, width, align, anchor, onClose, children }: {
  label: string; width: number; align: 'left' | 'right'; anchor: Element | null; onClose: () => void; children: ReactNode;
}) {
  const panel = useLayer(onClose);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const put = () => {
      if (!anchor || !panel.current) return;
      const box = anchor.getBoundingClientRect();
      const height = panel.current.offsetHeight;
      const left = align === 'left' ? box.left : box.right - width;
      const below = box.bottom + 6;
      const top = below + height > window.innerHeight - 8 && box.top - height - 6 > 8 ? box.top - height - 6 : below;
      setPlace({ top, left: Math.max(8, Math.min(left, window.innerWidth - width - 8)) });
    };
    put();
    window.addEventListener('resize', put);
    return () => window.removeEventListener('resize', put);
  }, [align, anchor, panel, width]);
  return createPortal(
    <>
      <div className="sn-pop-scrim" onClick={onClose} />
      <div ref={panel} tabIndex={-1} className="sn-pop" role="group" aria-label={label} style={{ width, ...place }}>{children}</div>
    </>,
    root(),
  );
}

/** A centred window on a computer, a sheet from the bottom on a phone. */
export function NotesSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panel = useLayer(onClose, true);
  return createPortal(
    <div className="sn-sheet">
      <div className="sn-sheet__scrim" onClick={onClose} />
      <div ref={panel} tabIndex={-1} className="sn-sheet__panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sn-sheet__grip" aria-hidden="true" />
        <header>
          <h2>{title}</h2>
          <button type="button" className="sn-ib" aria-label="Close" onClick={onClose}><NotesIcon n="close" s={20} /></button>
        </header>
        {children}
      </div>
    </div>,
    root(),
  );
}

export function NotesAvatar({ name, seed, url, size }: { name: string; seed: string; url?: string | null; size: number }) {
  return (
    <span className="sn-av" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.42, background: personColor(seed) }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" /> : (name.trim()[0] || '?').toUpperCase()}
    </span>
  );
}
