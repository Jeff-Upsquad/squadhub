'use client';

import { askConfirm, askValue } from '@/components/qx/ask';
import { useCreateNote, useDeleteNote, useUpdateNote } from '@/hooks/useNotes';
import { useAuthStore } from '@/stores/authStore';
import { useNotesStore } from '@/stores/notesStore';
import type { NoteTreeItem } from '@/views/app/notes/types';
import { titleOf, type FolderEntry } from './notesList';

export type NoteActions = ReturnType<typeof useNoteActions>;

/** What can be done to a page from the list, its menu or the phone screens. */
export function useNoteActions({ workspaceId, pages, notify, onShare, onMove }: {
  workspaceId: string;
  pages: NoteTreeItem[];
  notify: (message: string) => void;
  onShare: (note: { id: string; title: string }) => void;
  onMove: (note: NoteTreeItem) => void;
}) {
  const userId = useAuthStore((state) => state.user?.id);
  const create = useCreateNote(workspaceId);
  const update = useUpdateNote(workspaceId);
  const remove = useDeleteNote(workspaceId);

  function open(id: string) {
    const { setActiveNote, pushRecent } = useNotesStore.getState();
    setActiveNote(id);
    pushRecent(id);
  }

  function add(place: { parent_id?: string; folder_id?: string }) {
    if (create.isPending) return;
    create.mutate({ ...place, title: 'Untitled' }, {
      onSuccess: (note) => open(note.id),
      onError: () => notify('Couldn’t create the note'),
    });
  }

  return {
    open,
    isMine: (note: { owner_id: string }) => note.owner_id === userId,
    addNote: (folder?: FolderEntry) => add(!folder ? {} : folder.legacy ? { parent_id: folder.id } : { folder_id: folder.id }),
    addInside: (id: string) => add({ parent_id: id }),
    share: onShare,
    move: onMove,
    async rename(note: { id: string; title: string }) {
      const title = await askValue({ title: 'Rename note', value: note.title, placeholder: 'Untitled' });
      if (title) update.mutate({ id: note.id, patch: { title } }, { onError: () => notify('Couldn’t rename the note') });
    },
    async trash(note: { id: string; title: string }) {
      const ok = await askConfirm({
        title: `Move “${titleOf(note)}” to Trash?`,
        body: 'Pages inside it go too. You can restore them from Trash.',
        action: 'Move to Trash',
      });
      if (!ok) return;
      remove.mutate(note.id, {
        onError: () => notify('Couldn’t move the note to Trash'),
        onSuccess: () => {
          // Leave the open page when it was deleted, on its own or with a page around it.
          const { activeNoteId, setActiveNote } = useNotesStore.getState();
          const byId = new Map(pages.map((page) => [page.id, page]));
          const seen = new Set<string>();
          for (let id = activeNoteId; id && !seen.has(id); id = byId.get(id)?.parent_id ?? null) {
            if (id === note.id) { setActiveNote(null); return; }
            seen.add(id);
          }
        },
      });
    },
  };
}
