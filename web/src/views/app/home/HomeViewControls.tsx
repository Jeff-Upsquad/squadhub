import { useEffect, useRef, useState } from 'react';
import { usePMStore } from '../../../stores/pmStore';
import { GROUP_BY_OPTIONS } from '../../../lib/taskGrouping';
import { CalendarIcon, DotsIcon, ListIcon } from './homeUi';

export const SECONDARY_GROUP_SCOPE = 'home:focus-list:secondary';

/** Closes a popover on Escape or a press outside `ref`. */
export function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    // Capture, so a slider beneath doesn't also close on the same key press.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** List / calendar toggle and the two-level grouping menu for the My Home lists. */
export default function HomeViewControls() {
  const view = usePMStore((s) => s.todayListView);
  const setView = usePMStore((s) => s.setTodayListView);
  const groupBy = usePMStore((s) => s.todayListGroupBy);
  const setGroupBy = usePMStore((s) => s.setTodayListGroupBy);
  const stored = usePMStore((s) => s.groupByScope[SECONDARY_GROUP_SCOPE] ?? 'none');
  const setScoped = usePMStore((s) => s.setScopedGroupBy);
  const then = groupBy === 'none' || groupBy === stored ? 'none' : stored;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const toggleLabel = view === 'list' ? 'Switch to calendar view' : 'Switch to list view';

  return (
    <div className="hc-controls" ref={ref}>
      <button type="button" className="hs-pill" aria-label={toggleLabel} title={toggleLabel} onClick={() => setView(view === 'list' ? 'calendar' : 'list')}>
        {view === 'list' ? <CalendarIcon /> : <ListIcon />}
      </button>
      <button type="button" className="hs-pill" aria-label="Group tasks" title="Group tasks" aria-expanded={open} onClick={() => setOpen((v) => !v)}><DotsIcon /></button>
      {open && (
        <div className="hs-menu" role="group" aria-label="Task grouping">
          <div>
            <h3>Group by</h3>
            {GROUP_BY_OPTIONS.map((o) => (
              <button key={o.value} type="button" className="hs-opt" aria-pressed={groupBy === o.value} onClick={() => {
                setGroupBy(o.value);
                if (o.value === stored) setScoped(SECONDARY_GROUP_SCOPE, 'none');
              }}>{o.label}</button>
            ))}
          </div>
          <div>
            <h3>Then group by</h3>
            {GROUP_BY_OPTIONS.map((o) => (
              <button key={o.value} type="button" className="hs-opt" aria-pressed={then === o.value}
                disabled={o.value !== 'none' && (groupBy === 'none' || o.value === groupBy)}
                onClick={() => setScoped(SECONDARY_GROUP_SCOPE, o.value)}>{o.label}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
