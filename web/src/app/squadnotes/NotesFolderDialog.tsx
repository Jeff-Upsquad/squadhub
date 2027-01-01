'use client';

import { useState, type FormEvent } from 'react';
import { useCreateNotesFolder, useMoveNotesFolder } from '@/hooks/useNotes';
import type { NotesFolder } from '@/views/app/notes/types';
import { NotesSheet } from './NotesLayers';
import NotesIcon from './NotesIcon';

export type FolderAction =
  | { type: 'create'; kind: NotesFolder['kind']; parent?: { id: string; label: string; legacy: boolean } }
  | { type: 'move'; id: string; label: string; legacy: boolean; collectionId: string | null };

/** Makes a folder or collection, or moves one into a collection. */
export default function NotesFolderDialog({ workspaceId, action, collections, onCreated, onClose }: {
  workspaceId: string;
  action: FolderAction;
  collections: NotesFolder[];
  onCreated: (folder: NotesFolder) => void;
  onClose: () => void;
}) {
  const create = useCreateNotesFolder(workspaceId);
  const move = useMoveNotesFolder(workspaceId);
  const [name, setName] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const pending = create.isPending || move.isPending;
  const failed = create.isError || move.isError;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (action.type !== 'create' || !name.trim() || pending) return;
    create.mutate({
      name: name.trim(),
      kind: action.kind,
      parent_id: action.parent ? (action.parent.legacy ? undefined : action.parent.id) : collectionId || undefined,
      parent_note_id: action.parent?.legacy ? action.parent.id : undefined,
    }, { onSuccess: (folder) => { onClose(); onCreated(folder); } });
  }

  if (action.type === 'move') {
    return (
      <NotesSheet title="Move to a collection" onClose={onClose}>
        <p className="sn-sheet__lead">{action.label}</p>
        <div className="sn-card">
          {[...collections, { id: null, name: 'No collection' }].map((collection) => (
            <button
              key={collection.id ?? 'none'} type="button" className="sn-r sn-r--menu" disabled={pending}
              aria-pressed={action.collectionId === collection.id}
              onClick={() => move.mutate(
                { id: action.id, legacy: action.legacy, collection_id: collection.id },
                { onSuccess: onClose },
              )}
            >
              <NotesIcon n={collection.id ? 'collection' : 'close'} s={20} />
              <span className="sn-r__label">{collection.name}</span>
              {action.collectionId === collection.id && <NotesIcon n="check" s={18} />}
            </button>
          ))}
        </div>
        {failed && <p role="alert" className="sn-error">Couldn’t move it. Try again.</p>}
      </NotesSheet>
    );
  }

  const what = action.kind === 'collection' ? 'collection' : 'folder';
  return (
    <NotesSheet title={`New ${what}`} onClose={onClose}>
      {action.parent && <p className="sn-sheet__lead">In {action.parent.label}</p>}
      <form onSubmit={submit}>
        <label className="sn-find sn-find--pill">
          <NotesIcon n={what} s={19} />
          <input autoFocus maxLength={120} value={name} placeholder="Name" aria-label={`Name of the ${what}`} onChange={(event) => setName(event.target.value)} />
        </label>
        {action.kind === 'folder' && !action.parent && collections.length > 0 && (
          <div className="sn-card">
            <label className="sn-r sn-r--menu">
              <span className="sn-r__label">Collection</span>
              <select className="sn-pill" value={collectionId} onChange={(event) => setCollectionId(event.target.value)}>
                <option value="">None</option>
                {collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
              </select>
            </label>
          </div>
        )}
        {failed && <p role="alert" className="sn-error">Couldn’t save it. Try again.</p>}
        <button type="submit" className="sn-big" disabled={pending || !name.trim()}>{pending ? 'Creating' : `Create ${what}`}</button>
      </form>
    </NotesSheet>
  );
}
