import { usePMStore } from '../../../stores/pmStore';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import TaskPanelHost from './TaskPanelHost';

// Mirrors GlobalTaskDetailPanel but shows `peekTaskId`. The panel positions
// itself on the left through its data-peek="true" CSS.
export default function GlobalTaskPeekPanel() {
  const peekTaskId = usePMStore((s) => s.peekTaskId);
  const { shown, closing } = useSlidePresence(peekTaskId);
  return shown ? <TaskPanelHost taskId={shown} closing={closing} isPeek /> : null;
}
