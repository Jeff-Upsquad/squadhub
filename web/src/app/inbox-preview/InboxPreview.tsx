'use client';

import { useEffect, useState } from 'react';
import InboxView, { type Notification } from '../../views/app/InboxView';
import GlobalTaskDetailPanel from '../../views/app/home/GlobalTaskDetailPanel';
import { installPreviewApi } from '../day-planner-preview/mockApi';

const tasks = [
  { id: 'inbox-launch', title: 'Review the launch checklist', description: 'Confirm the release notes and review the rollout plan before launch.' },
  { id: 'inbox-copy', title: 'Update the onboarding copy', description: 'Apply the feedback from the latest onboarding review.' },
];

export default function InboxPreview() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const notifications = tasks.map((task): Notification => ({
      id: `notification-${task.id}`,
      user_id: 'u-me',
      type: 'task_assigned',
      reference_id: task.id,
      reference_type: 'task',
      actor_id: null,
      actor: null,
      title: task.title,
      body: 'Assigned to you',
      metadata: { task_id: task.id },
      is_read: false,
      created_at: new Date().toISOString(),
    }));

    installPreviewApi(tasks, {
      respond(method, path, body) {
        if (method === 'get' && path === '/notifications') return notifications;
        if (path === '/notifications/read-conversation' || path === '/notifications/mark-all-read' || method === 'patch' && path.startsWith('/notifications/')) {
          for (const notification of notifications) {
            if (
              path === '/notifications/mark-all-read' ||
              notification.reference_id === body.task_id ||
              path === `/notifications/${notification.id}/read`
            ) notification.is_read = true;
          }
          return {};
        }
        return undefined;
      },
    });
    setReady(true);
  }, []);

  if (!ready) return null;

  return (
    <main style={{ height: '100dvh' }}>
      <InboxView />
      <GlobalTaskDetailPanel />
    </main>
  );
}
