import { useState } from 'react';
import type { Task } from '@squadhub/shared';
import { useSnoozeTask } from '../../../hooks/useDayPlanner';
import { isTaskSnoozed } from '../../../hooks/useTaskSnoozes';
import SnoozeMenu, { snoozePresets } from '../day-planner/SnoozeMenu';
import { showToast } from '../../../components/Toast';
import { offerHomeUndo } from './homeUndo';
import type { MoveDay, MovePlace, MoveSlot } from './homeMove';

export interface DayTile { label: string; dim: string; active?: boolean; onPick: (e: React.MouseEvent<HTMLButtonElement>) => void }

/** Inline grid of choices that opens under a row (move and snooze). */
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

const SLOTS: { slot: MoveSlot; name: string; hint: string }[] = [
  { slot: 'evening', name: 'Evening', hint: 'after 3 PM' },
  { slot: 'night', name: 'Night', hint: 'after 7 PM' },
];

export interface MoveAction { label: string; title: string; onPick: (e: React.MouseEvent<HTMLButtonElement>) => void }

/** The Move panel under a row: a day, or that day's Evening or Night, in one click. */
export function MovePicker({ days, current, onPick, slots = true, actions = [], label }: {
  days: MoveDay[]; current: MovePlace | null; onPick: (day: MoveDay, slot: MoveSlot | null) => void;
  /** Off for rows that only reschedule. */
  slots?: boolean; actions?: MoveAction[]; label: string;
}) {
  // Tomorrow and Weekend can be the same date; mark only the first.
  const at = days.find((d) => d.key === current?.key);
  const on = (day: MoveDay, slot: MoveSlot | null) => day === at && current?.slot === slot;
  return (
    <div className="dy-days dy-move" role="group" aria-label={label} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="mv-grid">
        {days.map((day) => (
          <div key={day.name} role="group" aria-label={day.name}>
            <button type="button" className="mv-pick mv-day" data-here={day === at || undefined} aria-pressed={on(day, null)} onClick={() => onPick(day, null)}>
              {day.name}<span className="mv-date t-num">{shortDate(new Date(day.iso))}</span>
            </button>
            {slots && (
              <div className="mv-slots">
                {SLOTS.map(({ slot, name, hint }) => (
                  <button key={slot} type="button" className="mv-pick" title={hint} aria-label={`${day.name} ${slot}, ${hint}`} aria-pressed={on(day, slot)} onClick={() => onPick(day, slot)}>{name}</button>
                ))}
              </div>
            )}
          </div>
        ))}
        {actions.length > 0 && (
          <div className="mv-acts">
            {actions.map((a) => <button key={a.label} type="button" className="mv-pick" title={a.title} aria-label={a.title} onClick={a.onPick}>{a.label}</button>)}
          </div>
        )}
      </div>
    </div>
  );
}

const shortDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function SnoozeDays({ task, onClose }: { task: Task; onClose: () => void }) {
  const snooze = useSnoozeTask();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const now = new Date();
  const preset = (label: string) => snoozePresets(now).find((p) => p.label === label)?.date;
  const pick = (until: Date, notify: boolean, words: string) => {
    if (snooze.isPending) return;
    snooze.mutate({ id: task.id, until: until.toISOString(), notify }, {
      onSuccess: () => offerHomeUndo(`Snoozed ${task.title} ${words}`, () => {
        snooze.mutate({ id: task.id, until: null, notify: false }, { onError: () => showToast('Could not undo the snooze.', 'error') });
      }),
      onError: () => showToast('Could not snooze the task. Try again.', 'error'),
    });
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
          anchor={anchor} onClose={() => { setAnchor(null); onClose(); }} />
      )}
    </>
  );
}
