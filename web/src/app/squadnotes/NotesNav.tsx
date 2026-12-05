'use client';

import type { NoteTreeItem } from '@/views/app/notes/types';
import { initials } from '@/views/app/notes/noteColor';
import { useAuthStore } from '@/stores/authStore';
import NotesFolderTree from './NotesFolderTree';
import NotesThemePicker from './NotesThemePicker';

export type NotesMode = 'all' | 'recent' | 'shared' | 'folder';

type IconName =
  | 'notes' | 'clock' | 'share' | 'trash' | 'chevron'
  | 'reload' | 'collapse' | 'external';

function Icon({ name }: { name: IconName }) {
  const common = {
    viewBox: '0 0 24 24',
    'aria-hidden': true,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (name) {
    case 'notes':
      return (
        <svg {...common}>
          <path d="M6.5 4h8L19 8.5V20a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" />
          <path d="M14 4v5h5M9 12.5h6M9 16h6" />
        </svg>
      );
    case 'clock':
      return <svg {...common}><circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 1.8" /></svg>;
    case 'share':
      return (
        <svg {...common}>
          <circle cx="9" cy="8" r="3" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
          <path d="M16 5.5a2.8 2.8 0 0 1 0 5.4M18 14.5a4.4 4.4 0 0 1 3 4.2" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...common}>
          <path d="M5 7h14M10 4.5h4M6.5 7l.8 12A1.5 1.5 0 0 0 8.8 20.5h6.4a1.5 1.5 0 0 0 1.5-1.5l.8-12M10 11v6M14 11v6" />
        </svg>
      );
    case 'chevron':
      return <svg {...common}><path d="m9 5 7 7-7 7" /></svg>;
    case 'reload':
      return <svg {...common}><path d="M20 11a8 8 0 1 0-2.4 6.6" /><path d="M20 4.5V11h-6.5" /></svg>;
    case 'collapse':
      return <svg {...common}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M9.5 4.5v15M14 9.5 11.5 12l2.5 2.5" /></svg>;
    case 'external':
      return <svg {...common}><path d="M14 4h6v6M20 4l-8.5 8.5" /><path d="M18 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5" /></svg>;
  }
}

function qty(count: number) {
  return count > 0 ? <span className="sn-rail__count">{count}</span> : null;
}

export default function NotesNav({
  workspaceId,
  workspaceName,
  workspaces = [],
  onSelectWorkspace,
  pages,
  mode,
  folderId,
  collapsed,
  onToggleCollapsed,
  onMode,
  onFolder,
  onTrash,
  onReload,
  hubHref,
  onSignOut,
}: {
  workspaceId: string;
  workspaceName?: string;
  workspaces?: { id: string; name: string }[];
  onSelectWorkspace?: (id: string) => void;
  pages: NoteTreeItem[];
  mode: NotesMode;
  folderId: string | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onMode: (mode: Exclude<NotesMode, 'folder'>) => void;
  onFolder: (id: string) => void;
  onTrash: () => void;
  onReload: () => void;
  hubHref: string;
  onSignOut: () => void;
}) {
  const user = useAuthStore((state) => state.user);
  const sharedCount = pages.filter((page) => page.visibility === 'shared').length;

  return (
    <aside className="sn-rail" data-collapsed={collapsed} aria-label="Sidebar">
      <div className="sn-rail__head">
        <div className="sn-rail__identity">
          <span className="sn-rail__avatar" aria-hidden="true">{initials(workspaceName)}</span>
          {!collapsed && (
            <span className="sn-rail__names">
              {workspaces.length > 1 && onSelectWorkspace ? (
                <span className="sn-rail__switch">
                  <select
                    aria-label="Workspace"
                    value={workspaceId}
                    onChange={(event) => onSelectWorkspace(event.target.value)}
                  >
                    {workspaces.map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
                    ))}
                  </select>
                  <Icon name="chevron" />
                </span>
              ) : (
                <span className="sn-rail__workspace" title={workspaceName}>{workspaceName || 'SquadNotes'}</span>
              )}
              <span className="sn-rail__sub">SquadNotes</span>
            </span>
          )}
        </div>
        <div className="sn-rail__head-actions">
          <button type="button" className="sn-iconbtn" title="Refresh pages" aria-label="Refresh pages" onClick={onReload}>
            <Icon name="reload" />
          </button>
          <button
            type="button"
            className="sn-iconbtn sn-rail__collapse"
            title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            aria-label={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
          >
            <Icon name="collapse" />
          </button>
        </div>
      </div>

      {!collapsed && <p className="sn-rail__label">Quick links</p>}

      <nav className="sn-rail__group" aria-label="Quick links">
        <button
          type="button"
          className={`sn-rail__item${mode === 'all' ? ' is-active' : ''}`}
          title="All notes"
          aria-current={mode === 'all' ? 'page' : undefined}
          onClick={() => onMode('all')}
        >
          <Icon name="notes" />
          {!collapsed && <><span className="sn-rail__text">All notes</span>{qty(pages.length)}</>}
        </button>
        <button
          type="button"
          className={`sn-rail__item${mode === 'recent' ? ' is-active' : ''}`}
          title="Recent"
          aria-current={mode === 'recent' ? 'page' : undefined}
          onClick={() => onMode('recent')}
        >
          <Icon name="clock" />
          {!collapsed && <span className="sn-rail__text">Recent</span>}
        </button>
        <button
          type="button"
          className={`sn-rail__item${mode === 'shared' ? ' is-active' : ''}`}
          title="Shared"
          aria-current={mode === 'shared' ? 'page' : undefined}
          onClick={() => onMode('shared')}
        >
          <Icon name="share" />
          {!collapsed && <><span className="sn-rail__text">Shared</span>{qty(sharedCount)}</>}
        </button>
        <button type="button" className="sn-rail__item" title="Trash" onClick={onTrash}>
          <Icon name="trash" />
          {!collapsed && <span className="sn-rail__text">Trash</span>}
        </button>
      </nav>

      {!collapsed && (
        <>
          <p className="sn-rail__label">Folders and collections</p>
          <NotesFolderTree workspaceId={workspaceId} pages={pages}
            selectedId={mode === 'folder' ? folderId : null} onSelect={onFolder} />
        </>
      )}

      <div className="sn-rail__spacer" />

      <NotesThemePicker />

      <div className="sn-rail__profile">
        <span className="sn-rail__profile-avatar" aria-hidden="true">
          {initials(user?.display_name || user?.email)}
        </span>
        {!collapsed && (
          <span className="sn-rail__profile-text">
            <span className="sn-rail__profile-name">{user?.display_name || 'Your account'}</span>
            <button type="button" className="sn-rail__signout" onClick={onSignOut}>Sign out</button>
          </span>
        )}
        <a href={hubHref} target="_blank" rel="noopener noreferrer" className="sn-rail__profile-link" title="Open SquadHub" aria-label="Open SquadHub">
          <Icon name="external" />
        </a>
      </div>
    </aside>
  );
}
