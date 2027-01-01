import { useState } from 'react';
import type { Task } from '@squadhub/shared';
import { useSnoozeTask } from '../../../hooks/useDayPlanner';
import { isTaskSnoozed } from '../../../hooks/useTaskSnoozes';
import SnoozeMenu, { snoozePresets } from '../day-planner/SnoozeMenu';
import { showToast } from '../../../components/Toast';
import { offerHomeUndo } from './homeUndo';
import { shortDate, useRememberHomeCard } from './homeMove';

export interface DayTile { label: string; dim: string; active?: boolean; onPick: (e: React.MouseEvent<HTMLButtonElement>) => void }

/** Inline grid of choices that opens under a row (snooze). */
export function DayTiles({ tiles, label }: { tiles: DayTile[]; label: string }) {
  return (
    <div className="dy-days" role="group" aria-label={label} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {tiles.map((tile) => (
        <button key={tile.label} type="button" className="dy-day" aria-pressed={tile.active || undefined} onClick={tile.onPick}>
          {tile.label}<span className="dy-dim t-num">{tile.dim}</span>
        </button>
      ))}
    </div>
  );
}

export function SnoozeDays({ task, onClose }: { task: Task; onClose: () => void }) {
  const snooze = useSnoozeTask();
  const rememberCard = useRememberHomeCard();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const now = new Date();
  const preset = (label: string) => snoozePresets(now).find((p) => p.label === label)?.date;
  const pick = (until: Date, notify: boolean, words: string) => {
    if (snooze.isPending) return;
    const iso = until.toISOString();
    const restoreCard = rememberCard(task.id, iso);
    void snooze.mutateAsync({ id: task.id, until: iso, notify }).then(
      () => offerHomeUndo(`Snoozed ${task.title} ${words}`, () => {
        restoreCard();
        void snooze.mutateAsync({ id: task.id, until: task.snoozed_until ?? null, notify: !!task.snooze_notify_user_id })
          .catch(() => showToast('Could not undo the snooze.', 'error'));
      }),
      () => { restoreCard(); showToast('Could not snooze the task. Try again.', 'error'); },
    );
    onClose();
  };
  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const tonight = preset('Today night');
  const tomorrow = preset('Tomorrow');
  const weekend = preset('This weekend');
  const nextWeek = preset('Next week');
  const tiles: DayTile[] = [
    { label: 'In 10 min', dim: 'then notify', onPick: () => pick(inMinutes(10), true, 'for 10 min') },
    { label: 'In 30 min', dim: 'then notify', onPick: () => pick(inMinutes(30), true, 'for 30 min') },
    { label: 'In 1 hour', dim: 'then notify', onPick: () => pick(inMinutes(60), true, 'for 1 hour') },
    ...(tonight && tonight > now ? [{ label: 'Tonight', dim: '9 PM', onPick: () => pick(tonight, true, 'until 9 PM') }] : []),
    ...(tomorrow ? [{ label: 'Tomorrow', dim: '9 AM', onPick: () => pick(tomorrow, false, 'until tomorrow') }] : []),
    ...(weekend ? [{ label: 'Weekend', dim: `${shortDate(weekend)}, 9 AM`, onPick: () => pick(weekend, false, 'until the weekend') }] : []),
    ...(nextWeek ? [{ label: 'Next week', dim: `${shortDate(nextWeek)}, 9 AM`, onPick: () => pick(nextWeek, false, 'until next week') }] : []),
    { label: 'More', dim: 'date and time', onPick: (e) => setAnchor(e.currentTarget.getBoundingClientRect()) },
  ];
  const snoozed = isTaskSnoozed(task);
  return (
    <>
      <DayTiles tiles={tiles} label={`Snooze ${task.title}`} />
      {anchor && (
        <SnoozeMenu taskId={task.id} snoozedUntil={snoozed ? task.snoozed_until ?? null : null} timed={!!task.snooze_notify_user_id}
          anchor={anchor} onSaved={(until) => rememberCard(task.id, until)} onClose={() => { setAnchor(null); onClose(); }} />
      )}
    </>
  );
}
