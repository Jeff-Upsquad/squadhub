'use client';

import { useEffect } from 'react';
import { useNotesTrash, useRestoreNote } from '@/hooks/useNotes';

export default function NotesTrash({
  workspaceId,
  onClose,
}: {
  workspaceId: string;
  onClose: () => void;
}) {
  const { data: trash, isLoading } = useNotesTrash(workspaceId);
  const restore = useRestoreNote(workspaceId);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="sn-modal" role="presentation" onClick={onClose}>
      <div className="sn-modal__panel" role="dialog" aria-label="Trash" onClick={(event) => event.stopPropagation()}>
        <header className="sn-modal__head">
          <h2>Trash</h2>
          <button type="button" className="sn-iconbtn" aria-label="Close trash" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <div className="sn-trash">
          {isLoading && <p className="sn-trash__empty">Loading…</p>}
          {!isLoading && (!trash || trash.length === 0) && <p className="sn-trash__empty">Trash is empty</p>}
          {trash?.map((item) => (
            <div key={item.id} className="sn-trash__row">
              <span className="sn-trash__icon" aria-hidden="true">{item.icon || '▤'}</span>
              <span className="sn-trash__title">{item.title || 'Untitled'}</span>
              <button
                type="button"
                className="sn-trash__restore"
                disabled={restore.isPending}
                onClick={() => restore.mutate(item.id)}
              >
                Restore
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
