'use client';
import { useEffect, useState } from 'react';
import api from '../../../services/api';
import { useNoteShares, useSetNoteShares } from '../../../hooks/useNotes';
import type { GranteeOption, NoteAccessLevel, NoteGranteeType } from './types';

export interface DraftShare {
  grantee_type: NoteGranteeType;
  grantee_id: string;
  access_level: NoteAccessLevel;
  label: string;
  avatar_url?: string | null;
}

interface UserResult {
  id: string;
  display_name: string;
  avatar_url: string | null;
}

export type ShareTab = 'user' | 'role' | 'department';

/** Who a page is shared with, edited as a draft until saved. Drawn by ShareModal and by SquadNotes. */
export function useShareDraft({ noteId, workspaceId, onSaved }: { noteId: string; workspaceId: string; onSaved: () => void }) {
  const { data, isLoading, isError } = useNoteShares(noteId);
  const setShares = useSetNoteShares(noteId, workspaceId);

  const [draft, setDraft] = useState<DraftShare[]>([]);
  const [tab, setTab] = useState<ShareTab>('user');
  const [query, setQuery] = useState('');
  const [userResults, setUserResults] = useState<UserResult[]>([]);
  const [options, setOptions] = useState<{ roles: GranteeOption[]; departments: GranteeOption[] }>({ roles: [], departments: [] });

  // Seed from server.
  useEffect(() => {
    if (data?.shares) {
      setDraft(data.shares.map((s) => ({ grantee_type: s.grantee_type, grantee_id: s.grantee_id, access_level: s.access_level, label: s.label, avatar_url: s.avatar_url })));
    }
  }, [data]);

  // Role/department options.
  useEffect(() => {
    api.get('/notes/grantee-options').then((r) => setOptions(r.data.data)).catch(() => {});
  }, []);

  // Debounced user search.
  useEffect(() => {
    if (tab !== 'user') return;
    const q = query.trim();
    if (!q) { setUserResults([]); return; }
    const t = setTimeout(() => {
      api.get(`/users/search?q=${encodeURIComponent(q)}&workspace_id=${workspaceId}`)
        .then((r) => setUserResults(r.data.data || []))
        .catch(() => setUserResults([]));
    }, 200);
    return () => clearTimeout(t);
  }, [query, tab, workspaceId]);

  const has = (type: NoteGranteeType, id: string) => draft.some((d) => d.grantee_type === type && d.grantee_id === id);
  const add = (s: DraftShare) => { if (!has(s.grantee_type, s.grantee_id)) setDraft((d) => [...d, s]); };
  const remove = (type: NoteGranteeType, id: string) => setDraft((d) => d.filter((x) => !(x.grantee_type === type && x.grantee_id === id)));
  const setLevel = (type: NoteGranteeType, id: string, level: NoteAccessLevel) =>
    setDraft((d) => d.map((x) => (x.grantee_type === type && x.grantee_id === id ? { ...x, access_level: level } : x)));

  const save = () => {
    setShares.mutate(
      draft.map((d) => ({ grantee_type: d.grantee_type, grantee_id: d.grantee_id, access_level: d.access_level })),
      { onSuccess: onSaved },
    );
  };

  const tabOptions: GranteeOption[] = tab === 'role' ? options.roles : tab === 'department' ? options.departments : [];
  const filteredOpts = tabOptions.filter((o) => o.name.toLowerCase().includes(query.toLowerCase()));

  const what = tab === 'user' ? 'people' : tab === 'role' ? 'roles' : 'teams';
  const found: DraftShare[] = tab === 'user'
    ? userResults.map((u) => ({ grantee_type: 'user', grantee_id: u.id, access_level: 'read', label: u.display_name, avatar_url: u.avatar_url }))
    : filteredOpts.map((o) => ({ grantee_type: tab, grantee_id: o.id, access_level: 'read', label: o.name }));

  const pick = (share: DraftShare) => { add(share); setQuery(''); };
  const changeTab = (next: ShareTab) => { setTab(next); setQuery(''); };

  return {
    draft, tab, query, setQuery, changeTab, what, pick, remove, setLevel, save, isLoading, isError,
    found: found.filter((f) => !has(f.grantee_type, f.grantee_id)),
    saving: setShares.isPending, saveFailed: setShares.isError,
  };
}
