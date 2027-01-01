import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useSnoozeTask } from '../../../hooks/useDayPlanner';
import DatePicker from '../pm/DatePicker';

interface Props {
  taskId: string;
  snoozedUntil: string | null;
  timed: boolean;
  anchor: DOMRect;
  onClose: () => void;
  onSaved?: (until: string | null) => void;
}

const quickTimes = [
  { label: 'In 10 min', minutes: 10 },
  { label: 'In 30 min', minutes: 30 },
  { label: 'In 1 hour', minutes: 60 },
];

export function snoozePresets(now = new Date()) {
  function at(days: number, hour: number) {
    const target = new Date(now);
    target.setDate(target.getDate() + days);
    target.setHours(hour, 0, 0, 0);
    return target;
  }

  const day = now.getDay();
  const saturday = (6 - day + 7) % 7;
  const weekend = [at(saturday, 9), at(saturday + 7, 9)].find((date) => date > now)!;
  const sundayMorning = day === 6 ? at(1, 9) : day === 0 ? at(0, 9) : null;
  const nextWeek = (8 - day) % 7 || 7;
  const dates = [
    ['Today afternoon', at(0, 13)],
    ['Today evening', at(0, 17)],
    ['Today night', at(0, 21)],
    ['Tomorrow', at(1, 9)],
    ['This weekend', sundayMorning && sundayMorning > now && sundayMorning < weekend ? sundayMorning : weekend],
    ['Next week', at(nextWeek, 9)],
    ['In 2 weeks', at(14, 9)],
  ] as const;
  return dates.map(([label, date], index) => ({ label, date, timed: index < 3 }));
}

export default function SnoozeMenu({ taskId, snoozedUntil, timed, anchor, onClose, onSaved }: Props) {
  const snooze = useSnoozeTask();
  const [draft, setDraft] = useState(() => ({ value: snoozedUntil, timed }));
  const [error, setError] = useState('');

  const now = new Date();
  const draftDate = draft.value ? new Date(draft.value) : null;
  if (draftDate && !draft.timed) draftDate.setHours(9, 0, 0, 0);

  function pick(date: Date | null, notify: boolean) {
    if (snooze.isPending) return;
    if (date && !(date.getTime() > Date.now())) {
      setError('Choose a date and time in the future.');
      return;
    }
    setError('');
    const until = date?.toISOString() ?? null;
    void snooze.mutateAsync({ id: taskId, until, notify }).then(
      () => { onSaved?.(until); onClose(); },
      () => setError('Could not update snooze. Try again.'),
    );
  }

  return createPortal(
    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <DatePicker
        anchorRect={anchor}
        value={snoozedUntil}
        mode="datetime"
        initialTimeSet={timed}
        dialogLabel="Snooze task"
        onClose={onClose}
        onChange={(value, withTime) => {
          setDraft({ value, timed: !!withTime });
          setError('');
        }}
        quickOptions={(select) => (
          <>
            <div className="dp-presets dp-snooze-presets" aria-label="Quick dates" role="group">
              {snoozePresets(now).map(({ label, date, timed: withTime }) => (
                <button className="dp-chip" key={label} type="button"
                  aria-pressed={draft.timed === withTime && draftDate?.getTime() === date.getTime()}
                  disabled={snooze.isPending || date <= now} onClick={() => select(date, withTime)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="dp-presets dp-snooze-presets dp-snooze-quick-times" aria-label="Quick times" role="group">
              {quickTimes.map(({ label, minutes }) => (
                <button className="dp-chip" key={minutes} type="button" disabled={snooze.isPending}
                  onClick={() => select(new Date(Date.now() + minutes * 60_000), true)}>{label}</button>
              ))}
              <button className="dp-chip" type="button" disabled={snooze.isPending} aria-label="Add 1 hour"
                onClick={() => select(new Date(Math.max(Date.now(), draftDate?.getTime() ?? 0) + 3_600_000), true)}>+1 hr</button>
            </div>
          </>
        )}
        footer={
          <>
            {draft.timed && <small className="dp-snooze-notice">You’ll get a notification when snooze ends.</small>}
            {error && <p className="dp-snooze-error" role="alert">{error}</p>}
            <div className="dp-footer">
              {snoozedUntil && <button className="dp-clear" type="button" disabled={snooze.isPending} onClick={() => pick(null, false)}>Unsnooze</button>}
              <button className="dp-done dp-snooze-confirm" type="button" disabled={snooze.isPending || !draftDate}
                onClick={() => { if (draftDate) pick(draftDate, draft.timed); }}>
                {snoozedUntil ? 'Update snooze' : 'Snooze'}
              </button>
            </div>
          </>
        }
      />
    </div>,
    document.body,
  );
}
