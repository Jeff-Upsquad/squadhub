import { heldTaskCount, useHomeUpcoming } from './HomeUpcoming';
import type { MyTasksSummary } from '../../../hooks/useMyTasksSummary';
import { useNewTasks } from '../../../hooks/useNewTasks';
import { usePMStore } from '../../../stores/pmStore';
import { homeCardTasks } from '../../../lib/homeCards';
import { ArrowIcon } from './homeUi';

function truncate(s: string, n = 32) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// The counter tiles inside the Home dock: Today leads, the other four sit beside
// it. The sliders they open (DashboardListPanel / NewTasksPanel) are mounted by
// Home, outside the dock.
export default function DashboardStatRow({ data: buckets, isLoading: tasksLoading }: MyTasksSummary) {
  const setActiveDashboardTab = usePMStore((s) => s.setActiveDashboardTab);
  const setNewTasksOpen = usePMStore((s) => s.setNewTasksOpen);
  const { data: newTasks, isLoading: newLoading } = useNewTasks();

  const today = useHomeUpcoming(homeCardTasks(buckets, 'today'));
  const overdue = useHomeUpcoming(homeCardTasks(buckets, 'overdue'));
  const tomorrow = useHomeUpcoming(homeCardTasks(buckets, 'tomorrow'));
  const all = useHomeUpcoming(homeCardTasks(buckets, 'all'));
  const fresh = useHomeUpcoming(newTasks ?? []);
  const todayCount = today.active.length;

  const subtitle = (section: typeof today, empty: string, loading: boolean) => loading
    ? ''
    : heldTaskCount(section.upcoming.length, section.snoozed.length)
      || (section.active[0] ? truncate(section.active[0].title, 34) : empty);

  const small = [
    { key: 'overdue', name: 'Overdue', section: overdue, empty: 'All clear', loading: tasksLoading, open: () => setActiveDashboardTab('overdue') },
    { key: 'new', name: 'New Tasks', section: fresh, empty: 'All reviewed', loading: newLoading, open: () => setNewTasksOpen(true) },
    { key: 'tomorrow', name: 'Tomorrow', section: tomorrow, empty: 'Wide open', loading: tasksLoading, open: () => setActiveDashboardTab('tomorrow') },
    { key: 'all', name: 'All tasks', section: all, empty: 'Nothing assigned', loading: tasksLoading, open: () => setActiveDashboardTab('all') },
  ];

  return (
    <div className="nl-grid">
      <button type="button" className="nl-lead" onClick={() => setActiveDashboardTab('today')}>
        <span className="nl-name">Today</span>
        <span className="nl-count">
          <span><b className="t-stat">{tasksLoading ? '—' : todayCount}</b>{todayCount === 1 ? 'item' : 'items'}</span>
          <i aria-hidden="true"><ArrowIcon /></i>
        </span>
        <span className="nl-sub hr-ell">{subtitle(today, 'Nothing on your plate', tasksLoading)}</span>
      </button>
      <div className="nl-rest">
        {small.map((tile) => (
          <button key={tile.key} type="button" className="nl-row" onClick={tile.open}>
            <span className="nl-text">
              <span className="nl-name">{tile.name}{tile.key === 'new' && tile.section.active.length > 0 && <i aria-hidden="true" />}</span>
              <span className="nl-sub hr-ell" data-held={!!(tile.section.upcoming.length || tile.section.snoozed.length) || undefined}>{subtitle(tile.section, tile.empty, tile.loading)}</span>
            </span>
            <b className="t-stat" data-tone={tile.section.active.length === 0 ? 'none' : tile.key === 'overdue' ? 'late' : undefined}>{tile.loading ? '—' : tile.section.active.length}</b>
          </button>
        ))}
      </div>
    </div>
  );
}
