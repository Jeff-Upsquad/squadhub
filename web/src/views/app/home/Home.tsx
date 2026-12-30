import { useMemo } from 'react';
import { useMyTasksSummary } from '../../../hooks/useMyTasksSummary';
import HomeHero from './HomeHero';
import HomeTimer from './HomeTimer';
import TodayList from './TodayList';
import DashboardStatRow from './DashboardStatRow';
import DashboardListPanel from './DashboardListPanel';
import NewTasksPanel from './NewTasksPanel';
import SecondaryCardRow from './SecondaryCardRow';
import { useUnblockedTasks } from '../../../hooks/useUnblockedTasks';

// The single home view shown to every non-client user (internal staff and
// partners alike). Clients/client-staff get ClientDashboard instead — see
// MainLayout. This replaces the old per-role home views.
//
// Layout: greeting with the work clock top-right, the number tiles, the chips
// with the view controls, then the In progress tray and the lists. onOpenInbox is still passed by MainLayout,
// but the Inbox lives in the sidebar and rail now — kept in the signature so
// the caller doesn't churn.
export default function Home({ onOpenInbox: _onOpenInbox }: { onOpenInbox: () => void }) {
  return (
    <div className="sh-view hm-home tl tp h-full overflow-y-auto">
      <div className="hm-wrap">
        <HomeHero aside={<HomeTimer />} />
        <TodayList renderCards={(listedTaskIds) => <HomeCards listedTaskIds={listedTaskIds} />} />
      </div>
    </div>
  );
}

export function HomeCards({ listedTaskIds }: { listedTaskIds: ReadonlySet<string> }) {
  const { data, isLoading } = useMyTasksSummary(true, { includeOwnUnassigned: true });
  const unblocked = useUnblockedTasks({ data, isLoading });
  const buckets = useMemo(() => {
    if (!data) return undefined;
    const isUnlisted = (task: { id: string }) => !listedTaskIds.has(task.id);
    return {
      overdue: data.overdue.filter(isUnlisted),
      today: data.today.filter(isUnlisted),
      tomorrow: data.tomorrow.filter(isUnlisted),
      upcoming: data.upcoming.filter(isUnlisted),
      later: data.later.filter(isUnlisted),
      focused: (data.focused ?? []).filter(isUnlisted),
    };
  }, [data, listedTaskIds]);

  return (
    <>
      <DashboardStatRow data={buckets} isLoading={isLoading} />
      <DashboardListPanel data={buckets} isLoading={isLoading} />
      <NewTasksPanel />
      <SecondaryCardRow data={buckets} isLoading={isLoading} unblocked={unblocked} />
    </>
  );
}
