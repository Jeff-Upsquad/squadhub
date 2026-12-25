import { showsInHomeCard, type Task } from '@squadhub/shared';
import type { MyTasksBuckets } from '../hooks/useMyTasksSummary';
import type { DashboardTab } from '../stores/pmStore';

/** Tasks listed in a My Home counter card. Repeating tasks can opt out of any. */
export function homeCardTasks(data: MyTasksBuckets | undefined, card: DashboardTab): Task[] {
  if (!data) return [];
  const tasks = card === 'all'
    ? [...data.overdue, ...data.today, ...data.tomorrow, ...data.upcoming, ...data.later]
    : data[card] ?? [];
  return tasks.filter((t) => showsInHomeCard(t, card));
}
