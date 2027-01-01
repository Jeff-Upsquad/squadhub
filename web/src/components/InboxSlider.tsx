import { openTimerReminder } from '../services/browserNotifications';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { usePMStore } from '../stores/pmStore';
import { useTabsStore } from '../stores/tabsStore';
import { buildChatSnapshot, buildHomeSnapshot } from '../lib/tabSnapshots';
import { chatTargetFor, hasOpenSource, type Notification } from '../views/app/InboxView';
import { openSopFromNotification, openSopSource, sopSourceFromNotification, sopTargetFromNotification } from '../lib/openSopResource';

import { flag, QAvatar, QIcon, QSegments } from './qx';
import RailCard from './qx/RailCard';
import { glyphFor, isSop, sopName } from '../views/app/inbox/InboxDesktop';
import '../styles/screens/rail-inbox.css';

/**
 * Floating notification card, opened by hovering the rail's inbox button.
 * Clicking a row opens its source in a NEW in-app tab (so the user's current
 * tab is preserved) and closes the card. The arrow opens the full inbox.
 */

const LABELS: Partial<Record<Notification['type'], string>> = {
  announcement: 'Announcement:', task_reminder: 'Reminder:', timer_reminder: 'Timer:', task_due_soon: 'Due soon:',
  lms_assigned: 'New course:', lms_updated: 'Course updated:',
};

// Titles read "<actor> <verb phrase> <entity>".
const VERBS = /^(assigned you to|commented on|mentioned you in|completed|updated|replied to|replied in|posted in|added you to)\s+(.+)$/i;

/** "Anu | assigned you to | January post set", or "Reminder: | Send GST papers". */
function sentence(n: Notification): { action: string; about: string } {
  let title = (n.title || '').trim();
  const label = LABELS[n.type];
  if (label) return { action: label, about: title };
  const actor = n.actor?.display_name?.trim();
  if (actor && title.toLowerCase().startsWith(actor.toLowerCase())) title = title.slice(actor.length).trim();
  const m = title.match(VERBS);
  return m ? { action: m[1], about: m[2] } : { action: title, about: '' };
}

function when(iso: string): string {
  const then = new Date(iso);
  const m = Math.floor((Date.now() - then.getTime()) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  const d = Math.floor(m / 1440);
  if (d === 1) return '1d';
  return then.toLocaleDateString(undefined, d < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
}

/** What an SOP flag or strike carries besides the page name. */
function sopDetail(n: Notification): string {
  const m = n.metadata || {};
  const parts: string[] = [];
  if (m.flag_threshold) parts.push(`Flag ${Number(m.flag_count) || 0} of ${m.flag_threshold}`);
  if (n.type === 'sop_strike' && m.strike_points) parts.push(`${m.strike_points} strike ${Number(m.strike_points) === 1 ? 'point' : 'points'}`);
  if (m.reason || n.body) parts.push(String(m.reason || n.body));
  return parts.join(' · ');
}

export default function InboxSlider({ onClose, onHoverEnter, onHoverLeave }: {
  onClose: () => void;
  /** Kept open while the pointer moves from the rail icon into the panel. */
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
}) {
  const queryClient = useQueryClient();
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const [tab, setTab] = useState<'new' | 'all'>('new');

  const { data: items = [], isLoading } = useQuery<Notification[]>({
    queryKey: ['notifications', 'list'],
    queryFn: async () => {
      const res = await api.get('/notifications', { params: { limit: 100 } });
      return res.data.data || [];
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  const markRead = useMutation({
    mutationFn: async (id: string) => api.patch(`/notifications/${id}/read`),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['notifications', 'list'] });
      const prev = queryClient.getQueryData<Notification[]>(['notifications', 'list']);
      queryClient.setQueryData<Notification[]>(['notifications', 'list'], (old) =>
        (old || []).map((n) => (n.id === id ? { ...n, is_read: true } : n)),
      );
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['notifications', 'list'], ctx.prev);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] });
    },
  });

  const markAllRead = useMutation({
    mutationFn: async () => api.post('/notifications/mark-all-read'),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['notifications', 'list'] });
      const prev = queryClient.getQueryData<Notification[]>(['notifications', 'list']);
      queryClient.setQueryData<Notification[]>(['notifications', 'list'], (old) =>
        (old || []).map((n) => ({ ...n, is_read: true })),
      );
      return { prev };
    },
    onError: (_err, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['notifications', 'list'], ctx.prev);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] });
    },
  });

  const unread = items.filter((n) => !n.is_read);
  // The newest message with something to read leads the New tab.
  const lead = tab === 'new' ? unread.find((n) => n.body && !isSop(n)) : undefined;
  const shown = tab === 'new' ? unread.filter((n) => n !== lead) : items;

  const onRowClick = (n: Notification) => {
    if (!n.is_read) markRead.mutate(n.id);
    if (n.type === 'timer_reminder') {
      openTimerReminder(n.id);
      onClose();
      return;
    }

    // Open the source in a NEW in-app tab so the user's current tab/context is
    // preserved. openInNewTab dedupes — re-clicking a notification focuses the
    // existing tab instead of piling up duplicates.
    const { openInNewTab } = useTabsStore.getState();

    if (n.reference_type === 'task' && n.metadata?.task_id) {
      // Tasks render as a global overlay, not a tab destination; back it with a
      // My Tasks tab so closing the panel lands somewhere sensible.
      openInNewTab(buildHomeSnapshot('my-tasks'));
      setActiveTask(n.metadata.task_id as string);
      onClose();
      return;
    }

    if (sopTargetFromNotification(n)) {
      openSopFromNotification(n, { newTab: true });
      onClose();
      return;
    }

    const target = chatTargetFor(n);
    if (target) {
      openInNewTab(buildChatSnapshot(target.id, target.kind));
      onClose();
      return;
    }

    // Anything without an external source (announcements, LMS updates,
    // meetings, …) has nowhere else to go — open the full-page inbox
    // deep-linked to this notification so its detail is selected.
    // InboxView consumes the pending id on mount AND on items (re)load, so
    // this also works when an inbox tab is already open (dedupe focuses it
    // without remounting; the mark-read invalidation above triggers a refetch
    // that picks the pending id up).
    window.__pendingInboxNotificationId = n.id;
    openInNewTab(buildHomeSnapshot('inbox'));
    onClose();
  };

  const read = (n: Notification) => { if (!n.is_read) markRead.mutate(n.id); };
  const openLabel = (n: Notification) => {
    if (n.reference_type === 'task') return 'Open task';
    return hasOpenSource(n) ? 'Open chat' : 'Open';
  };

  return (
    <RailCard
      title="Inbox" count={unread.length} look="qx-rin"
      onClose={onClose} onPointerEnter={onHoverEnter} onPointerLeave={onHoverLeave}
      actions={[
        { icon: 'checks', label: 'Mark all as read', onClick: () => markAllRead.mutate(), disabled: !unread.length || markAllRead.isPending },
        { icon: 'open', label: 'Open the full inbox', onClick: () => { useTabsStore.getState().openInNewTab(buildHomeSnapshot('inbox')); onClose(); } },
      ]}
    >
      <div className="zt">
        <QSegments value={tab} onChange={setTab} label="Inbox" options={[{ key: 'new', label: 'New' }, { key: 'all', label: 'All activity' }]} />
      </div>
      <div className="zb sc">
        {lead && (
          <article className="zw zf">
            <div>
              <QAvatar name={lead.actor?.display_name || 'SquadHub'} seed={lead.actor?.id} url={lead.actor?.avatar_url} />
              <p><b>{lead.actor?.display_name || 'SquadHub'}</b>{sentence(lead).action} {sentence(lead).about}</p>
              <small>{when(lead.created_at)}</small>
            </div>
            <blockquote>{lead.body}</blockquote>
            <footer>
              <button type="button" className="pi k" onClick={() => onRowClick(lead)}>{openLabel(lead)}</button>
              <button type="button" className="pi" onClick={() => read(lead)}>Mark as read</button>
            </footer>
          </article>
        )}
        {shown.map((n) => {
          const sop = isSop(n);
          const { action, about } = sentence(n);
          const body = sop ? sopDetail(n) : n.body;
          return (
            <div
              key={n.id} className="zi" role="button" tabIndex={0} data-r={flag(n.is_read && tab === 'all')}
              onClick={() => (sop ? read(n) : onRowClick(n))}
              onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(n); }}
            >
              {!n.is_read && <span className="un" title="Not read" />}
              <span className="gly">
                <QAvatar name={n.actor?.display_name || 'SquadHub'} seed={n.actor?.id} url={n.actor?.avatar_url} />
                <span><QIcon n={glyphFor(n)} s={11} w={2.2} /></span>
              </span>
              <div className="bd1">
                {sop ? (
                  <p><span className="sf">{n.type === 'sop_strike' ? 'SOP strike' : 'SOP flag'}</span> <b>{sopName(n)}</b></p>
                ) : (
                  <p>{n.actor?.display_name && <><b>{n.actor.display_name}</b> </>}<em>{action}</em> <b>{about}</b></p>
                )}
                {body && <p className="sn">{body}</p>}
                {sop && (
                  <div className="sp2">
                    {sopTargetFromNotification(n) && (
                      <button type="button" className="pi k" onClick={(e) => { e.stopPropagation(); read(n); openSopFromNotification(n, { newTab: true }); onClose(); }}>Open SOP</button>
                    )}
                    {sopSourceFromNotification(n) && (
                      <button type="button" className="pi" onClick={(e) => { e.stopPropagation(); read(n); openSopSource(n, { newTab: true }); onClose(); }}>Open source</button>
                    )}
                  </div>
                )}
              </div>
              <small>{when(n.created_at)}</small>
              {!n.is_read && (
                <span className="ht">
                  <button type="button" className="ic sm" title="Mark as read" aria-label="Mark as read" onClick={(e) => { e.stopPropagation(); read(n); }}>
                    <QIcon n="check" s={16} w={2.2} />
                  </button>
                </span>
              )}
            </div>
          );
        })}
        {!lead && shown.length === 0 && (
          <div className="zn">
            {isLoading ? 'Loading…' : tab === 'new'
              ? <><b>You are all caught up</b>New messages, tasks and flags show up here.</>
              : <><b>Nothing here yet</b>New messages, tasks and flags show up here.</>}
          </div>
        )}
      </div>
    </RailCard>
  );
}
