import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../../services/api';
import { getSocket, subscribeToChannelRoom } from '../../../services/socket';
import type { Message } from '@squadhub/shared';
import ChatIcon from './ChatIcon';
import MessageBubble from './MessageBubble';
import MessageComposer, { type MessageComposerHandle } from './MessageComposer';
import { usePanelFileDrop } from '../pm/usePanelFileDrop';
import { useWorkspaceStore, type ChatKind } from '../../../stores/workspaceStore';
import { useAuthStore } from '../../../stores/authStore';
import { sourceFromThread, useConvertToTaskStore } from '../../../stores/convertToTaskStore';
import TypingIndicator, { useTypingUsers } from './TypingIndicator';

interface Props {
  parentId: string;
  channelId: string;
  kind: ChatKind;
  onClose?: () => void;
  // Fill a host container instead of docking as a resizable side panel
  // (the SquadUp call rail). Drops the resize handle, fixed width and the
  // close button; the host owns the panel's frame.
  embedded?: boolean;
  // Where the docked panel is in its slide: opening, settled, or closing.
  phase?: 'in' | 'idle' | 'out';
  // Header title — defaults to "Thread".
  title?: string;
}

// Slack-style thread side panel. Shows the parent message + replies fetched
// via GET /messages/:id/thread. Reuses MessageComposer with `parentMessageId`
// so replies post into the thread automatically.
// Width is null until the user picks one; chat.css then sizes the panel for the
// window, and always leaves the conversation beside it a readable width.
const THREAD_W_MIN = 320;
const THREAD_W_MAX = 760;
function threadWidthKey(userId?: string | null) {
  return userId ? `sh-thread-width:${userId}` : 'sh-thread-width';
}

export default function ThreadPanel({ parentId, channelId, kind, onClose, embedded = false, phase = 'idle', title = 'Thread' }: Props) {
  const queryClient = useQueryClient();
  const queryKey = ['thread', parentId];

  // Context label under the "Thread" title — "# design" or the DM name.
  const channel = useWorkspaceStore((s) => s.channels.find((c) => c.id === channelId));
  const dm = useWorkspaceStore((s) => s.dmConversations.find((d) => d.id === channelId));
  const meId = useAuthStore((s) => s.user?.id);
  const typingUsers = useTypingUsers(channelId, kind, parentId);
  // Resizable width — shared across all chats/channels for this user.
  // Persisted per user in localStorage; clamped to a usable range.
  const [threadWidth, setThreadWidth] = useState<number | null>(null);
  const [resizingThread, setResizingThread] = useState(false);
  const threadResize = useRef<{ startX: number; startW: number } | null>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  // Load the persisted width after mount — lazy-init from localStorage would
  // diverge from the server render and trip hydration.
  useEffect(() => {
    try {
      const stored =
        Number(window.localStorage.getItem(threadWidthKey(meId))) ||
        Number(window.localStorage.getItem('sh-thread-width'));
      if (Number.isFinite(stored) && stored >= THREAD_W_MIN && stored <= THREAD_W_MAX) {
        setThreadWidth(stored);
      }
    } catch {
      /* non-critical — fall back to the default width */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meId]);
  const clampWidth = (w: number) => Math.round(Math.min(THREAD_W_MAX, Math.max(THREAD_W_MIN, w)));
  // What's on screen, which CSS may hold below the chosen width.
  const currentWidth = () => slotRef.current?.offsetWidth || THREAD_W_MIN;
  const persistWidth = (w: number | null) => {
    try {
      // The un-suffixed key covers accounts without an id yet.
      for (const key of [threadWidthKey(meId), 'sh-thread-width']) {
        if (w === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, String(w));
      }
    } catch {
      /* non-critical — width still applies for this session */
    }
  };
  const beginThreadResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    threadResize.current = { startX: e.clientX, startW: currentWidth() };
    setResizingThread(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.classList.add('sb-resizing');
  };
  const moveThreadResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const st = threadResize.current;
    if (!st) return;
    // Dragging the left edge leftwards widens the panel, rightwards narrows it.
    if (e.clientX !== st.startX) setThreadWidth(clampWidth(st.startW - (e.clientX - st.startX)));
  };
  const endThreadResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const st = threadResize.current;
    if (!st) return;
    threadResize.current = null;
    setResizingThread(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
    document.body.classList.remove('sb-resizing');
    // A plain click (or the first half of a double-click) isn't a resize.
    if (e.clientX !== st.startX) persistWidth(clampWidth(currentWidth()));
  };
  const nudgeThreadWidth = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = clampWidth(currentWidth() + (e.key === 'ArrowLeft' ? 24 : -24));
    setThreadWidth(next);
    persistWidth(next);
  };
  const resetThreadWidth = () => {
    setThreadWidth(null);
    persistWidth(null);
  };
  const [arrivingReplyIds, setArrivingReplyIds] = useState<Set<string>>(() => new Set());
  const arrivalTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const dmOthers = (dm?.participants || []).filter((p) => p.id !== meId);
  const contextLabel =
    kind === 'dm'
      ? dmOthers.map((p) => p.display_name).join(', ') || 'Conversation'
      : channel
        ? `#${channel.name}`
        : '';

  const { data: threadRes } = useQuery({
    queryKey,
    queryFn: () => api.get(`/messages/${parentId}/thread`).then((r) => r.data),
    enabled: !!parentId,
  });

  // Hold the conversation room ourselves: alongside ChatPanel this is a no-op
  // (ref-counted), but embedded in the SquadUp rail there is no host panel.
  useEffect(() => subscribeToChannelRoom(channelId), [channelId]);

  // Refresh on any new_message in this room (covers thread_reply events too).
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    // A reply for this thread carries the whole row — append it immediately so it
    // shows without a refetch round-trip, then reconcile in the background. Edits,
    // deletes and reactions send partial payloads, so those just refetch.
    const handleReply = (message?: Message) => {
      if (message?.id && message.parent_message_id === parentId) {
        const oldTimer = arrivalTimersRef.current.get(message.id);
        if (oldTimer) clearTimeout(oldTimer);
        setArrivingReplyIds((current) => new Set(current).add(message.id));
        arrivalTimersRef.current.set(message.id, setTimeout(() => {
          arrivalTimersRef.current.delete(message.id);
          setArrivingReplyIds((current) => {
            if (!current.has(message.id)) return current;
            const next = new Set(current);
            next.delete(message.id);
            return next;
          });
        }, 650));
        queryClient.setQueryData<{ data?: { root: Message | null; replies: Message[] } }>(queryKey, (old) => {
          if (!old?.data) return old;
          if (old.data.replies?.some((m) => m.id === message.id)) return old;
          return { ...old, data: { ...old.data, replies: [...(old.data.replies || []), message] } };
        });
      }
      queryClient.invalidateQueries({ queryKey });
    };
    const handleMutated = () => queryClient.invalidateQueries({ queryKey });
    socket.on('new_message', handleReply);
    socket.on('thread_reply', handleReply);
    socket.on('new_reaction', handleMutated);
    socket.on('message_updated', handleMutated);
    socket.on('message_deleted', handleMutated);
    return () => {
      socket.off('new_message', handleReply);
      socket.off('thread_reply', handleReply);
      socket.off('new_reaction', handleMutated);
      socket.off('message_updated', handleMutated);
      socket.off('message_deleted', handleMutated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentId]);

  useEffect(() => () => {
    arrivalTimersRef.current.forEach(clearTimeout);
    arrivalTimersRef.current.clear();
  }, []);

  const root: Message | null = threadRes?.data?.root || null;
  const replies: Message[] = threadRes?.data?.replies || [];
  const openConvertToTask = useConvertToTaskStore((s) => s.open);

  const isBotDoubt = root?.metadata?.kind === 'bot_doubt';
  const isClosed = isBotDoubt && !!root?.metadata?.is_closed;
  const doubtId = root?.metadata?.doubt_id as string | undefined;
  const doubtStatus = (root?.metadata?.status as string) || 'open';

  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [finalizeText, setFinalizeText] = useState('');
  const [finalizing, setFinalizing] = useState(false);

  const toggleCloseDoubt = async () => {
    if (!doubtId) return;
    try {
      await api.post(`/bot-channels/${channelId}/doubts/${doubtId}/close`, { closed: !isClosed });
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      queryClient.invalidateQueries({ queryKey });
    } catch (err) {
      console.error('Failed to toggle close:', err);
    }
  };

  const finalizeGuidance = async () => {
    if (!doubtId || !finalizeText.trim() || finalizing) return;
    setFinalizing(true);
    try {
      await api.post(`/bot-channels/${channelId}/doubts/${doubtId}/resolve`, {
        mode: 'instruct',
        instruction: finalizeText.trim(),
      });
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      queryClient.invalidateQueries({ queryKey });
      setFinalizeOpen(false);
      setFinalizeText('');
    } catch (err) {
      console.error('Failed to finalize guidance:', err);
    } finally {
      setFinalizing(false);
    }
  };

  // Drag a file anywhere over the thread panel to stage it on the reply composer
  // (mirrors the main ChatPanel behaviour).
  const composerRef = useRef<MessageComposerHandle>(null);
  const { dragActive, panelHandlers } = usePanelFileDrop((files) => {
    composerRef.current?.addFiles(files);
  });

  // Keep the thread pinned to the newest reply: jump to the bottom when the
  // thread opens and stick there as replies arrive, unless the reader has
  // scrolled up to read history. Mirrors the main ChatPanel behaviour.
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastParentRef = useRef<string | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !root) return;
    const isNewThread = lastParentRef.current !== parentId;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (isNewThread || nearBottom) {
      el.scrollTop = el.scrollHeight;
      lastParentRef.current = parentId;
    }
  }, [parentId, root, replies.length]);

  // Jump-to-message (from search or the inbox's "Open in chat"): ChatPanel
  // opens this panel for thread targets and leaves the request in the store —
  // consume it here to scroll to the exact message and flash the highlight.
  const messageJumpTarget = useWorkspaceStore((s) => s.messageJumpTarget);
  const clearMessageJump = useWorkspaceStore((s) => s.clearMessageJump);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  useEffect(() => {
    const t = messageJumpTarget;
    if (!t || t.parentId !== parentId) return;
    if (t.conversationId !== channelId || t.kind !== kind) return;
    setHighlightId(t.messageId);
    clearMessageJump();
    // Run after the pin-to-bottom effect above so the target scroll wins.
    const raf = requestAnimationFrame(() => {
      scrollRef.current
        ?.querySelector(`[data-message-id="${t.messageId}"]`)
        ?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(raf);
  }, [messageJumpTarget, parentId, channelId, kind, clearMessageJump]);

  // A fresh thread starts un-highlighted.
  useEffect(() => {
    setHighlightId(null);
  }, [parentId]);

  const panel = (
    <div
      className={`sqc-thread-panel${embedded ? ' sqc-thread-panel--embedded' : ''}`}
      {...panelHandlers}
    >
      {dragActive && (
        <div aria-hidden className="sqc-drop-overlay">
          <div className="sqc-drop-overlay__label">Drop a file to attach</div>
        </div>
      )}
      {/* Header */}
      <div className="sqc-thread-panel__head">
        <div className="sqc-thread-panel__title">
          <h3>{title}</h3>
          {contextLabel && <span>{contextLabel}</span>}
        </div>
        {isBotDoubt && doubtId && (
          <button
            type="button"
            onClick={toggleCloseDoubt}
            className="sqc-pill"
            title={isClosed ? 'Reopen this conversation' : 'Mark conversation as closed'}
          >
            {isClosed ? 'Closed · Reopen' : 'Mark as closed'}
          </button>
        )}
        {root && (
          <button
            type="button"
            onClick={() => openConvertToTask(sourceFromThread(root, replies, contextLabel || undefined))}
            className="sqc-pill"
            title="Create a task from this thread (message + all replies)"
          >
            <ChatIcon name="task" size={16} />
            {/* The bot buttons need the room; the icon still says it. */}
            {!isBotDoubt && 'Convert to task'}
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} className="sqc-iconbtn" title="Close thread" aria-label="Close thread">
            <ChatIcon name="close" stroke={2} />
          </button>
        )}
      </div>

      {/* Scroll area: parent message + divider + replies */}
      <div ref={scrollRef} className="sqc-thread-body">
        {root && (
          <div className={`sqc-thread-root${replies.length > 0 ? ' has-replies' : ''}`}>
            <MessageBubble message={root} inThread highlighted={highlightId === root.id} />
            {replies.length > 0 && (
              <div className="sqc-thread-divider">
                {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
              </div>
            )}
          </div>
        )}
        {replies.map((r) => (
          <MessageBubble
            key={r.id}
            message={r}
            inThread
            highlighted={highlightId === r.id}
            animateIn={arrivingReplyIds.has(r.id)}
          />
        ))}
      </div>

      {/* Guidance banner for open bot doubt */}
      {isBotDoubt && isClosed && (
        <div className="sqc-banner">
          <span className="sqc-banner__wrap">
            This conversation is closed. Reopen to resume chatting with Squad Bot.
          </span>
          <button
            type="button"
            onClick={toggleCloseDoubt}
            className="sqc-tilebtn"
          >
            Reopen
          </button>
        </div>
      )}
      {isBotDoubt && doubtStatus === 'open' && !isClosed && (
        <div className="sqc-banner">
          <span className="sqc-banner__wrap">
            Chatting with Squad Bot. When ready, finalize guidance to queue the reply.
          </span>
          <button
            type="button"
            onClick={() => {
              // Prefill from the last teammate message, not the bot's reply.
              const lastHuman = [...replies].reverse().find((m) => m.sender_id !== root?.sender_id && (m.content || '').trim() && !m.content?.startsWith('🔒') && !m.content?.startsWith('🔓'));
              setFinalizeText(lastHuman?.content || '');
              setFinalizeOpen(true);
            }}
            className="sqc-solidbtn"
          >
            Finalize guidance
          </button>
        </div>
      )}

      <TypingIndicator users={typingUsers} />
      {/* Composer (posts with parent_message_id) */}
      <MessageComposer
        ref={composerRef}
        channelId={channelId}
        kind={kind}
        parentMessageId={parentId}
        placeholder={isClosed ? 'This conversation is closed — reopen to resume…' : root?.metadata?.kind === 'bot_doubt' ? 'Chat with Squad Bot… (ask to search, check details, or guide)' : 'Reply…'}
        onSend={() => queryClient.invalidateQueries({ queryKey })}
      />

      {/* Finalize guidance modal */}
      {finalizeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-divider bg-surface p-4 shadow-xl">
            <h4 className="text-base font-bold text-foreground">Finalize guidance</h4>
            <p className="mt-1 text-xs text-foreground-muted">
              Save this guidance for Squad Bot and queue the reply to send to the candidate.
            </p>
            <textarea
              className="mt-3 w-full rounded-lg border border-divider bg-surface-alt/50 p-2.5 text-xs text-foreground placeholder:text-foreground-dim focus:outline-none focus:ring-1 focus:ring-foreground"
              rows={3}
              placeholder="e.g. Ask him to share a screenshot of the error..."
              value={finalizeText}
              onChange={(e) => setFinalizeText(e.target.value)}
              autoFocus
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFinalizeOpen(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-foreground-muted hover:bg-surface-alt transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={finalizing || !finalizeText.trim()}
                onClick={finalizeGuidance}
                className="rounded-lg bg-foreground px-3 py-1.5 text-xs font-semibold text-surface hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {finalizing ? 'Saving…' : 'Save & queue reply'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) return panel;
  return (
    <div ref={slotRef} className="sqc-thread-slot" data-phase={phase} style={threadWidth ? { width: threadWidth } : undefined}>
      <div
        className="sqc-thread-resize"
        data-resizing={resizingThread}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Resize thread panel"
        aria-valuemin={THREAD_W_MIN}
        aria-valuemax={THREAD_W_MAX}
        aria-valuenow={threadWidth ?? undefined}
        title="Drag to resize — double-click to reset"
        onPointerDown={beginThreadResize}
        onPointerMove={moveThreadResize}
        onPointerUp={endThreadResize}
        onPointerCancel={endThreadResize}
        onDoubleClick={resetThreadWidth}
        onKeyDown={nudgeThreadWidth}
      >
        <i />
      </div>
      {panel}
    </div>
  );
}
