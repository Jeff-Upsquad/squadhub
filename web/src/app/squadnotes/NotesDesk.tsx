'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useNotesFolders, useNotesTree } from '@/hooks/useNotes';
import { useAuthStore } from '@/stores/authStore';
import { useNotesStore } from '@/stores/notesStore';
import NotesFolderDialog, { type FolderAction } from './NotesFolderDialog';
import NotesIcon from './NotesIcon';
import { layerOpen } from './NotesLayers';
import NotesNav, { type NotesAccount } from './NotesNav';
import NotesNote from './NotesNote';
import NotesPageList from './NotesPageList';
import NotesPhone from './NotesPhone';
import NotesShare from './NotesShare';
import { groupNotes, indexNotes, SECTION_TITLE, type NotesMode, type NotesSection, type NotesSort } from './notesList';
import { useNoteActions } from './useNoteActions';

const compactLayout = '(max-width: 860px)';
const narrowLayout = '(max-width: 1100px)';

function subscribeToLayout(callback: () => void) {
  const media = window.matchMedia(compactLayout);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

export default function NotesDesk({ account }: { account: NotesAccount }) {
  const { workspaceId } = account;
  const userId = useAuthStore((state) => state.user?.id);
  const activeNote = useNotesStore((state) => state.activeNoteId);
  const tree = useNotesTree(workspaceId);
  const folderList = useNotesFolders(workspaceId);
  const pages = useMemo(() => tree.data ?? [], [tree.data]);
  const index = useMemo(() => indexNotes(pages, folderList.data ?? [], userId), [pages, folderList.data, userId]);

  const compact = useSyncExternalStore(subscribeToLayout, () => window.matchMedia(compactLayout).matches, () => false);
  const [railHidden, setRailHidden] = useState(() => typeof window !== 'undefined' && window.matchMedia(narrowLayout).matches);
  const [listHidden, setListHidden] = useState(false);
  const [full, setFull] = useState(false);
  const [mode, setMode] = useState<NotesMode>('all');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<NotesSort>('updated');
  const [folderAction, setFolderAction] = useState<FolderAction | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const actions = useNoteActions({
    workspaceId, pages, notify: setMessage,
    onShare: (note) => setSharing(note.id),
    onMove: (note) => setFolderAction({
      type: 'move', id: note.id, label: note.title || 'Untitled', legacy: true,
      collectionId: index.collections.find(({ id }) => id === note.folder_id)?.id ?? null,
    }),
  });

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  useEffect(() => { if (!activeNote) setFull(false); }, [activeNote]);

  useEffect(() => {
    if (!full) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !layerOpen()) setFull(false); };
    // Before the editor and its menus, so they are still on screen when this looks.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full]);

  useEffect(() => {
    if (compact) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setFull(false);
      setListHidden(false);
      // The list may only now be mounting.
      requestAnimationFrame(() => { searchRef.current?.focus(); searchRef.current?.select(); });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [compact]);

  const groups = useMemo(() => groupNotes({ pages, index, mode, folderId, query, sort }), [pages, index, mode, folderId, query, sort]);
  const folder = mode === 'folder' && folderId ? index.folder(folderId) : undefined;
  const refresh = () => void Promise.all([tree.refetch(), folderList.refetch()]);
  const show = (next: NotesMode, id: string | null = null) => { setMode(next); setFolderId(id); setQuery(''); setListHidden(false); setFull(false); };
  const addNote = () => actions.addNote(folder);

  const showRail = railHidden && (
    <button type="button" className="sn-ib" title="Show sidebar" aria-label="Show sidebar" onClick={() => setRailHidden(false)}><NotesIcon n="sidebar" /></button>
  );
  const lead = !full && listHidden && (
    <>
      {showRail}
      <button type="button" className="sn-ib" title="Show notes list" aria-label="Show notes list" onClick={() => setListHidden(false)}><NotesIcon n="showList" s={16} /></button>
    </>
  );

  return (
    <>
      {compact ? (
        <NotesPhone
          account={account} pages={pages} index={index} loading={tree.isLoading} failed={tree.isError} actions={actions}
          sort={sort} onSort={setSort} onRefresh={refresh} onFolderAction={setFolderAction}
        />
      ) : (
        <div className="sn-desk">
          {!railHidden && !full && (
            <NotesNav
              account={account} index={index} mode={mode} folderId={folderId}
              counts={{ all: pages.length, shared: pages.filter((page) => page.visibility === 'shared').length }}
              onSection={(section: NotesSection) => show(section)} onFolder={(id) => show('folder', id)} onNewNote={addNote}
              onFolderAction={setFolderAction} onRefresh={refresh} onHide={() => setRailHidden(true)}
            />
          )}
          <div className="sn-main">
            {!listHidden && !full && (
              <NotesPageList
                workspaceId={workspaceId} mode={mode} title={mode === 'folder' ? folder?.label ?? 'Folder' : SECTION_TITLE[mode]}
                groups={groups} loading={tree.isLoading} failed={tree.isError} query={query} onQuery={setQuery} sort={sort} onSort={setSort}
                activeId={activeNote} actions={actions} onNewNote={addNote} onRetry={refresh} onHide={() => setListHidden(true)} searchRef={searchRef}
                canMove={(note) => index.collections.length > 0 && !note.parent_id && actions.isMine(note)
                  && !folderList.data?.some((item) => item.id === note.folder_id && item.kind === 'folder')}
                lead={railHidden && (
                  <>
                    {showRail}
                    <button type="button" className="sn-ib" title="New note" aria-label="New note" onClick={addNote}><NotesIcon n="plus" s={16} /></button>
                  </>
                )}
              />
            )}
            <main className="sn-pane">
              {activeNote ? (
                <NotesNote
                  key={activeNote} noteId={activeNote} index={index} pages={pages} actions={actions} lead={lead}
                  wide={listHidden || full} full={full} onToggleFull={() => setFull((value) => !value)}
                  onPlace={(id) => (id ? show('folder', id) : show('all'))}
                />
              ) : (
                <div className="sn-note">
                  <div className="sn-bar">{lead}</div>
                  <div className="sn-gate">
                    <h2>Pick up where you left off</h2>
                    <p>Choose a note from the list, or start a new one.</p>
                    <button type="button" className="sn-big" onClick={addNote}>New note</button>
                  </div>
                </div>
              )}
            </main>
          </div>
        </div>
      )}

      {folderAction && (
        <NotesFolderDialog
          workspaceId={workspaceId} action={folderAction} collections={index.collections} onClose={() => setFolderAction(null)}
          onCreated={(created) => { if (created.kind === 'folder' && !compact) show('folder', created.id); }}
        />
      )}
      {sharing && <NotesShare noteId={sharing} workspaceId={workspaceId} onClose={() => setSharing(null)} />}
      {message && <div className="sn-toast" role="alert">{message}</div>}
    </>
  );
}
