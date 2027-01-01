'use client';

import { useNotesTrash, useRestoreNote } from '@/hooks/useNotes';
import NotesIcon from './NotesIcon';
import { shortDate, titleOf } from './notesList';

/** Deleted pages with a way back. `card` is the phone look. */
export default function NotesTrash({ workspaceId, query = '', card = false }: { workspaceId: string; query?: string; card?: boolean }) {
  const { data: trash = [], isLoading, isError } = useNotesTrash(workspaceId);
  const restore = useRestoreNote(workspaceId);
  const search = query.trim().toLocaleLowerCase();
  const rows = trash.filter((item) => titleOf(item).toLocaleLowerCase().includes(search));

  if (isLoading) return <p className="sn-none" role="status">Loading</p>;
  if (isError) return <p className="sn-none" role="alert">Couldn’t load the Trash.</p>;
  if (!rows.length) return <p className="sn-none">{search ? 'No notes match your search.' : 'Trash is empty.'}</p>;
  return (
    <div className={card ? 'sn-card' : undefined}>
      {restore.isError && <p className="sn-error" role="alert">Couldn’t restore it. Try again.</p>}
      {rows.map((item) => (
        <div key={item.id} className={card ? 'sn-r' : 'sn-row sn-row--trash'}>
          {card && <span className="sn-tile"><NotesIcon n="note" s={20} /></span>}
          <span className="sn-r__main">
            <span className="sn-r__title">{titleOf(item)}</span>
            <span className="sn-r__sub">Deleted {shortDate(item.deleted_at)}</span>
          </span>
          <button type="button" className="sn-pill" disabled={restore.isPending} onClick={() => restore.mutate(item.id)}>Restore</button>
        </div>
      ))}
    </div>
  );
}
