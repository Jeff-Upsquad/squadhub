'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { QIcon } from './index';
import { useGoalDialogFocus } from '../../views/app/goals/useGoalDialogFocus';
import '../../styles/screens/windows.css';

// Menus and pickers that own the first Escape or outside press while open.
export const OPEN_MENU = '.qx-win .mn, .qx-task .mn, .lp-pop, body > .gw-pick > *, .stg-pop, .tp-pop, .ap-panel, .gl-pop, .dp-panel, .nt-menu';

/**
 * A centred window of the redesign, mounted on <body>. Escape closes only the
 * topmost window, and a press outside an open menu closes the menu alone.
 */
export default function QWindow({ label, width, onClose, children, className = '', front = false, locked = false }: {
  label: string;
  width: number;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** Above side panels and other windows, for questions. */
  front?: boolean;
  /** Ignores Escape and outside presses while work is in progress. */
  locked?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const menuWasOpen = useRef(false);
  const close = useRef(onClose);
  close.current = locked ? () => undefined : onClose;
  useGoalDialogFocus(panel);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector(OPEN_MENU)) return;
      const windows = document.querySelectorAll('.qx-win');
      if (windows[windows.length - 1] !== root.current) return;
      e.stopPropagation();
      close.current();
    };
    const down = () => { menuWasOpen.current = !!document.querySelector(OPEN_MENU); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', down, true);
    };
  }, []);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div ref={root} className={`qx qx-win${front ? ' front' : ''}`}>
      <div className="zm" onMouseDown={(e) => { if (e.target === e.currentTarget && !menuWasOpen.current) close.current(); }}>
        <div ref={panel} tabIndex={-1} className={`zd gw gw-win ${className}`} style={{ width }} role="dialog" aria-modal="true" aria-label={label}>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function QWindowHead({ title, sub, onClose, gap = 14 }: { title: ReactNode; sub?: ReactNode; onClose: () => void; gap?: number }) {
  return (
    <>
      <header style={{ marginBottom: gap }}>
        <h2>{title}</h2>
        <button type="button" className="ic" title="Close" aria-label="Close" onClick={onClose}><QIcon n="close" s={17} w={2} /></button>
      </header>
      {sub}
    </>
  );
}
