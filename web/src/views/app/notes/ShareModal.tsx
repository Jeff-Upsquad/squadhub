'use client';
import { flag, QAvatar, QIcon, QSegments } from '../../../components/qx';
import QDialog from '../../../components/qx/QDialog';
import '../../../styles/screens/docs.css';
import type { NoteAccessLevel } from './types';
import { useShareDraft, type ShareTab } from './useShareDraft';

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
  const { draft, tab, query, setQuery, changeTab, what, found, pick, remove, setLevel, save, isLoading, saving } =
    useShareDraft({ noteId, workspaceId, onSaved: onClose });

  return (
    <QDialog title={`Share “${noteTitle || 'Untitled'}”`} look="qx-docs" onClose={onClose}>
      <QSegments
        label="Who to share with" value={tab}
        onChange={(next) => changeTab(next as ShareTab)}
        options={[{ key: 'user', label: 'People' }, { key: 'role', label: 'Roles' }, { key: 'department', label: 'Teams' }]}
      />
      <label className="fl">
        <QIcon n="search" s={16} w={2} />
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${what}`} aria-label={`Search ${what}`} />
      </label>
      <div className="fnd sc">
        {found.map((f) => (
          <button key={f.grantee_id} type="button" className="pr2" onClick={() => pick(f)}>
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
        <button type="button" className="pi k" onClick={save} disabled={saving || isLoading}>{saving ? 'Saving…' : 'Save'}</button>
      </footer>
    </QDialog>
  );
}
