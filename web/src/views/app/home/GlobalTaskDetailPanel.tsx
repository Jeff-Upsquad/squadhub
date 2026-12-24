import { usePMStore } from '../../../stores/pmStore';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import TaskPanelHost from './TaskPanelHost';

/** The task panel for `activeTaskId`, with any opened subtasks stacked over it. */
export default function GlobalTaskDetailPanel() {
  const activeTaskId = usePMStore((s) => s.activeTaskId);
  const { shown, closing } = useSlidePresence(activeTaskId);
  if (!shown) return null;
  return (
    <>
      <TaskPanelHost taskId={shown} closing={closing} />
      <SubtaskSlider depth={1} parentId={shown} />
    </>
  );
}

/** One level of the stack; each level mounts the next. */
function SubtaskSlider({ depth, parentId }: { depth: number; parentId: string }) {
  const subtaskId = usePMStore((s) => s.subtaskTrail[depth - 1] ?? null);
  const { shown, closing } = useSlidePresence(subtaskId);
  if (!shown) return null;
  return (
    <>
      <TaskPanelHost taskId={shown} closing={closing} depth={depth} parentId={parentId} />
      <SubtaskSlider depth={depth + 1} parentId={shown} />
    </>
  );
}
