'use client';
import { useEffect, useState } from 'react';
import api from '../../../services/api';
import { useNoteShares, useSetNoteShares } from '../../../hooks/useNotes';
import { flag, QAvatar, QIcon, QSegments } from '../../../components/qx';
import QDialog from '../../../components/qx/QDialog';
import '../../../styles/screens/docs.css';
import type { GranteeOption, NoteAccessLevel, NoteGranteeType } from './types';

interface DraftShare {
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

type Tab = 'user' | 'role' | 'department';

export default function ShareModal({
  noteId,
  noteTitle,
  workspaceId,
  onClose,
}: {
  noteId: string;
  noteTitle: string;
  workspaceId: string;
  onClose: () => void;
}) {
  const { data, isLoading } = useNoteShares(noteId);
  const setShares = useSetNoteShares(noteId, workspaceId);

  const [draft, setDraft] = useState<DraftShare[]>([]);
  const [tab, setTab] = useState<Tab>('user');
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
      { onSuccess: onClose },
    );
  };

  const tabOptions: GranteeOption[] = tab === 'role' ? options.roles : tab === 'department' ? options.departments : [];
  const filteredOpts = tabOptions.filter((o) => o.name.toLowerCase().includes(query.toLowerCase()));

  const what = tab === 'user' ? 'people' : tab === 'role' ? 'roles' : 'teams';
  const found: DraftShare[] = tab === 'user'
    ? userResults.map((u) => ({ grantee_type: 'user', grantee_id: u.id, access_level: 'read', label: u.display_name, avatar_url: u.avatar_url }))
    : filteredOpts.map((o) => ({ grantee_type: tab, grantee_id: o.id, access_level: 'read', label: o.name }));

  return (
    <QDialog title={`Share “${noteTitle || 'Untitled'}”`} look="qx-docs" onClose={onClose}>
      <QSegments
        label="Who to share with" value={tab}
        onChange={(next) => { setTab(next as Tab); setQuery(''); }}
        options={[{ key: 'user', label: 'People' }, { key: 'role', label: 'Roles' }, { key: 'department', label: 'Teams' }]}
      />
      <label className="fl">
        <QIcon n="search" s={16} w={2} />
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${what}`} aria-label={`Search ${what}`} />
      </label>
      <div className="fnd sc">
        {found.filter((f) => !has(f.grantee_type, f.grantee_id)).map((f) => (
          <button key={f.grantee_id} type="button" className="pr2" onClick={() => { add(f); setQuery(''); }}>
            <QAvatar small name={f.label} seed={f.grantee_id} url={f.avatar_url} />
            <span className="el">{f.label}</span>
            <QIcon n="plus" s={16} w={2} />
          </button>
        ))}
      </div>

      <div className="mt">Shared with</div>
      {isLoading && <p className="nt1">Loading…</p>}
      {!isLoading && draft.length === 0 && <p className="nt1">Private, only you can see it.</p>}
      {draft.map((d) => (
        <div key={`${d.grantee_type}:${d.grantee_id}`} className="pr2">
          <QAvatar small name={d.label} seed={d.grantee_id} url={d.avatar_url} />
          <span className="el">{d.label}{d.grantee_type !== 'user' && <small>{d.grantee_type === 'role' ? 'Role' : 'Team'}</small>}</span>
          <div className="sg">
            {(['read', 'edit'] as NoteAccessLevel[]).map((level) => (
              <button key={level} type="button" data-on={flag(d.access_level === level)} aria-pressed={d.access_level === level}
                onClick={() => setLevel(d.grantee_type, d.grantee_id, level)}>{level === 'read' ? 'Can view' : 'Can edit'}</button>
            ))}
          </div>
          <button type="button" className="ic sm" title="Remove" aria-label={`Remove ${d.label}`} onClick={() => remove(d.grantee_type, d.grantee_id)}><QIcon n="close" s={14} w={2.1} /></button>
        </div>
      ))}

      <footer>
        <button type="button" className="pi" onClick={onClose}>Cancel</button>
        <button type="button" className="pi k" onClick={save} disabled={setShares.isPending || isLoading}>{setShares.isPending ? 'Saving…' : 'Save'}</button>
      </footer>
    </QDialog>
  );
}
