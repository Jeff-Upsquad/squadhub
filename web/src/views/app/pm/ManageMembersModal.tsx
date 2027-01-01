import { useState } from 'react';
import { QAvatar, QIcon, QMenu } from '../../../components/qx';
import QWindow, { QWindowHead } from '../../../components/qx/QWindow';
import { InView, PickRow } from '../../../components/qx/WindowFields';
import { useQuery } from '@tanstack/react-query';
import api from '../../../services/api';
import { useMemberships, useAddMember, useUpdateMemberAccess, useRemoveMember } from '../../../hooks/useMemberships';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import type { ResourceType, AccessLevel } from '@squadhub/shared';

type Level = { value: AccessLevel; label: string; description: string };

const ACCESS_LEVELS: Level[] = [
  { value: 'viewer', label: 'View only', description: 'Can only view' },
  { value: 'commenter', label: 'Comment only', description: 'Can view and comment' },
  { value: 'member', label: 'Full access', description: 'Can create, edit and delete tasks' },
  { value: 'manager', label: 'Manager', description: 'Full control including settings' },
];

export default function ManageMembersModal({
  resourceType,
  resourceId,
  resourceName,
  onClose,
  internalOnly = false,
}: {
  resourceType: ResourceType;
  resourceId: string;
  resourceName: string;
  onClose: () => void;
  internalOnly?: boolean;
}) {
  const isBotChannel = useWorkspaceStore(s => resourceType === 'channel' && !!s.channels.find(c => c.id === resourceId)?.squad_bot_id);
  const onlyInternal = internalOnly || isBotChannel;
  const levels: Level[] = onlyInternal ? [
    { value: 'viewer', label: 'View only', description: 'Read questions and discussion' },
    { value: 'commenter', label: 'Commenter', description: 'Reply and guide the bot' },
    { value: 'member', label: 'Member', description: 'Reply and guide the bot' },
    { value: 'manager', label: 'Channel admin', description: 'Guide the bot and invite teammates' },
  ] : ACCESS_LEVELS;
  const workspace = useWorkspaceStore((s) => s.currentWorkspace);
  const { data: members, isLoading } = useMemberships(resourceType, resourceId);
  const addMember = useAddMember(resourceType, resourceId);
  const updateAccess = useUpdateMemberAccess(resourceType, resourceId);
  const removeMember = useRemoveMember(resourceType, resourceId);

  const [inviteTouched, setInviteTouched] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [inviteLevel, setInviteLevel] = useState<AccessLevel>(onlyInternal ? 'member' : 'viewer');
  const [error, setError] = useState('');

  // Fetch workspace members for invite search
  const { data: wsMembers, isLoading: loadingInvites } = useQuery({
    queryKey: ['workspace-members', workspace?.id],
    queryFn: async () => {
      const res = await api.get(`/workspaces/${workspace!.id}/members`);
      return res.data.data;
    },
    enabled: !!workspace && inviteTouched,
  });

  const existingUserIds = new Set((members || []).map((m) => m.user_id));
  const availableMembers = (wsMembers || [])
    .filter((wm: any) => !existingUserIds.has(wm.user_id))
    .filter((wm: any) => !onlyInternal || (wm.user?.user_type === 'internal' && !['banned', 'suspended'].includes(wm.user?.status)))
    .filter((wm: any) => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return wm.user?.display_name?.toLowerCase().includes(q) || wm.user?.email?.toLowerCase().includes(q);
    });

  const handleInvite = () => {
    if (!selectedUserId) return;
    setError('');
    addMember.mutate(
      { user_id: selectedUserId, access_level: inviteLevel },
      {
        onSuccess: () => {
          setSelectedUserId(null);
          setSearchQuery('');
        },
        onError: (err: any) => setError(err.response?.data?.error || 'Failed to invite'),
      },
    );
  };

  const chosen = (wsMembers || []).find((wm: any) => wm.user_id === selectedUserId)?.user;
  const nameOf = (user: any) => user?.display_name || user?.email || 'Unknown';
  const levelMenu = (value: AccessLevel, onPick: (level: AccessLevel) => void, height: number, tinted: boolean, who: string) => (
    <QMenu trigger={(t) => (
      <button type="button" className="pi i" style={{ height, ...(tinted ? { background: 'var(--card)' } : null) }} aria-label={`Access level for ${who}`} {...t}>
        {levels.find((l) => l.value === value)?.label || value}<QIcon n="down" s={13} w={2.3} />
      </button>
    )}>
      {(close) => (
        <>
          <InView />
          {levels.map((l) => (
            <PickRow key={l.value} option={{ key: l.value, label: l.label, note: l.description }} selected={l.value === value} onPick={() => { onPick(l.value); close(); }} />
          ))}
        </>
      )}
    </QMenu>
  );

  return (
    <QWindow label={`Members of ${resourceName}`} width={560} onClose={onClose}>
      <QWindowHead title={<>Members<span className="gw-of">{resourceName}</span></>} onClose={onClose} />
      <div className="gw-ro">
        <div className="mw" style={{ flex: 1, minWidth: 0 }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setListOpen(false); }}>
          <label className="gw-in">
            {chosen ? <QAvatar small name={nameOf(chosen)} seed={selectedUserId!} url={chosen.avatar_url} /> : <QIcon n="search" s={16} w={2} />}
            <input
              type="text" aria-label="Search workspace members" placeholder="Search workspace members…"
              value={chosen && !listOpen ? nameOf(chosen) : searchQuery}
              onFocus={() => { setInviteTouched(true); setListOpen(true); }}
              onChange={(e) => { setSearchQuery(e.target.value); setSelectedUserId(null); setListOpen(true); setError(''); }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && listOpen) { e.stopPropagation(); setListOpen(false); }
                if (e.key === 'Enter' && selectedUserId && !listOpen) handleInvite();
              }}
            />
          </label>
          {listOpen && (
            <div className="mn l gw-mx" style={{ width: '100%' }}>
              {availableMembers.slice(0, 10).map((wm: any) => (
                <button key={wm.user_id} type="button" className="mi" onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { setSelectedUserId(wm.user_id); setSearchQuery(''); setListOpen(false); setError(''); }}>
                  <QAvatar small name={nameOf(wm.user)} seed={wm.user_id} url={wm.user?.avatar_url} />
                  <span className="gw-two" style={{ flex: 1 }}><b className="el">{nameOf(wm.user)}</b><small className="el">{wm.user?.email}</small></span>
                </button>
              ))}
              {availableMembers.length === 0 && <p className="gw-no">{loadingInvites ? 'Loading…' : 'No members to invite'}</p>}
            </div>
          )}
        </div>
        {levelMenu(inviteLevel, setInviteLevel, 46, true, 'the new member')}
        <button type="button" className="pi k" style={{ height: 46 }} disabled={!selectedUserId || addMember.isPending} onClick={handleInvite}>
          {addMember.isPending ? 'Inviting…' : 'Invite'}
        </button>
      </div>
      {error && <p className="gw-e" role="alert">{error}</p>}
      <div className="gw-li" style={(members?.length || 0) > 7 ? undefined : { overflow: 'visible' }}>
        {isLoading && <div className="gw-n"><span className="gw-sp" role="status" aria-label="Loading" /></div>}
        {members?.map((member) => (
          <div key={member.id} className="gw-i">
            <QAvatar name={nameOf(member.user)} seed={member.user_id} url={member.user?.avatar_url} />
            <div><b className="el">{nameOf(member.user)}</b><small className="el">{member.user?.email}</small></div>
            {levelMenu(member.access_level, (access_level) => updateAccess.mutate({ membershipId: member.id, access_level }), 34, false, nameOf(member.user))}
            <button type="button" className="ic sm" title="Remove member" aria-label={`Remove ${nameOf(member.user)}`} onClick={() => removeMember.mutate(member.id)}><QIcon n="close" s={15} w={2} /></button>
          </div>
        ))}
        {members?.length === 0 && !isLoading && <div className="gw-n"><b>No members yet</b>Search above to invite the first one.</div>}
      </div>
    </QWindow>
  );
}
