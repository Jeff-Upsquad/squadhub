import { useState, useRef, useEffect } from 'react';
import { useGoalsUI } from '../views/app/goals/goalsStore';
import GoalIcon from '../views/app/goals/GoalIcons';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import {
  useAssignableUsersByList,
  useAssignableUsersByFolder,
  useAssignableUsersBySpace,
} from '../hooks/useAssignableUsers';
import AssigneePicker from '../views/app/pm/AssigneePicker';
import { useWorkspaceStore } from '../stores/workspaceStore';
import { useAuthStore } from '../stores/authStore';
import { useMemberships, useUpdateMemberAccess, useRemoveMember } from '../hooks/useMemberships';
import { useFavorites, useAddFavorite, useRemoveFavorite } from '../hooks/useFavorites';
import { useIsAdmin } from '../hooks/usePermissions';
import { canAtLeast } from '../lib/access';
import ManageMembersModal from '../views/app/pm/ManageMembersModal';
import MoveModal from '../views/app/pm/MoveModal';
import TaskTypeDropdown, { TaskTypeGlyph } from './pm/TaskTypeDropdown';
import { useTaskTypes } from '../hooks/useTaskTypes';
import { useProjects, useCreateProject } from '../hooks/useProjects';
import { PROJECT_COLORS } from '../views/app/goals/goalUtils';
import type { ResourceType, AccessLevel, ResourceMembership, User } from '@squadhub/shared';

type SettingsSliderProps = {
  type: ResourceType;
  /**
   * What the app calls this item on screen, when `type` can't tell: a `folder`
   * may be a template-based Space or a Client. `type: 'space'` is always an Area.
   */
  kindName?: 'folder' | 'space' | 'client';
  id: string;
  name: string;
  description?: string | null;
  spaceId?: string | null;
  folderId?: string | null;
  groupTasks?: boolean;
  autoAssigneeIds?: string[];
  defaultTaskTypeId?: string | null;
  projectId?: string | null;
  myAccess?: AccessLevel | null;
  onClose: () => void;
  onDeleted?: () => void;
};

const ACCESS_GROUPS: { value: AccessLevel; label: string }[] = [
  { value: 'manager', label: 'Managers' },
  { value: 'member', label: 'Full access' },
  { value: 'commenter', label: 'Commenters' },
  { value: 'viewer', label: 'Viewers' },
];

const ACCESS_ITEM_LABELS: Record<AccessLevel, string> = {
  manager: 'Manager',
  member: 'Full access',
  commenter: 'Commenter',
  viewer: 'Viewer',
};

export default function SettingsSlider({ type, kindName, id, name, description, spaceId, folderId, groupTasks, autoAssigneeIds, defaultTaskTypeId, projectId, myAccess, onClose, onDeleted }: SettingsSliderProps) {
  const typeName = type === 'space' ? 'area' : kindName ?? type;
  const qc = useQueryClient();
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const currentUserId = useAuthStore((s) => s.user?.id);
  const isAdmin = useIsAdmin();
  const [editName, setEditName] = useState(name);
  const [editDesc, setEditDesc] = useState(description || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [groupTasksOn, setGroupTasksOn] = useState(!!groupTasks);
  const [showInvite, setShowInvite] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const { data: members } = useMemberships(type, id);
  const updateAccess = useUpdateMemberAccess(type, id);
  const removeMember = useRemoveMember(type, id);

  const { data: favorites } = useFavorites(workspaceId);
  const addFavorite = useAddFavorite(workspaceId);
  const removeFavorite = useRemoveFavorite(workspaceId);
  const favorite = favorites?.find((f) => f.item_type === type && f.item_id === id);
  const isFavorited = !!favorite;
  const favoritePending = addFavorite.isPending || removeFavorite.isPending;

  const toggleFavorite = () => {
    if (favoritePending) return;
    if (isFavorited && favorite) {
      removeFavorite.mutate(favorite.id);
    } else {
      addFavorite.mutate({ item_type: type, item_id: id });
    }
  };

  const canManage = canAtLeast(myAccess ?? undefined, 'manager') || isAdmin;

  const endpoint = type === 'channel' ? `/channels/${id}` : `/pm/${type}s/${id}`;

  const updateMutation = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const res = await api.put(endpoint, body);
      return res.data.data;
    },
    onSuccess: () => {
      setSaving(false);
      setError('');
      if (type === 'channel') {
        qc.invalidateQueries({ queryKey: ['channels', workspaceId] });
      } else if (type === 'space') {
        qc.invalidateQueries({ queryKey: ['spaces', workspaceId] });
        qc.invalidateQueries({ queryKey: ['space', id] });
      } else if (type === 'folder') {
        qc.invalidateQueries({ queryKey: ['folder', id] });
        qc.invalidateQueries({ queryKey: ['space', spaceId] });
      } else {
        qc.invalidateQueries({ queryKey: ['list', id] });
        qc.invalidateQueries({ queryKey: ['space', spaceId] });
      }
      // Task rows carry a hydrated project ref, so any settings save that can
      // change it (e.g. project assignment) refreshes the task views too.
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['folder-tasks'] });
      qc.invalidateQueries({ queryKey: ['space-tasks'] });
      qc.invalidateQueries({ queryKey: ['my-tasks'] });
    },
    onError: (err: any) => {
      setSaving(false);
      setError(err.response?.data?.error || 'Failed to save');
    },
  });

  // "Group Tasks" toggle — collapses this container's tasks into one row on Home.
  // Only spaces, folders, and lists carry the flag. Optimistic: flip locally,
  // persist via the same PUT; revert on error. Re-sync if the parent re-renders
  // with a fresh value after the query invalidation.
  const supportsGroupTasks = type === 'space' || type === 'folder' || type === 'list';
  useEffect(() => { setGroupTasksOn(!!groupTasks); }, [groupTasks]);
  const toggleGroupTasks = () => {
    if (!supportsGroupTasks || updateMutation.isPending) return;
    const next = !groupTasksOn;
    setGroupTasksOn(next);
    updateMutation.mutate({ group_tasks: next }, { onError: () => setGroupTasksOn(!next) });
  };

  // "Auto-assign" — members auto-added to any task created under this container.
  // Same set of supported types as Group Tasks. Optimistic: update locally,
  // persist via the same PUT; revert on error.
  const [autoAssignIds, setAutoAssignIds] = useState<string[]>(autoAssigneeIds || []);
  useEffect(() => { setAutoAssignIds(autoAssigneeIds || []); }, [autoAssigneeIds]);
  const updateAutoAssign = (ids: string[]) => {
    const prev = autoAssignIds;
    setAutoAssignIds(ids);
    updateMutation.mutate({ auto_assignee_ids: ids }, { onError: () => setAutoAssignIds(prev) });
  };

  // "Default task type" — auto-selected for tasks created in this container.
  const [selectedTaskTypeId, setSelectedTaskTypeId] = useState<string | null>(defaultTaskTypeId || null);
  useEffect(() => { setSelectedTaskTypeId(defaultTaskTypeId || null); }, [defaultTaskTypeId]);
  const updateDefaultTaskType = (typeId: string | null) => {
    const prev = selectedTaskTypeId;
    setSelectedTaskTypeId(typeId);
    updateMutation.mutate({ default_task_type_id: typeId }, { onError: () => setSelectedTaskTypeId(prev) });
  };

  // "Project" — the project this container's tasks belong to (nearest-wins).
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(projectId || null);
  useEffect(() => { setSelectedProjectId(projectId || null); }, [projectId]);
  const updateProject = (nextId: string | null) => {
    const prev = selectedProjectId;
    setSelectedProjectId(nextId);
    updateMutation.mutate({ project_id: nextId }, { onError: () => setSelectedProjectId(prev) });
  };

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await api.delete(endpoint);
    },
    onSuccess: () => {
      if (type === 'channel') {
        qc.invalidateQueries({ queryKey: ['channels', workspaceId] });
      } else if (type === 'space') {
        qc.invalidateQueries({ queryKey: ['spaces', workspaceId] });
      } else {
        qc.invalidateQueries({ queryKey: ['space', spaceId] });
      }
      onDeleted?.();
      onClose();
    },
    onError: (err: any) => {
      setError(err.response?.data?.error || 'Failed to delete');
    },
  });

  const handleSave = () => {
    const updates: Record<string, unknown> = {};
    if (editName !== name) updates.name = editName;
    if (editDesc !== (description || '')) updates.description = editDesc || null;
    if (Object.keys(updates).length === 0) return;
    setSaving(true);
    updateMutation.mutate(updates);
  };

  const handleDelete = () => {
    if (confirm(`Delete ${typeName} "${name}"? It will be moved to trash.`)) {
      deleteMutation.mutate();
    }
  };

  const typeLabel = typeName.charAt(0).toUpperCase() + typeName.slice(1);

  const membersByLevel: Record<AccessLevel, ResourceMembership[]> = {
    manager: [], member: [], commenter: [], viewer: [],
  };
  for (const m of members || []) membersByLevel[m.access_level]?.push(m);

  return (
    <div className="flex h-full w-80 shrink-0 flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-3">
        <h3 className="text-sm font-semibold text-[#0F172B] font-[family-name:var(--font-display)]">
          {typeLabel} Settings
        </h3>
        <button
          onClick={onClose}
          className="rounded p-1 text-[#999999] hover:text-[#0F172B]"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Favorite toggle */}
        <button
          onClick={toggleFavorite}
          disabled={favoritePending}
          className={`flex w-full items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition disabled:opacity-50 ${
            isFavorited
              ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]'
              : 'border-[#CAD5E2] bg-white text-[#0F172B] hover:bg-[#F1F5F9]'
          }`}
          aria-pressed={isFavorited}
        >
          <svg
            className="h-4 w-4 shrink-0"
            viewBox="0 0 24 24"
            fill={isFavorited ? '#F59E0B' : 'none'}
            stroke={isFavorited ? '#F59E0B' : 'currentColor'}
            strokeWidth={isFavorited ? 0 : 1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
          </svg>
          <span className="flex-1 text-left">
            {isFavorited ? 'Remove from favorites' : 'Add to favorites'}
          </span>
        </button>

        {/* Group Tasks — collapse this container's tasks into one Home row */}
        {supportsGroupTasks && canManage && (
          <button
            type="button"
            role="switch"
            aria-checked={groupTasksOn}
            onClick={toggleGroupTasks}
            disabled={updateMutation.isPending}
            className="flex w-full items-center justify-between gap-3 rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-left text-xs font-medium text-[#0F172B] transition hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <span className="flex flex-col">
              <span>Group tasks on Home</span>
              <span className="mt-0.5 text-[10px] font-normal text-[#999999]">
                Collapse this {typeName}'s tasks into one row
              </span>
            </span>
            <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${groupTasksOn ? 'bg-[#0F172B]' : 'bg-[#CAD5E2]'}`}>
              <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${groupTasksOn ? 'left-[18px]' : 'left-0.5'}`} />
            </span>
          </button>
        )}

        {/* Auto-assign — members added to every task created under this container */}
        {supportsGroupTasks && canManage && (type === 'list' || type === 'folder' || type === 'space') && (
          <AutoAssignRow type={type} typeName={typeName} id={id} value={autoAssignIds} onChange={updateAutoAssign} />
        )}

        {/* Default task type — auto-selected for tasks created in this container */}
        {supportsGroupTasks && canManage && (type === 'list' || type === 'folder' || type === 'space') && (
          <DefaultTaskTypeRow typeName={typeName} value={selectedTaskTypeId} onChange={updateDefaultTaskType} />
        )}

        {/* Project — the project this container's tasks belong to */}
        {supportsGroupTasks && canManage && (type === 'list' || type === 'folder' || type === 'space') && (
          <ProjectRow type={type} typeName={typeName} value={selectedProjectId} onChange={updateProject} />
        )}

        {/* Move — lists and folders only */}
        {(type === 'list' || type === 'folder') && canManage && spaceId && (
          <button
            onClick={() => setShowMove(true)}
            className="flex w-full items-center gap-2 rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-xs font-medium text-[#0F172B] transition hover:bg-[#F1F5F9]"
          >
            <svg
              className="h-4 w-4 shrink-0 text-[#64748B]"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              <path d="M10 13l3-3m0 0l-3-3m3 3H6" />
            </svg>
            <span className="flex-1 text-left">Move {typeName}...</span>
          </button>
        )}

        {/* Name */}
        <div>
          <label className="mb-1 block text-xs font-medium text-[#666666] uppercase tracking-wide">Name</label>
          <input
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            className="w-full rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-sm text-[#0F172B] outline-none focus:border-[#2962FF] focus:ring-1 focus:ring-[#2962FF]"
          />
        </div>

        {/* Description */}
        {(type === 'channel' || type === 'space') && (
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666666] uppercase tracking-wide">Description</label>
            <textarea
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-sm text-[#0F172B] outline-none resize-none focus:border-[#2962FF] focus:ring-1 focus:ring-[#2962FF]"
              placeholder={`Add a description for this ${typeName}...`}
            />
          </div>
        )}

        {/* Save button */}
        {(editName !== name || editDesc !== (description || '')) && (
          <button
            onClick={handleSave}
            disabled={saving || !editName.trim()}
            className="w-full rounded-md bg-[#0F172B] px-3 py-2 text-xs font-medium text-white hover:bg-[#1D293D] disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        )}

        {error && (
          <p className="text-xs text-red-600">{error}</p>
        )}

        {/* Sharing — inline member list grouped by access level */}
        <div className="border-t border-[#E2E8F0] pt-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium text-[#666666] uppercase tracking-wide">
              Sharing · {(members || []).length}
            </p>
            {canManage && (
              <button
                onClick={() => setShowInvite(true)}
                className="rounded p-1 text-[#666666] transition hover:bg-white hover:text-[#2962FF]"
                title="Invite members"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
              </button>
            )}
          </div>

          <div className="space-y-3">
            {ACCESS_GROUPS.map((g) => {
              const rows = membersByLevel[g.value];
              if (!rows || rows.length === 0) return null;
              return (
                <div key={g.value}>
                  <p className="mb-1 text-[10px] font-semibold text-[#999999] uppercase tracking-wider">
                    {g.label} · {rows.length}
                  </p>
                  <div className="space-y-0.5">
                    {rows.map((m) => (
                      <MemberRow
                        key={m.id}
                        member={m}
                        isMe={m.user_id === currentUserId}
                        canManage={canManage}
                        onChangeAccess={(level) => updateAccess.mutate({ membershipId: m.id, access_level: level })}
                        onRemove={() => {
                          if (confirm(`Remove ${m.user?.display_name || 'this member'} from the ${typeName}?`)) {
                            removeMember.mutate(m.id);
                          }
                        }}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
            {(members || []).length === 0 && (
              <p className="text-xs text-[#999999]">No members yet</p>
            )}
          </div>
        </div>

        {(type === 'folder' || type === 'list') && (
          <div className="border-t border-[#E2E8F0] pt-4">
            <button
              type="button"
              onClick={() => useGoalsUI.getState().setConnectSource({ type, id, name })}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--sh-hair-3)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--sh-hair-3)] text-[var(--sh-ink-2)]">
                <GoalIcon name="flag" size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-[var(--sh-ink)]">Count toward a goal</span>
                <span className="block text-xs text-[var(--sh-ink-3)]">Every task in this {typeName}, now and later, adds to a goal’s progress</span>
              </span>
            </button>
          </div>
        )}

        {type === 'folder' && <SubscriptionCardSection folderId={id} />}

        {/* Info */}
        <div className="border-t border-[#E2E8F0] pt-4">
          <p className="text-xs text-[#999999]">
            <span className="font-medium text-[#666666]">Type:</span> {typeLabel}
          </p>
          <p className="mt-1 text-xs text-[#999999]">
            <span className="font-medium text-[#666666]">ID:</span> {id}
          </p>
        </div>
      </div>

      {showInvite && (
        <ManageMembersModal
          resourceType={type}
          resourceId={id}
          resourceName={name}
          onClose={() => setShowInvite(false)}
        />
      )}

      {showMove && spaceId && (type === 'list' || type === 'folder') && (
        type === 'list' ? (
          <MoveModal
            type="list"
            id={id}
            name={name}
            currentSpaceId={spaceId}
            currentFolderId={folderId ?? null}
            onClose={() => setShowMove(false)}
            onMoved={onClose}
          />
        ) : (
          <MoveModal
            type="folder"
            isTemplateSpace={kindName === 'space'}
            id={id}
            name={name}
            currentSpaceId={spaceId}
            onClose={() => setShowMove(false)}
            onMoved={onClose}
          />
        )
      )}

      {/* Danger zone at bottom */}
      {canManage && (
        <div className="border-t border-[#E2E8F0] p-4">
          <p className="mb-2 text-xs font-medium text-[#666666] uppercase tracking-wide">Danger Zone</p>
          <button
            onClick={handleDelete}
            disabled={deleteMutation.isPending}
            className="w-full rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50"
          >
            {deleteMutation.isPending ? 'Deleting...' : `Delete ${typeLabel}`}
          </button>
          <p className="mt-1.5 text-[10px] text-[#999999]">
            This {typeName} will be moved to trash. An admin can restore it later.
          </p>
        </div>
      )}
    </div>
  );
}

// Compact picker row for a container's auto-assign members. Resolves selected
// ids to user records via the same scoped assignable-users query the popover
// uses, then opens AssigneePicker (portaled) anchored to the row.
function AutoAssignRow({
  type,
  typeName,
  id,
  value,
  onChange,
}: {
  type: 'list' | 'folder' | 'space';
  typeName: string;
  id: string;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const byList = useAssignableUsersByList(type === 'list' ? id : null);
  const byFolder = useAssignableUsersByFolder(type === 'folder' ? id : null);
  const bySpace = useAssignableUsersBySpace(type === 'space' ? id : null);
  const users: User[] =
    (type === 'list' ? byList.data : type === 'folder' ? byFolder.data : bySpace.data) || [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const selected = value.map((uid) => byId.get(uid)).filter((u): u is User => !!u);

  const openPicker = () => {
    if (btnRef.current) setAnchorRect(btnRef.current.getBoundingClientRect());
    setOpen(true);
  };

  return (
    <div>
      <button
        ref={btnRef}
        type="button"
        onClick={openPicker}
        className="flex w-full items-center justify-between gap-3 rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-left text-xs font-medium text-[#0F172B] transition hover:bg-[#F1F5F9]"
      >
        <span className="flex flex-col">
          <span>Auto-assign new tasks</span>
          <span className="mt-0.5 text-[10px] font-normal text-[#999999]">
            Add these members to every task created in this {typeName}
          </span>
        </span>
        {value.length > 0 ? (
          <span className="flex shrink-0 -space-x-1.5">
            {selected.slice(0, 4).map((u) => (
              <span
                key={u.id}
                className="flex h-6 w-6 items-center justify-center rounded-full border border-white bg-[#0F172B] text-[10px] font-bold text-white"
                title={u.display_name || u.email}
              >
                {(u.display_name || u.email || '?')[0]?.toUpperCase()}
              </span>
            ))}
            {value.length > 4 && (
              <span className="flex h-6 w-6 items-center justify-center rounded-full border border-white bg-[#E2E8F0] text-[10px] font-bold text-[#666666]">
                +{value.length - 4}
              </span>
            )}
          </span>
        ) : (
          <span className="shrink-0 text-[#999999]">None</span>
        )}
      </button>
      {open &&
        createPortal(
          <AssigneePicker
            {...(type === 'list' ? { listId: id } : type === 'folder' ? { folderId: id } : { spaceId: id })}
            currentAssigneeIds={value}
            anchorRect={anchorRect}
            onChange={onChange}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </div>
  );
}

function DefaultTaskTypeRow({
  typeName,
  value,
  onChange,
}: {
  typeName: string;
  value: string | null;
  onChange: (taskTypeId: string | null) => void;
}) {
  const { data: taskTypes = [] } = useTaskTypes();
  const current = value ? taskTypes.find((t) => t.id === value) || null : null;

  return (
    <div>
      <TaskTypeDropdown
        taskTypes={taskTypes}
        value={value}
        allowClear
        clearLabel="None (Inherit / Default)"
        onClear={() => onChange(null)}
        onChange={(t) => onChange(t.id)}
        trigger={
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-left text-xs font-medium text-[#0F172B] transition hover:bg-[#F1F5F9]"
          >
            <span className="flex flex-col">
              <span>Default task type</span>
              <span className="mt-0.5 text-[10px] font-normal text-[#999999]">
                Auto-select for new tasks created in this {typeName}
              </span>
            </span>
            {current ? (
              <span
                className="flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium shrink-0"
                style={{
                  backgroundColor: `color-mix(in srgb, ${current.color || '#3b82f6'} 16%, transparent)`,
                  color: current.color || '#3b82f6',
                }}
              >
                <TaskTypeGlyph icon={current.icon} color={current.color} size={12} />
                <span className="truncate max-w-[110px]">{current.name}</span>
              </span>
            ) : (
              <span className="shrink-0 text-[#999999]">None</span>
            )}
          </button>
        }
      />
    </div>
  );
}

// Project picker — assigns this container to a workspace project (nearest-wins
// down the tree). Includes inline "New project" creation, mirroring the Goals
// project picker.
function ProjectRow({
  type,
  typeName,
  value,
  onChange,
}: {
  type: 'list' | 'folder' | 'space';
  typeName: string;
  value: string | null;
  onChange: (projectId: string | null) => void;
}) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const { data: projects = [] } = useProjects(workspaceId);
  const createProject = useCreateProject(workspaceId);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(PROJECT_COLORS[0]);
  const [error, setError] = useState('');
  const btnRef = useRef<HTMLButtonElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const current = value ? projects.find((p) => p.id === value) || null : null;

  const openPicker = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setRect(r);
    setCreating(false);
    setError('');
    setOpen(true);
  };

  const pick = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  const submitNew = () => {
    const name = newName.trim();
    if (!name) return setError('Name your project');
    createProject.mutate(
      { name, color: newColor },
      {
        onSuccess: (project) => {
          if (project) pick(project.id);
          setNewName('');
          setCreating(false);
        },
        onError: () => setError('Could not create the project'),
      },
    );
  };

  // Active projects are the choices; the current value stays visible even when
  // archived so the assignment never renders as a mystery id.
  const choices = projects.filter((p) => p.status !== 'inactive' || p.id === value);
  const width = 280;
  const left = rect ? Math.min(rect.left, window.innerWidth - width - 16) : 0;
  const top = rect ? Math.min(rect.bottom + 4, window.innerHeight - 320) : 0;

  return (
    <div>
      <button
        ref={btnRef}
        type="button"
        onClick={openPicker}
        className="flex w-full items-center justify-between gap-3 rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-left text-xs font-medium text-[#0F172B] transition hover:bg-[#F1F5F9]"
      >
        <span className="flex flex-col">
          <span>Project</span>
          <span className="mt-0.5 text-[10px] font-normal text-[#999999]">
            Tasks in this {typeName} belong to this project
          </span>
        </span>
        {current ? (
          <span
            className="flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium shrink-0"
            style={{
              backgroundColor: `color-mix(in srgb, ${current.color} 16%, transparent)`,
              color: current.color,
            }}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: current.color }} />
            <span className="truncate max-w-[110px]">{current.name}</span>
          </span>
        ) : (
          <span className="shrink-0 text-[#999999]">None</span>
        )}
      </button>
      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} />
            <div
              className="fixed z-[71] rounded-lg border border-[#E2E8F0] bg-white p-2 shadow-xl"
              style={{ left, top, width }}
            >
              {!creating ? (
                <>
                  <div className="max-h-56 overflow-y-auto">
                    {choices.length === 0 && (
                      <p className="px-2 py-3 text-center text-xs text-[#999999]">No projects yet</p>
                    )}
                    {choices.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => pick(p.id)}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-[#0F172B] hover:bg-[#F1F5F9]"
                      >
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                        <span className="flex-1 truncate">{p.name}</span>
                        {p.status === 'inactive' && <span className="text-[10px] text-[#999999]">Archived</span>}
                        {p.id === value && (
                          <svg className="h-3.5 w-3.5 shrink-0 text-[#0F172B]" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24">
                            <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => { setCreating(true); setError(''); }}
                    className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-[#0F172B] hover:bg-[#F1F5F9]"
                  >
                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                    </svg>
                    New project
                  </button>
                  <button
                    type="button"
                    onClick={() => pick(null)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-[#666666] hover:bg-[#F1F5F9]"
                  >
                    {type === 'space' ? 'No project' : 'None (inherit from parent)'}
                  </button>
                </>
              ) : (
                <div className="p-1">
                  <input
                    autoFocus
                    value={newName}
                    onChange={(e) => { setNewName(e.target.value); setError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitNew(); } }}
                    placeholder="Project name"
                    className="w-full rounded-md border border-[#CAD5E2] px-2 py-1.5 text-xs text-[#0F172B] outline-none focus:border-[#0F172B]"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {PROJECT_COLORS.map((c: string) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={c}
                        onClick={() => setNewColor(c)}
                        className={`h-5 w-5 rounded-full transition ${newColor === c ? 'ring-2 ring-[#0F172B] ring-offset-1' : ''}`}
                        style={{ background: c }}
                      />
                    ))}
                  </div>
                  {error && <p className="mt-1.5 text-[11px] text-[#EF4444]">{error}</p>}
                  <div className="mt-2 flex justify-end gap-2">
                    <button type="button" onClick={() => setCreating(false)} className="rounded-md px-2 py-1 text-xs text-[#666666] hover:bg-[#F1F5F9]">
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={submitNew}
                      disabled={createProject.isPending}
                      className="rounded-md bg-[#0F172B] px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                    >
                      {createProject.isPending ? 'Creating…' : 'Create'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}

function SubscriptionCardSection({ folderId }: { folderId: string }) {
  const qc = useQueryClient();
  const [codeInput, setCodeInput] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);

  const { data: linkStatus } = useQuery({
    queryKey: ['folder-link-status', folderId],
    queryFn: () => api.get(`/pm/folders/${folderId}/link-status`).then((r) => r.data?.data),
  });

  const hoursLinked = linkStatus?.linked ?? false;
  const cardCode = linkStatus?.card_code ?? null;

  const linkMutation = useMutation({
    mutationFn: (code: string) =>
      api.post(`/pm/folders/${folderId}/link-to-card`, { card_code: code }).then((r) => r.data),
    onSuccess: () => {
      setShowLinkInput(false);
      setCodeInput('');
      qc.invalidateQueries({ queryKey: ['folder-link-status', folderId] });
    },
  });

  const isPending = linkMutation.isPending;

  return (
    <div className="border-t border-[#E2E8F0] pt-4">
      <p className="mb-2 text-xs font-medium text-[#666666] uppercase tracking-wide">
        Subscription Card
      </p>

      {hoursLinked ? (
        <div className="space-y-3">
          <p className="text-xs text-[#999999]">
            Linked card: <span className="font-mono text-[#0F172B]">{cardCode}</span>
          </p>

          <div>
            <label className="mb-1 block text-[10px] font-medium text-[#666666] uppercase tracking-wide">
              Billing Start Date
            </label>
            <p className="mb-1 text-[10px] text-[#999999]">
              First month's hours are prorated based on remaining calendar days.
            </p>
            <input
              type="date"
              defaultValue={linkStatus?.billing_start_date ?? ''}
              onChange={(e) => {
                const val = e.target.value || null;
                api.post(`/pm/folders/${folderId}/billing-start-date`, { billing_start_date: val }).then(() => {
                  qc.invalidateQueries({ queryKey: ['folder-link-status', folderId] });
                });
              }}
              className="w-full rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-sm text-[#0F172B] outline-none focus:border-[#2962FF] focus:ring-1 focus:ring-[#2962FF]"
            />
            {linkStatus?.prorated_monthly_hours != null && (
              <p className="mt-1 text-[10px] text-[#999999]">
                Prorated monthly limit: {linkStatus.prorated_monthly_hours}h
              </p>
            )}
          </div>

          <button
            onClick={() => setShowLinkInput(!showLinkInput)}
            className="w-full rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-xs font-medium text-[#0F172B] transition hover:bg-[#F1F5F9]"
          >
            Change Card
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-[#999999]">No card linked to this space.</p>
          {showLinkInput ? (
            <div className="space-y-2">
              <input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="Paste CARD-XXXXXX code"
                disabled={isPending}
                className="w-full rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-sm font-mono text-[#0F172B] outline-none focus:border-[#2962FF] focus:ring-1 focus:ring-[#2962FF] disabled:opacity-50"
                onKeyDown={(e) => e.key === 'Enter' && codeInput && linkMutation.mutate(codeInput)}
              />
              <div className="flex gap-2">
                <button
                  onClick={() => codeInput && linkMutation.mutate(codeInput)}
                  disabled={!codeInput || isPending}
                  className="flex-1 rounded-md bg-[#0F172B] px-3 py-2 text-xs font-medium text-white hover:bg-[#1D293D] disabled:opacity-50"
                >
                  {isPending ? 'Linking\u2026' : 'Link'}
                </button>
                <button
                  onClick={() => { setShowLinkInput(false); setCodeInput(''); }}
                  className="rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-xs font-medium text-[#0F172B] hover:bg-[#F1F5F9]"
                >
                  Cancel
                </button>
              </div>
              {linkMutation.isError && (
                <p className="text-xs text-red-600">
                  {(linkMutation.error as any)?.response?.data?.error || 'Link failed'}
                </p>
              )}
            </div>
          ) : (
            <button
              onClick={() => setShowLinkInput(true)}
              className="w-full rounded-md border border-[#CAD5E2] bg-white px-3 py-2 text-xs font-medium text-[#0F172B] transition hover:bg-[#F1F5F9]"
            >
              Link to Card
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function MemberRow({
  member,
  isMe,
  canManage,
  onChangeAccess,
  onRemove,
}: {
  member: ResourceMembership;
  isMe: boolean;
  canManage: boolean;
  onChangeAccess: (level: AccessLevel) => void;
  onRemove: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const user = member.user;
  const displayName = user?.display_name || user?.email || 'Unknown';
  const customRole = (user as any)?.custom_role as { id: string; name: string; color: string } | null | undefined;
  const workspaceRole = (user as any)?.workspace_role as string | null | undefined;

  const fallbackRoleLabel = (() => {
    if (!workspaceRole) return null;
    if (workspaceRole === 'super_admin') return 'Super admin';
    return workspaceRole.charAt(0).toUpperCase() + workspaceRole.slice(1);
  })();

  return (
    <div className="group relative flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-white">
      {/* Avatar */}
      {user?.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={user.avatar_url} alt="" className="h-6 w-6 rounded-full object-cover" />
      ) : (
        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172B] text-[10px] font-bold text-white">
          {displayName[0]?.toUpperCase() || '?'}
        </div>
      )}

      {/* Name + you marker */}
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-[#0F172B]">
          {displayName}
          {isMe && <span className="ml-1 text-[#999999]">· You</span>}
        </p>
      </div>

      {/* Role chip */}
      {customRole ? (
        <span
          className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
          style={{ backgroundColor: `${customRole.color}20`, color: customRole.color }}
          title={`Role: ${customRole.name}`}
        >
          {customRole.name}
        </span>
      ) : fallbackRoleLabel ? (
        <span
          className="shrink-0 rounded-full bg-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-medium text-[#666666]"
          title={`Workspace role: ${fallbackRoleLabel}`}
        >
          {fallbackRoleLabel}
        </span>
      ) : null}

      {/* Manage menu */}
      {canManage && (
        <div className="relative shrink-0" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded p-0.5 text-[#999999] opacity-0 transition hover:bg-[#E2E8F0] hover:text-[#0F172B] group-hover:opacity-100 aria-expanded:opacity-100"
            aria-expanded={menuOpen}
            title="Manage member"
          >
            <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 20 20">
              <path d="M10 6a2 2 0 110-4 2 2 0 010 4zm0 6a2 2 0 110-4 2 2 0 010 4zm0 6a2 2 0 110-4 2 2 0 010 4z" />
            </svg>
          </button>
          {menuOpen && (
            <div className="sh-float absolute right-0 top-full z-20 mt-1 w-40 rounded-md border border-[var(--sh-hair)] bg-[var(--surface)] py-1 shadow-lg">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#999999]">Change access</p>
              {(['manager', 'member', 'commenter', 'viewer'] as AccessLevel[]).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => {
                    if (lvl !== member.access_level) onChangeAccess(lvl);
                    setMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-2 py-1 text-left text-xs transition hover:bg-[#F1F5F9] ${
                    lvl === member.access_level ? 'text-[#2962FF]' : 'text-[#0F172B]'
                  }`}
                >
                  <span>{ACCESS_ITEM_LABELS[lvl]}</span>
                  {lvl === member.access_level && (
                    <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </button>
              ))}
              <div className="my-1 border-t border-[#E2E8F0]" />
              <button
                onClick={() => { setMenuOpen(false); onRemove(); }}
                className="w-full px-2 py-1 text-left text-xs text-red-600 transition hover:bg-red-50"
              >
                Remove from list
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}