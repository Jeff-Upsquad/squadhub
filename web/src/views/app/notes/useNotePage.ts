'use client';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNoteAutosave, useNotesTree } from '../../../hooks/useNotes';
import { useAuthStore } from '../../../stores/authStore';
import { askValue } from '../../../components/qx/ask';
import { useNoteUpload } from './useNoteUpload';
import type { Note, NotePatch, NoteTreeItem } from './types';

/** The page and the pages it sits inside, outermost first. */
function useBreadcrumbs(noteId: string, workspaceId: string): NoteTreeItem[] {
  const { data: items } = useNotesTree(workspaceId);
  if (!items) return [];
  const byId = new Map(items.map((n) => [n.id, n]));
  const chain: NoteTreeItem[] = [];
  let cur = byId.get(noteId);
  let guard = 0;
  while (cur && guard < 50) {
    chain.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    guard += 1;
  }
  return chain;
}

/** Data, edits and saving for one open page. Each place that shows a page draws it its own way. */
export function useNotePage(note: Note) {
  const qc = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);
  const { save, flush, status: saveStatus } = useNoteAutosave(note.id);
  const { upload } = useNoteUpload(note.id);
  const crumbs = useBreadcrumbs(note.id, note.workspace_id);
  const [title, setTitle] = useState(note.title);
  const [linkStatus, setLinkStatus] = useState('');
  const editable = note.access !== 'read';

  useEffect(() => setTitle(note.title), [note.id, note.title]);

  const patchNoteCache = (patch: NotePatch) =>
    qc.setQueryData<Note>(['notes', 'note', note.id], (old) => (old ? { ...old, ...patch } : old));

  const apply = (patch: NotePatch, opts?: { tree?: boolean }) => {
    patchNoteCache(patch);
    if (opts?.tree) {
      qc.setQueryData<NoteTreeItem[]>(['notes', 'tree', note.workspace_id], (old) =>
        old?.map((n) => (n.id === note.id ? { ...n, ...patch } : n)));
    }
    save(patch);
  };

  // Keep the cached note in sync with editor saves so navigating away and back
  // within the session reflects edits (the autosave PATCH alone doesn't update
  // the query cache, which has staleTime: Infinity).
  const saveContent = (patch: NotePatch) => { patchNoteCache(patch); save(patch); };

  const onTitle = (value: string) => {
    setTitle(value);
    apply({ title: value }, { tree: true });
  };

  const onIcon = async () => {
    if (!editable) return;
    const next = await askValue({ title: 'Page icon', value: note.icon || '📄', placeholder: 'An emoji', allowEmpty: true });
    if (next === null) return;
    apply({ icon: next.trim() || null }, { tree: true });
  };

  const uploadCover = async (file: File) => {
    const res = await upload(file);
    if (res) apply({ cover_url: res.file_url, ...(note.banner === false && { banner: true }) });
  };

  useEffect(() => {
    if (!linkStatus) return;
    const t = setTimeout(() => setLinkStatus(''), 2200);
    return () => clearTimeout(t);
  }, [linkStatus]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(`/squadnotes?note=${note.id}`, window.location.origin).href);
      setLinkStatus('Link copied');
    } catch {
      setLinkStatus('Couldn’t copy link');
    }
  };

  return {
    title, onTitle, onIcon, editable, isOwner: note.owner_id === userId, crumbs,
    apply, saveContent, uploadCover, copyLink, linkStatus, saveStatus, retrySave: flush,
  };
}
