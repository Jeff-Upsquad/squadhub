import type { ReactNode } from 'react';
import { PanelIcon } from './PanelIcon';
import type { PanelTab } from './services/panels';

const TABS: { key: PanelTab; label: string }[] = [
  { key: 'timer', label: 'Timer' },
  { key: 'add', label: 'Add task' },
  { key: 'tray', label: 'Tray' },
];

/** Tabs on the left wing, status on the right, and clear space for the notch between. */
export function PanelHeader({ tab, onTab, trayCount = 0, onCollapse, collapseLabel, children }: {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  trayCount?: number;
  onCollapse: () => void;
  collapseLabel: string;
  children?: ReactNode;
}) {
  return (
    <header className="cw-head">
      <div className="cw-wing" role="tablist" aria-label="Companion views">
        {TABS.map(({ key, label }) => (
          <button key={key} type="button" role="tab" className="cw-tab" aria-selected={tab === key} onClick={() => onTab(key)}>
            <PanelIcon name={key} size={15} />
            {label}
            {key === 'tray' && trayCount > 0 && <span className="cw-badge">{trayCount}</span>}
          </button>
        ))}
      </div>
      <div className="cw-notch-gap" />
      <div className="cw-wing cw-wing-right">
        {children}
        <button type="button" className="cw-round" onClick={onCollapse} title={collapseLabel} aria-label={collapseLabel}>
          <PanelIcon name="collapse" />
        </button>
      </div>
    </header>
  );
}

export function StopButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="cw-stop" onClick={onClick} disabled={disabled} title="Stop the session">
      <PanelIcon name="stop" size={13} /> Stop
    </button>
  );
}
