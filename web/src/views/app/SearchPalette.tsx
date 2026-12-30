import { useEffect, useMemo, useRef, useState } from 'react';
import { usePMStore } from '../../stores/pmStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { isCompletedSearchTask, useWorkspaceSearch, type SearchSection, type SearchTask } from '../../hooks/useWorkspaceSearch';
import { useTabsStore } from '../../stores/tabsStore';
import { buildChatSnapshot, buildFolderSnapshot, buildHomeSnapshot, buildListSnapshot, buildSpaceSnapshot } from '../../lib/tabSnapshots';
import type { HomeView } from '../../layouts/MainLayout';

type ResultKind = 'space' | 'folder' | 'list' | 'task' | 'channel' | 'member' | 'chat_message' | 'description';

interface ResultBase {
  key: string;
  kind: ResultKind;
  label: string;
  hint?: string;
}

interface SpaceResult extends ResultBase {
  kind: 'space';
  spaceId: string;
}
interface FolderResult extends ResultBase {
  kind: 'folder';
  spaceId: string;
  folderId: string;
}
interface ListResult extends ResultBase {
  kind: 'list';
  spaceId: string;
  listId: string;
}
interface TaskResult extends ResultBase {
  kind: 'task' | 'description';
  preview?: string;
  task: SearchTask;
  done: boolean;
}
interface ChannelResult extends ResultBase {
  kind: 'channel';
  channelId: string;
}
interface MemberResult extends ResultBase {
  kind: 'member';
  memberId: string;
}
interface ChatMessageResult extends ResultBase {
  kind: 'chat_message';
  conversationId: string;
  chatKind: 'channel' | 'dm';
  messageId: string;
  parentId: string | null;
}

type Result =
  | SpaceResult
  | FolderResult
  | ListResult
  | TaskResult
  | ChannelResult
  | MemberResult
  | ChatMessageResult;

interface SearchPaletteProps {
  workspaceId: string;
  onClose?: () => void;
  onOpenTab?: (query: string) => void;
  initialQuery?: string;
  active?: boolean;
  setHomeView?: (v: HomeView) => void;
}

function CategoryIcon({ kind }: { kind: ResultKind }) {
  const cls = 'h-[14px] w-[14px] shrink-0';
  switch (kind) {
    case 'space':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
        </svg>
      );
    case 'folder':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
        </svg>
      );
    case 'list':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
        </svg>
      );
    case 'task':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9" />
          <path d="m8.5 12.5 2.5 2.5 4.5-5" />
        </svg>
      );
    case 'description':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M6 3h9l3 3v15H6zM9 10h6M9 14h6M9 18h4" />
        </svg>
      );
    case 'channel':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" />
        </svg>
      );
    case 'member':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0116 0" />
        </svg>
      );
    case 'chat_message':
      return (
        <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" />
        </svg>
      );
  }
}

// A section is a result kind, with completed tasks split out into their own
// "Completed" group rather than being mixed in with open tasks.
type SectionKey = ResultKind | 'task-completed';

const SECTION_LABEL: Record<SectionKey, string> = {
  space: 'Areas',
  folder: 'Spaces & folders',
  list: 'Lists',
  task: 'Tasks',
  description: 'Description',
  'task-completed': 'Completed',
  channel: 'Channels',
  member: 'People',
  chat_message: 'Messages',
};

function sectionKeyFor(r: Result): SectionKey {
  return r.kind === 'task' && r.done ? 'task-completed' : r.kind;
}

// Remember the last query for the lifetime of the session so reopening the
// palette (e.g. after jumping to a task) restores the previous search instead
// of starting blank.
let lastQuery = '';

const SEARCH_SECTION: Record<SectionKey, SearchSection> = {
  space: 'spaces', folder: 'folders', list: 'lists', task: 'open',
  'task-completed': 'completed', description: 'descriptions', channel: 'channels',
  chat_message: 'messages', member: 'members',
};

export default function SearchPalette({ workspaceId, onClose, onOpenTab, initialQuery, active = true, setHomeView }: SearchPaletteProps) {
  const inTab = !onClose;
  const [query, setQueryState] = useState(initialQuery ?? lastQuery);
  const setQuery = (v: string) => {
    lastQuery = v;
    setQueryState(v);
  };
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const setActiveSpace = usePMStore((s) => s.setActiveSpace);
  const setActiveSpacePage = usePMStore((s) => s.setActiveSpacePage);
  const setActiveFolder = usePMStore((s) => s.setActiveFolder);
  const setActiveList = usePMStore((s) => s.setActiveList);
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setActiveChannel = useWorkspaceStore((s) => s.setActiveChannel);
  const requestMessageJump = useWorkspaceStore((s) => s.requestMessageJump);

  const { spaces, folders, lists, tasks, descriptions, more, channels, members, messages, isLoading, isError, retry, showMore, pending, failures } = useWorkspaceSearch(
    workspaceId,
    query,
    { includeSubtasks: true },
  );

  useEffect(() => {
    if (active) inputRef.current?.focus();
  }, [active]);

  // Build a flat ordered list of results (for arrow-key navigation)
  const flatResults: Result[] = useMemo(() => {
    const out: Result[] = [];
    for (const s of spaces) {
      out.push({ key: `space:${s.id}`, kind: 'space', label: s.name, spaceId: s.id });
    }
    for (const f of folders) {
      out.push({
        key: `folder:${f.id}`,
        kind: 'folder',
        label: f.name,
        hint: f.space_name ?? undefined,
        spaceId: f.space_id,
        folderId: f.id,
      });
    }
    for (const l of lists) {
      const hint = [l.space_name, l.folder_name].filter(Boolean).join(' › ') || undefined;
      out.push({
        key: `list:${l.id}`,
        kind: 'list',
        label: l.name,
        hint,
        spaceId: l.space_id,
        listId: l.id,
      });
    }
    // Open tasks first, then completed ones — so completed tasks render as a
    // distinct "Completed" group below the open results.
    const openTasks: TaskResult[] = [];
    const doneTasks: TaskResult[] = [];
    for (const t of tasks) {
      const hint = [t.space_name, t.folder_name, t.list_name].filter(Boolean).join(' › ') || undefined;
      const done = isCompletedSearchTask(t);
      const tr: TaskResult = { key: `task:${t.id}`, kind: 'task', label: t.title, hint, task: t, done };
      (done ? doneTasks : openTasks).push(tr);
    }
    out.push(...openTasks, ...doneTasks);
    for (const t of descriptions) {
      const text = (t.description || '').replace(/\s+/g, ' ').trim();
      const matchIndex = text.toLowerCase().indexOf(query.trim().toLowerCase());
      const start = Math.max(0, matchIndex - 25);
      const excerpt = text.slice(start, start + 160);
      out.push({
        key: `description:${t.id}`,
        kind: 'description',
        label: t.title,
        hint: [t.space_name, t.folder_name, t.list_name].filter(Boolean).join(' › ') || undefined,
        preview: `${start > 0 ? '…' : ''}${excerpt}${start + 160 < text.length ? '…' : ''}`,
        task: t,
        done: isCompletedSearchTask(t),
      });
    }
    for (const c of channels) {
      out.push({ key: `channel:${c.id}`, kind: 'channel', label: `#${c.name}`, channelId: c.id });
    }
    for (const msg of messages) {
      const convId = msg.channel_id || msg.dm_conversation_id;
      if (!convId) continue;
      const who = msg.sender?.display_name ? `${msg.sender.display_name}: ` : '';
      const body = (msg.content || '').replace(/\s+/g, ' ').trim();
      out.push({
        key: `chat_message:${msg.id}`,
        kind: 'chat_message',
        label: `${who}${body}`,
        hint: msg.kind === 'channel' ? `#${msg.conversation_label}` : msg.conversation_label,
        conversationId: convId,
        chatKind: msg.kind,
        messageId: msg.id,
        parentId: msg.parent_message_id,
      });
    }
    for (const m of members) {
      out.push({
        key: `member:${m.id}`,
        kind: 'member',
        label: m.display_name,
        hint: m.email,
        memberId: m.id,
      });
    }
    return out;
  }, [spaces, folders, lists, tasks, descriptions, channels, members, messages, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Scroll active result into view
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-result-index="${activeIndex}"]`);
    if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const handleSelect = (r: Result) => {
    if (inTab) {
      const { openInNewTab } = useTabsStore.getState();
      switch (r.kind) {
        case 'space': openInNewTab(buildSpaceSnapshot(r.spaceId)); break;
        case 'folder': openInNewTab(buildFolderSnapshot(r.spaceId, r.folderId)); break;
        case 'list': openInNewTab(buildListSnapshot(r.spaceId, r.listId)); break;
        case 'description':
        case 'task':
          openInNewTab({ ...buildHomeSnapshot('tasks'), listId: r.task.list_id, spaceId: r.task.space_id });
          setActiveTask(r.task.id);
          break;
        case 'channel': openInNewTab(buildChatSnapshot(r.channelId, 'channel')); break;
        case 'chat_message':
          openInNewTab(buildChatSnapshot(r.conversationId, r.chatKind));
          requestMessageJump({ conversationId: r.conversationId, kind: r.chatKind, messageId: r.messageId, parentId: r.parentId });
          break;
        case 'member': break;
      }
      return;
    }
    switch (r.kind) {
      case 'space':
        setActiveSpace(r.spaceId);
        setActiveSpacePage(r.spaceId);
        setHomeView?.('hub');
        break;
      case 'folder':
        setActiveSpace(r.spaceId);
        setActiveFolder(r.folderId);
        setHomeView?.('tasks');
        break;
      case 'list':
        setActiveSpace(r.spaceId);
        setActiveList(r.listId);
        setHomeView?.('tasks');
        break;
      case 'description':
      case 'task': {
        const t = r.task;
        if (t.space_id) setActiveSpace(t.space_id);
        setActiveList(t.list_id);
        setActiveTask(t.id);
        setHomeView?.('tasks');
        break;
      }
      case 'channel':
        setActiveChannel(r.channelId);
        setHomeView?.('chat');
        break;
      case 'member':
        // DMs aren't wired in this app yet; close palette as a no-op for now.
        break;
      case 'chat_message':
        // Open the conversation, then ask its ChatPanel to scroll to the message.
        setActiveChannel(r.conversationId, r.chatKind);
        setHomeView?.('chat');
        requestMessageJump({
          conversationId: r.conversationId,
          kind: r.chatKind,
          messageId: r.messageId,
          parentId: r.parentId,
        });
        break;
    }
    onClose?.();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && onClose) {
      e.preventDefault();
      onClose?.();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(flatResults.length - 1, 0)));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (onOpenTab && query.trim() && (e.metaKey || e.ctrlKey)) {
        onOpenTab(query.trim());
        return;
      }
      const r = flatResults[activeIndex];
      if (r) handleSelect(r);
      return;
    }
  };

  // Group flat results back by section for rendered headings (but keep the same
  // indices). Completed tasks form a distinct "Completed" section after open tasks.
  const groupedSections: { section: SectionKey; items: { result: Result; index: number }[] }[] = useMemo(() => {
    const order: SectionKey[] = ['space', 'folder', 'list', 'task', 'task-completed', 'description', 'channel', 'chat_message', 'member'];
    const map = new Map<SectionKey, { result: Result; index: number }[]>();
    flatResults.forEach((r, idx) => {
      const sk = sectionKeyFor(r);
      if (!map.has(sk)) map.set(sk, []);
      map.get(sk)!.push({ result: r, index: idx });
    });
    return order
      .filter((k) => (map.get(k)?.length ?? 0) > 0)
      .map((k) => ({ section: k, items: map.get(k)! }));
  }, [flatResults]);

  const anyMore = groupedSections.some(({ section }) => more[SEARCH_SECTION[section]]);
  const hasResults = flatResults.length > 0;
  const showEmpty = query.trim().length > 0 && !hasResults && !isLoading && !isError;

  const content = (
      <div
        className={inTab
          ? 'flex min-h-0 w-full flex-1 flex-col bg-[var(--surface)]'
          : 'sh-float relative z-[1] w-full max-w-[640px] overflow-hidden rounded-xl border border-[var(--sh-hair)] bg-[var(--surface)] shadow-2xl'}
        onClick={inTab ? undefined : (e) => e.stopPropagation()}
      >
        {/* Input row */}
        <div className="flex items-center gap-2 border-b border-[var(--sh-hair)] px-3 py-2.5">
          <svg className="h-4 w-4 shrink-0 text-[var(--sh-ink-4)]" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            aria-label="Search workspace"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search areas, spaces, lists, tasks, descriptions, messages, people…"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--sh-ink)] outline-none placeholder:text-[var(--sh-ink-4)]"
          />
          {onOpenTab && query.trim() && (
            <button type="button" onClick={() => onOpenTab(query.trim())}
              className="rounded border border-[var(--sh-hair)] px-2 py-1 text-xs text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)]">
              Open results in tab
            </button>
          )}
          {onClose && <button
            onClick={onClose}
            className="rounded border border-[var(--sh-hair)] bg-[var(--sh-hair-3)] px-1.5 py-[1px] text-[10px] text-[var(--sh-ink-4)]"
            type="button"
            aria-label="Close search"
          >
            Esc
          </button>}
        </div>

        {/* Results */}
        <div ref={listRef} className={inTab ? "min-h-0 flex-1 overflow-y-auto p-3" : "max-h-[60vh] overflow-y-auto py-1"}>
          {query.trim().length === 0 && (
            <div className="px-4 py-6 text-center text-[12.5px] text-[var(--sh-ink-4)]">
              Start typing to search the workspace.
            </div>
          )}

          {showEmpty && (
            <div className="px-4 py-6 text-center text-[12.5px] text-[var(--sh-ink-4)]">
              No results for &ldquo;{query}&rdquo;
            </div>
          )}

          {isError && (
            <div role="status" className="px-4 py-3 text-sm text-[var(--sh-ink-3)]">
              Some results couldn’t load. <button type="button" className="underline" onClick={retry}>Retry</button>
            </div>
          )}
          {groupedSections.map(({ section, items }) => {
            const searchSection = SEARCH_SECTION[section];
            const iconKind: ResultKind = section === 'task-completed' ? 'task' : section;
            const isCompletedSection = section === 'task-completed';
            return (
              <div key={section} className="pb-1.5">
                <div className="px-3 pb-1 pt-2 text-[10.5px] font-medium uppercase tracking-[0.06em] text-[var(--sh-ink-4)]">
                  {SECTION_LABEL[section]}
                </div>
                {items.map(({ result, index }) => {
                  const isActive = index === activeIndex;
                  return (
                    <button
                      type="button"
                      key={result.key}
                      data-result-index={index}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => handleSelect(result)}
                      className={`flex w-full items-center gap-2.5 px-3 py-[7px] text-left text-[13px] transition ${
                        isActive
                          ? 'bg-[var(--sh-hair-3)] text-[var(--sh-ink)]'
                          : 'text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)]'
                      }`}
                    >
                      <span
                        className={isActive ? 'text-[var(--sh-ink)]' : 'text-[var(--sh-ink-3)]'}
                        style={isCompletedSection ? { color: 'var(--sh-done, #7c3aed)' } : undefined}
                      >
                        <CategoryIcon kind={iconKind} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className={`min-w-0 flex-1 truncate${isCompletedSection || (result.kind === 'description' && result.done) ? ' line-through opacity-70' : ''}`}>
                            {result.label}
                          </span>
                          {result.hint && (
                            <span className="ml-auto max-w-[45%] truncate text-[11.5px] text-[var(--sh-ink-4)]">
                              {result.hint}
                            </span>
                          )}
                        </span>
                        {(result.kind === 'task' || result.kind === 'description') && result.task.parent_task_id && (
                          <span className="mt-0.5 block truncate text-[11.5px] text-[var(--sh-ink-4)]">
                            {result.task.parent_title ? `Subtask of ${result.task.parent_title}` : 'Subtask'}
                          </span>
                        )}
                        {result.kind === 'description' && result.preview && (
                          <span className="mt-0.5 block truncate text-[11.5px] text-[var(--sh-ink-4)]">
                            {result.preview}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
                {(more[searchSection] || pending[searchSection] || failures[searchSection]) && (
                  <button
                    type="button"
                    disabled={pending[searchSection]}
                    onClick={() => showMore(searchSection)}
                    aria-label={`Show more ${SECTION_LABEL[section].toLowerCase()} results`}
                    className="ml-8 rounded px-2 py-1 text-xs font-medium text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)] disabled:opacity-60"
                  >
                    {pending[searchSection] ? 'Loading…' : failures[searchSection] ? 'Retry loading more' : 'Show more'}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer hint */}
        <div className="flex items-center justify-between border-t border-[var(--sh-hair)] px-3 py-1.5 text-[10.5px] text-[var(--sh-ink-4)]">
          <span>{isLoading ? 'Searching…' : `${flatResults.length}${anyMore ? '+' : ''} result${flatResults.length === 1 ? '' : 's'}`}</span>
          <span className="flex items-center gap-2">
            <kbd className="rounded border border-[var(--sh-hair)] bg-[var(--sh-hair-3)] px-1 py-[1px]">↑↓</kbd>
            navigate
            <kbd className="rounded border border-[var(--sh-hair)] bg-[var(--sh-hair-3)] px-1 py-[1px]">↵</kbd>
            select
          </span>
        </div>
      </div>
  );

  if (inTab) return content;
  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center px-4 pt-4 md:pt-[14vh]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Workspace search"
    >
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" aria-hidden />
      {content}
    </div>
  );
}
