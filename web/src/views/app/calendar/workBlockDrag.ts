import type { DragEvent } from 'react';
import { useLinkTaskToWorkBlock, useUnlinkTaskFromWorkBlock } from '../../../hooks/useWorkBlocks';
import { showToast } from '../../../components/Toast';
import { DND_TASK_ID, dragTaskId } from './calendarUtils';

const SOURCE_BLOCK = 'application/x-linked-task-source-block';

export function startLinkedTaskDrag(e: DragEvent, blockId: string, taskId: string) {
  e.stopPropagation();
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData(DND_TASK_ID, taskId);
  e.dataTransfer.setData(SOURCE_BLOCK, blockId);
}

function isLinkedTaskDrag(data: DataTransfer) {
  return Array.from(data.types).includes(SOURCE_BLOCK);
}

export function useWorkBlockTaskDrop() {
  const link = useLinkTaskToWorkBlock();
  const unlink = useUnlinkTaskFromWorkBlock();

  // Read the drag data synchronously. Browsers protect it again once the
  // drop event returns, including while the destination is being saved.
  const removeSource = (data: DataTransfer) => {
    const work_block_task_id = data.getData(SOURCE_BLOCK);
    const linked_task_id = dragTaskId(data);
    if (!work_block_task_id || !linked_task_id) return undefined;
    return () => unlink.mutateAsync({ work_block_task_id, linked_task_id });
  };

  const unlinkAfterDrop = (data: DataTransfer) => {
    const remove = removeSource(data);
    if (!remove) return undefined;
    return () => {
      void remove().then(
        () => showToast('Task removed from the time block', 'success'),
        () => showToast('Could not remove the task from its time block', 'error'),
      );
    };
  };

  const dropOnBlock = (e: DragEvent, blockId: string) => {
    const taskId = dragTaskId(e.dataTransfer);
    if (!taskId) return;
    e.preventDefault();
    e.stopPropagation();
    if (taskId === blockId || e.dataTransfer.getData(SOURCE_BLOCK) === blockId) return;

    const remove = removeSource(e.dataTransfer);
    void link.mutateAsync({ work_block_task_id: blockId, linked_task_id: taskId }).then(
      async () => {
        try {
          await remove?.();
          showToast(remove ? 'Task moved to the time block' : 'Task linked to the time block', 'success');
        } catch {
          showToast('Task linked, but it could not be removed from the original block', 'error');
        }
      },
      () => showToast('Could not link that task to the time block', 'error'),
    );
  };

  return { dropOnBlock, unlinkAfterDrop };
}

export function useLinkedTaskTrayDrop() {
  const { unlinkAfterDrop } = useWorkBlockTaskDrop();
  return {
    onDragOver: (e: DragEvent) => {
      if (!isLinkedTaskDrag(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    },
    onDrop: (e: DragEvent) => {
      if (!isLinkedTaskDrag(e.dataTransfer)) return;
      e.preventDefault();
      unlinkAfterDrop(e.dataTransfer)?.();
    },
  };
}
