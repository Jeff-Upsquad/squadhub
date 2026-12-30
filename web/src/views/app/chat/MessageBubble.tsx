import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { CrmActivityMeta, Message, Reaction } from '@squadhub/shared';
import api from '../../../services/api';
import { useAuthStore } from '../../../stores/authStore';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import { sourceFromMessage, useConvertToTaskStore } from '../../../stores/convertToTaskStore';
import ChatIcon from './ChatIcon';
import EmojiPicker from './EmojiPicker';
import ImageLightbox from './ImageLightbox';
import LinkUnfurlCard from './LinkUnfurlCard';
import MeetingPollCard from './MeetingPollCard';
import HuddleCard from './HuddleCard';
import BotDoubtCard from './BotDoubtCard';
import VoiceNote from './VoiceNote';
import { URL_PATTERN, URL_TEST, splitTrailingPunct, toHref } from '../../../lib/urlPattern';
import { openExternalUrl } from '../../../lib/openExternal';
import SopBreachReportModal from '../../../components/sop/SopBreachReportModal';
import SopFlagDetailModal from '../../../components/sop/SopFlagDetailModal';

// ---- Markdown rendering ----
// Supports the formatting available in the composer toolbar:
//   **bold**, _italic_, ~~strike~~, `code`, [text](url),
//   ```code fence```, > blockquote, - bullet list, 1. numbered list,
//   plus @mentions and bare URLs.
const SELF_MENTIONS = new Set(['@channel', '@here', '@everyone', '@all']);

// Inline markdown + @mentions + URLs. URL matching is shared with the rest of
// the app via URL_PATTERN (which contributes no capture groups, so the outer
// group below stays the single capture that String.split relies on).
//
// Multi-word display names ("@Chindhoora pm") are matched via the message's
// resolved mentioned_users: the full "@First Last" span becomes one mention
// token instead of highlighting only "@First". Names are longest-first so
// "@Ann Lee" wins over "@Ann", with a plain @\w+ fallback for anything else.
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildInlineRe(mentionNames: string[]): RegExp {
  const names = [...new Set(mentionNames.filter(Boolean))].sort((a, b) => b.length - a.length);
  const mentionAlt = names.length > 0
    ? `@(?:${names.map(escapeRegExp).join('|')})(?![\\w])|`
    : '';
  return new RegExp(
    String.raw`(\*\*[^*\n]+\*\*|_[^_\n]+_|~~[^~\n]+~~|` +
      '`[^`\\n]+`' +
      String.raw`|\[[^\]\n]+\]\([^)\s]+\)|${mentionAlt}@\w+|${URL_PATTERN})`,
    'gi',
  );
}

// Resolved display names to highlight as mentions for a message.
function mentionNamesOf(message: Message): string[] {
  return (message.mentioned_users || []).map((u) => u.display_name).filter(Boolean);
}

function renderInline(text: string, keyPrefix: string, inlineRe: RegExp, selfName?: string) {
  const parts = text.split(inlineRe);
  return parts.map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('_') && part.endsWith('_') && part.length >= 3) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length >= 4) {
      return <del key={key}>{part.slice(2, -2)}</del>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return <code key={key} className="sqc-inline-code">{part.slice(1, -1)}</code>;
    }
    const linkM = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (linkM) {
      const label = linkM[1];
      const href = linkM[2];
      // Legacy bleed: composer once stored "[url trailing](url)" because the
      // autolink mark was inclusive. Render only the URL as a link and keep
      // the trailing prose plain so old messages self-heal.
      if (label.length > href.length && label.startsWith(href) && /^[\s>]/.test(label.slice(href.length))) {
        const trailing = label.slice(href.length);
        return (
          <Fragment key={key}>
            <a href={href} target="_blank" rel="noopener noreferrer" className="sqc-link" onClick={(e) => { e.preventDefault(); e.stopPropagation(); openExternalUrl(href); }}>
              {href}
            </a>
            <span>{trailing}</span>
          </Fragment>
        );
      }
      return (
        <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="sqc-link" onClick={(e) => { e.preventDefault(); e.stopPropagation(); openExternalUrl(href); }}>
          {label}
        </a>
      );
    }
    if (part.startsWith('@')) {
      const isSelf =
        SELF_MENTIONS.has(part.toLowerCase()) || (!!selfName && part.toLowerCase() === `@${selfName.toLowerCase()}`);
      return (
        <span key={key} className={`sqc-mention${isSelf ? ' sqc-mention--self' : ''}`}>
          {part}
        </span>
      );
    }
    if (URL_TEST.test(part)) {
      const { url, tail } = splitTrailingPunct(part);
      return (
        <Fragment key={key}>
          <a href={toHref(url)} target="_blank" rel="noopener noreferrer" className="sqc-link" onClick={(e) => { e.preventDefault(); e.stopPropagation(); openExternalUrl(toHref(url)); }}>
            {url}
          </a>
          {tail}
        </Fragment>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

function isBullet(line: string) {
  return line.startsWith('- ') || line === '-';
}
function isNumbered(line: string) {
  return /^\d+\.\s/.test(line);
}
function isQuote(line: string) {
  return line.startsWith('> ') || line === '>';
}

function renderContent(text: string, mentionNames: string[] = [], selfName?: string) {
  const inlineRe = buildInlineRe(mentionNames);
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let bk = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Code fence
    if (line.trim() === '```') {
      const start = i + 1;
      let end = start;
      while (end < lines.length && lines[end].trim() !== '```') end++;
      blocks.push(
        <pre key={`b${bk++}`} className="sqc-codeblock">
          <code>{lines.slice(start, end).join('\n')}</code>
        </pre>,
      );
      i = end < lines.length ? end + 1 : end;
      continue;
    }

    // Blockquote
    if (isQuote(line)) {
      const items: string[] = [];
      while (i < lines.length && isQuote(lines[i])) {
        items.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={`b${bk++}`} className="sqc-quote">
          {items.map((l, j) => (
            <Fragment key={j}>
              {renderInline(l, `q${bk}-${j}`, inlineRe, selfName)}
              {j < items.length - 1 && <br />}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Bullet list
    if (isBullet(line)) {
      const items: string[] = [];
      while (i < lines.length && isBullet(lines[i])) {
        items.push(lines[i].replace(/^-\s?/, ''));
        i++;
      }
      blocks.push(
        <ul key={`b${bk++}`} className="sqc-list">
          {items.map((l, j) => <li key={j}>{renderInline(l, `ul${bk}-${j}`, inlineRe, selfName)}</li>)}
        </ul>,
      );
      continue;
    }

    // Numbered list
    if (isNumbered(line)) {
      const items: string[] = [];
      while (i < lines.length && isNumbered(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s/, ''));
        i++;
      }
      blocks.push(
        <ol key={`b${bk++}`} className="sqc-list">
          {items.map((l, j) => <li key={j}>{renderInline(l, `ol${bk}-${j}`, inlineRe, selfName)}</li>)}
        </ol>,
      );
      continue;
    }

    // Paragraph: collect consecutive plain lines
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '```' &&
      !isQuote(lines[i]) &&
      !isBullet(lines[i]) &&
      !isNumbered(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`b${bk++}`} className="sqc-paragraph">
        {para.map((l, j) => (
          <Fragment key={j}>
            {renderInline(l, `p${bk}-${j}`, inlineRe, selfName)}
            {j < para.length - 1 && <br />}
          </Fragment>
        ))}
      </p>,
    );
  }
  return blocks;
}

// ---- CRM activity lines ----
// Messages mirrored from CRM carry metadata.crm_activity; they render as
// compact system-style activity rows instead of chat bubbles.
export function getActivityMeta(message: Message): CrmActivityMeta | null {
  return message.metadata?.crm_activity ?? null;
}

function activityVariant(meta: CrmActivityMeta): string {
  if (meta.kind === 'task') return `task-${meta.action || 'created'}`;
  return meta.kind;
}

const ACTIVITY_ICON: Record<string, React.ReactNode> = {
  // comment — speech bubble
  comment: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 10h8M8 14h4M21 12a9 9 0 11-3.3-6.96L21 3l-1.1 3.85A8.96 8.96 0 0121 12z" />
    </svg>
  ),
  'task-created': (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9h6m-3-3v6" />
    </svg>
  ),
  'task-completed': (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  'task-rescheduled': (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  // stage move — double chevron
  stage: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 6l6 6-6 6m8-12l6 6-6 6" />
    </svg>
  ),
  // sub-stage — corner-down-right (nested under a stage)
  substage: (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v6a4 4 0 004 4h12m0 0l-4-4m4 4l-4 4" />
    </svg>
  ),
};

export function ActivityRow({
  message,
  meta,
  highlighted,
  animateIn,
}: {
  message: Message;
  meta: CrmActivityMeta;
  /** Flash styling when a search result jumped here. */
  highlighted?: boolean;
  animateIn?: boolean;
}) {
  const time = useMemo(
    () => new Date(message.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    [message.created_at],
  );
  const variant = activityVariant(meta);
  const icon = ACTIVITY_ICON[variant] ?? ACTIVITY_ICON.comment;

  return (
    <div className={`sqc-activity sqc-activity--${variant}${highlighted ? ' is-search-hit' : ''}${animateIn ? ' is-live-arrival' : ''}`} data-message-id={message.id}>
      <div className="sqc-activity__gutter">
        <span className="sqc-activity__icon">{icon}</span>
      </div>
      <div className="sqc-activity__body">
        <span className="sqc-activity__actor">{message.sender?.display_name || 'Someone'}</span>
        <span className="sqc-activity__text">
          {renderContent(message.content || '', mentionNamesOf(message)).map((block, i) => (
            <Fragment key={i}>
              {i > 0 ? ' ' : ''}
              {block}
            </Fragment>
          ))}
        </span>
        <span className="sqc-activity__time" title={new Date(message.created_at).toLocaleString()}>
          {time}
        </span>
      </div>
    </div>
  );
}

// ---- Format helpers ----
function fmtBytes(b?: number | null) {
  if (!b || b <= 0) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}
function fmtDuration(ms?: number | null) {
  if (!ms || ms < 1000) return '';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---- Reactions row (pill chips with hover-to-see-reactors) ----
function ReactionsRow({
  message,
  onToggle,
  onOpenPicker,
}: {
  message: Message;
  onToggle: (emoji: string) => void;
  onOpenPicker: (anchor: HTMLElement) => void;
}) {
  const meId = useAuthStore((s) => s.user?.id);
  const reactions = message.reactions || [];
  if (reactions.length === 0) return null;

  const groups = new Map<string, Reaction[]>();
  for (const r of reactions) {
    if (!groups.has(r.emoji)) groups.set(r.emoji, []);
    groups.get(r.emoji)!.push(r);
  }

  const reactorLabel = (rs: Reaction[]) => {
    const names = rs.map((r) => {
      if (r.user_id === meId) return 'You';
      const u = (r as Reaction & { user?: { display_name?: string | null } }).user;
      return u?.display_name || 'Someone';
    });
    if (names.length <= 3) return names.join(', ');
    return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  };

  return (
    <div className="sqc-reactions">
      {Array.from(groups.entries()).map(([emoji, rs]) => {
        const mine = !!meId && rs.some((r) => r.user_id === meId);
        return (
          <span key={emoji} className="sqc-reaction-wrap">
            <button
              type="button"
              onClick={() => onToggle(emoji)}
              className={`sqc-reaction${mine ? ' is-mine' : ''}`}
              aria-pressed={mine}
              title={mine ? 'Click to remove your reaction' : 'Click to add your reaction'}
            >
              <span className="sqc-reaction__emoji">{emoji}</span>
              <span>{rs.length}</span>
            </button>
            <span className="sqc-reaction__tip" role="tooltip">
              <span className="sqc-reaction__tip-emoji">{emoji}</span>
              <span className="sqc-reaction__tip-names">{reactorLabel(rs)}</span>
              <span className="sqc-reaction__tip-action">{mine ? 'Click to remove' : 'Click to react'}</span>
            </span>
          </span>
        );
      })}
      <button
        type="button"
        onClick={(e) => onOpenPicker(e.currentTarget)}
        className="sqc-reaction__add"
        title="Add reaction"
        aria-label="Add reaction"
      >
        <ChatIcon name="smile" size={15} />
      </button>
    </div>
  );
}

// ---- Hover actions toolbar ----
const QUICK_REACTIONS = ['👍', '✅', '🔥'];

function HoverActions({
  myReactions,
  onReact,
  onAddReaction,
  onReplyInThread,
  onMore,
  emojiRef,
  moreRef,
}: {
  /** Emoji I've already reacted with. Omit to leave out the quick reactions. */
  myReactions?: Set<string>;
  onReact: (emoji: string) => void;
  onAddReaction: () => void;
  onReplyInThread?: () => void;
  onMore: () => void;
  emojiRef?: React.RefObject<HTMLButtonElement | null>;
  moreRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div className="sqc-msg__hover" role="toolbar" aria-label="Message actions" onClick={(e) => e.stopPropagation()}>
      {myReactions && QUICK_REACTIONS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="sqc-msg__quick"
          aria-pressed={myReactions.has(emoji)}
          title={myReactions.has(emoji) ? `Remove ${emoji}` : `React with ${emoji}`}
          onClick={() => onReact(emoji)}
        >
          {emoji}
        </button>
      ))}
      <button ref={emojiRef} type="button" onClick={onAddReaction} title="Add reaction" aria-label="Add reaction">
        <ChatIcon name="smile" />
      </button>
      {myReactions && <i className="sqc-msg__hover-rule" />}
      {onReplyInThread && (
        <button type="button" onClick={onReplyInThread} title="Reply in thread" aria-label="Reply in thread">
          <ChatIcon name="reply" />
        </button>
      )}
      <button type="button" title="Save" aria-label="Save">
        <ChatIcon name="save" />
      </button>
      <button type="button" title="Mark as complete" aria-label="Mark as complete">
        <ChatIcon name="check" stroke={2} />
      </button>
      <button ref={moreRef} type="button" onClick={onMore} title="More" aria-label="More">
        <ChatIcon name="dots" />
      </button>
    </div>
  );
}

// ---- Message action menu (⋯) ----
// Rendered through a portal with position:fixed so it can't be clipped by the
// messages scroller (overflow-y:auto) — flips above the ⋯ button and clamps
// to the viewport edges when space is tight.
function MessageActionMenu({
  canEdit,
  canDelete,
  canViewHistory,
  onEdit,
  onDelete,
  onHistory,
  onReport,
  onConvertToTask,
  onClose,
  anchor,
}: {
  canEdit: boolean;
  canDelete: boolean;
  canViewHistory: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onHistory: () => void;
  onReport: () => void;
  onConvertToTask: () => void;
  onClose: () => void;
  anchor: { top: number; bottom: number; left: number; right: number } | null;
}) {
  const menuStyle = useMemo<React.CSSProperties>(() => {
    if (!anchor || typeof window === 'undefined') return { visibility: 'hidden' };
    const estimatedH = 226; // up to 5 menu items + divider + vertical padding
    const spaceBelow = window.innerHeight - anchor.bottom;
    const spaceAbove = anchor.top;
    const openUpward = spaceBelow < estimatedH && spaceAbove > spaceBelow;
    // Right-align to the ⋯ button, but never let the menu cross either edge.
    const right = Math.max(8, Math.min(window.innerWidth - anchor.right, window.innerWidth - 220));
    return {
      position: 'fixed',
      ...(openUpward ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }),
      right,
      maxHeight: window.innerHeight - 16,
      overflowY: 'auto',
      zIndex: 100,
    };
  }, [anchor]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      {/* click-away backdrop */}
      <div style={{ position: 'fixed', inset: 0, zIndex: 99 }} onClick={onClose} />
      <div
        className="sqc-portal sqc-menu"
        style={menuStyle}
        onClick={(e) => e.stopPropagation()}
        role="menu"
      >
        <button type="button" className="sqc-menu__item" onClick={onConvertToTask} role="menuitem">
          <ChatIcon name="task" size={16} /> Convert to task
        </button>
        {canEdit && (
          <button type="button" className="sqc-menu__item" onClick={onEdit} role="menuitem">
            <ChatIcon name="edit" size={16} /> Edit
          </button>
        )}
        {canViewHistory && (
          <button type="button" className="sqc-menu__item" onClick={onHistory} role="menuitem">
            <ChatIcon name="clock" size={16} /> Edit history
          </button>
        )}
        {canDelete && (
          <button type="button" className="sqc-menu__item is-danger" onClick={onDelete} role="menuitem">
            <ChatIcon name="close" size={16} /> Delete
          </button>
        )}
        <hr />
        <button type="button" className="sqc-menu__item is-danger" onClick={onReport} role="menuitem">
          <ChatIcon name="flag" size={16} /> Report SOP breach
        </button>
      </div>
    </>,
    document.body,
  );
}

// ---- Emoji picker popover (portaled, clip-proof like MessageActionMenu) ----
export function EmojiPickerPopover({
  anchor,
  onPick,
  onClose,
}: {
  anchor: { top: number; bottom: number; left: number; right: number } | null;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const pickerStyle = useMemo<React.CSSProperties>(() => {
    if (!anchor || typeof window === 'undefined') return { visibility: 'hidden' };
    const width = 320;
    const estimatedH = 336; // search box + 280px emoji grid
    const spaceBelow = window.innerHeight - anchor.bottom;
    const spaceAbove = anchor.top;
    const openUpward = spaceBelow < estimatedH && spaceAbove > spaceBelow;
    // Keep the 320px picker fully on-screen horizontally.
    let right = window.innerWidth - anchor.right;
    const maxRight = window.innerWidth - width - 8;
    if (right > maxRight) right = maxRight;
    if (right < 8) right = 8;
    return {
      position: 'fixed',
      ...(openUpward ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }),
      right,
      zIndex: 100,
    };
  }, [anchor]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div style={pickerStyle} className="sqc-portal" data-sqc-pop>
      <EmojiPicker onPick={onPick} onClose={onClose} />
    </div>,
    document.body,
  );
}

// ---- Admin edit-history modal (view prior versions + restore) ----
type EditHistoryEntry = {
  id: number;
  previous_content: string;
  replaced_at: string;
  editor?: { id: string; display_name?: string | null } | null;
};

function EditHistoryModal({ messageId, onClose }: { messageId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState<{ content: string | null; edited_at?: string | null } | null>(null);
  const [history, setHistory] = useState<EditHistoryEntry[]>([]);
  const [restoringId, setRestoringId] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get(`/messages/${messageId}/history`)
      .then((r) => {
        if (!alive) return;
        const d = r.data?.data;
        setCurrent(d?.current ?? null);
        setHistory(d?.history ?? []);
      })
      .catch((e) => {
        if (alive) setError(e?.response?.data?.error || 'Failed to load edit history');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [messageId]);

  const restore = async (historyId: number) => {
    setRestoringId(historyId);
    setError('');
    try {
      await api.post(`/messages/${messageId}/restore`, { history_id: historyId });
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      queryClient.invalidateQueries({ queryKey: ['thread'] });
      onClose();
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to restore version';
      setError(msg);
      setRestoringId(null);
    }
  };

  const fmt = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold text-[#0F172B]">Edit history</h3>
          <button onClick={onClose} className="text-2xl leading-none text-[#666666] hover:text-[#0F172B]" title="Close">
            ×
          </button>
        </div>

        {loading && <p className="text-sm text-[#666666]">Loading…</p>}
        {error && (
          <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
        )}

        {!loading && !error && (
          <div className="flex flex-col gap-3 overflow-auto">
            <div className="rounded-md border border-[#CAD5E2] bg-white p-3">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#2962FF]">Current</div>
              <div className="whitespace-pre-wrap text-sm text-[#0F172B]">
                {current?.content || <span className="italic text-[#999999]">(empty)</span>}
              </div>
            </div>

            {history.length === 0 ? (
              <p className="text-sm text-[#666666]">
                No prior versions — this message hasn&apos;t been edited since history tracking started.
              </p>
            ) : (
              history.map((h) => (
                <div key={h.id} className="rounded-md border border-[#CAD5E2] bg-white p-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#666666]">
                      {h.editor?.display_name || 'Unknown'} · {fmt(h.replaced_at)}
                    </span>
                    <button
                      type="button"
                      onClick={() => restore(h.id)}
                      disabled={restoringId !== null}
                      className="rounded-md border border-[#CAD5E2] px-2.5 py-1 text-xs font-medium text-[#0F172B] transition hover:border-[#2962FF] hover:text-[#2962FF] disabled:opacity-50"
                    >
                      {restoringId === h.id ? 'Restoring…' : 'Restore'}
                    </button>
                  </div>
                  <div className="whitespace-pre-wrap text-sm text-[#0F172B]">{h.previous_content}</div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// Chat image: sized to fit its container (so it stays fully visible inside the
// narrow thread panel) and opens in an in-app full-screen viewer on click
// instead of a new browser tab.
function ImageAttachment({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="sqc-image"
        title="Click to view"
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
        />
      </button>
      {open && <ImageLightbox src={src} alt={alt} onClose={() => setOpen(false)} />}
    </>
  );
}

// ---- Attachment renderers (unchanged behavior, restyled with sh tokens) ----
function AttachmentBlock({ message }: { message: Message }) {
  if (!message.file_url) return null;
  const mime = message.file_mime || '';

  if (message.type === 'image' || mime.startsWith('image/')) {
    return <ImageAttachment src={message.file_url} alt={message.file_name || 'image'} />;
  }

  if (message.type === 'audio' || mime.startsWith('audio/')) {
    return <VoiceNote src={message.file_url} id={message.id} durationMs={message.duration_ms} />;
  }

  if (message.type === 'video' || mime.startsWith('video/')) {
    return (
      <video
        controls
        src={message.file_url}
        className="sqc-video"
      />
    );
  }

  // Documents and generic files render as a card: [type badge · name · size],
  // with a collapsible inline preview below for PDFs.
  return <FileCard message={message} />;
}

// Short label for the file badge ("PDF", "XLSX", "ZIP").
function fileBadge(name: string | null | undefined, isPdf: boolean) {
  if (isPdf) return 'PDF';
  const ext = (name || '').includes('.') ? name!.split('.').pop()! : '';
  return ext && ext.length <= 4 ? ext.toUpperCase() : 'FILE';
}

function FileCard({ message }: { message: Message }) {
  const [collapsed, setCollapsed] = useState(false);
  const isPdf = (message.file_mime || '') === 'application/pdf';
  const size = fmtBytes(message.file_size);

  return (
    <div className="sqc-file-card">
      <div className="sqc-file-card__head">
        <a href={message.file_url!} target="_blank" rel="noopener noreferrer" title="Open file">
          <span className="sqc-file-card__badge">{fileBadge(message.file_name, isPdf)}</span>
          <span className="sqc-file-card__meta">
            <span className="sqc-file-card__name">{message.file_name || 'attachment'}</span>
            {size && <span className="sqc-file-card__size">{size}</span>}
          </span>
        </a>
        {isPdf && (
          <button
            type="button"
            className="sqc-iconbtn sqc-file-card__fold"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? 'Show the preview' : 'Hide the preview'}
            aria-label={collapsed ? 'Show the preview' : 'Hide the preview'}
          >
            <ChatIcon name="down" size={15} stroke={2.1} />
          </button>
        )}
      </div>
      {isPdf && !collapsed && (
        <div className="sqc-file-card__preview">
          <object data={message.file_url!} type="application/pdf">
            <a href={message.file_url!} target="_blank" rel="noopener noreferrer" className="sqc-link block p-3">
              Open PDF
            </a>
          </object>
        </div>
      )}
    </div>
  );
}

// ---- Thread footer ----
type ThreadParticipant = { id: string; display_name?: string | null; avatar_url?: string | null };

function ParticipantAvatar({ p }: { p: ThreadParticipant }) {
  const initials = (p.display_name?.[0] || '?').toUpperCase();
  const bg = (() => {
    if (p.avatar_url) return undefined;
    let h = 0;
    for (let i = 0; i < p.id.length; i++) h = (h * 31 + p.id.charCodeAt(i)) % 360;
    return `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 65% 45%))`;
  })();
  return (
    <span style={{ background: bg }} title={p.display_name || ''}>
      {p.avatar_url ? <img src={p.avatar_url} alt="" /> : initials}
    </span>
  );
}

function fmtReplyTime(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `Last at ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Last yesterday at ${time}`;
  return `Last on ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`;
}

function ThreadFoot({
  replyCount,
  participants,
  lastReplyAt,
  open,
  onClick,
}: {
  replyCount: number;
  open?: boolean;
  participants?: ThreadParticipant[];
  lastReplyAt?: string | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="sqc-thread-foot"
      aria-expanded={!!open}
      title={open ? 'Close thread' : 'Open thread'}
    >
      <span className="sqc-thread-foot__avs">
        {(participants || []).slice(0, 3).map((p) => (
          <ParticipantAvatar key={p.id} p={p} />
        ))}
      </span>
      <span className="sqc-thread-foot__count">
        {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
      </span>
      {lastReplyAt && <span className="sqc-thread-foot__last">{fmtReplyTime(lastReplyAt)}</span>}
      <ChatIcon name="right" size={14} stroke={2.1} />
    </button>
  );
}

// ---- Main ----
interface ThreadMeta {
  count: number;
  participants: ThreadParticipant[];
  lastReplyAt: string;
}
interface Props {
  message: Message;
  onOpenThread?: () => void;
  /** With threadOpen, lets the reply footer close the thread it opened. */
  onCloseThread?: () => void;
  threadOpen?: boolean;
  inThread?: boolean;
  grouped?: boolean;
  threadMeta?: ThreadMeta;
  /** Flash this row (a search result was jumped to). */
  highlighted?: boolean;
  /** Animate only messages inserted by a live socket event. */
  animateIn?: boolean;
}

export default function MessageBubble(props: Props) {
  const { message, highlighted, animateIn } = props;
  // CRM-mirrored activity rows render as system lines, not chat bubbles.
  // (Branch lives in this hook-free wrapper so ChatMessageBubble's hooks
  // always run unconditionally.)
  const activity = getActivityMeta(message);
  if (activity) {
    return <ActivityRow message={message} meta={activity} highlighted={highlighted} animateIn={animateIn} />;
  }
  return <ChatMessageBubble {...props} />;
}

function ChatMessageBubble({
  message,
  onOpenThread,
  onCloseThread,
  threadOpen,
  inThread,
  grouped: rawGrouped,
  threadMeta,
  highlighted,
  animateIn,
}: Props) {
  const isGrouped = message.metadata?.kind === 'bot_doubt' ? false : rawGrouped;
  const queryClient = useQueryClient();
  const [showPicker, setShowPicker] = useState(false);
  const emojiBtnRef = useRef<HTMLButtonElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const [pickerAnchor, setPickerAnchor] = useState<{ top: number; bottom: number; left: number; right: number } | null>(
    null,
  );
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; bottom: number; left: number; right: number } | null>(
    null,
  );
  const sender = message.sender;
  const meId = useAuthStore((s) => s.user?.id);
  const time = useMemo(
    () => new Date(message.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    [message.created_at],
  );
  const timeMini = time.replace(/\s?[AP]M/i, '');

  const toggleReaction = async (emoji: string) => {
    try {
      await api.post(`/messages/${message.id}/reactions`, { emoji });
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      queryClient.invalidateQueries({ queryKey: ['thread', message.parent_message_id || message.id] });
    } catch (err) {
      console.error('Reaction toggle failed:', err);
    }
  };

  const myReactions = useMemo(
    () => new Set((message.reactions || []).filter((r) => r.user_id === meId).map((r) => r.emoji)),
    [message.reactions, meId],
  );
  const myName = useAuthStore((s) => s.user?.display_name) || undefined;
  const isAdmin = useAuthStore((s) => s.user?.is_admin) ?? false;
  const openConvertToTask = useConvertToTaskStore((s) => s.open);
  const convertContextLabel = useWorkspaceStore((s) => {
    if (message.channel_id) {
      const ch = s.channels.find((c) => c.id === message.channel_id);
      return ch ? `#${ch.name}` : undefined;
    }
    return message.dm_conversation_id ? 'a DM' : undefined;
  });
  const editedAt = (message as Message & { edited_at?: string | null }).edited_at ?? null;

  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content || '');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);

  // Capture the trigger button's viewport rect when opening a popover so the
  // menu can be rendered via portal with position:fixed (clip-proof).
  const captureRect = (el: HTMLElement | null) => {
    const r = el?.getBoundingClientRect();
    return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null;
  };

  // Mirror the server rules (routes/messages.ts): a sender can edit/delete their
  // own message within 10 minutes; edits are text-only. Admins can view the edit
  // history and restore prior versions of any message.
  const EDIT_WINDOW_MS = 10 * 60 * 1000;
  const isOwn = !!meId && message.sender_id === meId;
  const withinWindow = Date.now() - new Date(message.created_at).getTime() < EDIT_WINDOW_MS;
  const canEdit = isOwn && message.type === 'text' && withinWindow;
  const canDelete = isOwn && withinWindow;
  const canViewHistory = isAdmin;
  const [showReport, setShowReport] = useState(false);
  const [flagDetail, setFlagDetail] = useState<any>(null);

  const saveEdit = async () => {
    const content = draft.trim();
    if (!content || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await api.patch(`/messages/${message.id}`, { content });
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      queryClient.invalidateQueries({ queryKey: ['thread', message.parent_message_id || message.id] });
      setEditing(false);
    } catch (err: unknown) {
      setActionError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to edit message',
      );
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    setMenuOpen(false);
    if (busy || !window.confirm('Delete this message?')) return;
    setBusy(true);
    setActionError('');
    try {
      await api.delete(`/messages/${message.id}`);
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      queryClient.invalidateQueries({ queryKey: ['thread', message.parent_message_id || message.id] });
    } catch (err: unknown) {
      setActionError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to delete message',
      );
    } finally {
      setBusy(false);
    }
  };

  const startEdit = () => {
    setDraft(message.content || '');
    setActionError('');
    setEditing(true);
    setMenuOpen(false);
  };

  const initials = (sender?.display_name?.[0] || '?').toUpperCase();
  // Prefer client-computed thread meta (works even if DB reply_count is missing),
  // fall back to the server's denormalized count.
  const serverReplyCount = (message as Message & { reply_count?: number }).reply_count || 0;
  const replyCount = threadMeta?.count ?? serverReplyCount;
  const threadParticipants = threadMeta?.participants
    ?? (message as unknown as { thread_participants?: ThreadParticipant[] }).thread_participants
    ?? [];
  const lastReplyAt = threadMeta?.lastReplyAt
    ?? (message as unknown as { last_reply_at?: string | null }).last_reply_at
    ?? null;
  const showThreadBar = !inThread && replyCount > 0 && onOpenThread;
  // Stable avatar gradient when there's no avatar_url
  const avatarBg = useMemo(() => {
    if (sender?.avatar_url) return undefined;
    const id = sender?.id || message.sender_id || 'x';
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
    return `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 65% 45%))`;
  }, [sender, message.sender_id]);

  const isBotDoubt = message.metadata?.kind === 'bot_doubt';
  const isClosed = isBotDoubt && !!message.metadata?.is_closed;

  if (isClosed && !inThread) {
    const doubtId = message.metadata?.doubt_id as string | undefined;
    const channelId = message.channel_id;

    return (
      <div
        className={`sqc-activity sqc-activity--closed${highlighted ? ' is-search-hit' : ''}`}
        data-message-id={message.id}
        onClick={onOpenThread}
        title="Closed bot doubt — click to view thread"
      >
        <div className="sqc-activity__gutter">
          <span className="sqc-activity__icon"><ChatIcon name="check" size={12} stroke={2.6} /></span>
        </div>
        <div className="sqc-activity__body">
          <span className="sqc-activity__text">
            Closed · <strong>{sender?.display_name || 'Squad Bot'}</strong>:{' '}
            {message.content || (message.metadata?.question as string) || 'Bot doubt'}
          </span>
          {replyCount > 0 && (
            <span className="sqc-activity__time" title={fmtReplyTime(lastReplyAt)}>
              {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
            </span>
          )}
          {doubtId && channelId && (
            <button
              type="button"
              className="sqc-activity__btn"
              onClick={async (e) => {
                e.stopPropagation();
                try {
                  await api.post(`/bot-channels/${channelId}/doubts/${doubtId}/close`, { closed: false });
                  queryClient.invalidateQueries({ queryKey: ['messages'] });
                  queryClient.invalidateQueries({ queryKey: ['thread', message.id] });
                } catch (err) {
                  console.error('Failed to reopen:', err);
                }
              }}
              title="Reopen this conversation"
            >
              Reopen
            </button>
          )}
          <button
            type="button"
            className="sqc-activity__btn is-tile"
            onClick={(e) => {
              e.stopPropagation();
              onOpenThread?.();
            }}
          >
            View
          </button>
        </div>
      </div>
    );
  }

  const cls =
    'sqc-msg' +
    (isGrouped ? ' is-grouped' : '') +
    (showThreadBar ? ' has-thread' : '') +
    (highlighted ? ' is-search-hit' : '') +
    (animateIn ? ' is-live-arrival' : '');

  return (
    <div className={cls} data-message-id={message.id} data-on={menuOpen || showPicker || undefined}>
      <HoverActions
        myReactions={inThread ? undefined : myReactions}
        onReact={toggleReaction}
        emojiRef={emojiBtnRef}
        moreRef={moreBtnRef}
        onAddReaction={() => {
          setPickerAnchor(captureRect(emojiBtnRef.current));
          setShowPicker(true);
        }}
        onReplyInThread={!inThread && onOpenThread ? onOpenThread : undefined}
        onMore={() => {
          setMenuAnchor(captureRect(moreBtnRef.current));
          setMenuOpen((v) => !v);
        }}
      />
      {menuOpen && (
        <MessageActionMenu
          canEdit={canEdit}
          canDelete={canDelete}
          canViewHistory={canViewHistory}
          onEdit={startEdit}
          onDelete={doDelete}
          onHistory={() => {
            setHistoryOpen(true);
            setMenuOpen(false);
          }}
          onReport={() => {
            setMenuOpen(false);
            setShowReport(true);
          }}
          onConvertToTask={() => {
            setMenuOpen(false);
            openConvertToTask(sourceFromMessage(message, convertContextLabel));
          }}
          onClose={() => setMenuOpen(false)}
          anchor={menuAnchor}
        />
      )}
      {historyOpen && <EditHistoryModal messageId={message.id} onClose={() => setHistoryOpen(false)} />}
      {showReport && (
        <SopBreachReportModal
          targetUserId={message.sender_id}
          targetUserName={sender?.display_name || sender?.email || 'sender'}
          sourceKind="message"
          sourceId={message.id}
          channelId={message.channel_id}
          dmConversationId={message.dm_conversation_id}
          onClose={() => setShowReport(false)}
          onReported={(detail) => setFlagDetail(detail)}
        />
      )}
      {flagDetail && <SopFlagDetailModal detail={flagDetail} onClose={() => setFlagDetail(null)} />}
      {showPicker && (
        <EmojiPickerPopover
          anchor={pickerAnchor}
          onPick={(em) => {
            toggleReaction(em);
            setShowPicker(false);
          }}
          onClose={() => setShowPicker(false)}
        />
      )}

      <div className="sqc-msg__gutter">
        {isGrouped ? (
          <div className="sqc-msg__time-mini">{timeMini}</div>
        ) : (
          <div className="sqc-msg__avatar" style={{ background: avatarBg }} title={sender?.display_name || ''}>
            {sender?.avatar_url ? <img src={sender.avatar_url} alt="" /> : initials}
          </div>
        )}
      </div>

      <div className="sqc-msg__body">
        {!isGrouped && (
          <div className="sqc-msg__header">
            <span className="sqc-msg__author">{sender?.display_name || 'Unknown'}</span>
            {(message.metadata?.kind === 'bot_doubt' || sender?.display_name === 'Squad Bot') && (
              <span className="sqc-msg__author-role">Bot</span>
            )}
            <span className="sqc-msg__time">{time}</span>
          </div>
        )}

        {editing ? (
          <div className="sqc-msg__edit">
            <textarea
              className="sqc-msg__edit-input"
              value={draft}
              autoFocus
              placeholder="Edit message…"
              rows={1}
              ref={(el) => {
                if (el) {
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(220, Math.max(42, el.scrollHeight))}px`;
                }
              }}
              onChange={(e) => {
                setDraft(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(220, Math.max(42, e.target.scrollHeight))}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  saveEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditing(false);
                  setActionError('');
                }
              }}
            />
            {actionError && <div className="sqc-msg__edit-error">{actionError}</div>}
            <div className="sqc-msg__edit-hint">
              Enter to{' '}
              <button type="button" onClick={saveEdit} disabled={busy || !draft.trim()}>
                {busy ? 'saving…' : 'save'}
              </button>
              , Esc to{' '}
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setActionError('');
                }}
              >
                cancel
              </button>
            </div>
          </div>
        ) : (
          // A huddle card's text is only a fallback for previews/notifications;
          // the card itself says everything.
          message.content && !message.huddle_id && (
            <div className="sqc-msg__content">
              {renderContent(message.content, mentionNamesOf(message), myName)}
              {editedAt && (
                <span className="sqc-msg__edited" title={`Edited ${new Date(editedAt).toLocaleString()}`}>
                  {' '}(edited)
                </span>
              )}
            </div>
          )
        )}
        {actionError && !editing && <div className="sqc-msg__edit-error">{actionError}</div>}

        {message.meeting_event_id && <MeetingPollCard meetingEventId={message.meeting_event_id} />}
        {message.huddle_id && <HuddleCard huddleId={message.huddle_id} />}
        {message.metadata?.kind === 'bot_doubt' && (
          <BotDoubtCard message={message} onOpenThread={onOpenThread} inThread={inThread} />
        )}
        {message.unfurl && <LinkUnfurlCard unfurl={message.unfurl} />}
        <AttachmentBlock message={message} />

        <ReactionsRow
          message={message}
          onToggle={toggleReaction}
          onOpenPicker={(el) => {
            setPickerAnchor(captureRect(el));
            setShowPicker(true);
          }}
        />

        {showThreadBar && (
          <ThreadFoot
            replyCount={replyCount}
            participants={threadParticipants}
            lastReplyAt={lastReplyAt}
            open={threadOpen}
            onClick={threadOpen && onCloseThread ? onCloseThread : onOpenThread!}
          />
        )}
      </div>
    </div>
  );
}
