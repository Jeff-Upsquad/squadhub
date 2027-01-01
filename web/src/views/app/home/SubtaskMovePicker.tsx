import { useState } from 'react';
import type { Task } from '@squadhub/shared';
import { showToast, showToastCard } from '../../../components/Toast';
import { effectiveFocusBucket, usePMStore } from '../../../stores/pmStore';
import MovePicker from './MovePicker';
import { changesWorkDate, currentPlace, deferredPlace, moveDays, placeName, useMoveTask } from './homeMove';
import { offerHomeUndo } from './homeUndo';
import { MoveIcon } from './homeUi';

export function SubtaskMovePicker({ task, anchor, onClose, onAim, home = false }: {
  task: Task;
  anchor: HTMLElement;
  onClose: () => void;
  onAim?: (name: string | null) => void;
  home?: boolean;
}) {
  const moveTask = useMoveTask();
  const [days] = useState(() => moveDays());
  const bucket = usePMStore((s) => effectiveFocusBucket(task, s.focusBuckets, s.recurringFocusBuckets));
  const plan = usePMStore((s) => s.focusPlans[task.id]);
  const until = usePMStore((s) => s.homeDeferredUntil[task.id]);
  const deferred = deferredPlace(until);
  const current = deferred ?? currentPlace(task, bucket, plan, !!task.focused_at);

  return (
    <MovePicker
      anchor={anchor}
      days={days}
      current={current}
      label={`Move ${task.title}`}
      onClose={onClose}
      onAim={onAim}
      actions={deferred ? [{
        label: 'Move back to active list',
        onPick: () => usePMStore.getState().setHomeDeferredUntil(task.id, null),
      }] : []}
      onPick={(day, slot) => {
        if (!deferred && !slot && current?.key === day.key && !current.slot && !changesWorkDate(task, day)) return;
        const { saved, undo } = moveTask(task, day, slot, { inFocus: false, isInProgress: false });
        const title = `Moved ${task.title} to ${placeName(day, slot)}`;
        saved.then(
          () => {
            if (home) offerHomeUndo(title, undo);
            else showToastCard({ title, subtitle: 'Undo move', onClick: undo });
          },
          () => showToast('Could not move the subtask. Try again.', 'error'),
        );
      }}
    />
  );
}

export function SubtaskMoveButton({ task, className }: { task: Task; className: string }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        title="Move"
        aria-label={`Move ${task.title}`}
        aria-expanded={!!anchor}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}
        onClick={(event) => {
          event.stopPropagation();
          setAnchor(event.currentTarget);
        }}
      >
        <MoveIcon />
      </button>
      {anchor && <SubtaskMovePicker task={task} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
}
