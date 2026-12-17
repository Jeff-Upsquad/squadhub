'use client';

import { useEffect, useState } from 'react';
import { installPreviewApi } from '../day-planner-preview/mockApi';
import TodayList from '../../views/app/home/TodayList';
import GlobalTaskDetailPanel from '../../views/app/home/GlobalTaskDetailPanel';
import ListPage from '../../views/app/pm/ListPage';
import FolderPage from '../../views/app/pm/FolderPage';
import SpacePage from '../../views/app/pm/SpacePage';

const views = ['Home Focus', 'List', 'Folder', 'Space'] as const;

export default function SnoozePreview() {
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<(typeof views)[number]>('Home Focus');

  useEffect(() => {
    installPreviewApi();
    setReady(true);
  }, []);

  if (!ready) return null;

  return (
    <main className="sh-view flex min-w-0 flex-col" style={{ height: '100dvh', background: 'var(--surface)' }}>
      <header className="task-snooze-tabs" aria-label="Preview views">
        {views.map((name) => (
          <button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>
        ))}
      </header>
      {view === 'Home Focus' && (
        <div className="sh-view hm-home flex-1 overflow-y-auto">
          <div className="hm-wrap">
            <TodayList renderCards={() => null} />
          </div>
        </div>
      )}
      {view === 'List' && <ListPage listId="l-web" spaceId="sp-product" />}
      {view === 'Folder' && <FolderPage folderId="f-preview" />}
      {view === 'Space' && <SpacePage spacePageId="sp-product" />}
      <GlobalTaskDetailPanel />
    </main>
  );
}
