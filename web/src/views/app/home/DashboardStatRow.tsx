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

  const newCount = newTasks?.length ?? 0;
  const todayTasks = homeCardTasks(buckets, 'today');
  const overdueTasks = homeCardTasks(buckets, 'overdue');
  const tomorrowTasks = homeCardTasks(buckets, 'tomorrow');
  const allTasks = homeCardTasks(buckets, 'all');
  const todayCount = todayTasks.length;
  const overdueCount = overdueTasks.length;
  const tomorrowCount = tomorrowTasks.length;
  const allCount = allTasks.length;

  const newDelta = newLoading
    ? ''
    : newCount === 0
      ? 'All reviewed'
      : newTasks?.[0]?.title
        ? truncate(newTasks[0].title, 34)
        : `${newCount} to review`;

  const todayDelta = tasksLoading
    ? ''
    : todayCount === 0
      ? 'Nothing on your plate'
      : todayTasks[0]?.title
        ? truncate(todayTasks[0].title, 34)
        : `${todayCount} items`;

  const overdueDelta = tasksLoading
    ? ''
    : overdueCount === 0
      ? 'All clear'
      : overdueTasks[0]?.title
        ? truncate(overdueTasks[0].title, 34)
        : `${overdueCount} items`;

  const tomorrowDelta = tasksLoading
    ? ''
    : tomorrowCount === 0
      ? 'Wide open'
      : tomorrowTasks[0]?.title
        ? truncate(tomorrowTasks[0].title, 34)
        : `${tomorrowCount} items`;

  const allDelta = tasksLoading
    ? ''
    : allCount === 0
      ? 'Nothing assigned'
      : allTasks[0]?.title
        ? truncate(allTasks[0].title, 34)
        : `${allCount} items`;

  const small = [
    { key: 'overdue', name: 'Overdue', sub: overdueDelta, count: overdueCount, loading: tasksLoading, open: () => setActiveDashboardTab('overdue') },
    { key: 'new', name: 'New Tasks', sub: newDelta, count: newCount, loading: newLoading, open: () => setNewTasksOpen(true) },
    { key: 'tomorrow', name: 'Tomorrow', sub: tomorrowDelta, count: tomorrowCount, loading: tasksLoading, open: () => setActiveDashboardTab('tomorrow') },
    { key: 'all', name: 'All tasks', sub: allDelta, count: allCount, loading: tasksLoading, open: () => setActiveDashboardTab('all') },
  ];

  return (
    <div className="nl-grid">
      <button type="button" className="nl-lead" onClick={() => setActiveDashboardTab('today')}>
        <span className="nl-name">Today</span>
        <span className="nl-count">
          <span><b className="t-stat">{tasksLoading ? '—' : todayCount}</b>{todayCount === 1 ? 'item' : 'items'}</span>
          <i aria-hidden="true"><ArrowIcon /></i>
        </span>
        <span className="nl-sub hr-ell">{todayDelta}</span>
      </button>
      <div className="nl-rest">
        {small.map((tile) => (
          <button key={tile.key} type="button" className="nl-row" onClick={tile.open}>
            <span className="nl-text">
              <span className="nl-name">{tile.name}{tile.key === 'new' && tile.count > 0 && <i aria-hidden="true" />}</span>
              <span className="nl-sub hr-ell">{tile.sub}</span>
            </span>
            <b className="t-stat" data-tone={tile.count === 0 ? 'none' : tile.key === 'overdue' ? 'late' : undefined}>{tile.loading ? '—' : tile.count}</b>
          </button>
        ))}
      </div>
    </div>
  );
}
