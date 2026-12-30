import { useState, useMemo } from 'react';
import { useSpaces, useSpace, useMoveList, useMoveFolder } from '../../../hooks/useSpaces';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import type { Folder } from '@squadhub/shared';

type Props =
  | {
      type: 'list';
      id: string;
      name: string;
      currentSpaceId: string;
      currentFolderId?: string | null;
      onClose: () => void;
      onMoved?: () => void;
    }
  | {
      type: 'folder';
      id: string;
      name: string;
      /** True when the folder is a template-based Space, so the dialog names it that way. */
      isTemplateSpace?: boolean;
      currentSpaceId: string;
      onClose: () => void;
      onMoved?: () => void;
    };

// Folder options labelled with their ancestor path ("Parent / Child") so
// nested destinations are unambiguous in the flat <select>.
function folderOptions(folders: Folder[], excludeIds: Set<string>) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const label = (f: Folder): string => {
    const parts: string[] = [f.name];
    let p = f.parent_folder_id ? byId.get(f.parent_folder_id) : undefined;
    for (let guard = 0; p && guard < 20; guard++) {
      parts.unshift(p.name);
      p = p.parent_folder_id ? byId.get(p.parent_folder_id) : undefined;
    }
    return parts.join(' / ');
  };
  return folders
    .filter((f) => f.status !== 'inactive' && !excludeIds.has(f.id))
    .map((f) => ({ id: f.id, label: label(f) }));
}

export default function MoveModal(props: Props) {
  const { type, id, name, currentSpaceId, onClose, onMoved } = props;
  const currentFolderId = type === 'list' ? props.currentFolderId ?? null : null;
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);

  const { data: spaces, isLoading: spacesLoading } = useSpaces(workspaceId);
  const [destSpaceId, setDestSpaceId] = useState<string>(currentSpaceId);
  // undefined = user hasn't picked a destination folder; fall back to the
  // folder's current placement when the destination is its own space.
  const [pickedFolderId, setPickedFolderId] = useState<string | null | undefined>(undefined);

  // Show all spaces returned by the API — the endpoint already filters to
  // spaces the user can see, and the server re-checks member+ access on submit.
  const eligibleSpaces = useMemo(() => spaces || [], [spaces]);

  // Load destination space's folders (both modes: lists pick a folder, folders
  // pick a parent folder).
  const { data: destSpace, isLoading: destSpaceLoading } = useSpace(destSpaceId);
  // The space being moved from — gives us a folder's current parent + type.
  const { data: currentSpace, isLoading: currentSpaceLoading } = useSpace(
    type === 'folder' ? currentSpaceId : null,
  );

  const movingFolder =
    type === 'folder' ? (currentSpace?.folders || []).find((f) => f.id === id) : undefined;
  const currentParentFolderId =
    type === 'folder' && destSpaceId === currentSpaceId ? movingFolder?.parent_folder_id ?? null : null;
  // A client folder renders as the top-level client section; nesting one in a
  // regular folder would hide it, so the server rejects it and we hide the
  // picker here too.
  const canPickParent = type === 'folder' ? movingFolder?.folder_type !== 'client' : true;

  const defaultDestFolderId =
    destSpaceId === currentSpaceId
      ? type === 'list'
        ? currentFolderId
        : currentParentFolderId
      : null;
  const destFolderId = pickedFolderId === undefined ? defaultDestFolderId : pickedFolderId;

  const destFolders = useMemo(
    () => (destSpace?.folders || []).filter((f) => f.status !== 'inactive'),
    [destSpace],
  );

  // A folder can't be nested into itself or into one of its own subfolders.
  const excludeFolderIds = useMemo(() => {
    const excluded = new Set<string>();
    if (type !== 'folder' || !currentSpace) return excluded;
    excluded.add(id);
    const folders = currentSpace.folders || [];
    let changed = true;
    for (let pass = 0; changed && pass < 50; pass++) {
      changed = false;
      for (const f of folders) {
        if (f.parent_folder_id && excluded.has(f.parent_folder_id) && !excluded.has(f.id)) {
          excluded.add(f.id);
          changed = true;
        }
      }
    }
    return excluded;
  }, [type, currentSpace, id]);

  const parentChoices = useMemo(
    () => folderOptions(destFolders, type === 'folder' ? excludeFolderIds : new Set<string>()),
    [destFolders, type, excludeFolderIds],
  );

  const moveList = useMoveList(currentSpaceId);
  const moveFolder = useMoveFolder(currentSpaceId);
  const isPending = moveList.isPending || moveFolder.isPending;

  const placementLoading =
    type === 'folder' && (destSpaceLoading || currentSpaceLoading || !destSpace || !currentSpace);

  const handleSpaceChange = (newSpaceId: string) => {
    setDestSpaceId(newSpaceId);
    setPickedFolderId(undefined);
  };

  const isUnchanged = (() => {
    if (type === 'folder') {
      if (destSpaceId !== currentSpaceId) return false;
      if (!canPickParent) return true;
      return (destFolderId ?? null) === (currentParentFolderId ?? null);
    }
    return destSpaceId === currentSpaceId && (destFolderId ?? null) === (currentFolderId ?? null);
  })();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isUnchanged || isPending || placementLoading) return;
    if (type === 'list') {
      moveList.mutate(
        { listId: id, space_id: destSpaceId, folder_id: destFolderId },
        {
          onSuccess: () => {
            onMoved?.();
            onClose();
          },
        },
      );
    } else {
      moveFolder.mutate(
        {
          folderId: id,
          space_id: destSpaceId,
          // Only send a parent when nesting is allowed; the server detaches a
          // folder from its old parent automatically on a cross-space move.
          ...(canPickParent ? { parent_folder_id: destFolderId ?? null } : {}),
        },
        {
          onSuccess: () => {
            onMoved?.();
            onClose();
          },
        },
      );
    }
  };

  const error = (moveList.error || moveFolder.error) as any;
  const errorMessage = error ? error?.response?.data?.error || error.message : null;

  const typeLabel = props.type === 'list' ? 'List' : props.isTemplateSpace ? 'Space' : 'Folder';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm"
      onClick={onClose}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-6 shadow-2xl"
      >
        <h2 className="mb-1 text-lg font-semibold text-[#0F172B] font-[family-name:var(--font-display)]">
          Move {typeLabel}
        </h2>
        <p className="mb-5 text-xs text-[#64748B]">
          Moving <span className="font-medium text-[#0F172B]">{name}</span>
          {props.type === 'folder' &&
            (props.isTemplateSpace
              ? ' — all lists inside move with it.'
              : ' — all lists and subfolders inside move with it.')}
        </p>

        {/* Destination area */}
        <label className="mb-1 block text-sm font-medium text-[#666666] font-[family-name:var(--font-mono)] uppercase tracking-[0.12em]">
          Destination area
        </label>
        {spacesLoading ? (
          <div className="mb-4 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#90A1B9]">
            Loading areas...
          </div>
        ) : (
          <select
            value={destSpaceId}
            onChange={(e) => handleSpaceChange(e.target.value)}
            className="mb-4 w-full rounded-lg border border-[#CAD5E2] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172B] outline-none focus:border-[#2962FF] focus:ring-1 focus:ring-[#2962FF]"
          >
            {eligibleSpaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.id === currentSpaceId ? ' (current)' : ''}
              </option>
            ))}
          </select>
        )}

        {/* Destination folder (lists always; folders when nesting is allowed) */}
        {(type === 'list' || canPickParent) && (
          <>
            <label className="mb-1 block text-sm font-medium text-[#666666] font-[family-name:var(--font-mono)] uppercase tracking-[0.12em]">
              {type === 'list' ? 'Destination folder or space' : 'Destination folder'}
            </label>
            {placementLoading ? (
              <div className="mb-4 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#90A1B9]">
                Loading folders...
              </div>
            ) : (
              <select
                value={destFolderId ?? ''}
                onChange={(e) => setPickedFolderId(e.target.value || null)}
                className="mb-4 w-full rounded-lg border border-[#CAD5E2] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172B] outline-none focus:border-[#2962FF] focus:ring-1 focus:ring-[#2962FF]"
              >
                <option value="">No folder — top level in area</option>
                {parentChoices.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                    {f.id === (type === 'folder' ? currentParentFolderId : currentFolderId)
                      ? ' (current)'
                      : ''}
                  </option>
                ))}
              </select>
            )}
          </>
        )}

        {errorMessage && (
          <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{errorMessage}</p>
        )}

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#CAD5E2] px-4 py-2 text-sm text-[#666666] hover:border-[#999999]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isUnchanged || isPending || placementLoading}
            className="rounded-lg bg-[#0F172B] px-4 py-2 text-sm font-medium text-white hover:bg-[#1D293D] disabled:opacity-50"
          >
            {isPending ? 'Moving...' : 'Move'}
          </button>
        </div>
      </form>
    </div>
  );
}
