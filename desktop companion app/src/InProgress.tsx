import { useState } from 'react';
import { PanelIcon } from './PanelIcon';
import { ymd } from './dates';
import { formatDuration } from './timeDuration';

const FIRST_ROWS = 6;

export interface InProgressItem {
  id: string;
  title: string;
  listName: string | null;
  due: string | null;
  seconds: number;
  /** It has a paused clock, which Play picks up where it left off. */
  paused: boolean;
}

/** "Due today", "2 days late"; nothing further ahead than tomorrow. */
function dueLabel(due: string | null): { text: string; late: boolean } {
  if (!due) return { text: '', late: false };
  const day = due.includes('T') ? ymd(new Date(due)) : due.slice(0, 10);
  const days = Math.round((Date.parse(day) - Date.parse(ymd(new Date()))) / 86_400_000);
  if (days < 0) return { text: days === -1 ? '1 day late' : `${-days} days late`, late: true };
  return { text: days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : '', late: false };
}

/** The tasks being worked on, under the running timer: start, resume or open any of them. */
export function InProgress({ items, disabled, busyId, onStart, onStop, onOpen, onOpenAll }: {
  items: InProgressItem[];
  disabled: boolean;
  busyId: string | null;
  onStart: (item: InProgressItem) => void;
  onStop: (item: InProgressItem) => void;
  onOpen: (item: InProgressItem) => void;
  onOpenAll: () => void;
}) {
  const [shown, setShown] = useState(true);
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const extra = items.length - FIRST_ROWS;

  return (
    <section className="cw-ip" aria-label="In progress">
      <header>
        <button type="button" className="cw-ip-toggle" aria-expanded={shown} title={`${shown ? 'Hide' : 'Show'} the list`} onClick={() => setShown((v) => !v)}>
          In progress <span>{items.length}</span>
          <PanelIcon name="collapse" size={13} />
        </button>
        <button type="button" className="cw-ip-open" title="Open in SquadHub" aria-label="Open in SquadHub" onClick={onOpenAll}>
          <PanelIcon name="external" size={14} />
        </button>
        {shown && extra > 0 && (
          <button type="button" className="cw-ip-more" onClick={() => setAll((v) => !v)}>{all ? 'Fewer' : `${extra} more`}</button>
        )}
      </header>
      {shown && (
        <div className="cw-ip-grid">
          {(all ? items : items.slice(0, FIRST_ROWS)).map((item) => {
            const due = dueLabel(item.due);
            const start = item.paused ? 'Resume timer' : 'Start timer';
            return (
              <div key={item.id} className="cw-ip-row" data-paused={item.paused} data-busy={busyId === item.id}>
                <button type="button" className="cw-ip-play" disabled={disabled} title={start} aria-label={`${start}: ${item.title}`} onClick={() => onStart(item)}>
                  <PanelIcon name="play" size={13} />
                </button>
                <button type="button" className="cw-ip-task" onClick={() => onOpen(item)}
                  title={['Open task', item.listName, due.text].filter(Boolean).join(' · ')}>
                  <b>{item.title}</b>
                  <PanelIcon name="external" size={13} />
                  {due.late && <i className="cw-dot" title="Late" />}
                  <em>{formatDuration(Math.round(item.seconds / 60))}</em>
                </button>
                {item.paused && (
                  <button type="button" className="cw-ip-stop" disabled={disabled} title="Stop and log time" aria-label={`Stop ${item.title} and log time`} onClick={() => onStop(item)}>
                    <PanelIcon name="stop" size={11} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
