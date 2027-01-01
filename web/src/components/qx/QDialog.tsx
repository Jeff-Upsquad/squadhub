'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { QIcon, useDismiss } from './index';
import '../../styles/screens/rail.css';

/** A centred dialog over the whole window. Closes on Escape or a press outside. */
export default function QDialog({ title, look = '', onClose, children }: {
  title: string;
  /** Root class of the screen's own stylesheet, e.g. `qx-docs`. */
  look?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useDismiss(true, onClose);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={`qx qx-rail dialog-layer ${look}`}>
      <div className="zm">
        <div className="zd sc" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
          <header>
            <h2 className="el">{title}</h2>
            <button type="button" className="ic" title="Close" aria-label="Close" onClick={onClose}><QIcon n="close" s={16} w={2} /></button>
          </header>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
