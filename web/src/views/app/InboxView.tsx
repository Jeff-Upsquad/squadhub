import { openTimerReminder } from '../../services/browserNotifications';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import api from '../../services/api';
import { usePMStore } from '../../stores/pmStore';
import { useWorkspaceStore, type ChatKind } from '../../stores/workspaceStore';
import type { HomeView } from '../../layouts/MainLayout';
import InboxTaskDetail, { InboxTaskReminder } from './inbox/InboxTaskDetail';
import TaskPanelHost from './home/TaskPanelHost';
import InboxMessageDetail from './inbox/InboxMessageDetail';
import DesktopNotificationsBanner from '../../components/DesktopNotificationsBanner';
import InstallPwaPrompt from '../../components/InstallPwaPrompt';
import { useClearTaskNotifications } from '../../hooks/useClearTaskNotifications';
import { useIsMobile } from '../../hooks/useIsMobile';
import { openSopFromNotification, openSopSource, sopSourceFromNotification, sopTargetFromNotification } from '../../lib/openSopResource';
import SopNotifCard from '../../components/sop/SopNotifCard';

export type Notification = {
  id: string;
  user_id: string;
  type:
    | 'announcement'
    | 'task_assigned'
    | 'task_updated'
    | 'task_completed'
    | 'task_commented'
    | 'task_due_soon'
    | 'task_reminder'
    | 'timer_reminder'
    | 'mention'
    | 'message_mention'
    | 'channel_message'
    | 'thread_reply'
    | 'dm_received'
    | 'reaction_added'
    | 'lms_assigned'
    | 'lms_updated'
    | 'sop_flag'
    | 'sop_strike';
  reference_id: string;
  reference_type: string;
  actor_id: string | null;
  title: string;
  body: string | null;
  metadata: Record<string, any>;
  is_read: boolean;
  created_at: string;
  actor: { id: string; display_name: string; email: string; avatar_url: string | null } | null;
};

type Filter = 'all' | 'messages' | 'tasks' | 'updates';

// Where to land in chat when opening a message notification: the exact
// message, plus its thread root when it lives in a thread. ChatPanel scrolls
// to + flashes top-level targets; thread targets open the thread panel (and
// ThreadPanel flashes the reply).
export type ChatJump = { messageId: string; parentId: string | null };

function isThread(n: Notification) {
  return n.reference_type === 'message' || n.reference_type === 'chat_message' || n.type === 'dm_received';
}

// Messages: all chat/message-related notifications — DMs, thread replies,
// message mentions, and reactions. (Merges the old Mentions + Threads views
// for anything that lives in chat.)
function isMessage(n: Notification): boolean {
  if (n.reference_type === 'message' || n.reference_type === 'chat_message') return true;
  return (
    n.type === 'message_mention' ||
    n.type === 'thread_reply' ||
    n.type === 'dm_received' ||
    n.type === 'reaction_added'
  );
}

// Tasks: same as before — anything tied to a task, including task mentions.
function isTask(n: Notification): boolean {
  if (n.reference_type === 'task') return true;
  if (n.type === 'mention') return true;
  return n.type.startsWith('task_');
}

// Updates: everything else — announcements, SOP flags/strikes, LMS/resource
// updates, meetings, support tickets, backend admin broadcasts, etc.
function isUpdate(n: Notification): boolean {
  return !isMessage(n) && !isTask(n);
}

export function avatarFor(n: Notification): { initials: string; color: string } {
  const name = n.actor?.display_name || 'Someone';
  const initials = name
    .split(' ')
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';
  const seed = n.actor?.id || n.id;
  const hue = Array.from(seed).reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
  return { initials, color: `oklch(0.6 0.13 ${hue})` };
}

// Resolve a message/chat notification to the conversation it should open.
// DMs deep-link by dm_conversation_id (kind 'dm'); channel posts by channel_id
// (kind 'channel'). dm_received carries only dm_conversation_id, and a mention
// inside a DM likewise has no channel_id — both must route as a DM, otherwise
// the row click does nothing. Returns null for non-chat notifications.
export function chatTargetFor(n: Notification): { id: string; kind: ChatKind } | null {
  if (n.reference_type !== 'message' && n.reference_type !== 'chat_message') return null;
  const dm = n.metadata?.dm_conversation_id as string | undefined;
  if (dm) return { id: dm, kind: 'dm' };
  const channel = n.metadata?.channel_id as string | undefined;
  if (channel) return { id: channel, kind: 'channel' };
  return null;
}

// True when a notification has somewhere to open into (task overlay, SOP
// resource, or chat conversation). Announcements and other sourceless updates
// render inline in the detail pane instead — their "Open" button must stay
// hidden, otherwise the click appears dead.
export function hasOpenSource(n: Notification): boolean {
  if (n.type === 'timer_reminder') return true;
  if (n.reference_type === 'task' && n.metadata?.task_id) return true;
  if (sopTargetFromNotification(n)) return true;
  return chatTargetFor(n) !== null;
}

// Slack-style context line — what the notification lives in ("Thread in a
// direct message", "Task"), shown as the row's small header above the actor.
function ctxLine(n: Notification): string {
  const chat = chatTargetFor(n);
  switch (n.type) {
    case 'announcement': return 'Announcement';
    case 'dm_received': return 'Thread in a direct message';
    case 'message_mention': return chat?.kind === 'dm' ? 'Mention in a direct message' : 'Thread in a channel';
    case 'channel_message': return 'New post in a channel';
    case 'thread_reply': return chat?.kind === 'dm' ? 'Reply in a direct message' : 'Reply in a channel thread';
    case 'mention': return 'Mention in a task';
    case 'task_assigned': return 'Task';
    case 'task_updated': return 'Task update';
    case 'task_completed': return 'Task done';
    case 'task_commented': return 'Task comment';
    case 'task_due_soon': return 'Due soon';
    case 'task_reminder': return 'Reminder';
    case 'timer_reminder': return 'Timer reminder';
    case 'reaction_added': return 'Reaction';
    case 'lms_assigned': return 'Learning';
    case 'lms_updated': return 'Learning';
    case 'sop_flag': return 'SOP flag';
    case 'sop_strike': return 'SOP strike';
    default: return n.type;
  }
}

// Small glyph that prefixes the context line, mirroring Slack's per-source
// icons (chat bubble for threads, @ for mentions, checkbox for tasks…).
function CtxGlyph({ n }: { n: Notification }) {
  const chat = isThread(n);
  const common = {
    width: 12,
    height: 12,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };
  if (chat) {
    return (
      <svg {...common}>
        <path d="M21 11.5a8.38 8.38 0 0 1-9 8.36 8.5 8.5 0 0 1-3.4-.7L3 20l.84-5.6A8.38 8.38 0 0 1 12 3.14a8.38 8.38 0 0 1 9 8.36z" />
      </svg>
    );
  }
  if (n.type === 'mention') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94" />
      </svg>
    );
  }
  if (n.type === 'reaction_added') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M8 14s1.5 2 4 2 4-2 4-2" />
        <path d="M9 9h.01M15 9h.01" />
      </svg>
    );
  }
  if (n.type.startsWith('lms')) {
    return (
      <svg {...common}>
        <path d="m4 19 8-4 8 4-8 4z" />
        <path d="M12 15V5l8 4-8 4" />
        <path d="m4 9 8-4 8 4" />
      </svg>
    );
  }
  if (n.type === 'sop_flag' || n.type === 'sop_strike') {
    return (
      <svg {...common}>
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </svg>
  );
}

// Slack-style timestamp: "Just now", "9:35 PM", "Yesterday", "Thursday", "Aug 12".
function slackTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const mins = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (d.toDateString() === now.toDateString()) {
    if (mins < 60) return `${mins}m ago`;
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  if (now.getTime() - d.getTime() < 7 * 86_400_000) {
    return d.toLocaleDateString([], { weekday: 'long' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

export default function InboxView({
  setHomeView,
}: {
  setHomeView?: (v: HomeView) => void;
} = {}) {
  const queryClient = useQueryClient();
  const clearTaskNotifications = useClearTaskNotifications(null);
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setActiveChannel = useWorkspaceStore((s) => s.setActiveChannel);
  const requestMessageJump = useWorkspaceStore((s) => s.requestMessageJump);

  const [filter, setFilter] = useState<Filter>('all');
  const [tab, setTab] = useState<'unread' | 'read'>('unread');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();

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

  // Deep-link: the inbox slider, desktop companion, and browser
  // notifications set window.__pendingInboxNotificationId then navigate here.
  // Consumed on mount AND whenever items (re)load, so it also works when this
  // view is already mounted (e.g. the slider focuses an existing inbox tab,
  // which dedupes without remounting — the mark-read invalidation triggers a
  // refetch that picks the pending id up).
  const [pendingDeepLink, setPendingDeepLink] = useState<string | null>(null);
  useEffect(() => {
    const pending = pendingDeepLink || window.__pendingInboxNotificationId;
    if (!pending) return;
    if (pending !== pendingDeepLink) {
      setActiveId(pending);
      setPendingDeepLink(pending);
      delete window.__pendingInboxNotificationId;
    }
    if (items.length === 0) return;
    const target = items.find((n) => n.id === pending);
    if (target && !target.is_read) {
      markRead.mutate(target.id);
    }
    // Land on the tab the deep-linked notification lives in.
    if (target) setTab(target.is_read ? 'read' : 'unread');
    setPendingDeepLink(null);
  }, [pendingDeepLink, items]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const unreadCount = items.filter((n) => !n.is_read).length;

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (filter === 'messages' && !isMessage(it)) return false;
      if (filter === 'tasks' && !isTask(it)) return false;
      if (filter === 'updates' && !isUpdate(it)) return false;
      if (q) {
        const haystack = `${it.title || ''} ${it.body || ''} ${it.actor?.display_name || ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, filter, searchQuery]);

  const unreadList = useMemo(() => filtered.filter((n) => !n.is_read), [filtered]);
  const readList = useMemo(() => filtered.filter((n) => n.is_read), [filtered]);
  const shown = tab === 'unread' ? unreadList : readList;

  const current = items.find((n) => n.id === activeId) || shown[0] || null;

  const openSource = (n: Notification, jump?: ChatJump) => {
    if (n.type === 'timer_reminder') {
      openTimerReminder(n.id);
      return;
    }
    if (n.reference_type === 'task' && n.metadata?.task_id) {
      setActiveTask(n.metadata.task_id as string);
      return;
    }
    if (sopTargetFromNotification(n)) {
      openSopFromNotification(n);
      return;
    }
    const target = chatTargetFor(n);
    if (target) {
      setActiveChannel(target.id, target.kind);
      setHomeView?.('chat');
      // Land on the exact message: highlight it, or open its thread when it
      // lives in one (same pipeline the search palette uses).
      if (jump) {
        requestMessageJump({
          conversationId: target.id,
          kind: target.kind,
          messageId: jump.messageId,
          parentId: jump.parentId,
        });
      }
    }
  };

  const onRowClick = (n: Notification) => {
    setActiveId(n.id);
    if (!isMobile && n.reference_type === 'task' && n.metadata?.task_id) {
      clearTaskNotifications(n.metadata.task_id as string);
      return;
    }
    if (!n.is_read) markRead.mutate(n.id);
    // Chat notifications stay in the detail pane until opened in chat.
    if (chatTargetFor(n)) return;
    openSource(n);
  };

  const TABS: { key: 'unread' | 'read'; label: string; icon: ReactNode }[] = [
    {
      key: 'unread',
      label: 'Unread',
      icon: (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="12" cy="12" r="5" />
        </svg>
      ),
    },
    {
      key: 'read',
      label: 'Read',
      icon: (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m5 13 4 4L19 7" />
        </svg>
      ),
    },
  ];

  const FILTERS: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'messages', label: 'Messages' },
    { key: 'tasks', label: 'Tasks' },
    { key: 'updates', label: 'Updates' },
  ];

  // Minimal type filter — sits where the Unreads toggle used to be.
  const typeFilter = (
    <label className="ib-typefilter" title="Filter by type">
      <select
        value={filter}
        onChange={(e) => setFilter(e.target.value as Filter)}
        aria-label="Filter activity by type"
      >
        {FILTERS.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </select>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m6 9 6 6 6-6" />
      </svg>
    </label>
  );

  const renderRow = (n: Notification) =>
    n.type === 'sop_flag' || n.type === 'sop_strike' ? (
      <SopNotifCard
        key={n.id}
        n={n}
        active={current?.id === n.id}
        onSelect={() => onRowClick(n)}
        onOpenSop={() => {
          if (!n.is_read) markRead.mutate(n.id);
          openSopFromNotification(n);
        }}
        onOpenSource={sopSourceFromNotification(n) ? () => {
          if (!n.is_read) markRead.mutate(n.id);
          openSopSource(n, { setHomeView });
        } : undefined}
      />
    ) : (
      <NotifRow
        key={n.id}
        n={n}
        active={current?.id === n.id}
        onClick={() => onRowClick(n)}
        onMarkRead={() => markRead.mutate(n.id)}
      />
    );

  const emptyForFilter =
    filter === 'messages'
      ? 'No messages yet.'
      : filter === 'tasks'
        ? 'No tasks yet.'
        : filter === 'updates'
          ? 'No updates yet.'
          : 'No notifications yet.';

  return (
    <div className="sh-view inbox-view" data-detail={activeId ? 'true' : undefined}>
      <div className="inbox-list">
        {!isMobile && <DesktopNotificationsBanner />}
        {!isMobile && <InstallPwaPrompt />}
        {isMobile ? (
          <div className="inbox-phone-head">
            <h1>Activity</h1>
            {typeFilter}
          </div>
        ) : (
          <div className="inbox-head">
            <h1>Activity</h1>
            {typeFilter}
          </div>
        )}
        <div className="inbox-filter-col">
          <div className="ib-status-row">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                className="ib-tab"
                data-active={tab === t.key}
                onClick={() => setTab(t.key)}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
          {isMobile && (
            <div className="inbox-phone-tools">
              {/* Collapsed search icon — expands into an input on click
                  (or via the global "/" shortcut, which focuses it). */}
              <div className="ib-search" data-open={searchOpen}>
                <button
                  type="button"
                  className="ib-search-btn"
                  aria-label={searchOpen ? 'Close search' : 'Search activity'}
                  title="Search"
                  onClick={() => {
                    if (searchOpen && !searchQuery) {
                      setSearchOpen(false);
                    } else {
                      setSearchOpen(true);
                      requestAnimationFrame(() => searchInputRef.current?.focus());
                    }
                  }}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.8-3.8" />
                  </svg>
                </button>
                <input
                  ref={searchInputRef}
                  data-view-search="true"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setSearchOpen(true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchQuery('');
                      setSearchOpen(false);
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="Search activity…"
                  className="ib-search-input"
                  aria-hidden={!searchOpen}
                  tabIndex={searchOpen ? 0 : -1}
                />
                {searchOpen && searchQuery && (
                  <button
                    type="button"
                    className="ib-search-clear"
                    aria-label="Clear search"
                    onClick={() => { setSearchQuery(''); searchInputRef.current?.focus(); }}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                      <path d="M6 18 18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
              <button
                type="button"
                className="inbox-mark-all"
                disabled={unreadCount === 0 || markAllRead.isPending}
                onClick={() => markAllRead.mutate()}
              >
                <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
                  <path d="m5 13 4 4L19 7" />
                  <path d="M9 13 13 17 20 9" opacity="0.55" />
                </svg>
                Mark all read
              </button>
            </div>
          )}
          {!isMobile && (
            <div className="ib-tools-row">
              <div style={{ flex: 1 }} />
              {/* Collapsed search icon — expands into an input on click
                  (or via the global "/" shortcut, which focuses it). */}
              <div className="ib-search" data-open={searchOpen}>
                <button
                  type="button"
                  className="ib-search-btn"
                  aria-label={searchOpen ? 'Close search' : 'Search activity'}
                  title="Search"
                  onClick={() => {
                    if (searchOpen && !searchQuery) {
                      setSearchOpen(false);
                    } else {
                      setSearchOpen(true);
                      requestAnimationFrame(() => searchInputRef.current?.focus());
                    }
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden>
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.8-3.8" />
                  </svg>
                </button>
                <input
                  ref={searchInputRef}
                  data-view-search="true"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setSearchOpen(true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchQuery('');
                      setSearchOpen(false);
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="Search activity…"
                  className="ib-search-input"
                  aria-hidden={!searchOpen}
                  tabIndex={searchOpen ? 0 : -1}
                />
                {searchOpen && searchQuery && (
                  <button
                    type="button"
                    className="ib-search-clear"
                    aria-label="Clear search"
                    onClick={() => { setSearchQuery(''); searchInputRef.current?.focus(); }}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                      <path d="M6 18 18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
              <button
                type="button"
                className="pill"
                disabled={unreadCount === 0 || markAllRead.isPending}
                onClick={() => markAllRead.mutate()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, opacity: unreadCount === 0 ? 0.5 : 1, cursor: unreadCount === 0 ? 'default' : 'pointer' }}
              >
                <svg width="11" height="11" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <path d="m5 12 5 5L20 7" />
                </svg>
                Mark all read
              </button>
            </div>
          )}
        </div>

        {isLoading && filtered.length === 0 ? (
          <div style={{ padding: 16, fontSize: 13, color: 'var(--sh-ink-3)' }}>Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="ib-empty">{emptyForFilter}</div>
        ) : shown.length === 0 ? (
          <div className="ib-empty">
            {tab === 'unread' ? 'You\u2019re all caught up.' : emptyForFilter}
          </div>
        ) : (
          shown.map(renderRow)
        )}
      </div>

      <div className="inbox-detail">
        {/* Phone: the detail takes over the screen, so it owns a way back to
            the list. Hidden on desktop by .ib-back's base rule. */}
        {activeId && (
          <button type="button" className="ib-back" onClick={() => setActiveId(null)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m15 18-6-6 6-6" />
            </svg>
            All notifications
          </button>
        )}
        {current ? (
          renderDetail(
            current,
            (jump?: ChatJump) => openSource(current, jump),
            // Pin the selection so replying (which marks the conversation
            // read) keeps this thread on screen instead of falling through
            // to shown[0] — the next notification.
            () => setActiveId(current.id),
            isMobile,
          )
        ) : (
          <div className="ib-empty" style={{ padding: 32 }}>
            Pick a notification to see the thread.
          </div>
        )}
      </div>
    </div>
  );
}

function renderDetail(n: Notification, onOpen: (jump?: ChatJump) => void, onStay: () => void, isMobile: boolean) {
  if (n.type === 'sop_flag' || n.type === 'sop_strike') {
    return (
      <div className="th-pane" style={{ justifyContent: 'center', padding: 28, color: 'var(--sh-ink-3)', fontSize: 13, textAlign: 'center' }}>
        Use Open SOP or the source link on the notification.
      </div>
    );
  }
  if (n.reference_type === 'task' && n.metadata?.task_id) {
    const taskId = n.metadata.task_id as string;
    if (isMobile) {
      return <InboxTaskDetail key={taskId} taskId={taskId} onOpen={onOpen} onStay={onStay} reminderNotification={n.type === 'task_reminder' ? n : undefined} />;
    }
    return (
      <TaskPanelHost
        key={taskId}
        taskId={taskId}
        closing={false}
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
  if (n.reference_type === 'message' && (n.metadata?.message_id || n.reference_id)) {
    return (
      <InboxMessageDetail
        messageId={(n.metadata?.message_id as string) || n.reference_id}
        onOpen={onOpen}
        onStay={onStay}
      />
    );
  }
  return <DetailPane n={n} onOpen={() => onOpen()} />;
}

function NotifRow({
  n,
  active,
  onClick,
  onMarkRead,
}: {
  n: Notification;
  active: boolean;
  onClick: () => void;
  onMarkRead: () => void;
}) {
  const av = avatarFor(n);
  // Action line: the title minus the leading actor name ("Alex Smith assigned
  // you to apple 6" -> "assigned you to apple 6"), mirroring Slack's
  // "replied to: …" pattern under the actor name.
  let action = (n.title || '').trim();
  const actor = n.actor?.display_name?.trim();
  if (actor && action.toLowerCase().startsWith(actor.toLowerCase())) {
    action = action.slice(actor.length).trim();
  }
  return (
    <div
      className="ib-item"
      data-unread={!n.is_read}
      data-active={active}
      onClick={onClick}
    >
      <div className="ib-ctxline">
        {!n.is_read && <span className="ib-dot" aria-hidden />}
        <span className="ib-ctxglyph"><CtxGlyph n={n} /></span>
        <span className="ib-ctx-txt">{ctxLine(n)}</span>
        <span className="ib-time">{slackTime(n.created_at)}</span>
      </div>
      <div className="ib-body-row">
        <div
          className="ava"
          style={{ width: 30, height: 30, borderRadius: '50%', background: av.color, fontSize: 10.5, flexShrink: 0 }}
        >
          {av.initials}
        </div>
        <div className="ib-content">
          <div className="ib-from">{n.actor?.display_name || 'System'}</div>
          {action && action !== (n.body || '').trim() && <div className="ib-action">{action}</div>}
          {n.body && <div className="ib-snip" style={{ whiteSpace: 'pre-wrap' }}>{n.body}</div>}
        </div>
      </div>
      {!n.is_read && (
        <button
          type="button"
          className="ib-mark-read"
          title="Mark as read"
          aria-label="Mark as read"
          onClick={(e) => {
            e.stopPropagation();
            onMarkRead();
          }}
        >
          <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <path d="m5 12 5 5L20 7" />
          </svg>
        </button>
      )}
    </div>
  );
}

function DetailPane({ n, onOpen }: { n: Notification; onOpen: () => void }) {
  const av = avatarFor(n);
  return (
    <div className="th-pane">
      <div className="th-head">
        <div
          className="ava"
          style={{ width: 36, height: 36, borderRadius: '50%', background: av.color, fontSize: 12 }}
        >
          {av.initials}
        </div>
        <div className="th-head-txt">
          <h1>{n.title}</h1>
          <div className="th-sub">
            {n.actor?.display_name || 'System'} · {ctxLine(n)} · {timeAgo(n.created_at)}
          </div>
        </div>
        {/* Sourceless notifications (announcements, …) render inline — no
            "Open" button, since there is nowhere to open into. */}
        {hasOpenSource(n) && (
          <button type="button" className="top-btn ghost-border" onClick={onOpen}>
            <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
            Open
          </button>
        )}
      </div>
      <div className="th-scroll">
        {n.body ? (
          <div className="th-msg">
            <div
              className="ava"
              style={{ width: 32, height: 32, borderRadius: '50%', background: av.color, fontSize: 11 }}
            >
              {av.initials}
            </div>
            <div className="th-msg-body">
              <div className="th-msg-hd">
                <b>{n.actor?.display_name || 'System'}</b>
                <span>{slackTime(n.created_at)}</span>
              </div>
              <p style={{ margin: '2px 0 0', whiteSpace: 'pre-wrap' }}>{n.body}</p>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--sh-ink-3)' }}>No preview available.</div>
        )}
      </div>
    </div>
  );
}
