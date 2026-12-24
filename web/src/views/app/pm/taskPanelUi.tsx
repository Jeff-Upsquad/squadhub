import type { ReactNode } from 'react';

// Small pieces of the desktop task panel. Styles: styles/task-panel.css.

export function PanelIcon({ d, size = 15, weight = 2 }: { d: string; size?: number; weight?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** One card of the panel. With `onToggle` the title folds it. */
export function PanelSection({ title, open = true, onToggle, count, progress, extra, action, compact, order, children }: {
  title: string;
  open?: boolean;
  onToggle?: () => void;
  count?: ReactNode;
  /** 0–1: draws the small progress bar beside the count. */
  progress?: number;
  /** Anything else that sums the section up, after the bar. */
  extra?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  order?: number;
  children: ReactNode;
}) {
  return (
    <section className={`tx-card${compact ? ' tx-k2' : ''}`} style={order ? { order } : undefined}>
      <div className="tx-sh">
        {onToggle ? (
          <button type="button" className="tx-tg" data-open={open || undefined} aria-expanded={open} onClick={onToggle}>
            <h3>{title}</h3>
            <PanelIcon d="m6 9 6 6 6-6" size={13} weight={2.2} />
          </button>
        ) : <h3>{title}</h3>}
        {count != null && <span className="tx-n">{count}</span>}
        {progress != null && <span className="tx-bar" aria-hidden><i style={{ width: `${progress * 100}%` }} /></span>}
        {extra}
        {action}
      </div>
      {children}
    </section>
  );
}
