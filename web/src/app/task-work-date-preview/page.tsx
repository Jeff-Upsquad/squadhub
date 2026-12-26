'use client';

import { useState } from 'react';
import type { Task } from '@squadhub/shared';
import { matchesOverviewTile, overviewDay, type OverviewTile } from '../../lib/taskOverviewTiles';
import TaskOverviewHeader from '../../views/app/pm/TaskOverviewHeader';
import TaskRow from '../../views/app/pm/TaskRow';

export default function TaskWorkDatePreview() {
  const [tile, setTile] = useState<OverviewTile>('urgent');
  const [query, setQuery] = useState('');
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const samples: Pick<Task, 'id' | 'title' | 'priority' | 'work_date'>[] = [
    { id: '1', title: 'Review the partner payment changes', priority: 'urgent', work_date: overviewDay(tomorrow.toISOString(), timeZone) },
    { id: '2', title: 'Verify the billing status labels', priority: 'urgent', work_date: overviewDay(tomorrow.toISOString(), timeZone) },
    { id: '3', title: 'Check the release checklist', priority: 'high', work_date: overviewDay(now.toISOString(), timeZone) },
  ];
  const tasks: Task[] = samples.map((task, position) => ({
    ...task,
    list_id: 'preview',
    parent_task_id: null,
    description: null,
    status_id: 'preview-open',
    position,
    due_date: null,
    start_date: null,
    focused_at: null,
    snoozed_until: null,
    task_type_id: null,
    time_estimate: null,
    time_tracked: 0,
    metadata: {},
    display_number: null,
    created_by: 'preview',
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  }));

  const visible = tasks.filter((task) =>
    matchesOverviewTile(task, tile, timeZone, now) && task.title.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <TaskOverviewHeader title="Development" tasks={tasks} timeZone={timeZone} query={query}
        onQueryChange={setQuery} tile={tile} onTileChange={setTile} />
      <section className="tov-card p-4" aria-label="Sample tasks">
        {visible.map((task) => (
          <TaskRow key={task.id} task={task} listId={task.list_id} statuses={[]} canEdit={false}
            columns={['priority', 'workDate']} onStatusChange={() => {}} />
        ))}
        {visible.length === 0 && <p>No matching tasks.</p>}
      </section>
    </main>
  );
}
