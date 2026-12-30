import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '@squadhub/shared';
import { usePMStore } from '../../../stores/pmStore';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useSwipeBack } from '../../../hooks/useSwipeBack';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { GROUP_BY_OPTIONS, collapseGroupedTasks, groupTasks, isGroupedRow, type GroupBy, type GroupedRow } from '../../../lib/taskGrouping';
import GroupedTaskRow from './GroupedTaskRow';
import HomeUndoBar from './HomeUndoBar';
import { HomeTile } from './HomeTaskRow';
import { useDismiss } from './HomeViewControls';
import { BackIcon, CheckIcon, ChevronIcon, CloseIcon } from './homeUi';

/**
 * Right-hand slider shared by the number tiles, the chips and Goals. On phones
 * it is a full screen with a back button, and lives on the body so the Home
 * underneath can slide aside (see `.mh-scroll` in mobile-home.css).
 */
export default function HomeSlider({ title, sub, alert, actions, closing, onClose, children }: {
  title: string; sub: ReactNode; alert?: string; actions?: ReactNode; closing?: boolean; onClose: () => void; children: ReactNode;
}) {
  const isMobile = useIsMobile();
  const swipe = useSwipeBack(onClose, isMobile);
  const slider = (
    <div className="sl-wrap slide-root tl tp" data-phone={isMobile || undefined} data-closing={closing || undefined}>
      <button type="button" className="sl-back slide-backdrop" tabIndex={-1} aria-label="Close" onClick={onClose} />
      <aside className="sl slide-panel" role="dialog" aria-label={title} {...swipe}>
        <div className="sl-head">
          {isMobile && <button type="button" className="sl-prev" aria-label="Back" onClick={onClose}><BackIcon /></button>}
          <div><h2 className="t-h3">{title}</h2><p className="t-num">{sub}{alert && <em> · {alert}</em>}</p></div>
          {actions}
          {!isMobile && (
            <>
              <span aria-hidden="true" className="sl-esc">esc</span>
              <button type="button" className="sl-x" aria-label="Close" title="Close" onClick={onClose}><CloseIcon /></button>
            </>
          )}
        </div>
        <div className="sl-body sh-view">{children}</div>
        <HomeUndoBar />
      </aside>
    </div>
  );
  return isMobile ? createPortal(slider, document.body) : slider;
}

export function GroupMenu({ value, onChange }: { value: GroupBy; onChange: (next: GroupBy) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  return (
    <div className="sl-group" ref={ref}>
      <button type="button" className="sl-pill" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span>Group</span>{GROUP_BY_OPTIONS.find((o) => o.value === value)?.label ?? 'None'}<ChevronIcon size={11} down />
      </button>
      {open && (
        <div className="sl-menu" role="group" aria-label="Group tasks by">
          {GROUP_BY_OPTIONS.map((o) => (
            <button key={o.value} type="button" className="sl-opt" aria-pressed={o.value === value} onClick={() => { onChange(o.value); setOpen(false); }}>{o.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SliderEmpty({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="sl-empty"><i aria-hidden="true"><CheckIcon size={24} width={2.2} /></i><span className="t-h5">{title}</span><span>{sub}</span></div>
  );
}

export function SliderLoading() {
  return <div className="tp-list" role="status" aria-label="Loading tasks"><div className="tp-skel" /><div className="tp-skel" /><div className="tp-skel" /></div>;
}

interface TileExtras { onOpen?: () => void; onAcknowledge?: () => void; acknowledged?: boolean; completeInResource?: boolean }

/** Tasks as tiles, grouped and with "Group tasks" containers stacked into one. */
export function TileList({ tasks, groupBy, moves = 'dates', onOpenContainer, extras }: {
  tasks: Task[]; groupBy: GroupBy; moves?: 'dates' | 'today';
  onOpenContainer: (c: GroupedRow['container']) => void;
  extras?: (task: Task) => TileExtras;
}) {
  const { data: taskTypes } = useTaskTypes();
  const isMobile = useIsMobile();
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setPeekTask = usePMStore((s) => s.setPeekTask);
  const fadingTaskIds = usePMStore((s) => s.fadingTaskIds);
  const groupedExpanded = usePMStore((s) => s.groupedExpanded);
  const toggleGroupedExpanded = usePMStore((s) => s.toggleGroupedExpanded);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const groups = useMemo(
    () => (groupBy === 'none' ? [{ key: 'all', label: '', tasks }] : groupTasks(tasks, groupBy, tz, fadingTaskIds, taskTypes)),
    [tasks, groupBy, tz, fadingTaskIds, taskTypes],
  );
  // The task opens over the slider, which stays behind it.
  const open = (id: string) => (isMobile ? setActiveTask(id) : setPeekTask(id));
  const tile = (t: Task, child = false) => {
    const more = extras?.(t);
    return <HomeTile key={t.id} task={t} child={child} moves={moves} {...more} onOpen={more?.onOpen ?? (() => open(t.id))} />;
  };
  return (
    <div className="tp-list">
      {groups.map((g) => (
        <div className="tp-group" key={g.key}>
          {g.label && <h3 className="tp-label">{g.label} <span className="t-num">{g.tasks.length}</span></h3>}
          {collapseGroupedTasks(g.tasks).map((item) => (isGroupedRow(item) ? (
            <GroupedTaskRow key={`grp:${item.key}`} variant="tile" row={item} expanded={!!groupedExpanded[item.key]}
              onToggle={() => toggleGroupedExpanded(item.key)} onOpenContainer={onOpenContainer} renderChild={(t) => tile(t, true)} />
          ) : tile(item)))}
        </div>
      ))}
    </div>
  );
}
