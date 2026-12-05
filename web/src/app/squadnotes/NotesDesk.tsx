'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useCreateNote, useNotesFolders, useNotesTree } from '@/hooks/useNotes';
import { useNotesStore } from '@/stores/notesStore';
import NotesShell from '@/views/app/notes/NotesShell';
import { readNoteLink } from '@/views/app/notes/noteLink';
import NotesNav, { type NotesMode } from './NotesNav';
import NotesPageList, { type NotesSort } from './NotesPageList';
import NotesTrash from './NotesTrash';
import './desk.css';

const compactLayout = '(max-width: 860px)';
const narrowLayout = '(max-width: 1100px)';

function subscribeToLayout(query: string, callback: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

export default function NotesDesk({
  workspaceId,
  workspaceName,
  workspaces = [],
  onSelectWorkspace,
  hubHref = '/app',
  onSignOut = () => {},
}: {
  workspaceId: string;
  workspaceName?: string;
  workspaces?: { id: string; name: string }[];
  onSelectWorkspace?: (id: string) => void;
  hubHref?: string;
  onSignOut?: () => void;
}) {
  const activeNote = useNotesStore((state) => state.activeNoteId);
  const setActiveNote = useNotesStore((state) => state.setActiveNote);
  const pushRecent = useNotesStore((state) => state.pushRecent);
  const { data: pages = [], refetch } = useNotesTree(workspaceId);
  const create = useCreateNote(workspaceId);
  const { data: folders = [], refetch: refetchFolders } = useNotesFolders(workspaceId);

  const compact = useSyncExternalStore(
    (callback) => subscribeToLayout(compactLayout, callback),
    () => window.matchMedia(compactLayout).matches,
    () => false,
  );

  const [navCollapsed, setNavCollapsed] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(narrowLayout).matches,
  );
  const [mode, setMode] = useState<NotesMode>('all');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<NotesSort>('updated');
  const [trashOpen, setTrashOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  // A ?note= deep link (or a note already selected in the store) should land on
  // that note on phones too; otherwise the list is the entry point. Reading the
  // URL as well as the store keeps this deterministic even if the workspace
  // resolves before the URL effect runs.
  const [mobileList, setMobileList] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !useNotesStore.getState().activeNoteId && !readNoteLink(window.location.search, 'note');
  });

  const showList = !focusMode && (!compact || mobileList || !activeNote);
  const showEditor = !compact || !showList;

  useEffect(() => {
    if (!activeNote && focusMode) setFocusMode(false);
  }, [activeNote, focusMode]);

  useEffect(() => {
    if (!focusMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let an open menu or dialog consume Escape first.
      if (document.querySelector('.sn-pagemenu, [role="dialog"]')) return;
      setFocusMode(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [focusMode]);

  function open(id: string) {
    setActiveNote(id);
    pushRecent(id);
    setMobileList(false);
  }

  function addPage() {
    const target = mode === 'folder' ? folderId : null;
    const folder = folders.find((item) => item.id === target && item.kind === 'folder');
    create.mutate(
      { parent_id: folder ? null : target, folder_id: folder?.id, title: 'Untitled' },
      { onSuccess: (note) => open(note.id) },
    );
  }

  function selectMode(next: Exclude<NotesMode, 'folder'>) {
    setMode(next);
    setFolderId(null);
    setQuery('');
    setMobileList(true);
  }

  function selectFolder(id: string) {
    setMode('folder');
    setFolderId(id);
    setQuery('');
    setMobileList(true);
  }

  return (
    <div className="sn-desk">
      <div className="sn-window">
        {!compact && !focusMode && (
          <NotesNav
            workspaceId={workspaceId}
            workspaceName={workspaceName}
            workspaces={workspaces}
            onSelectWorkspace={onSelectWorkspace}
            pages={pages}
            mode={mode}
            folderId={folderId}
            collapsed={navCollapsed}
            onToggleCollapsed={() => setNavCollapsed((value) => !value)}
            onMode={selectMode}
            onFolder={selectFolder}
            onTrash={() => setTrashOpen(true)}
            onReload={() => void Promise.all([refetch(), refetchFolders()])}
            hubHref={hubHref}
            onSignOut={onSignOut}
          />
        )}

        <div className="sn-main">
          <div
            id="squadnotes-page-list"
            className="sh-notes-pagelist sn-listpane"
            data-collapsed={!showList}
            aria-hidden={!showList}
          >
            <NotesPageList
              workspaceId={workspaceId}
              mode={mode}
              folderId={folderId}
              query={query}
              onQuery={setQuery}
              sort={sort}
              onSort={setSort}
              onNewPage={addPage}
              onOpenNote={() => setMobileList(false)}
              onMode={selectMode}
              onFolder={selectFolder}
              onTrash={() => setTrashOpen(true)}
            />
          </div>

          {showEditor && (
            <div className="sn-editorpane">
              {activeNote ? (
                <div className="sn-editor">
                  <NotesShell desk focus={focusMode} onToggleFocus={() => setFocusMode((value) => !value)} />
                </div>
              ) : (
                <div className="sn-empty">
                  <span className="sn-empty__mark" aria-hidden="true">S</span>
                  <h2>Pick up where you left off</h2>
                  <p>Select a note from the list, or start something new.</p>
                  <button type="button" className="sn-empty__btn" onClick={addPage} disabled={create.isPending}>
                    New note
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {trashOpen && <NotesTrash workspaceId={workspaceId} onClose={() => setTrashOpen(false)} />}
    </div>
  );
}
