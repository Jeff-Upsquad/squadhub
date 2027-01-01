'use client';

import { useState } from 'react';
import type { FolderAction } from './NotesFolderDialog';
import NotesIcon from './NotesIcon';
import { NotesPopover } from './NotesLayers';
import type { FolderEntry, NotesIndex } from './notesList';

/** Collections and folders in the sidebar. */
export default function NotesFolderTree({ index, selectedId, onSelect, onAction }: {
  index: NotesIndex;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAction: (action: FolderAction) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setClosed((previous) => {
    const next = new Set(previous);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const folders = (parentId: string | null, depth: number) => index.foldersIn(parentId).map((folder: FolderEntry) => {
    const nested = index.foldersIn(folder.id).length > 0;
    const open = !closed.has(folder.id);
    return (
      <div key={folder.id}>
        <div className="sn-folder">
          {nested && (
            <button
              type="button" className="sn-folder__toggle" style={{ left: depth * 16 - 8 }} aria-expanded={open}
              aria-label={`${open ? 'Close' : 'Open'} ${folder.label}`} onClick={() => toggle(folder.id)}
            ><NotesIcon n="right" s={11} /></button>
          )}
          <button
            type="button" className="sn-nv" style={{ paddingLeft: 13 + depth * 16 }} title={folder.label}
            aria-current={selectedId === folder.id || undefined} onClick={() => onSelect(folder.id)}
          >
            <NotesIcon n="folder" s={16} />
            <span className="sn-nv__label">{folder.label}</span>
            <span className="sn-nv__count">{folder.count}</span>
          </button>
          {folder.canManage && (
            <NotesPopover
              label={folder.label} width={200}
              trigger={(props) => (
                <button type="button" className="sn-folder__more" aria-label={`Options for ${folder.label}`} {...props}><NotesIcon n="more" s={15} /></button>
              )}
            >
              {(close) => (
                <>
                  <button type="button" className="sn-mi" onClick={() => { close(); onAction({ type: 'create', kind: 'folder', parent: folder }); }}>New folder inside</button>
                  <button type="button" className="sn-mi" onClick={() => {
                    close();
                    onAction({
                      type: 'move', id: folder.id, label: folder.label, legacy: folder.legacy,
                      collectionId: index.collections.find(({ id }) => id === folder.parentId)?.id ?? null,
                    });
                  }}>Move to a collection</button>
                </>
              )}
            </NotesPopover>
          )}
        </div>
        {nested && open && folders(folder.id, depth + 1)}
      </div>
    );
  });

  return (
    <div className="sn-tree sn-scroll">
      {index.collections.map((collection) => {
        const open = !closed.has(collection.id);
        return (
          <div key={collection.id} className="sn-tree__group">
            <div className="sn-folder">
              <button type="button" className="sn-nv sn-nv--collection" aria-expanded={open} onClick={() => toggle(collection.id)}>
                <NotesIcon n="right" s={13} /><span className="sn-nv__label">{collection.name}</span>
              </button>
              <button
                type="button" className="sn-folder__more" title="New folder" aria-label={`New folder in ${collection.name}`}
                onClick={() => onAction({ type: 'create', kind: 'folder', parent: { id: collection.id, label: collection.name, legacy: false } })}
              ><NotesIcon n="plus" s={14} /></button>
            </div>
            {open && folders(collection.id, 1)}
          </div>
        );
      })}
      <div className="sn-tree__group">{folders(null, index.collections.length ? 1 : 0)}</div>
    </div>
  );
}
