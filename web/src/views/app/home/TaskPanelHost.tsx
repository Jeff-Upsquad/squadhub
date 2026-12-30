import { useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTask } from '../../../hooks/useTasks';
import { useIsAdmin } from '../../../hooks/usePermissions';
import { canAtLeast } from '../../../lib/access';
import api from '../../../services/api';
import type { SpaceStatus, AccessLevel, Task } from '@squadhub/shared';
import TaskDetailPanel, { type EmbeddedTaskPanel } from '../pm/TaskDetailPanel';

/** Loads the list, space and folder a task lives in and draws its panel. Used
 *  by the main panel, the side-by-side peek and the stacked subtask sliders. */
export default function TaskPanelHost({ taskId, closing, isPeek, depth = 0, parentId, embedded }: {
  taskId: string;
  closing: boolean;
  isPeek?: boolean;
  /** 0 is the main panel; subtask sliders stack on it from 1. */
  depth?: number;
  /** The task this slider was opened from. */
  parentId?: string;
  embedded?: EmbeddedTaskPanel;
}) {
  const qc = useQueryClient();
  const { data: task, isPending } = useTask(taskId);
  // A subtask nearly always shares its parent's list. Starting from it (and
  // keeping the last one between siblings) keeps the slider on screen while
  // the subtask itself loads.
  const lastListId = useRef<string | undefined>(
    parentId ? qc.getQueryData<Task>(['task', parentId])?.list_id : undefined,
  );
  if (depth > 0 && task?.list_id) lastListId.current = task.list_id;
  const listId = task?.list_id ?? lastListId.current;

  const { data: listData } = useQuery({
    queryKey: ['list', listId],
    queryFn: async () => (await api.get(`/pm/lists/${listId}`)).data.data,
    enabled: !!listId,
  });
  const spaceId = listData?.space_id as string | undefined;
  const folderId = listData?.folder_id as string | undefined;

  const { data: spaceData } = useQuery({
    queryKey: ['space', spaceId],
    queryFn: async () => (await api.get(`/pm/spaces/${spaceId}`)).data.data,
    enabled: !!spaceId,
  });
  const { data: folderData } = useQuery({
    queryKey: ['folder', folderId],
    queryFn: async () => (await api.get(`/pm/folders/${folderId}`)).data.data,
    enabled: !!folderId,
  });
  const isAdmin = useIsAdmin();

  if (!listId) {
    return embedded ? <div className="ib-empty">{isPending ? 'Loading task…' : 'Task unavailable.'}</div> : null;
  }

  const statuses: SpaceStatus[] =
    spaceData?.space_statuses || spaceData?.statuses || listData?.space_statuses || [];
  const myAccess: AccessLevel | undefined = spaceData?.my_access_level || listData?.my_access_level;
  const canEdit = canAtLeast(myAccess, 'member') || isAdmin;

  return (
    <TaskDetailPanel
      statuses={statuses}
      listId={listId}
      canEdit={canEdit}
      spaceName={spaceData?.name || listData?.name}
      spaceColor={spaceData?.color || null}
      spaceId={spaceId ?? null}
      folderId={folderId ?? null}
      folderName={folderData?.name || null}
      listName={listData?.name || null}
      taskIdOverride={taskId}
      closing={closing}
      embedded={embedded}
      isPeek={isPeek}
      depth={depth}
      parentId={parentId}
    />
  );
}
