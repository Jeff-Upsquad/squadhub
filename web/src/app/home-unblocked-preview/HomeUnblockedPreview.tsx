'use client';

import { useEffect, useState } from 'react';
import Home from '../../views/app/home/Home';
import GlobalTaskDetailPanel from '../../views/app/home/GlobalTaskDetailPanel';
import GlobalTaskPeekPanel from '../../views/app/home/GlobalTaskPeekPanel';
import { installPreviewApi } from '../day-planner-preview/mockApi';

const sampleTasks = [
  {
    id: 'preview-build-release',
    title: 'Prepare the Android release build',
    description: 'The Google developer account is ready. Prepare the signed release build for QA.',
    status: 'unblocked',
    metadata: { dependency_unblocked_at: '2026-12-20T10:00:00.000Z' },
  },
  {
    id: 'preview-update-copy',
    title: 'Update the onboarding copy',
    description: 'The product team approved the onboarding flow. Update the copy for the approved screens.',
    status: 'in_progress',
    metadata: { dependency_unblocked_at: '2026-12-20T09:30:00.000Z', auto_unblocked_stage: 'in_progress' },
  },
  {
    id: 'preview-wireframes',
    title: 'Review the mobile wireframes',
    description: 'The design team shared the latest wireframes. Review the mobile layouts before QA starts.',
    status: 'unblocked',
    metadata: { dependency_unblocked_at: '2026-12-20T09:00:00.000Z' },
  },
];

export default function HomeUnblockedPreview() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    installPreviewApi(sampleTasks, { includeExtraTasksOnHome: true });
    setReady(true);
  }, []);

  if (!ready) return null;

  return (
    <main style={{ height: '100dvh', background: 'var(--surface)' }}>
      <Home onOpenInbox={() => {}} />
      <GlobalTaskDetailPanel />
      <GlobalTaskPeekPanel />
    </main>
  );
}
