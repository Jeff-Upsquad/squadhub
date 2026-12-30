import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ChatIcon from './ChatIcon';
import type { ChatKind } from '../../../stores/workspaceStore';
import { useCancelScheduledMessage, useScheduledMessages } from '../../../hooks/useScheduledMessages';

// "Today 5:30 PM" / "Tomorrow 9:00 AM" / "Jun 13, 9:00 AM"
export function formatScheduledTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return `Today ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (sameDay(d, tomorrow)) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}

// Local "yyyy-MM-ddTHH:mm" for <input type="datetime-local">
function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---- Schedule picker menu (presets match the partner app) ----
export function ScheduleSendMenu({
  anchor,
  onPick,
  onClose,
}: {
  /** Button the menu opens above. */
  anchor: HTMLElement;
  onPick: (isoUtc: string) => void;
  onClose: () => void;
}) {
  const [custom, setCustom] = useState(false);
  const [customValue, setCustomValue] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setSeconds(0, 0);
    return toLocalInputValue(d);
  });
  const [customError, setCustomError] = useState<string | null>(null);

  const pick = (ms: number) => onPick(new Date(ms).toISOString());

  const tomorrowNine = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };

  const confirmCustom = () => {
    const when = new Date(customValue).getTime();
    if (Number.isNaN(when)) { setCustomError('Pick a valid date and time.'); return; }
    if (when < Date.now() + 2 * 60 * 1000) { setCustomError('Must be at least a couple of minutes from now.'); return; }
    if (when > Date.now() + 90 * 24 * 60 * 60 * 1000) { setCustomError('Can be at most 90 days out.'); return; }
    pick(when);
  };

  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);

  const rect = anchor.getBoundingClientRect();
  const width = custom ? 268 : 226;
  const presets: [string, () => void][] = [
    ['In 30 minutes', () => pick(Date.now() + 30 * 60 * 1000)],
    ['In 1 hour', () => pick(Date.now() + 60 * 60 * 1000)],
    ['Tomorrow at 9:00 AM', () => pick(tomorrowNine())],
    ['Pick a date and time', () => setCustom(true)],
  ];

  return createPortal(
    <div
      ref={ref}
      className="sqc-portal sqc-menu"
      role="dialog"
      aria-label="Schedule message"
      style={{
        position: 'fixed',
        zIndex: 100,
        width,
        bottom: window.innerHeight - rect.top + 8,
        left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)),
      }}
    >
      {!custom ? (
        presets.map(([label, go]) => (
          <button key={label} type="button" className="sqc-menu__item" onClick={go}>
            <ChatIcon name={label.startsWith('Pick') ? 'calendar' : 'clock'} size={16} /> {label}
          </button>
        ))
      ) : (
        <div className="sqc-schedule__custom">
          <input
            type="datetime-local"
            aria-label="Date and time"
            value={customValue}
            min={toLocalInputValue(new Date(Date.now() + 2 * 60 * 1000))}
            onChange={(e) => { setCustomValue(e.target.value); setCustomError(null); }}
          />
          {customError && <p>{customError}</p>}
          <div>
            <button type="button" className="sqc-textbtn" onClick={() => setCustom(false)}>Back</button>
            <button type="button" className="sqc-solidbtn" onClick={confirmCustom}>Schedule</button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

// ---- Pending strip above the composer (count + expandable list with cancel) ----
export function ScheduledStrip({ kind, conversationId }: { kind: ChatKind; conversationId: string }) {
  const { data: scheduled } = useScheduledMessages(kind, conversationId);
  const cancel = useCancelScheduledMessage(conversationId);
  const [open, setOpen] = useState(false);

  if (!scheduled || scheduled.length === 0) return null;

  return (
    <div className="sqc-scheduled">
      <button type="button" className="sqc-scheduled__head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChatIcon name="clock" size={15} />
        <b>
          {scheduled.length} scheduled message{scheduled.length > 1 ? 's' : ''}
        </b>
        <span>{formatScheduledTime(scheduled[0].scheduled_at)}</span>
        <ChatIcon name="down" size={14} stroke={2.1} />
      </button>
      {open && scheduled.map((m) => (
        <div key={m.id} className="sqc-scheduled__row">
          <span>{formatScheduledTime(m.scheduled_at)}</span>
          <p>{m.content}</p>
          <button type="button" className="sqc-textbtn" onClick={() => cancel.mutate(m.id)} disabled={cancel.isPending}>
            Cancel
          </button>
        </div>
      ))}
    </div>
  );
}
