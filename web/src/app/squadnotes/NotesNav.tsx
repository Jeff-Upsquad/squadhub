'use client';

import { useAuthStore } from '@/stores/authStore';
import { useThemeStore } from '@/stores/themeStore';
import type { FolderAction } from './NotesFolderDialog';
import NotesFolderTree from './NotesFolderTree';
import NotesIcon, { type NotesIconName } from './NotesIcon';
import { NotesAvatar, NotesPopover } from './NotesLayers';
import NotesThemePicker from './NotesThemePicker';
import { SECTION_TITLE, type NotesIndex, type NotesMode, type NotesSection } from './notesList';

export interface NotesAccount {
  workspaceId: string;
  workspaceName: string;
  workspaces: { id: string; name: string }[];
  onSelectWorkspace: (id: string) => void;
  hubHref: string;
  onSignOut: () => void;
}

const SECTIONS: { key: NotesSection; icon: NotesIconName }[] = [
  { key: 'all', icon: 'notes' }, { key: 'recent', icon: 'recent' }, { key: 'shared', icon: 'shared' }, { key: 'trash', icon: 'trash' },
];

export default function NotesNav({ account, index, counts, mode, folderId, onSection, onFolder, onNewNote, onFolderAction, onRefresh, onHide }: {
  account: NotesAccount;
  index: NotesIndex;
  counts: Partial<Record<NotesSection, number>>;
  mode: NotesMode;
  folderId: string | null;
  onSection: (section: NotesSection) => void;
  onFolder: (id: string) => void;
  onNewNote: () => void;
  onFolderAction: (action: FolderAction) => void;
  onRefresh: () => void;
  onHide: () => void;
}) {
  const user = useAuthStore((state) => state.user);
  const setTheme = useThemeStore((state) => state.setTheme);
  const name = user?.display_name || 'Your account';
  const brand = (
    <>
      <span className="sn-mark" aria-hidden="true"><span /></span>
      <span className="sn-brand__names">
        <span className="sn-brand__name">SquadNotes</span>
        <span className="sn-brand__space">
          <span>{account.workspaceName}</span>{account.workspaces.length > 1 && <NotesIcon n="down" s={11} />}
        </span>
      </span>
    </>
  );

  return (
    <aside className="sn-rail" aria-label="Sidebar">
      <div className="sn-rail__head">
        {account.workspaces.length > 1 ? (
          <NotesPopover
            label="Workspaces" width={220}
            trigger={(props) => <button type="button" className="sn-brand" aria-label={`Switch workspace, ${account.workspaceName}`} {...props}>{brand}</button>}
          >
            {(close) => account.workspaces.map((workspace) => (
              <button key={workspace.id} type="button" className="sn-mi" aria-pressed={workspace.id === account.workspaceId}
                onClick={() => { close(); if (workspace.id !== account.workspaceId) account.onSelectWorkspace(workspace.id); }}>
                <span className="sn-mi__label">{workspace.name}</span>
                {workspace.id === account.workspaceId && <NotesIcon n="check" s={15} />}
              </button>
            ))}
          </NotesPopover>
        ) : <div className="sn-brand">{brand}</div>}
        <button type="button" className="sn-ib" title="Hide sidebar" aria-label="Hide sidebar" onClick={onHide}><NotesIcon n="sidebar" /></button>
        <NotesPopover
          label="New" width={180}
          trigger={(props) => <button type="button" className="sn-new" title="New" aria-label="New note, folder or collection" {...props}><NotesIcon n="plus" s={16} /></button>}
        >
          {(close) => (
            <>
              <button type="button" className="sn-mi" onClick={() => { close(); onNewNote(); }}>New note</button>
              <button type="button" className="sn-mi" onClick={() => { close(); onFolderAction({ type: 'create', kind: 'folder' }); }}>New folder</button>
              <button type="button" className="sn-mi" onClick={() => { close(); onFolderAction({ type: 'create', kind: 'collection' }); }}>New collection</button>
            </>
          )}
        </NotesPopover>
      </div>

      <nav className="sn-rail__nav" aria-label="Notes">
        {SECTIONS.map(({ key, icon }) => (
          <button key={key} type="button" className="sn-nv" aria-current={mode === key ? 'page' : undefined} onClick={() => onSection(key)}>
            <NotesIcon n={icon} /><span className="sn-nv__label">{SECTION_TITLE[key]}</span>
            {!!counts[key] && <span className="sn-nv__count">{counts[key]}</span>}
          </button>
        ))}
      </nav>

      {index.hasFolders && <h2 className="sn-rail__label">Folders</h2>}
      <NotesFolderTree index={index} selectedId={mode === 'folder' ? folderId : null} onSelect={onFolder} onAction={onFolderAction} />

      <div className="sn-rail__foot">
        <NotesPopover
          label="Your account" width={224}
          trigger={(props) => (
            <button type="button" className="sn-me" aria-label={`${name}, your account`} {...props}>
              <NotesAvatar name={name} seed={user?.id ?? name} url={user?.avatar_url} size={28} /><span>{name}</span>
            </button>
          )}
        >
          {(close) => (
            <>
              <div className="sn-pop__label">Appearance</div>
              <NotesThemePicker />
              <button type="button" className="sn-mi" onClick={() => { close(); onRefresh(); }}>Refresh notes</button>
              <button type="button" className="sn-mi sn-red" onClick={account.onSignOut}>Sign out</button>
            </>
          )}
        </NotesPopover>
        <button type="button" className="sn-ib" title="Switch light or dark" aria-label="Switch light or dark"
          onClick={() => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')}><NotesIcon n="moon" s={16} /></button>
        <a className="sn-ib" href={account.hubHref} target="_blank" rel="noopener noreferrer" title="Open SquadHub" aria-label="Open SquadHub"><NotesIcon n="open" s={16} /></a>
      </div>
    </aside>
  );
}
