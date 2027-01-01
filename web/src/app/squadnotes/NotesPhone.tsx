'use client';

import { useState, type ReactNode } from 'react';
import { useAuthStore } from '@/stores/authStore';
import { useNotesStore } from '@/stores/notesStore';
import type { NoteTreeItem } from '@/views/app/notes/types';
import type { FolderAction } from './NotesFolderDialog';
import NotesIcon, { type NotesIconName } from './NotesIcon';
import { NotesAvatar, NotesSheet } from './NotesLayers';
import type { NotesAccount } from './NotesNav';
import NotesNote, { SheetItem } from './NotesNote';
import NotesThemePicker from './NotesThemePicker';
import NotesTrash from './NotesTrash';
import { groupNotes, SORT_LABEL, shortTime, titleOf, type FolderEntry, type NotesIndex, type NotesSort } from './notesList';
import type { NoteActions } from './useNoteActions';

type Screen = 'notes' | 'folders' | 'folder' | 'shared' | 'more' | 'trash';

const DOCK: { label: string; icon: NotesIconName; to: Screen | 'new'; on: Screen[] }[] = [
  { label: 'Notes', icon: 'notes', to: 'notes', on: ['notes'] },
  { label: 'Folders', icon: 'folder', to: 'folders', on: ['folders', 'folder'] },
  { label: 'New', icon: 'plus', to: 'new', on: [] },
  { label: 'Shared', icon: 'shared', to: 'shared', on: ['shared'] },
  { label: 'More', icon: 'more', to: 'more', on: ['more', 'trash'] },
];

function NoteLine({ note, depth = 0, onOpen }: { note: NoteTreeItem; depth?: number; onOpen: (id: string) => void }) {
  return (
    <button type="button" className="sn-r" style={depth ? { marginLeft: depth * 28, width: `calc(100% - ${depth * 28}px)` } : undefined} onClick={() => onOpen(note.id)}>
      <span className="sn-r__main">
        <span className="sn-r__title">{titleOf(note)}</span>
        <span className="sn-r__sub"><span>{shortTime(note.updated_at)}</span>&nbsp; {note.snippet?.trim() || 'Empty note'}</span>
      </span>
      {depth === 0 && note.visibility === 'shared' && <NotesIcon n="shared" s={16} label="Shared" />}
    </button>
  );
}

function Top({ title, onBack, children }: { title: string; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="sn-top" data-inner={onBack ? true : undefined}>
      {onBack && <button type="button" className="sn-ib" aria-label="Back" onClick={onBack}><NotesIcon n="back" s={22} /></button>}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

/** SquadNotes on a phone: five places in the dock, with an open note over them. */
export default function NotesPhone({ account, pages, index, loading, failed, actions, sort, onSort, onRefresh, onFolderAction }: {
  account: NotesAccount;
  pages: NoteTreeItem[];
  index: NotesIndex;
  loading: boolean;
  failed: boolean;
  actions: NoteActions;
  sort: NotesSort;
  onSort: (sort: NotesSort) => void;
  onRefresh: () => void;
  onFolderAction: (action: FolderAction) => void;
}) {
  const user = useAuthStore((state) => state.user);
  const activeNote = useNotesStore((state) => state.activeNoteId);
  const setActiveNote = useNotesStore((state) => state.setActiveNote);
  const [screen, setScreen] = useState<Screen>('notes');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [recent, setRecent] = useState(false);
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<'new' | 'folder' | null>(null);

  const go = (next: Screen) => { setScreen(next); setQuery(''); setRecent(false); };
  const openFolder = (id: string) => { setFolderId(id); go('folder'); };

  if (activeNote) {
    const parentId = pages.find((page) => page.id === activeNote)?.parent_id;
    const parent = pages.find((page) => page.id === parentId);
    return (
      <div className="sn-phone">
        <NotesNote
          key={activeNote} noteId={activeNote} index={index} pages={pages} actions={actions}
          onPlace={(id) => { setActiveNote(null); if (id) openFolder(id); else go('notes'); }}
          onBack={() => setActiveNote(parent?.id ?? null)}
        />
      </div>
    );
  }

  const folder = screen === 'folder' && folderId ? index.folder(folderId) : undefined;
  const searching = !!query.trim();
  const list = groupNotes({
    pages, index, query, sort, folderId,
    mode: folder ? 'folder' : screen === 'shared' ? 'shared' : recent ? 'recent' : 'all',
  });
  const hero = screen === 'notes' && !recent && !searching && sort === 'updated'
    ? pages.reduce<NoteTreeItem | undefined>((a, b) => (!a || b.updated_at > a.updated_at ? b : a), undefined)
    : undefined;
  const groups = folder ? list : list
    .map((group) => ({ ...group, rows: group.rows.filter(({ note, depth }) => depth === 0 && note.id !== hero?.id) }))
    .filter((group) => group.rows.length);
  const allFolders = [...index.collections.map(({ id }) => id), null].flatMap((id) => index.foldersIn(id));
  const create = (run: () => void) => { setSheet(null); run(); };

  const message = loading ? <p className="sn-none" role="status">Loading notes</p>
    : failed ? <p className="sn-none" role="alert">Couldn’t load your notes. <button type="button" onClick={onRefresh}>Try again</button></p>
    : null;
  const folderLine = (entry: FolderEntry, depth: number): ReactNode => [
    <button key={entry.id} type="button" className="sn-r" style={depth ? { marginLeft: depth * 28, width: `calc(100% - ${depth * 28}px)` } : undefined} onClick={() => openFolder(entry.id)}>
      <span className="sn-tile"><NotesIcon n="folder" s={20} /></span>
      <span className="sn-r__main">
        <span className="sn-r__title">{entry.label}</span>
        <span className="sn-r__sub">{entry.latest ? `Latest: ${titleOf(entry.latest)}` : 'Empty'}</span>
      </span>
      <span className="sn-r__count">{entry.count}</span><NotesIcon n="right" s={16} />
    </button>,
    ...index.foldersIn(entry.id).map((child) => folderLine(child, Math.min(depth + 1, 3))),
  ];

  return (
    <div className="sn-phone">
      <div key={screen} className="sn-phone__screen sn-scroll">
        {(screen === 'notes' || screen === 'shared') && (
          <>
            <Top title={screen === 'shared' ? 'Shared' : 'Notes'}>
              <button type="button" className="sn-top__sort" aria-label={`Sorted by ${SORT_LABEL[sort]}. Change sort`} onClick={() => onSort(sort === 'updated' ? 'title' : 'updated')}>{SORT_LABEL[sort]}</button>
            </Top>
            <label className="sn-find sn-find--pill">
              <NotesIcon n="search" s={19} />
              <input type="text" value={query} aria-label="Search notes" placeholder="Search notes" enterKeyHint="search" onChange={(event) => setQuery(event.target.value)} />
              {searching && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><NotesIcon n="close" s={17} /></button>}
            </label>
            {screen === 'notes' && !searching && (
              <div className="sn-chips">
                <button type="button" className="sn-chip" aria-pressed={!recent} onClick={() => setRecent(false)}>All</button>
                <button type="button" className="sn-chip" aria-pressed={recent} onClick={() => setRecent(true)}>Recent</button>
                {allFolders.map((entry) => <button key={entry.id} type="button" className="sn-chip" onClick={() => openFolder(entry.id)}>{entry.label}</button>)}
              </div>
            )}
            {hero && (
              <button type="button" className="sn-hero" onClick={() => actions.open(hero.id)}>
                <small>Pick up where you left off</small>
                <b>{titleOf(hero)}</b>
                <small>{[index.folderOf(hero.id)?.label ?? 'No folder', shortTime(hero.updated_at)].join(' · ')}</small>
                {hero.tasks && (
                  <span className="sn-hero__done">
                    <span aria-hidden="true"><i style={{ width: `${Math.round((100 * hero.tasks.done) / hero.tasks.total)}%` }} /></span>
                    {hero.tasks.done} of {hero.tasks.total} done
                  </span>
                )}
              </button>
            )}
            {message ?? (!groups.length && !hero && <p className="sn-none">{searching ? 'No notes match your search.' : screen === 'shared' ? 'No shared notes yet.' : 'No notes here yet.'}</p>)}
            {groups.map((group) => (
              <section key={group.label} className="sn-card">
                <h2>{group.label}</h2>
                {group.rows.map(({ note }) => <NoteLine key={note.id} note={note} onOpen={actions.open} />)}
              </section>
            ))}
          </>
        )}

        {screen === 'folders' && (
          <>
            <Top title="Folders">
              <button type="button" className="sn-ib" aria-label="New folder or collection" onClick={() => setSheet('new')}><NotesIcon n="folderNew" s={23} /></button>
            </Top>
            {message}
            {index.collections.map((collection) => (
              <section key={collection.id} className="sn-card">
                <h2>{collection.name}</h2>
                {index.foldersIn(collection.id).map((entry) => folderLine(entry, 0))}
              </section>
            ))}
            {index.foldersIn(null).length > 0 && (
              <section className="sn-card">
                <h2>{index.collections.length ? 'Not in a collection' : 'Your folders'}</h2>
                {index.foldersIn(null).map((entry) => folderLine(entry, 0))}
              </section>
            )}
            {index.loose.length > 0 && (
              <section className="sn-card">
                <h2>Not in a folder</h2>
                {[...index.loose].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((note) => <NoteLine key={note.id} note={note} onOpen={actions.open} />)}
              </section>
            )}
          </>
        )}

        {screen === 'folder' && (
          <>
            <Top title={folder?.label ?? 'Folder'} onBack={() => go('folders')}>
              <span className="sn-top__count">{folder?.count === 1 ? '1 note' : `${folder?.count ?? 0} notes`}</span>
              {folder?.canManage && <button type="button" className="sn-ib" aria-label="Folder options" onClick={() => setSheet('folder')}><NotesIcon n="more" s={20} /></button>}
            </Top>
            {message ?? (groups.length ? (
              <section className="sn-card">
                {groups.flatMap((group) => group.rows).map(({ note, depth }) => <NoteLine key={note.id} note={note} depth={Math.min(depth, 3)} onOpen={actions.open} />)}
              </section>
            ) : <p className="sn-none">No notes here yet.</p>)}
          </>
        )}

        {screen === 'more' && (
          <>
            <Top title="More" />
            <div className="sn-account">
              <div><NotesAvatar name={user?.display_name || 'You'} seed={user?.id ?? 'you'} url={user?.avatar_url} size={50} /><b>{user?.display_name || 'Your account'}</b></div>
              <label>
                <span>Workspace</span>
                {account.workspaces.length > 1 ? (
                  <>
                    <select aria-label="Workspace" value={account.workspaceId} onChange={(event) => account.onSelectWorkspace(event.target.value)}>
                      {account.workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
                    </select>
                    <NotesIcon n="down" s={16} />
                  </>
                ) : <b>{account.workspaceName}</b>}
              </label>
            </div>
            <div className="sn-card">
              <button type="button" className="sn-r sn-r--menu" onClick={() => go('trash')}><NotesIcon n="trash" s={20} /><span className="sn-r__label">Trash</span><NotesIcon n="right" s={16} /></button>
              <SheetItem icon="refresh" onClick={onRefresh}>Refresh notes</SheetItem>
              <a className="sn-r sn-r--menu" href={account.hubHref} target="_blank" rel="noopener noreferrer"><NotesIcon n="open" s={20} /><span className="sn-r__label">Open SquadHub</span></a>
            </div>
            <section className="sn-card sn-card--segs"><h2>Appearance</h2><NotesThemePicker /></section>
            <button type="button" className="sn-signout sn-red" onClick={account.onSignOut}><NotesIcon n="signOut" s={19} />Sign out</button>
          </>
        )}

        {screen === 'trash' && (
          <>
            <Top title="Trash" onBack={() => go('more')} />
            <NotesTrash workspaceId={account.workspaceId} card />
          </>
        )}
      </div>

      <div className="sn-fade" aria-hidden="true" />
      <nav className="sn-dock" aria-label="Main">
        {DOCK.map(({ label, icon, to, on }) => (
          <button key={label} type="button" aria-label={label} data-new={to === 'new' || undefined} aria-current={on.includes(screen) ? 'page' : undefined}
            onClick={() => (to === 'new' ? setSheet('new') : go(to))}><NotesIcon n={icon} s={to === 'new' ? 23 : 22} /></button>
        ))}
      </nav>

      {sheet === 'new' && (
        <NotesSheet title="New" onClose={() => setSheet(null)}>
          <div className="sn-card">
            <SheetItem icon="note" note={folder && `In ${folder.label}`} onClick={() => create(() => actions.addNote(folder))}>Note</SheetItem>
            <SheetItem icon="folder" onClick={() => create(() => onFolderAction({ type: 'create', kind: 'folder' }))}>Folder</SheetItem>
            <SheetItem icon="collection" note="Groups folders" onClick={() => create(() => onFolderAction({ type: 'create', kind: 'collection' }))}>Collection</SheetItem>
          </div>
        </NotesSheet>
      )}
      {sheet === 'folder' && folder && (
        <NotesSheet title={folder.label} onClose={() => setSheet(null)}>
          <div className="sn-card">
            <SheetItem icon="folderNew" onClick={() => create(() => onFolderAction({ type: 'create', kind: 'folder', parent: folder }))}>New folder inside</SheetItem>
            <SheetItem icon="collection" onClick={() => create(() => onFolderAction({
              type: 'move', id: folder.id, label: folder.label, legacy: folder.legacy,
              collectionId: index.collections.find(({ id }) => id === folder.parentId)?.id ?? null,
            }))}>Move to a collection</SheetItem>
          </div>
        </NotesSheet>
      )}
    </div>
  );
}
