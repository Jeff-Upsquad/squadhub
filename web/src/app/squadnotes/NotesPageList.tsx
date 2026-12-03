'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { useNotesStore } from '@/stores/notesStore';
import {
  useNotesTree,
  useCreateNote,
  useDeleteNote,
  useUpdateNote,
} from '@/hooks/useNotes';
import type { NoteTreeItem } from '@/views/app/notes/types';
import ShareModal from '@/views/app/notes/ShareModal';
import { noteColor } from '@/views/app/notes/noteColor';
import type { NotesMode } from './NotesNav';

export type NotesSort = 'updated' | 'title';

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' });
const monthFormat = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });

// Apple Notes-style buckets for the date-sorted list.
function dateBucket(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return 'Earlier';
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).valueOf();
  const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).valueOf();
  const days = Math.round((startOfToday - startOfDay) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Previous 7 Days';
  if (days < 30) return 'Previous 30 Days';
  return monthFormat.format(date);
}

function RowMenu({ onShare, onRename, onDelete, onClose }: {
  onShare: () => void;
  onRename: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <>
      <div className="sn-rowmenu__scrim" onClick={onClose} />
      <div className="sn-rowmenu" role="menu">
        <button type="button" role="menuitem" onClick={onShare}>Share…</button>
        <button type="button" role="menuitem" onClick={onRename}>Rename</button>
        <button type="button" role="menuitem" className="is-danger" onClick={onDelete}>Delete</button>
      </div>
    </>
  );
}

function PageRow({
  note,
  active,
  folderLabel,
  depth = 0,
  onOpen,
}: {
  note: NoteTreeItem;
  active: boolean;
  folderLabel: string;
  depth?: number;
  onOpen: () => void;
}) {
  const workspaceId = useWorkspaceStore((state) => state.currentWorkspace?.id);
  const setActiveNote = useNotesStore((state) => state.setActiveNote);
  const pushRecent = useNotesStore((state) => state.pushRecent);
  const setExpanded = useNotesStore((state) => state.setExpanded);

  const create = useCreateNote(workspaceId);
  const del = useDeleteNote(workspaceId);
  const update = useUpdateNote(workspaceId);

  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const updated = new Date(note.updated_at);
  const date = Number.isFinite(updated.valueOf()) ? dateFormat.format(updated) : '';
  const brief = note.snippet?.trim() || 'No additional text';

  const open = () => {
    setActiveNote(note.id);
    pushRecent(note.id);
    onOpen();
  };

  const addChild = () => {
    create.mutate(
      { parent_id: note.id, title: 'Untitled' },
      {
        onSuccess: (child) => {
          setExpanded(note.id, true);
          setActiveNote(child.id);
          pushRecent(child.id);
          onOpen();
        },
      },
    );
  };

  return (
    <div
      className={`sn-row${active ? ' is-active' : ''}${depth > 0 ? ' is-child' : ''}`}
      style={{ ['--dot' as string]: noteColor(note.id) }}
      data-depth={depth}
    >
      <button
        type="button"
        className="sn-row__main"
        style={{ paddingLeft: 2 + depth * 16 }}
        onClick={open}
      >
        <span className="sn-row__dot" aria-hidden="true" />
        <span className="sn-row__body">
          <span className="sn-row__title">{note.title || 'Untitled'}</span>
          <span className="sn-row__meta">{brief}</span>
          <span className="sn-row__context">
            <span className="sn-row__date">{date}</span>
            {depth === 0 && (
              <>
                <svg viewBox="0 0 24 24" aria-hidden="true" className="sn-row__folder-icon">
                  <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-10Z" />
                </svg>
                <span className="sn-row__folder">{folderLabel}</span>
              </>
            )}
          </span>
        </span>
      </button>
      <div className="sn-row__actions">
        <button
          type="button"
          className="sn-row__act"
          title="Add page inside"
          aria-label={`Add page inside ${note.title || 'Untitled'}`}
          onClick={addChild}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button
          type="button"
          className="sn-row__act"
          title="More"
          aria-label={`More options for ${note.title || 'Untitled'}`}
          onClick={() => setMenuOpen((value) => !value)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="sn-row__dots">
            <circle cx="12" cy="5.5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="18.5" r="1.6" />
          </svg>
        </button>
        {menuOpen && (
          <RowMenu
            onClose={() => setMenuOpen(false)}
            onShare={() => { setMenuOpen(false); setShareOpen(true); }}
            onRename={() => {
              setMenuOpen(false);
              const next = window.prompt('Rename page', note.title);
              if (next !== null && next.trim()) update.mutate({ id: note.id, patch: { title: next.trim() } });
            }}
            onDelete={() => {
              setMenuOpen(false);
              if (window.confirm(`Delete “${note.title}” and its sub-pages? You can restore it from Trash.`)) {
                del.mutate(note.id);
                if (active) setActiveNote(null);
              }
            }}
          />
        )}
      </div>
      {shareOpen && workspaceId && (
        <ShareModal noteId={note.id} noteTitle={note.title} workspaceId={workspaceId} onClose={() => setShareOpen(false)} />
      )}
    </div>
  );
}

export default function NotesPageList({
  workspaceId,
  mode,
  folderId,
  query,
  onQuery,
  sort,
  onSort,
  onNewPage,
  onOpenNote,
  onMode,
  onFolder,
  onTrash,
}: {
  workspaceId: string;
  mode: NotesMode;
  folderId: string | null;
  query: string;
  onQuery: (value: string) => void;
  sort: NotesSort;
  onSort: (value: NotesSort) => void;
  onNewPage: () => void;
  onOpenNote: () => void;
  onMode: (mode: Exclude<NotesMode, 'folder'>) => void;
  onFolder: (id: string) => void;
  onTrash: () => void;
}) {
  const { data: items = [], isLoading } = useNotesTree(workspaceId);
  const activeNoteId = useNotesStore((state) => state.activeNoteId);
  const searchRef = useRef<HTMLInputElement>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);

  const roots = useMemo(
    () => items.filter((item) => !item.parent_id).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    [items],
  );
  const childCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.parent_id) counts.set(item.parent_id, (counts.get(item.parent_id) || 0) + 1);
    }
    return counts;
  }, [items]);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      const pane = document.getElementById('squadnotes-page-list');
      if (pane?.dataset.collapsed === 'true') return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  const { scope, title, folderName } = useMemo(() => {
    if (mode === 'folder' && folderId) {
      const ids = new Set<string>([folderId]);
      let added = true;
      while (added) {
        added = false;
        for (const item of items) {
          if (item.parent_id && ids.has(item.parent_id) && !ids.has(item.id)) {
            ids.add(item.id);
            added = true;
          }
        }
      }
      const root = items.find((item) => item.id === folderId);
      const scoped = items.filter((item) => ids.has(item.id));
      return {
        scope: scoped,
        title: root?.title || 'Folder',
        folderName: root?.title || 'Folder',
      };
    }

    const base = mode === 'shared'
      ? items.filter((item) => item.visibility === 'shared')
      : items;

    return {
      scope: base,
      title: mode === 'recent' ? 'Recent' : mode === 'shared' ? 'Shared' : 'All notes',
      folderName: null,
    };
  }, [items, mode, folderId]);

  const search = query.trim().toLocaleLowerCase();
  const visible = useMemo(() => {
    const list = search
      ? scope.filter((item) =>
        `${item.title || ''} ${item.snippet || ''}`.toLocaleLowerCase().includes(search))
      : scope;
    const sorted = [...list].sort((a, b) => {
      if (sort === 'title') return (a.title || 'Untitled').localeCompare(b.title || 'Untitled');
      return b.updated_at.localeCompare(a.updated_at);
    });
    return mode === 'recent' && !search && sort === 'updated' ? sorted.slice(0, 30) : sorted;
  }, [scope, search, sort, mode]);

  const titles = useMemo(() => new Map(items.map((item) => [item.id, item.title || 'Untitled'])), [items]);

  // Sub-pages render underneath their parent (indented), not in their own
  // date bucket, so a page and its children stay together.
  const grouped = useMemo(() => {
    const byParent = new Map<string, NoteTreeItem[]>();
    const byId = new Map(items.map((item) => [item.id, item]));
    for (const item of items) {
      if (!item.parent_id) continue;
      const list = byParent.get(item.parent_id) || [];
      list.push(item);
      byParent.set(item.parent_id, list);
    }
    const sortSiblings = (list: NoteTreeItem[]) =>
      [...list].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || b.updated_at.localeCompare(a.updated_at));

    type Row = { note: NoteTreeItem; depth: number };
    const tree = (roots: NoteTreeItem[], depth = 0): Row[] =>
      roots.flatMap((root) => [
        { note: root, depth },
        ...tree(sortSiblings(byParent.get(root.id) || []), depth + 1),
      ]);

    const visibleIds = new Set(visible.map((item) => item.id));
    // Orphans (parent missing from this scope) still surface as roots.
    const visibleRoots = visible.filter(
      (item) => !item.parent_id || !visibleIds.has(item.parent_id),
    );

    if (search || sort !== 'updated') {
      return [{ label: '', rows: visible.map((note): Row => ({ note, depth: 0 })) }];
    }

    if (mode === 'folder') {
      return [{ label: '', rows: tree(visibleRoots) }];
    }

    if (mode !== 'all') {
      return [{ label: '', rows: visible.map((note): Row => ({ note, depth: 0 })) }];
    }

    const groups: { label: string; rows: Row[] }[] = [];
    for (const root of visibleRoots) {
      const label = dateBucket(root.updated_at);
      const rows = tree([root]);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.rows.push(...rows);
      else groups.push({ label, rows });
    }
    return groups;
  }, [items, visible, search, sort, mode, folderId]);

  return (
    <section className="sn-listpane__inner" aria-label="Notes">
      <div className="sn-searchrow">
        <div className="sn-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6" /><path d="m15.5 15.5 4.5 4.5" /></svg>
          <input
            ref={searchRef}
            id="squadnotes-page-search"
            type="search"
            value={query}
            aria-label="Search pages"
            placeholder="Search"
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') onQuery(''); }}
          />
          <button
            type="button"
            className="sn-search__filter"
            title="Sort notes"
            aria-label="Sort notes"
            aria-haspopup="menu"
            aria-expanded={sortOpen}
            onClick={() => setSortOpen((value) => !value)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
          </button>
        </div>
        <button type="button" className="sn-add" title="New note" aria-label="New note" onClick={onNewPage}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      </div>

      <div className="sn-mobilebar">
        <div className="sn-mobilebar__chips">
          {([
            ['all', 'All notes'],
            ['recent', 'Recent'],
            ['shared', 'Shared'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`sn-chip${mode === value ? ' is-active' : ''}`}
              aria-pressed={mode === value}
              onClick={() => { setFoldersOpen(false); onMode(value); }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className={`sn-chip${mode === 'folder' ? ' is-active' : ''}`}
            aria-expanded={foldersOpen}
            onClick={() => setFoldersOpen((value) => !value)}
          >
            Folders
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <button type="button" className="sn-chip" onClick={onTrash}>Trash</button>
        </div>
        {foldersOpen && (
          <div className="sn-mobilebar__folders">
            {roots.length === 0 && <p>No folders yet</p>}
            {roots.map((root) => (
              <button
                key={root.id}
                type="button"
                className={mode === 'folder' && folderId === root.id ? 'is-active' : ''}
                onClick={() => { setFoldersOpen(false); onFolder(root.id); }}
              >
                <span className="sn-mobilebar__dot" style={{ background: noteColor(root.id) }} aria-hidden="true" />
                <span>{root.title || 'Untitled'}</span>
                <span className="sn-mobilebar__count">{childCount.get(root.id) || 0}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="sn-listhead-wrap">
        <div className="sn-listhead">
          <h2>{title}</h2>
          <button
            type="button"
            className="sn-listhead__chev"
            aria-label="Change sort"
            aria-haspopup="menu"
            aria-expanded={sortOpen}
            onClick={() => setSortOpen((value) => !value)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          {folderName && <span className="sn-listhead__hint">Folder</span>}
          <span className="sn-listhead__count">{visible.length}</span>
        </div>
        {sortOpen && (
          <>
            <div className="sn-sort__scrim" onClick={() => setSortOpen(false)} />
            <div className="sn-sort" role="menu">
              <button type="button" role="menuitem" className={sort === 'updated' ? 'is-on' : ''} onClick={() => { onSort('updated'); setSortOpen(false); }}>
                Last updated
              </button>
              <button type="button" role="menuitem" className={sort === 'title' ? 'is-on' : ''} onClick={() => { onSort('title'); setSortOpen(false); }}>
                Title A–Z
              </button>
            </div>
          </>
        )}
      </div>

      <div className="sn-rows">
        {isLoading && (
          <div className="sn-rows__skeleton" role="status" aria-label="Loading notes">
            <span /><span /><span />
          </div>
        )}

        {!isLoading && visible.length === 0 && (
          <div className="sn-rows__empty">
            <p>{search ? `No notes match “${query.trim()}”` : mode === 'folder' ? 'This folder is empty' : 'No notes yet'}</p>
            {!search && <button type="button" onClick={onNewPage}>Create a note</button>}
          </div>
        )}

        {!isLoading && grouped.map((group, index) => (
          <div key={group.label || `group-${index}`} className="sn-group">
            {group.label && <div className="sn-datehead">{group.label}</div>}
            {group.rows.map(({ note, depth }) => (
              <PageRow
                key={note.id}
                note={note}
                active={activeNoteId === note.id}
                folderLabel={note.parent_id ? titles.get(note.parent_id) || 'Notes' : 'Notes'}
                depth={depth}
                onOpen={onOpenNote}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
