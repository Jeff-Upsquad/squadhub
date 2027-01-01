'use client';

import { useEffect, useMemo, useState } from 'react';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import {
  getBrowserNotificationPermission, isBrowserNotificationsSupported, isDesktopNotificationsReady,
  requestBrowserNotificationPermission, setBrowserNotificationsEnabled, showTestBrowserNotification,
} from '../../../services/browserNotifications';
import { subscribeToWebPush } from '../../../services/pushSubscription';
import { installApp, useCanInstallApp } from '../../../lib/installApp';
import { openSopFromNotification, openSopSource, sopSourceFromNotification } from '../../../lib/openSopResource';
import { flag, QAvatar, QIcon, QMenu, QMenuItem, QSearch, QSegments, type QIconName } from '../../../components/qx';
import type { HomeView } from '../../../layouts/MainLayout';
import TaskPanelHost from '../home/TaskPanelHost';
import { InboxTaskReminder } from './InboxTaskDetail';
import InboxMessageDetail from './InboxMessageDetail';
import { chatTargetFor, hasOpenSource, type ChatJump, type Notification } from '../InboxView';
import '../../../styles/screens/inbox.css';

export type InboxFilter = 'all' | 'messages' | 'tasks' | 'updates';
export type InboxTab = 'unread' | 'read';

const clock = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const DAY = 86_400_000;

function dayGroup(iso: string): string {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const d = new Date(iso);
  if (d >= start) return 'Today';
  const days = Math.ceil((start.getTime() - d.getTime()) / DAY);
  if (days <= 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return days < 14 ? 'Last week' : 'Earlier';
}

function rowTime(iso: string): string {
  const d = new Date(iso);
  const group = dayGroup(iso);
  if (group === 'Today') {
    const mins = Math.floor((Date.now() - d.getTime()) / 60_000);
    if (mins < 1) return 'Just now';
    return mins < 60 ? `${mins}m ago` : clock(d);
  }
  if (group === 'Last week' || group === 'Earlier') return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return clock(d);
}

/** "9:20 AM", "yesterday 6:10 PM", "Monday, 3:15 PM", "Dec 24, 9:26 AM". */
function whenLine(iso: string): string {
  const group = dayGroup(iso);
  const time = clock(new Date(iso));
  if (group === 'Today') return time;
  if (group === 'Yesterday') return `yesterday ${time}`;
  if (group === 'Last week' || group === 'Earlier') {
    return `${new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
  }
  return `${group}, ${time}`;
}

export const isSop = (n: Notification) => n.type === 'sop_flag' || n.type === 'sop_strike';

export function glyphFor(n: Notification): QIconName {
  if (n.type === 'reaction_added') return 'smile';
  if (n.reference_type === 'message' || n.reference_type === 'chat_message' || n.type === 'dm_received') return 'chat';
  if (n.type === 'task_reminder' || n.type === 'task_due_soon' || n.type === 'timer_reminder') return 'bell';
  if (isSop(n)) return 'flag';
  if (n.reference_type === 'task' || n.type === 'mention' || n.type.startsWith('task_')) return 'task';
  if (n.type === 'announcement') return 'horn';
  return 'bell';
}

export const sopName = (n: Notification) =>
  (n.metadata?.lesson_title as string) || (n.metadata?.item_title as string) || n.title || 'SOP';

const LABELS: Partial<Record<Notification['type'], string>> = {
  announcement: 'Announcement', task_reminder: 'Reminder', timer_reminder: 'Timer reminder', task_due_soon: 'Due soon',
  sop_flag: 'SOP flag', sop_strike: 'SOP strike', lms_assigned: 'Learning', lms_updated: 'Learning',
};

/** The two lines under the name: what happened, then the message or task it is about. */
function linesFor(n: Notification): { action: string; extra: string } {
  if (isSop(n)) return { action: LABELS[n.type]!, extra: sopName(n) };
  const body = (n.body || '').trim();
  let title = (n.title || '').trim();
  const actor = n.actor?.display_name?.trim();
  if (actor && title.toLowerCase().startsWith(actor.toLowerCase())) title = title.slice(actor.length).trim();
  title = title.replace(/^[:–-]\s*/, '');
  const label = LABELS[n.type];
  if (label) return { action: label, extra: title && title !== label ? title : body };
  const action = title ? title[0].toUpperCase() + title.slice(1) : 'Update';
  return { action, extra: body === title ? '' : body };
}

function useConversationName(n: Notification | null): string | null {
  const channels = useWorkspaceStore((s) => s.channels);
  const dms = useWorkspaceStore((s) => s.dmConversations);
  const target = n && chatTargetFor(n);
  if (!target) return null;
  if (target.kind === 'channel') {
    const name = channels.find((c) => c.id === target.id)?.name;
    return name ? `#${name.replace(/^#/, '')}` : null;
  }
  const dm = dms.find((d) => d.id === target.id) as { name?: string | null } | undefined;
  return dm?.name || n?.actor?.display_name || null;
}

function DesktopAlertsItem({ close }: { close: () => void }) {
  const [on, setOn] = useState(false);
  useEffect(() => { setOn(isDesktopNotificationsReady()); }, []);
  if (!isBrowserNotificationsSupported()) return null;
  if (getBrowserNotificationPermission() === 'denied') {
    return <QMenuItem icon="bell" disabled onClick={() => {}}>Notifications are blocked in this browser</QMenuItem>;
  }
  const toggle = async () => {
    close();
    if (on) {
      setBrowserNotificationsEnabled(false);
    } else {
      const permission = getBrowserNotificationPermission() === 'granted' ? 'granted' : await requestBrowserNotificationPermission();
      if (permission !== 'granted') return;
      setBrowserNotificationsEnabled(true);
      void subscribeToWebPush();
      showTestBrowserNotification();
    }
    window.dispatchEvent(new Event('squadhub:desktop-notifications-changed'));
  };
  return <QMenuItem icon="bell" onClick={toggle}>{on ? 'Turn off desktop notifications' : 'Turn on desktop notifications'}</QMenuItem>;
}

export default function InboxDesktop({
  items, loading, shown, counts, unreadCount, current, tab, filter, search,
  onTab, onFilter, onSearch, onRow, onRead, onReadAll, onStay, onOpen, setHomeView,
}: {
  items: Notification[];
  loading: boolean;
  shown: Notification[];
  counts: Record<InboxFilter, number>;
  unreadCount: number;
  current: Notification | null;
  tab: InboxTab;
  filter: InboxFilter;
  search: string;
  onTab: (t: InboxTab) => void;
  onFilter: (f: InboxFilter) => void;
  onSearch: (q: string) => void;
  onRow: (n: Notification) => void;
  onRead: (id: string) => void;
  onReadAll: () => void;
  onStay: () => void;
  onOpen: (n: Notification, jump?: ChatJump) => void;
  setHomeView?: (v: HomeView) => void;
}) {
  const canInstall = useCanInstallApp();
  const groups = useMemo(() => {
    const out: { day: string; rows: Notification[] }[] = [];
    for (const n of shown) {
      const day = dayGroup(n.created_at);
      const last = out[out.length - 1];
      if (last?.day === day) last.rows.push(n);
      else out.push({ day, rows: [n] });
    }
    return out;
  }, [shown]);

  return (
    <div className="qx qx-pane qx-inbox">
      <div className="pn">
        <section className="il" aria-label="Inbox list">
          <header className="ih">
            <h1 className="qh">Inbox{unreadCount > 0 && <b>{unreadCount}</b>}</h1>
            <QSearch value={search} onChange={onSearch} placeholder="Search inbox" />
            <button type="button" className="ic" title="Mark all as read" aria-label="Mark all as read" disabled={!unreadCount} onClick={onReadAll}>
              <QIcon n="checks" s={18} />
            </button>
            <QMenu trigger={(p) => <button type="button" className="ic" title="More" aria-label="More" {...p}><QIcon n="dots" s={17} /></button>}>
              {(close) => (
                <>
                  <QMenuItem icon="checks" disabled={!unreadCount} onClick={() => { close(); onReadAll(); }}>Mark all as read</QMenuItem>
                  <hr />
                  <DesktopAlertsItem close={close} />
                  {canInstall && <QMenuItem icon="screen" onClick={() => { close(); void installApp(); }}>Install the app</QMenuItem>}
                </>
              )}
            </QMenu>
          </header>
          <div className="if">
            <QSegments
              value={tab} onChange={onTab} label="Read state"
              options={[{ key: 'unread', label: 'Unread' }, { key: 'read', label: 'Read' }]}
            />
            <div className="tb">
              {([['all', 'All'], ['messages', 'Messages'], ['tasks', 'Tasks'], ['updates', 'Updates']] as const).map(([key, label]) => (
                <button key={key} type="button" data-on={flag(filter === key)} aria-pressed={filter === key} onClick={() => onFilter(key)}>
                  {label}<i>{counts[key]}</i>
                </button>
              ))}
            </div>
          </div>
          <div className="ib sc">
            {groups.map((g) => (
              <div key={g.day}>
                <div className="dg">{g.day}</div>
                {g.rows.map((n) => (
                  <Row key={n.id} n={n} selected={current?.id === n.id} onClick={() => onRow(n)} onRead={() => onRead(n.id)} />
                ))}
              </div>
            ))}
            {!shown.length && (
              <div className="no">
                {loading ? 'Loading…' : search.trim()
                  ? <><b>Nothing found</b>Try another word.</>
                  : tab === 'unread'
                    ? <><b>You’re all caught up</b>New messages and tasks will show here.</>
                    : <b>Nothing here yet</b>}
              </div>
            )}
          </div>
        </section>
        <section className="dt" aria-label="Details">
          {current
            ? <Detail key={current.id} n={current} onOpen={(jump) => onOpen(current, jump)} onStay={onStay} onRead={() => { if (!current.is_read) onRead(current.id); }} setHomeView={setHomeView} />
            : <div className="no" style={{ margin: 'auto' }}>{items.length || !loading ? 'Pick something on the left to read it here.' : ''}</div>}
        </section>
      </div>
    </div>
  );
}

function Row({ n, selected, onClick, onRead }: { n: Notification; selected: boolean; onClick: () => void; onRead: () => void }) {
  const { action, extra } = linesFor(n);
  const name = n.actor?.display_name || 'Squad Hub';
  return (
    <div
      className="ir" role="button" tabIndex={0} data-sel={flag(selected)} aria-pressed={selected}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onClick(); }}
    >
      <span className="ap">
        <QAvatar name={name} seed={n.actor?.id || 'squadhub'} url={n.actor?.avatar_url} />
        <span className="gl"><QIcon n={glyphFor(n)} s={11} w={2.2} /></span>
      </span>
      <div className="it">
        <div className="i1"><b className="el">{name}</b><time dateTime={n.created_at}>{rowTime(n.created_at)}</time>{!n.is_read && <u aria-label="Unread" />}</div>
        <div className="i2 el">{action}</div>
        {extra && <div className="i3 el">{extra}</div>}
      </div>
      {!n.is_read && (
        <button type="button" className="rd" title="Mark as read" aria-label="Mark as read" onClick={(e) => { e.stopPropagation(); onRead(); }}>
          <QIcon n="check" s={15} w={2.3} />
        </button>
      )}
    </div>
  );
}

function Detail({ n, onOpen, onStay, onRead, setHomeView }: {
  n: Notification;
  onOpen: (jump?: ChatJump) => void;
  onStay: () => void;
  onRead: () => void;
  setHomeView?: (v: HomeView) => void;
}) {
  const conversation = useConversationName(n);
  if (isSop(n)) return <SopDetail n={n} onRead={onRead} setHomeView={setHomeView} />;

  if (n.reference_type === 'task' && n.metadata?.task_id) {
    const taskId = n.metadata.task_id as string;
    return (
      <TaskPanelHost
        key={taskId} taskId={taskId} closing={false}
        embedded={{
          onExpand: () => onOpen(),
          onComment: onStay,
          reminder: n.type === 'task_reminder'
            ? <InboxTaskReminder key={n.id} taskId={taskId} notificationId={n.id} />
            : undefined,
        }}
      />
    );
  }

  const { action, extra } = linesFor(n);
  const who = n.actor?.display_name;
  const said = who ? `${who} ${action[0].toLowerCase()}${action.slice(1)}` : action;
  if (n.reference_type === 'message' && (n.metadata?.message_id || n.reference_id)) {
    return (
      <InboxMessageDetail
        messageId={(n.metadata?.message_id as string) || n.reference_id}
        heading={{ title: conversation || who || 'Message', sub: `${said}, ${whenLine(n.created_at)}` }}
        onOpen={onOpen} onStay={onStay}
      />
    );
  }

  const title = LABELS[n.type] ? extra || action : n.title;
  return (
    <>
      <header className="dh">
        <div>
          <h2>{title}</h2>
          <p>{LABELS[n.type] ?? 'Update'}{who ? ` from ${who}` : ''}, {whenLine(n.created_at)}</p>
        </div>
        {hasOpenSource(n) && <button type="button" className="pi k" onClick={() => onOpen()}>Open<QIcon n="open" s={14} w={2.2} /></button>}
      </header>
      <div className="db sc">
        {n.body && n.body !== title && <p className="ds" style={{ marginTop: 0, whiteSpace: 'pre-wrap' }}>{n.body}</p>}
      </div>
    </>
  );
}

function SopDetail({ n, onRead, setHomeView }: { n: Notification; onRead: () => void; setHomeView?: (v: HomeView) => void }) {
  const m = n.metadata || {};
  const strike = n.type === 'sop_strike';
  const count = Math.max(0, Number(m.flag_count) || 0);
  const limit = Math.max(count, Number(m.flag_threshold) || 0, 1);
  const left = limit - count;
  const points = Number(m.strike_points ?? 0);
  const monthly = Number(m.monthly_strikes ?? 0);
  const note = strike || left <= 0
    ? `This is a strike${points ? `, worth ${points} point${points === 1 ? '' : 's'}` : ''}.`
    : `${left === 1 ? 'One more becomes' : `${left} more become`} a strike${points ? `, worth ${points} point${points === 1 ? '' : 's'}` : ''}.`;
  return (
    <>
      <header className="dh">
        <div>
          <h2>{sopName(n)}</h2>
          <p>
            You {strike ? 'got a strike' : 'were flagged'} on this SOP, {whenLine(n.created_at)}
            {m.lesson_title && m.item_title ? ` · ${m.item_title}` : ''}
          </p>
        </div>
        {sopSourceFromNotification(n) && (
          <button type="button" className="pi" onClick={() => { onRead(); openSopSource(n, { setHomeView }); }}>Open source</button>
        )}
        <button type="button" className="pi k" onClick={() => { onRead(); openSopFromNotification(n); }}>Open SOP</button>
      </header>
      <div className="db sc">
        <div className="sp">
          <strong>{count}<small> of {limit}</small></strong>
          <div>
            flags on this SOP{m.window_label ? ` (${m.window_label})` : ''}. {note}
            <span aria-hidden="true">{Array.from({ length: Math.min(limit, 12) }, (_, i) => <i key={i} data-on={flag(i < count)} />)}</span>
          </div>
        </div>
        {m.reason && <><h3 className="sh">Reason</h3><p className="ds" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{m.reason}</p></>}
        <h3 className="sh">This month</h3>
        <p className="ds" style={{ marginTop: 4 }}>{monthly} strike{monthly === 1 ? '' : 's'}, {Number(m.monthly_points ?? 0)} points</p>
      </div>
    </>
  );
}
