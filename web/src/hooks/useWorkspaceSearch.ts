import { useEffect, useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { Channel } from '@squadhub/shared';
import api from '../services/api';
import { useWorkspaceStore } from '../stores/workspaceStore';
import { useWorkspaceMembers, type WorkspaceMember } from './useWorkspaceMembers';
import type { MessageSearchResult } from './useMessageSearch';

const PER_CATEGORY_LIMIT = 8;
// Open and completed tasks are capped separately so finished work never
// crowds out open tasks.
const OPEN_TASK_LIMIT = 20;

const PM_SECTIONS = ['spaces', 'folders', 'lists', 'open', 'completed', 'descriptions'] as const;
type PMSection = typeof PM_SECTIONS[number];
export type SearchSection = PMSection | 'messages' | 'channels' | 'members';
type SearchResults = {
  spaces: SearchSpace[];
  folders: SearchFolder[];
  lists: SearchList[];
  open: SearchTask[];
  completed: SearchTask[];
  descriptions: SearchTask[];
  messages: MessageSearchResult[];
  channels: SearchChannel[];
  members: SearchMember[];
};

export function isCompletedSearchTask(task: SearchTask) {
  return task.category === 'done' || task.category === 'closed'
    || ['done', 'closed', 'cancelled'].includes(String(task.status || '').toLowerCase().trim());
}

export type SearchSpace = { id: string; name: string };
export type SearchFolder = { id: string; name: string; space_id: string; space_name: string | null };
export type SearchList = {
  id: string;
  name: string;
  folder_id: string | null;
  folder_name: string | null;
  space_id: string;
  space_name: string | null;
};
export type SearchTask = {
  id: string;
  title: string;
  description: string | null;
  parent_task_id: string | null;
  // Null for top-level tasks, or when the parent isn't accessible to the user.
  parent_title: string | null;
  status: string | null;
  // space_status category for the task's status ('todo' | 'active' | 'done' |
  // 'closed'), resolved server-side by joining space_statuses. Null when the
  // status has no matching space_status row (e.g. catalog 'task' types whose
  // status is already a plain 'done'/'closed' string). Prefer this over `status`
  // for completion checks — a renamed done-category status (name !== 'done')
  // only reads as completed via its category.
  category: string | null;
  priority: string | null;
  due_date: string | null;
  display_number: number | null;
  list_id: string;
  list_name: string | null;
  folder_id: string | null;
  folder_name: string | null;
  space_id: string | null;
  space_name: string | null;
};
export type SearchChannel = { id: string; name: string };
export type SearchMember = WorkspaceMember;

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

function ciIncludes(haystack: string | null | undefined, needle: string): boolean {
  if (!haystack) return false;
  return haystack.toLowerCase().includes(needle);
}

async function fetchPM(workspaceId: string, q: string, includeSubtasks: boolean, section?: PMSection, offset?: number, signal?: AbortSignal) {
  const res = await api.get('/pm/search', {
    signal,
    params: {
      workspace_id: workspaceId, q, section, offset, limit: OPEN_TASK_LIMIT,
      container_limit: PER_CATEGORY_LIMIT, completed_limit: PER_CATEGORY_LIMIT,
      description_limit: PER_CATEGORY_LIMIT, include_descriptions: true, include_subtasks: includeSubtasks,
    },
  });
  const data = res.data?.data;
  const tasks: SearchTask[] = data?.tasks ?? [];
  return {
    spaces: (data?.spaces ?? []) as SearchSpace[],
    folders: (data?.folders ?? []) as SearchFolder[],
    lists: (data?.lists ?? []) as SearchList[],
    open: tasks.filter((task) => !isCompletedSearchTask(task)),
    completed: tasks.filter(isCompletedSearchTask),
    descriptions: (data?.descriptions ?? []) as SearchTask[],
    more: (data?.more ?? {}) as Partial<Record<PMSection, boolean>>,
  };
}

async function fetchMessages(workspaceId: string, q: string, offset = 0, signal?: AbortSignal) {
  const res = await api.get('/messages/search', {
    signal,
    params: { workspace_id: workspaceId, q, offset, limit: PER_CATEGORY_LIMIT },
  });
  return {
    items: (res.data?.data?.messages ?? []) as MessageSearchResult[],
    more: res.data?.data?.has_more === true,
  };
}

export function useWorkspaceSearch(
  workspaceId: string | undefined,
  query: string,
  { includeSubtasks = false }: { includeSubtasks?: boolean } = {},
) {
  const q = query.trim();
  const debouncedQ = useDebounced(q, 150);
  const lowerQ = q.toLowerCase();
  const ready = !!workspaceId && !!q && q === debouncedQ;
  const scope = JSON.stringify([workspaceId, q, includeSubtasks]);
  const [paging, setPaging] = useState<{
    scope: string;
    pages: { section: PMSection | 'messages'; offset: number }[];
    channels: number;
    members: number;
  }>({ scope, pages: [], channels: PER_CATEGORY_LIMIT, members: PER_CATEGORY_LIMIT });
  const current = paging.scope === scope ? paging : { scope, pages: [], channels: PER_CATEGORY_LIMIT, members: PER_CATEGORY_LIMIT };
  const channelsRaw = useWorkspaceStore((s) => s.channels);
  const { data: members = [] } = useWorkspaceMembers(workspaceId);

  const filteredChannels = useMemo(() => !q ? [] : ((channelsRaw as Channel[]) || [])
    .filter((c) => ciIncludes(c.name, lowerQ))
    .map((c) => ({ id: c.id, name: c.name })), [channelsRaw, lowerQ, q]);
  const filteredMembers = useMemo(() => !q ? [] : members
    .filter((m) => ciIncludes(m.display_name, lowerQ) || ciIncludes(m.email, lowerQ)), [members, lowerQ, q]);

  const pm = useQuery({
    queryKey: ['workspace-search', workspaceId, q, includeSubtasks],
    queryFn: ({ signal }) => fetchPM(workspaceId!, q, includeSubtasks, undefined, undefined, signal),
    enabled: ready,
    staleTime: 30_000,
  });
  const messages = useQuery({
    queryKey: ['workspace-search-messages', workspaceId, q, 0],
    queryFn: ({ signal }) => fetchMessages(workspaceId!, q, 0, signal),
    enabled: ready,
    staleTime: 30_000,
  });
  const pages = useQueries({
    queries: current.pages.map(({ section, offset }) => ({
      queryKey: ['workspace-search-page', workspaceId, q, includeSubtasks, section, offset],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        if (section === 'messages') return fetchMessages(workspaceId!, q, offset, signal);
        const data = await fetchPM(workspaceId!, q, includeSubtasks, section, offset, signal);
        return { items: data[section], more: !!data.more[section] };
      },
      enabled: ready,
      staleTime: Infinity,
    })),
  });

  const results: SearchResults = {
    spaces: pm.data?.spaces ?? [],
    folders: pm.data?.folders ?? [],
    lists: pm.data?.lists ?? [],
    open: pm.data?.open ?? [],
    completed: pm.data?.completed ?? [],
    descriptions: pm.data?.descriptions ?? [],
    messages: messages.data?.items ?? [],
    channels: filteredChannels.slice(0, current.channels),
    members: filteredMembers.slice(0, current.members),
  };
  const more: Partial<Record<SearchSection, boolean>> = {
    ...pm.data?.more,
    messages: messages.data?.more,
    channels: filteredChannels.length > current.channels,
    members: filteredMembers.length > current.members,
  };
  const nextOffsets: Partial<Record<PMSection | 'messages', number>> = {};
  const pending: Partial<Record<SearchSection, boolean>> = {};
  const failures: Partial<Record<SearchSection, () => void>> = {};
  for (const section of [...PM_SECTIONS, 'messages'] as const) {
    nextOffsets[section] = results[section].length;
  }
  function appendPage<K extends PMSection | 'messages'>(section: K, items: SearchResults[K]) {
    const seen = new Set(results[section].map((item) => item.id));
    results[section] = [...results[section], ...items.filter((item) => !seen.has(item.id))] as SearchResults[K];
  }
  current.pages.forEach(({ section, offset }, index) => {
    const page = pages[index];
    pending[section] = page.isFetching;
    if (page.isError) failures[section] = () => { void page.refetch(); };
    if (page.data) {
      appendPage(section, page.data.items);
      nextOffsets[section] = offset + page.data.items.length;
      more[section] = page.data.more;
    }
  });

  function showMore(section: SearchSection) {
    if (pending[section]) return;
    if (failures[section]) {
      failures[section]();
      return;
    }
    if (!more[section]) return;
    if (section === 'channels' || section === 'members') {
      setPaging({ ...current, [section]: current[section] + PER_CATEGORY_LIMIT });
      return;
    }
    const offset = nextOffsets[section] ?? 0;
    if (current.pages.some((page) => page.section === section && page.offset === offset)) return;
    setPaging({ ...current, pages: [...current.pages, { section, offset }] });
  }

  return {
    ...results,
    tasks: [...results.open, ...results.completed],
    more, pending, failures, showMore,
    isLoading: !!q && (!ready || pm.isFetching || messages.isFetching),
    isError: pm.isError || messages.isError,
    retry: () => {
      if (pm.isError) void pm.refetch();
      if (messages.isError) void messages.refetch();
    },
  };
}
