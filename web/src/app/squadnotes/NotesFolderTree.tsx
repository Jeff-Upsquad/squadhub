'use client';

import { useId, useState, type FormEvent } from 'react';
import { useCreateNotesFolder, useMoveNotesFolder, useNotesFolders } from '@/hooks/useNotes';
import { useAuthStore } from '@/stores/authStore';
import type { NoteTreeItem, NotesFolder } from '@/views/app/notes/types';

interface FolderEntry {
  id: string;
  label: string;
  parentId: string | null;
  legacy: boolean;
  canManage: boolean;
}

type Action =
  | { type: 'create'; kind: NotesFolder['kind']; parent?: FolderEntry }
  | { type: 'move'; folder: FolderEntry };

export default function NotesFolderTree({
  workspaceId, pages, selectedId, onSelect,
}: {
  workspaceId: string;
  pages: NoteTreeItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const fieldId = useId();
  const userId = useAuthStore((state) => state.user?.id);
  const { data: folders = [], isLoading, isError } = useNotesFolders(workspaceId);
  const create = useCreateNotesFolder(workspaceId);
  const move = useMoveNotesFolder(workspaceId);
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState('');
  const [destination, setDestination] = useState('');
  const [error, setError] = useState('');
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const pending = create.isPending || move.isPending;

  const collections = folders.filter((folder) => folder.kind === 'collection');
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const legacy: FolderEntry[] = pages
    .filter((page) => !page.parent_id && (!page.folder_id || byId.get(page.folder_id)?.kind !== 'folder'))
    .map((page) => ({
      id: page.id,
      label: page.title || 'Untitled',
      parentId: page.folder_id && byId.has(page.folder_id) ? page.folder_id : null,
      legacy: true,
      canManage: page.owner_id === userId,
    }));
  const legacyIds = new Set(legacy.map((folder) => folder.id));
  const entries: FolderEntry[] = [
    ...folders.filter((folder) => folder.kind === 'folder').map((folder) => ({
      id: folder.id,
      label: folder.name,
      parentId: folder.parent_id ?? (folder.parent_note_id && legacyIds.has(folder.parent_note_id) ? folder.parent_note_id : null),
      legacy: false,
      canManage: true,
    })),
    ...legacy,
  ];
  const children = new Map<string | null, FolderEntry[]>();
  for (const folder of entries) {
    const siblings = children.get(folder.parentId) ?? [];
    siblings.push(folder);
    children.set(folder.parentId, siblings);
  }

  function start(next: Action) {
    setName('');
    setError('');
    setDestination(next.type === 'move' && collections.some(({ id }) => id === next.folder.parentId)
      ? next.folder.parentId ?? '' : '');
    setAction(next);
  }

  function expand(id: string) {
    setClosed((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  }

  function toggle(id: string) {
    setClosed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!action || pending) return;
    setError('');
    try {
      if (action.type === 'create') {
        const folderName = name.trim();
        if (!folderName) return;
        const folder = await create.mutateAsync({
          name: folderName,
          kind: action.kind,
          parent_id: action.parent?.legacy ? undefined : action.parent?.id,
          parent_note_id: action.parent?.legacy ? action.parent.id : undefined,
        });
        if (action.parent) expand(action.parent.id);
        if (folder.kind === 'folder') onSelect(folder.id);
      } else {
        await move.mutateAsync({ id: action.folder.id, legacy: action.folder.legacy, collection_id: destination || null });
        if (destination) expand(destination);
      }
      setAction(null);
    } catch {
      setError(action.type === 'create' ? 'Could not save. Try again.' : 'Could not move folder. Try again.');
    }
  }

  function renderFolders(parentId: string | null) {
    return (children.get(parentId) ?? []).map((folder) => {
      const hasChildren = children.has(folder.id);
      const open = !closed.has(folder.id);
      return (
        <div key={folder.id} className="sn-organizer__branch">
          <div className={`sn-organizer__row${selectedId === folder.id ? ' is-active' : ''}`}>
            {hasChildren && (
              <button type="button" className="sn-organizer__toggle" aria-expanded={open}
                aria-label={`${open ? 'Collapse' : 'Expand'} ${folder.label}`} onClick={() => toggle(folder.id)}>
                {open ? '▾' : '▸'}
              </button>
            )}
            <button type="button" className="sn-organizer__name" title={folder.label}
              aria-current={selectedId === folder.id ? 'true' : undefined} onClick={() => onSelect(folder.id)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h7l2 2h9v10H3z" /></svg>
              <span>{folder.label}</span>
            </button>
            {folder.canManage && (
              <>
                <button type="button" title="New Subfolder" aria-label={`New Subfolder in ${folder.label}`}
                  onClick={() => start({ type: 'create', kind: 'folder', parent: folder })}>+</button>
                <button type="button" title="Move to Collection" aria-label={`Move ${folder.label} to Collection`}
                  onClick={() => start({ type: 'move', folder })}>↗</button>
              </>
            )}
          </div>
          {open && hasChildren && <div className="sn-organizer__children">{renderFolders(folder.id)}</div>}
        </div>
      );
    });
  }

  const title = action?.type === 'move' ? 'Move to Collection'
    : action?.kind === 'collection' ? 'New Collection'
    : action?.parent && byId.get(action.parent.id)?.kind !== 'collection' ? 'New Subfolder' : 'New Folder';

  return (
    <div className="sn-organizer">
      <div className="sn-organizer__actions">
        <button type="button" onClick={() => start({ type: 'create', kind: 'folder' })}>New Folder</button>
        <button type="button" onClick={() => start({ type: 'create', kind: 'collection' })}>New Collection</button>
      </div>
      {isLoading && <p className="sn-rail__hint">Loading folders…</p>}
      {isError && <p role="alert" className="sn-rail__hint">Could not load folders and collections.</p>}
      {action && (
        <form className="sn-organizer__form" onSubmit={submit}>
          <label htmlFor={fieldId}>
            {title}{action.type === 'move' ? ` · ${action.folder.label}` : ''}
          </label>
          {action.type === 'move' ? (
            <select id={fieldId} autoFocus value={destination} onChange={(event) => setDestination(event.target.value)}>
              <option value="">Outside collections</option>
              {collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
            </select>
          ) : (
            <input id={fieldId} autoFocus required maxLength={120} value={name} placeholder="Name"
              onChange={(event) => setName(event.target.value)} />
          )}
          {error && <p role="alert">{error}</p>}
          <div className="sn-organizer__actions">
            <button type="submit" disabled={pending || (action.type === 'create' && !name.trim())}>
              {action.type === 'move' ? 'Move' : 'Create'}
            </button>
            <button type="button" disabled={pending} onClick={() => setAction(null)}>Cancel</button>
          </div>
        </form>
      )}
      {collections.map((collection) => {
        const open = !closed.has(collection.id);
        return (
          <div key={collection.id} className="sn-organizer__branch">
            <div className="sn-organizer__row">
              <button type="button" className="sn-organizer__name sn-organizer__collection"
                aria-expanded={open} onClick={() => toggle(collection.id)}>
                <span aria-hidden="true">{open ? '▾' : '▸'}</span>
                <span>{collection.name}</span>
              </button>
              <button type="button" title="New Folder" aria-label={`New Folder in ${collection.name}`}
                onClick={() => start({
                  type: 'create', kind: 'folder',
                  parent: { id: collection.id, label: collection.name, parentId: null, legacy: false, canManage: true },
                })}>+</button>
            </div>
            {open && <div className="sn-organizer__children">{renderFolders(collection.id)}</div>}
          </div>
        );
      })}
      {renderFolders(null)}
      {!isLoading && !isError && collections.length === 0 && entries.length === 0 && <p className="sn-rail__hint">No folders yet</p>}
    </div>
  );
}
