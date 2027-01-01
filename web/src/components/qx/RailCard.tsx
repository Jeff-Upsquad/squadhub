'use client';

import { useEffect, type PointerEventHandler, type ReactNode } from 'react';
import { QIcon, type QIconName } from './index';
import '../../styles/screens/rail.css';

/** The large card that floats next to the icon rail while its icon is hovered. */
export default function RailCard({
  title, count, look, actions = [], onClose, onPointerEnter, onPointerLeave, className, children,
}: {
  title: string;
  count?: number;
  /** Root class of the card's own stylesheet, e.g. `qx-rin`. */
  look: string;
  actions?: { icon: QIconName; label: string; onClick: () => void; disabled?: boolean }[];
  onClose: () => void;
  onPointerEnter?: PointerEventHandler;
  onPointerLeave?: PointerEventHandler;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className={`qx qx-rail ${look} rail-layer`}>
      <section
        className={className ? `zc ${className}` : 'zc'} aria-label={title}
        onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}
      >
        <header className="zh">
          <h2>{title}{!!count && <i>{count}</i>}</h2>
          {actions.map((a) => (
            <button key={a.label} type="button" className="ic" title={a.label} aria-label={a.label} disabled={a.disabled} onClick={a.onClick}>
              <QIcon n={a.icon} s={a.icon === 'checks' ? 19 : 17} />
            </button>
          ))}
          <button type="button" className="ic" title="Close" aria-label="Close" onClick={onClose}><QIcon n="close" s={16} w={2} /></button>
        </header>
        {children}
      </section>
    </div>
  );
}
