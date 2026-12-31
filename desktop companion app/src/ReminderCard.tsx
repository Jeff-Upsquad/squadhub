import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { openWorkspace } from './services/workspace';
import type { Notification, NotificationsReadPayload } from '@squadhub/shared';
import { apiFetch, apiJson } from './services/api';
import { PanelIcon } from './PanelIcon';
import { dateLabel, ymd } from './dates';

export function useCompanionReminders(enabled: boolean) {
  const [items, setItems] = useState<Notification[]>([]);
  useEffect(() => {
    if (!enabled) { setItems([]); return; }
    let cancelled = false;
    const seen = new Set<string>();
    const add = (n: Notification) => {
      if (n.type !== 'task_reminder' || n.is_read || seen.has(n.id)) return;
      seen.add(n.id); setItems(old => [...old, n]);
    };
    const received = listen<Notification>('reminder:received', e => add(e.payload));
    const read = listen<NotificationsReadPayload>('reminder:read', e => setItems(old => old.filter(n => e.payload.kind !== 'all' && !e.payload.ids.includes(n.id))));
    const poll = async () => {
      try {
        const res = await apiFetch('/notifications?unread_only=true&limit=200');
        const json = await res.json();
        if (cancelled || !res.ok || !json.success) return;
        const rows = json.data as Notification[];
        setItems(old => old.filter(n => rows.some(r => r.id === n.id)));
        rows.slice().reverse().forEach(add);
      } catch { /* Retry at the next poll. */ }
    };
    void poll();
    const timer = setInterval(() => void poll(), 15_000);
    return () => { cancelled = true; clearInterval(timer); void received.then(fn => fn()); void read.then(fn => fn()); };
  }, [enabled]);
  return { reminder: items[0], dismiss: (id: string) => setItems(old => old.filter(n => n.id !== id)) };
}

const SNOOZE: [number, string][] = [[5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [60, '1 hour'], [1440, '1 day']];

function dueLabel(value: unknown): string {
  const due = new Date(String(value));
  if (Number.isNaN(due.getTime())) return 'Reminder';
  return `Reminder · ${dateLabel(ymd(due))}, ${due.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

export default function ReminderCard({ reminder: n, dismiss }: { reminder: Notification; dismiss: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [minutes, setMinutes] = useState(10);
  const [error, setError] = useState('');
  const act = async (action: string) => {
    setBusy(true); setError('');
    try {
      await apiJson(`/pm/tasks/${n.reference_id}/reminder-action`, {
        method: 'POST',
        body: JSON.stringify({ notification_id: n.id, action, minutes }),
      }, "Couldn't update the reminder.");
      dismiss(n.id);
    } catch (e: unknown) { setError(e instanceof Error ? e.message : "Couldn't update the reminder."); }
    finally { setBusy(false); }
  };
  return (
    <section role="alert">
      <header className="cw-head">
        <div className="cw-wing" />
        <div className="cw-notch-gap" />
        <div className="cw-wing cw-wing-right">
          <button type="button" className="cw-round" onClick={() => dismiss(n.id)} title="Dismiss reminder" aria-label="Dismiss reminder">
            <PanelIcon name="close" />
          </button>
        </div>
      </header>
      <div className="cw-reminder">
        <div className="cw-reminder-bell"><PanelIcon name="bell" size={22} /></div>
        <div className="cw-reminder-text">
          <small>{dueLabel(n.metadata.due_at)}</small>
          <h2>{n.title}</h2>
          {error && <p className="cw-error">{error}</p>}
        </div>
        <button type="button" className="cw-pillbtn solid" disabled={busy} onClick={() => void act('complete')}>
          <PanelIcon name="check" weight={2.6} /> Complete
        </button>
        <div className="cw-snooze">
          <button type="button" disabled={busy} onClick={() => void act('snooze')}>Snooze</button>
          <select aria-label="Snooze duration" value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
            {SNOOZE.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <button type="button" className="cw-pillbtn" onClick={() => { void openWorkspace(`/app?open_inbox=${encodeURIComponent(n.id)}`); dismiss(n.id); }}>
          Open task <PanelIcon name="external" size={15} />
        </button>
      </div>
    </section>
  );
}
