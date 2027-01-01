'use client';

import { useAuthStore } from '@/stores/authStore';
import { useShareDraft, type ShareTab } from '@/views/app/notes/useShareDraft';
import NotesIcon from './NotesIcon';
import { NotesAvatar, NotesSheet } from './NotesLayers';

const TABS: { key: ShareTab; label: string }[] = [
  { key: 'user', label: 'People' }, { key: 'role', label: 'Roles' }, { key: 'department', label: 'Teams' },
];

export default function NotesShare({ noteId, workspaceId, onClose }: { noteId: string; workspaceId: string; onClose: () => void }) {
  const me = useAuthStore((state) => state.user);
  const share = useShareDraft({ noteId, workspaceId, onSaved: onClose });
  const searching = !!share.query.trim();

  return (
    <NotesSheet title="Share note" onClose={onClose}>
      <label className="sn-find sn-find--pill">
        <NotesIcon n="search" s={19} />
        <input type="text" value={share.query} aria-label={`Search ${share.what}`} placeholder="Add people, roles or teams" onChange={(event) => share.setQuery(event.target.value)} />
      </label>
      <div className="sn-chips" role="group" aria-label="Who to share with">
        {TABS.map(({ key, label }) => (
          <button key={key} type="button" className="sn-chip" aria-pressed={share.tab === key} onClick={() => share.changeTab(key)}>{label}</button>
        ))}
      </div>
      {(searching || share.tab !== 'user') && (
        <div className="sn-card sn-card--found sn-scroll">
          {!share.found.length && <p className="sn-none">{searching ? `No ${share.what} found.` : `No ${share.what} to add.`}</p>}
          {share.found.map((option) => (
            <button key={option.grantee_id} type="button" className="sn-r" onClick={() => share.pick(option)}>
              <NotesAvatar name={option.label} seed={option.grantee_id} url={option.avatar_url} size={42} />
              <span className="sn-r__main"><span className="sn-r__title">{option.label}</span></span>
              <NotesIcon n="plus" s={18} />
            </button>
          ))}
        </div>
      )}
      <section className="sn-card">
        <h2>Who can open it</h2>
        <div className="sn-r">
          <NotesAvatar name={me?.display_name || 'You'} seed={me?.id ?? 'you'} url={me?.avatar_url} size={42} />
          <span className="sn-r__main"><span className="sn-r__title">You</span></span>
          <span className="sn-r__owner">Owner</span>
        </div>
        {share.isLoading && <p className="sn-none" role="status">Loading</p>}
        {share.isError && <p className="sn-none" role="alert">Couldn’t load who can open it.</p>}
        {share.draft.map((who) => (
          <div key={`${who.grantee_type}:${who.grantee_id}`} className="sn-r">
            <NotesAvatar name={who.label} seed={who.grantee_id} url={who.avatar_url} size={42} />
            <span className="sn-r__main">
              <span className="sn-r__title">{who.label}</span>
              {who.grantee_type !== 'user' && <span className="sn-r__sub">{who.grantee_type === 'role' ? 'Role' : 'Team'}</span>}
            </span>
            <select
              className="sn-pill" aria-label={`What ${who.label} can do`} value={who.access_level}
              onChange={(event) => {
                const next = event.target.value;
                if (next === 'read' || next === 'edit') share.setLevel(who.grantee_type, who.grantee_id, next);
                else share.remove(who.grantee_type, who.grantee_id);
              }}
            >
              <option value="read">Can view</option>
              <option value="edit">Can edit</option>
              <option value="remove">Remove</option>
            </select>
          </div>
        ))}
      </section>
      {share.saveFailed && <p role="alert" className="sn-error">Couldn’t save. Try again.</p>}
      {/* Saving a list that never loaded would remove everyone on it. */}
      <button type="button" className="sn-big" disabled={share.saving || share.isLoading || share.isError} onClick={share.save}>{share.saving ? 'Saving' : 'Save'}</button>
    </NotesSheet>
  );
}
