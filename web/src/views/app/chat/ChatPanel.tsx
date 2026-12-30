import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../../services/api';
import { connectSocket, subscribeToChannelRoom } from '../../../services/socket';
import type { Message } from '@squadhub/shared';
import DayDivider, { startOfDay } from './DayDivider';
import MessageBubble, { getActivityMeta } from './MessageBubble';
import MessageComposer, { type MessageComposerHandle } from './MessageComposer';
import ThreadPanel from './ThreadPanel';
import { usePanelFileDrop } from '../pm/usePanelFileDrop';
import { useWorkspaceStore, type ChatKind } from '../../../stores/workspaceStore';
import { useAuthStore } from '../../../stores/authStore';
import { UNREAD_SUMMARY_QUERY_KEY } from '../../../hooks/useUnreadSummary';
import type { Notification } from '../InboxView';
import TypingIndicator, { useTypingUsers } from './TypingIndicator';

// ---- Conversation intros (top of history) ----
function ChannelIntro({ channelId }: { channelId: string }) {
  const channel = useWorkspaceStore((s) => s.channels.find((c) => c.id === channelId));
  if (!channel) return null;
  return (
    <p className="sqc-intro">
      This is the start of #{channel.name}. Share work, meet and decide together.
    </p>
  );
}

function DmIntro({ dmId }: { dmId: string }) {
  const dm = useWorkspaceStore((s) => s.dmConversations.find((d) => d.id === dmId));
  const meId = useAuthStore((s) => s.user?.id);
  if (!dm) return null;
  const names = (dm.participants || []).filter((p) => p.id !== meId).map((p) => p.display_name);
  return (
    <p className="sqc-intro">
      {names.length === 0
        ? 'This is your space. Draft messages, list your to-dos, or keep links and files handy.'
        : `This conversation is just between ${names.join(', ')} and you.`}
    </p>
  );
}

// Does this notification belong to the conversation currently on screen?
// DMs match on metadata.dm_conversation_id, channels on metadata.channel_id.
// (message_mention rows carry both keys with the irrelevant one null, so the
// kind-specific check keeps DM and channel notifications from crossing over.)
function notifMatchesConversation(
  n: { metadata?: Record<string, unknown> | null },
  channelId: string,
  kind: ChatKind,
): boolean {
  return kind === 'dm'
    ? n.metadata?.dm_conversation_id === channelId
    : n.metadata?.channel_id === channelId;
}

// A mounted chat is not necessarily being viewed. Keep-alive in-app tabs leave
// ChatPanel mounted behind display:none, and browsers keep a channel mounted
// while its window is in the background. Only advance read state when this
// pane is the active tab *and* the document is visible and focused.
function isConversationActivelyViewed(paneActive: boolean): boolean {
  return paneActive && document.visibilityState === 'visible' && document.hasFocus();
}

interface DayGroup {
  /** Local start-of-day timestamp. */
  ts: number;
  messages: Message[];
}

// Tag a message as "grouped" when the message right before it (same day) is
// from the same author and within 5 minutes.
function isGroupedWith(prev: Message | undefined, cur: Message): boolean {
  if (!prev) return false;
  // Activity lines and bot doubt cards break the stacking chain — each
  // doubt gets its own avatar, header, and card.
  if (
    getActivityMeta(prev) ||
    getActivityMeta(cur) ||
    prev.metadata?.kind === 'bot_doubt' ||
    cur.metadata?.kind === 'bot_doubt'
  ) {
    return false;
  }
  if (prev.sender_id !== cur.sender_id) return false;
  const dt = new Date(cur.created_at).getTime() - new Date(prev.created_at).getTime();
  return dt >= 0 && dt < 5 * 60 * 1000;
}

// How long the thread panel's slide in / slide out runs (see chat.css).
const THREAD_IN_MS = 520;
const THREAD_OUT_MS = 300;

export default function ChatPanel({
  channelId,
  kind = 'channel',
  soloGuard = false,
  active = true,
  header,
}: {
  channelId: string;
  kind?: ChatKind;
  soloGuard?: boolean;
  active?: boolean;
  /** Title bar rendered inside the message card, above the history. */
  header?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const activeThreadParentId = useWorkspaceStore((s) => s.activeThreadParentId);
  const setActiveThread = useWorkspaceStore((s) => s.setActiveThread);
  const messageJumpTarget = useWorkspaceStore((s) => s.messageJumpTarget);
  const clearMessageJump = useWorkspaceStore((s) => s.clearMessageJump);
  const meId = useAuthStore((s) => s.user?.id);
  const typingUsers = useTypingUsers(channelId, kind);
  const [arrivingMessageIds, setArrivingMessageIds] = useState<Set<string>>(() => new Set());
  const arrivalTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // "Message #design" / "Message Jane D" placeholder, like Slack.
  const channelName = useWorkspaceStore((s) =>
    kind === 'channel' ? s.channels.find((c) => c.id === channelId)?.name : undefined,
  );
  const dmName = useWorkspaceStore((s) => {
    if (kind !== 'dm') return undefined;
    const dm = s.dmConversations.find((d) => d.id === channelId);
    const others = (dm?.participants || []).filter((p) => p.id !== meId);
    return others.map((p) => p.display_name).join(', ');
  });
  const composerPlaceholder =
    kind === 'dm'
      ? dmName
        ? `Message ${dmName}`
        : 'Jot something down'
      : channelName
        ? `Message #${channelName}`
        : undefined;

  // Stable param so cache keys & GET URL stay consistent.
  const param = kind === 'dm' ? 'dm_conversation_id' : 'channel_id';
  const queryKey = useMemo(() => ['messages', kind, channelId], [kind, channelId]);

  // Jumping to a date can page through a lot of history, so it asks for bigger
  // batches. Sticky for the conversation: a refetch re-requests every loaded
  // page and must not shrink what's on screen.
  const pageSizeRef = useRef(0);

  const {
    data: messagesRes,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) =>
      api
        .get(
          `/messages?${param}=${channelId}${pageParam ? `&cursor=${encodeURIComponent(pageParam as string)}` : ''}${
            pageSizeRef.current ? `&limit=${pageSizeRef.current}` : ''
          }`,
        )
        .then((r) => r.data),
    enabled: !!channelId,
    refetchInterval: false,
    initialPageParam: undefined as string | undefined,
    // "Next page" means *older* messages: page N's cursor is the timestamp of
    // its oldest row, which the server uses as the `created_at <` bound.
    getNextPageParam: (lastPage: { has_more?: boolean; cursor?: string | null }) =>
      lastPage?.has_more ? lastPage.cursor ?? undefined : undefined,
  });

  // Having a conversation on screen counts as reading its messages, so its
  // inbox notifications should clear instead of leaving the bell badge nagging.
  // Asks the server to mark every unread notification for this conversation as
  // read, then optimistically drops the matching rows and refreshes the badge.
  const clearConversationNotifications = useCallback(() => {
    if (!channelId) return;
    const body = kind === 'dm' ? { dm_conversation_id: channelId } : { channel_id: channelId };
    api
      .post('/notifications/read-conversation', body)
      .then(async () => {
        // The same new_notification that triggers this clear also makes
        // useBrowserNotifications refetch the inbox list. That GET can be issued
        // before the server marks the row read and resolve *after* the optimistic
        // update below — and because it's already in flight, our invalidate
        // dedupes into it rather than starting a fresh fetch. The stale (unread)
        // response then clobbers the cache, so the bell stays unread even though
        // the conversation is open. Cancel that in-flight fetch first so this
        // clear is the authoritative last writer, then reconcile from the server.
        await Promise.all([
          queryClient.cancelQueries({ queryKey: ['notifications', 'list'] }),
          queryClient.cancelQueries({ queryKey: ['notifications', 'unread-count'] }),
        ]);
        queryClient.setQueryData<Notification[]>(['notifications', 'list'], (old) =>
          (old || []).map((n) =>
            !n.is_read && notifMatchesConversation(n, channelId, kind) ? { ...n, is_read: true } : n,
          ),
        );
        queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
        queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] });
      })
      .catch(() => {
        /* non-critical — the inbox can still be cleared manually */
      });
  }, [channelId, kind, queryClient]);

  // Mirror of the native partner app's chat read tracking. Web and Android
  // both badge conversations from the same per-user read high-water mark
  // (POST /messages/mark-read), so advance it whenever the conversation is on
  // screen and refresh the sidebar's unread counts once the write lands.
  const markChatRead = useCallback(() => {
    if (!channelId) return;
    const body = kind === 'dm' ? { dm_conversation_id: channelId } : { channel_id: channelId };
    api
      .post('/messages/mark-read', body)
      .then(() => {
        queryClient.invalidateQueries({ queryKey: UNREAD_SUMMARY_QUERY_KEY });
      })
      .catch(() => {
        /* non-critical — only affects the unread badges */
      });
  }, [channelId, kind, queryClient]);

  // Listen for real-time messages on the same channel/DM room.
  useEffect(() => {
    const socket = connectSocket();
    const unsubscribeRoom = subscribeToChannelRoom(channelId);

    // new_message / thread_reply carry the whole row (with its sender), so drop
    // it straight into the cache instead of waiting on a refetch round-trip —
    // that round-trip is why an incoming message lagged the notification banner
    // by seconds. Still invalidate afterwards to backfill server-side enrichment
    // (reply_count, thread participants, mention hydration).
    const handleIncomingMessage = (message?: Message) => {
      const belongsHere = !!message && (kind === 'dm'
        ? message.dm_conversation_id === channelId
        : message.channel_id === channelId);
      if (!belongsHere) return;
      if (message?.id) {
        const oldTimer = arrivalTimersRef.current.get(message.id);
        if (oldTimer) clearTimeout(oldTimer);
        setArrivingMessageIds((current) => new Set(current).add(message.id));
        arrivalTimersRef.current.set(message.id, setTimeout(() => {
          arrivalTimersRef.current.delete(message.id);
          setArrivingMessageIds((current) => {
            if (!current.has(message.id)) return current;
            const next = new Set(current);
            next.delete(message.id);
            return next;
          });
        }, 650));
        queryClient.setQueryData<{ pages: { data?: Message[] }[]; pageParams: unknown[] }>(
          queryKey,
          (old) => {
            if (!old?.pages?.length) return old;
            // pages[0] holds the newest batch (oldest-first within the page); a
            // freshly arrived message is the newest, so append it to that page.
            const [first, ...rest] = old.pages;
            if (first.data?.some((m) => m.id === message.id)) return old;
            return {
              ...old,
              pages: [{ ...first, data: [...(first.data || []), message] }, ...rest],
            };
          },
        );
      }
      queryClient.invalidateQueries({ queryKey });
      // A message arriving in the conversation already on screen is read on
      // sight — but a hidden keep-alive tab or background browser window
      // merely has the conversation mounted and must retain its unread state
      // until the user returns.
      if (isConversationActivelyViewed(active)) markChatRead();
    };
    // Edits/deletes/reactions send partial payloads, so reconcile via refetch.
    const handleMessageMutated = () => {
      queryClient.invalidateQueries({ queryKey });
    };
    // Clear a matching notification only while the conversation is genuinely
    // visible. A keep-alive tab (display:none) or background browser window
    // may still have this ChatPanel mounted and must not silently consume
    // the alert.
    const handleNotification = (n: { metadata?: Record<string, unknown> | null }) => {
      if (
        notifMatchesConversation(n, channelId, kind) &&
        isConversationActivelyViewed(active)
      ) {
        clearConversationNotifications();
      }
    };

    socket.on('new_message', handleIncomingMessage);
    socket.on('new_reaction', handleMessageMutated);
    socket.on('thread_reply', handleIncomingMessage);
    socket.on('message_updated', handleMessageMutated);
    socket.on('message_deleted', handleMessageMutated);
    socket.on('new_notification', handleNotification);
    return () => {
      unsubscribeRoom();
      socket.off('new_message', handleIncomingMessage);
      socket.off('new_reaction', handleMessageMutated);
      socket.off('thread_reply', handleIncomingMessage);
      socket.off('message_updated', handleMessageMutated);
      socket.off('message_deleted', handleMessageMutated);
      socket.off('new_notification', handleNotification);
    };
  }, [channelId, kind, queryClient, queryKey, clearConversationNotifications, markChatRead, active]);

  useEffect(() => () => {
    arrivalTimersRef.current.forEach(clearTimeout);
    arrivalTimersRef.current.clear();
  }, []);

  // Clear accumulated read state when this conversation becomes the active,
  // visible browser view. Listening for both focus and visibility covers
  // switching back from another window, another browser tab, and an installed
  // PWA. `active` covers switching back from another in-app keep-alive tab.
  useEffect(() => {
    if (!channelId) return;

    let frame: number | null = null;
    const syncVisibleConversation = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (!isConversationActivelyViewed(active)) return;

        // Advance the chat read mark on every genuine view — even when there
        // are no inbox notifications to clear.
        markChatRead();
        const cached = queryClient.getQueryData<Notification[]>(['notifications', 'list']);
        if (
          cached &&
          !cached.some((n) => !n.is_read && notifMatchesConversation(n, channelId, kind))
        ) {
          return;
        }
        clearConversationNotifications();
      });
    };

    syncVisibleConversation();
    window.addEventListener('focus', syncVisibleConversation);
    document.addEventListener('visibilitychange', syncVisibleConversation);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener('focus', syncVisibleConversation);
      document.removeEventListener('visibilitychange', syncVisibleConversation);
    };
  }, [channelId, kind, queryClient, clearConversationNotifications, markChatRead, active]);

  // Each page is oldest-first, but pages arrive newest-batch-first (page 0 is the
  // initial load, page 1 is the older batch behind it, …). Reverse the page order
  // so the flattened timeline reads oldest → newest top to bottom.
  const messages: Message[] = useMemo(() => {
    const pages = (messagesRes?.pages || []) as { data?: Message[] }[];
    const flat = [...pages].reverse().flatMap((p) => p.data || []);
    // Defensive de-dup: page boundaries can overlap if two messages share a
    // created_at, so never let the same id render twice.
    const seen = new Set<string>();
    return flat.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
  }, [messagesRes]);

  // Hide thread replies from the main timeline — they live in the thread panel.
  const topLevelMessages = useMemo(
    () => messages.filter((m) => !m.parent_message_id),
    [messages],
  );

  // Build a client-side thread index from the loaded messages, so the
  // "N replies · Last reply …" footer works even if the server's denormalized
  // reply_count isn't populated yet.
  const threadIndex = useMemo(() => {
    type Entry = { count: number; participants: Array<{ id: string; display_name?: string | null; avatar_url?: string | null }>; lastReplyAt: string };
    const map = new Map<string, Entry>();
    for (const m of messages as Array<Message & { sender?: { id: string; display_name?: string | null; avatar_url?: string | null } }>) {
      const pid = m.parent_message_id;
      if (!pid) continue;
      let entry = map.get(pid);
      if (!entry) {
        entry = { count: 0, participants: [], lastReplyAt: m.created_at };
        map.set(pid, entry);
      }
      entry.count += 1;
      if (m.created_at > entry.lastReplyAt) entry.lastReplyAt = m.created_at;
      if (m.sender && entry.participants.length < 5 && !entry.participants.find((p) => p.id === m.sender!.id)) {
        entry.participants.push(m.sender);
      }
    }
    return map;
  }, [messages]);

  // One section per day, so each day's date pill can stick while it scrolls by.
  const days = useMemo(() => {
    const groups: DayGroup[] = [];
    for (const message of topLevelMessages) {
      const ts = startOfDay(message.created_at).getTime();
      const last = groups[groups.length - 1];
      if (last?.ts === ts) last.messages.push(message);
      else groups.push({ ts, messages: [message] });
    }
    return groups;
  }, [topLevelMessages]);
  const loadedDays = useMemo(() => new Set(days.map((d) => d.ts)), [days]);

  // Keep the view pinned to the newest message: jump on conversation switch
  // and first load, stick to the bottom on new messages unless the user has
  // scrolled up to read history.
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastChannelRef = useRef<string | null>(null);
  // scrollHeight captured just before an older-messages fetch, so we can keep the
  // current messages visually fixed once the prepended batch grows the content.
  const restoreScrollRef = useRef<number | null>(null);
  // Jump-to-message (from search): the id we're seeking, and the id currently
  // flashing. `jumpProcessedNonce` dedupes a request across re-renders;
  // `jumpFetchCount` bounds the page-loads so a very old target can't spin forever.
  const [pendingJumpId, setPendingJumpId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const jumpProcessedNonce = useRef<number>(-1);
  const jumpFetchCount = useRef(0);
  // Whether the newest message should stay in view as things change size.
  const pinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  // Jump-to-date: the start-of-day we're heading for, and the pill that flashes
  // once we land.
  const [pendingDay, setPendingDay] = useState<number | null>(null);
  const [flashDay, setFlashDay] = useState<number | null>(null);
  const dayFetchCount = useRef(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || topLevelMessages.length === 0) return;
    // A pending scroll restore means older messages were just prepended — never
    // yank the view to the bottom in that case.
    if (restoreScrollRef.current != null) return;
    const isNewConversation = lastChannelRef.current !== channelId;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (isNewConversation || nearBottom) {
      pinnedRef.current = true;
      el.scrollTop = el.scrollHeight;
      lastChannelRef.current = channelId;
    }
  }, [channelId, topLevelMessages]);

  // The column changes size when a thread slides open or the composer grows, and
  // the history does when images and cards finish loading. If the newest message
  // was in view, keep it in view through the reflow.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current && el.clientHeight > 0) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  // Size flags for chat.css. Set from JS rather than container queries because a
  // query container would trap the full-screen dialogs messages can open.
  const rootRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const main = mainRef.current;
    if (!root || !main || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (!root.offsetWidth) return; // hidden background tab
      root.toggleAttribute('data-stack', root.offsetWidth < 660);
      main.toggleAttribute('data-narrow', main.offsetWidth <= 680);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);

  // After an older batch is prepended, restore the prior scroll offset (before
  // paint) so the messages the user was reading stay put instead of jumping.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && restoreScrollRef.current != null) {
      el.scrollTop = el.scrollHeight - restoreScrollRef.current;
      restoreScrollRef.current = null;
    }
  }, [messages]);

  // A page can render shorter than the viewport (e.g. a DM whose newest 50
  // rows are mostly hidden thread replies), leaving the message container with
  // no overflow. Then it can't scroll, onScroll never fires, and scroll-up
  // pagination is unreachable — the user sees a handful of messages with no
  // way to load more. Keep pulling older pages until the container actually
  // overflows (so scrolling — and scroll-up loading — can engage) or history
  // runs out. Runs per loaded page via the `messages` dep.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !hasNextPage || isFetchingNextPage) return;
    if (el.scrollHeight - el.clientHeight <= 40) {
      fetchNextPage();
    }
  }, [messages, hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Pull older messages when the user scrolls near the top of the history.
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Only the reader moving up lets go of the bottom. Content growing also puts
    // distance below the viewport, and its scroll event can land after the growth.
    const movedUp = el.scrollTop < lastScrollTopRef.current - 1;
    lastScrollTopRef.current = el.scrollTop;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) pinnedRef.current = true;
    else if (movedUp) pinnedRef.current = false;
    if (!hasNextPage || isFetchingNextPage) return;
    if (el.scrollTop < 120) {
      restoreScrollRef.current = el.scrollHeight;
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // ---- Jump to a message picked from search --------------------------------
  // Switching conversations abandons any in-flight jump: a stale pendingJumpId
  // would otherwise page the NEW conversation for a message that lives in the
  // old one, and a stale highlight would linger. Declared BEFORE the seeding
  // effect below so, on a switch that also carries a fresh jump target, this
  // clears first and the seeding effect re-sets pendingJumpId afterwards.
  useEffect(() => {
    setPendingJumpId(null);
    setHighlightId(null);
    setPendingDay(null);
    setFlashDay(null);
    pinnedRef.current = true;
    pageSizeRef.current = 0;
  }, [channelId, kind]);

  // A jump request in the store that targets THIS conversation seeds the search:
  // thread replies open the thread panel; top-level messages seed pendingJumpId.
  // For thread targets the request is left in the store — the mounted
  // ThreadPanel consumes it to flash the exact reply (see ThreadPanel).
  useEffect(() => {
    const t = messageJumpTarget;
    if (!t || t.conversationId !== channelId || t.kind !== kind) return;
    if (jumpProcessedNonce.current === t.nonce) return;
    jumpProcessedNonce.current = t.nonce;
    if (t.parentId) {
      setActiveThread(t.parentId);
      return;
    }
    jumpFetchCount.current = 0;
    setPendingJumpId(t.messageId);
  }, [messageJumpTarget, channelId, kind, setActiveThread, clearMessageJump]);

  // Locate the pending target: scroll + flash it if it's in the DOM, otherwise
  // pull older pages until it appears (bounded), then give up once history is
  // exhausted or the cap is hit.
  useEffect(() => {
    if (!pendingJumpId) return;
    const el = scrollRef.current?.querySelector(`[data-message-id="${pendingJumpId}"]`);
    if (el) {
      pinnedRef.current = false;
      (el as HTMLElement).scrollIntoView({ block: 'center' });
      setHighlightId(pendingJumpId);
      setPendingJumpId(null);
      clearMessageJump();
      return;
    }
    // First page may still be loading — wait for the next messages update rather
    // than declaring failure on an empty list.
    if (messages.length === 0) return;
    const MAX_JUMP_PAGES = 40;
    if (hasNextPage && !isFetchingNextPage && jumpFetchCount.current < MAX_JUMP_PAGES) {
      jumpFetchCount.current += 1;
      fetchNextPage();
    } else if (!hasNextPage || jumpFetchCount.current >= MAX_JUMP_PAGES) {
      setPendingJumpId(null);
      clearMessageJump();
    }
  }, [pendingJumpId, messages, hasNextPage, isFetchingNextPage, fetchNextPage, clearMessageJump]);

  // The search highlight is intentionally sticky: it stays on the jumped-to
  // message so the user can keep seeing what search landed on. It's cleared only
  // when the conversation changes (effect above) or another jump replaces it.

  // ---- Jump to a date (from a day pill) ------------------------------------
  const jumpToDay = useCallback((dayStart: number) => {
    dayFetchCount.current = 0;
    pageSizeRef.current = 100;
    setPendingDay(dayStart);
  }, []);

  // Load history until the chosen day is fully in, then land on the first
  // message on or after it. Bounded like the search jump above.
  useEffect(() => {
    if (pendingDay === null || days.length === 0) return;
    const MAX_DAY_PAGES = 40;
    const covered = days[0].ts < pendingDay || !hasNextPage;
    if (!covered && dayFetchCount.current < MAX_DAY_PAGES) {
      if (!isFetchingNextPage) {
        dayFetchCount.current += 1;
        fetchNextPage();
      }
      return;
    }
    const target = days.find((d) => d.ts >= pendingDay) ?? days[days.length - 1];
    const el = scrollRef.current;
    const section = el?.querySelector<HTMLElement>(`[data-day="${target.ts}"]`);
    if (el && section) {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const instant = calm || dayFetchCount.current > 0 || hasNextPage;
      pinnedRef.current = false;
      el.scrollTo({ top: section.offsetTop, behavior: instant ? 'auto' : 'smooth' });
      setFlashDay(target.ts);
    }
    setPendingDay(null);
  }, [pendingDay, days, hasNextPage, isFetchingNextPage, fetchNextPage]);

  useEffect(() => {
    if (flashDay === null) return;
    const timer = setTimeout(() => setFlashDay(null), 1600);
    return () => clearTimeout(timer);
  }, [flashDay]);

  // ---- Thread panel slide --------------------------------------------------
  // Keep the closing thread mounted while it slides out. Tied to the
  // conversation, so switching chats drops it at once instead of animating.
  const [slot, setSlot] = useState<{ parentId: string; channelId: string; phase: 'in' | 'idle' | 'out' } | null>(
    null,
  );
  useEffect(() => {
    setSlot((cur) => {
      const mine = cur?.channelId === channelId ? cur : null;
      if (activeThreadParentId) {
        const phase = mine && mine.phase !== 'out' ? mine.phase : 'in';
        return { parentId: activeThreadParentId, channelId, phase };
      }
      return mine ? { ...mine, phase: 'out' } : null;
    });
  }, [activeThreadParentId, channelId]);
  const slotPhase = slot?.phase;
  useEffect(() => {
    if (slotPhase !== 'in' && slotPhase !== 'out') return;
    const timer = setTimeout(
      () => setSlot((cur) => (cur && slotPhase === 'in' ? { ...cur, phase: 'idle' } : null)),
      slotPhase === 'in' ? THREAD_IN_MS : THREAD_OUT_MS,
    );
    return () => clearTimeout(timer);
  }, [slotPhase]);

  // Escape closes the thread in the main chat view — but only when nothing
  // else on screen (menu, dialog, edit box, recording) would want the key.
  // Capture phase: look before those handlers close themselves.
  const ownsEscape = !!header && active && !!activeThreadParentId;
  useEffect(() => {
    if (!ownsEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !scrollRef.current?.offsetParent) return;
      const busy = document.querySelector(
        '[data-sqc-pop], [role="dialog"], [role="menu"], [role="listbox"], .sqc-rec, .sqc-msg__edit, .fixed.inset-0',
      );
      if (!busy) setActiveThread(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [ownsEscape, setActiveThread]);

  // Drag a file anywhere over the conversation to stage it on the composer.
  const composerRef = useRef<MessageComposerHandle>(null);
  const { dragActive, panelHandlers } = usePanelFileDrop((files) => {
    composerRef.current?.addFiles(files);
  });

  return (
    <div className="squadhub-chat sqc-panel" ref={rootRef}>
      {/* Main message column */}
      <div className="sqc-main" ref={mainRef} {...panelHandlers}>
        {header}
        {dragActive && (
          <div aria-hidden className="sqc-drop-overlay">
            <div className="sqc-drop-overlay__label">Drop a file to attach</div>
          </div>
        )}
        {pendingDay !== null && isFetchingNextPage && (
          <div className="sqc-jumping" role="status">Finding messages…</div>
        )}
        {/* Scrollable messages area */}
        <div className="sqc-msg-scroll" ref={scrollRef} onScroll={handleScroll}>
          <div className="sqc-msg-list">
            {/* Shown while older history loads in on scroll-up */}
            {isFetchingNextPage && (
              <div className="sqc-msg-loadolder" aria-live="polite">
                Loading earlier messages…
              </div>
            )}
            {/* Only once the whole history is loaded, so it doesn't flash above
                messages that haven't scrolled in yet. */}
            {!!messagesRes && !hasNextPage &&
              (kind === 'dm' ? <DmIntro dmId={channelId} /> : <ChannelIntro channelId={channelId} />)}
            {days.map((group) => (
              <section key={group.ts} className="sqc-day" data-day={group.ts}>
                <DayDivider
                  day={new Date(group.ts)}
                  flash={flashDay === group.ts}
                  loadedDays={loadedDays}
                  hasMore={!!hasNextPage}
                  onJump={jumpToDay}
                />
                {group.messages.map((message, i) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    grouped={isGroupedWith(group.messages[i - 1], message)}
                    threadMeta={threadIndex.get(message.id)}
                    threadOpen={activeThreadParentId === message.id}
                    onOpenThread={() => setActiveThread(message.id)}
                    onCloseThread={() => setActiveThread(null)}
                    highlighted={highlightId === message.id}
                    animateIn={arrivingMessageIds.has(message.id)}
                  />
                ))}
              </section>
            ))}
          </div>
        </div>
        <TypingIndicator users={typingUsers} />
        {/* Composer pinned to bottom */}
        <MessageComposer
          ref={composerRef}
          channelId={channelId}
          kind={kind}
          placeholder={composerPlaceholder}
          soloGuard={soloGuard}
          onSend={() => queryClient.invalidateQueries({ queryKey })}
        />
      </div>

      {/* Thread panel */}
      {slot && slot.channelId === channelId && (
        <ThreadPanel
          parentId={slot.parentId}
          channelId={channelId}
          kind={kind}
          phase={slot.phase}
          onClose={() => setActiveThread(null)}
        />
      )}
    </div>
  );
}
