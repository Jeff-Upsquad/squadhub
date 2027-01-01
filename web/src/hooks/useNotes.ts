import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../services/api';
import type {
  Note,
  NoteTreeItem,
  NotesFolder,
  NotePatch,
  NoteSharesResponse,
  NoteTrashItem,
  NoteShare,
  UnfurlResult,
} from '../views/app/notes/types';

// ---- queries ---------------------------------------------------------------

// The sidebar page tree. The server scopes to the caller's workspace + access
// (owned + shared roots), so we only key the cache by workspaceId.
export function useNotesTree(workspaceId: string | undefined) {
  return useQuery<NoteTreeItem[]>({
    queryKey: ['notes', 'tree', workspaceId],
    queryFn: async () => {
      const res = await api.get('/notes', { params: { workspace_id: workspaceId } });
      return res.data.data;
    },
    enabled: !!workspaceId,
  });
}

// One full page. staleTime: Infinity — the editor owns local edits after the
// first load; a background refetch would clobber in-progress changes (saves
// flow one-way via the autosave PATCH below).
export function useNote(noteId: string | null) {
  return useQuery<Note>({
    queryKey: ['notes', 'note', noteId],
    queryFn: async () => {
      const res = await api.get(`/notes/${noteId}`);
      return res.data.data;
    },
    enabled: !!noteId,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

export function useNotesTrash(workspaceId: string | undefined) {
  return useQuery<NoteTrashItem[]>({
    queryKey: ['notes', 'trash', workspaceId],
    queryFn: async () => {
      const res = await api.get('/notes/trash', { params: { workspace_id: workspaceId } });
      return res.data.data;
    },
    enabled: !!workspaceId,
  });
}

export function useNoteShares(noteId: string | null) {
  return useQuery<NoteSharesResponse>({
    queryKey: ['notes', 'shares', noteId],
    queryFn: async () => {
      const res = await api.get(`/notes/${noteId}/shares`);
      return res.data.data;
    },
    enabled: !!noteId,
  });
}

// ---- mutations -------------------------------------------------------------

export function useCreateNote(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { parent_id?: string | null; folder_id?: string; title?: string; icon?: string }) => {
      const res = await api.post('/notes', body, { params: { workspace_id: workspaceId } });
      return res.data.data as Note;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] });
    },
  });
}

export function useUpdateNote(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string; patch: NotePatch }) => {
      const res = await api.patch(`/notes/${vars.id}`, vars.patch);
      return res.data.data as Note;
    },
    onSuccess: (data, { id, patch }) => {
      qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] });
      // Only what changed: the page may be open with edits the server does not have yet.
      qc.setQueryData<Note>(['notes', 'note', id], (old) => (old
        ? { ...old, ...patch, updated_at: data.updated_at, last_edited_by: data.last_edited_by } : old));
    },
  });
}

export function useDeleteNote(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/notes/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] });
      qc.invalidateQueries({ queryKey: ['notes', 'trash', workspaceId] });
    },
  });
}

export function useRestoreNote(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/notes/${id}/restore`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] });
      qc.invalidateQueries({ queryKey: ['notes', 'trash', workspaceId] });
    },
  });
}

export function useMoveNote(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { id: string; parent_id: string | null; position?: number }) => {
      await api.post(`/notes/${vars.id}/move`, { parent_id: vars.parent_id, position: vars.position });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] });
    },
  });
}

export function useSetNoteShares(noteId: string | null, workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (shares: Array<Pick<NoteShare, 'grantee_type' | 'grantee_id' | 'access_level'>>) => {
      const res = await api.put(`/notes/${noteId}/shares`, { shares });
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes', 'shares', noteId] });
      qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] });
    },
  });
}

// Bookmark/embed metadata for a pasted URL. Cached by URL.
export function useUnfurl(url: string, opts?: { enabled?: boolean }) {
  return useQuery<UnfurlResult>({
    queryKey: ['notes', 'unfurl', url],
    queryFn: async () => {
      const res = await api.get(`/notes/unfurl?url=${encodeURIComponent(url)}`);
      return res.data.data;
    },
    enabled: (opts?.enabled ?? true) && !!url,
    staleTime: Infinity,
  });
}

// Imperative unfurl (used inside Tiptap node views / paste handler).
export async function fetchUnfurl(url: string): Promise<UnfurlResult | null> {
  try {
    const res = await api.get(`/notes/unfurl?url=${encodeURIComponent(url)}`);
    return res.data.data as UnfurlResult;
  } catch {
    return null;
  }
}

export function useNotesFolders(workspaceId: string) {
  return useQuery<NotesFolder[]>({
    queryKey: ['notes', 'folders', workspaceId],
    queryFn: async () => (await api.get('/notes/folders', { params: { workspace_id: workspaceId } })).data.data,
  });
}

export function useCreateNotesFolder(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      name: string;
      kind: NotesFolder['kind'];
      parent_id?: string;
      parent_note_id?: string;
    }) => (await api.post('/notes/folders', body, { params: { workspace_id: workspaceId } })).data.data as NotesFolder,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notes', 'folders', workspaceId] }),
  });
}

export function useMoveNotesFolder(workspaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { id: string; legacy: boolean; collection_id: string | null }) =>
      api.post('/notes/folders/move', body, { params: { workspace_id: workspaceId } }),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['notes', 'folders', workspaceId] }),
      qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] }),
    ]),
  });
}

// ---- autosave --------------------------------------------------------------

export type NoteSaveStatus = 'saved' | 'saving' | 'error';

// Debounced one-way autosave for the open page — mirrors useWhiteboardAutosave.
// Call save(patch) on every edit (coalesces); flush() persists immediately and
// runs on unmount so the last edit is never lost. Deliberately does NOT
// invalidate the note query (that would refetch and clobber local edits).
// Saves go out one at a time, so an older edit can never land after a newer one.
export function useNoteAutosave(noteId: string | null) {
  const qc = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<NotePatch | null>(null);
  const sending = useRef(false);
  const mounted = useRef(true);
  const edited = useRef(false);
  const [status, setStatus] = useState<NoteSaveStatus>('saved');

  const flush = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const patch = pending.current;
    if (!patch || !noteId) return;
    // The running save picks this up when it finishes. Nothing would after unmount.
    if (sending.current && mounted.current) return;
    pending.current = null;
    sending.current = true;
    setStatus('saving');
    api.patch(`/notes/${noteId}`, patch).then((res) => {
      sending.current = false;
      const { updated_at, last_edited_by } = (res.data?.data ?? {}) as Partial<Note>;
      if (updated_at) {
        qc.setQueryData<Note>(['notes', 'note', noteId], (old) => (old ? { ...old, updated_at, last_edited_by: last_edited_by ?? null } : old));
        qc.setQueriesData<NoteTreeItem[]>({ queryKey: ['notes', 'tree'] }, (old) =>
          old?.map((item) => (item.id === noteId ? { ...item, updated_at } : item)));
      }
      if (!mounted.current) void qc.invalidateQueries({ queryKey: ['notes', 'tree'] });
      else if (!pending.current) setStatus('saved');
      else if (!timer.current) flush();
    }).catch(() => {
      sending.current = false;
      // Keep what was not saved, so the next edit or a retry sends it again.
      pending.current = { ...patch, ...pending.current };
      if (mounted.current) setStatus('error');
    });
  }, [noteId, qc]);

  const save = useCallback((patch: NotePatch) => {
    edited.current = true;
    pending.current = { ...pending.current, ...patch };
    setStatus('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 1200);
  }, [flush]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pending.current) flush();
      // Previews in the page list come from the server.
      else if (edited.current && !sending.current) void qc.invalidateQueries({ queryKey: ['notes', 'tree'] });
    };
  }, [flush, qc]);

  return { save, flush, status };
}
