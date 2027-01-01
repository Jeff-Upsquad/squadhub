import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getTaskStatusCategory, type Goal, type GoalTask, type Task } from '@squadhub/shared';
import api from '../../../services/api';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import { useMyTasks, useTask } from '../../../hooks/useTasks';
import { flag, QIcon } from '../../../components/qx';
import QWindow, { QWindowHead } from '../../../components/qx/QWindow';
import { useGoalActions, useGoalsData } from './goalsApi';
import { useGoalsUI } from './goalsStore';
import { STATUS_META, taskPath } from './goalUtils';

type LinkState = 'add' | 'on' | 'auto';
/** The Link / Linked / Auto-included pill, shared by every picker here. */
const stateProps = (k: LinkState) => ({ className: 'gw-st', 'data-k': k });
function StateText({ k, add, on, busy }: { k: LinkState; add: string; on: string; busy?: string | false }) {
  if (busy) return <>{busy}</>;
  if (k === 'auto') return <>Auto-included</>;
  return k === 'on' ? <><QIcon n="check" s={14} w={2.6} />{on}</> : <><QIcon n="plus" s={14} w={2.3} />{add}</>;
}

function FindField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="gw-in"><QIcon n="search" s={16} w={2} />
      <input type="text" autoFocus placeholder={placeholder} aria-label={placeholder.replace('…', '')} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

interface SearchHit {
  id: string;
  title: string;
  status: string;
  category: string | null;
  priority: string | null;
  due_date: string | null;
  work_date?: string | null;
  work_end_date?: string | null;
  start_date?: string | null;
  assignee_ids?: string[];
  parent_task_id?: string | null;
  display_number: number | null;
  list_id: string;
  list_name: string | null;
  folder_name: string | null;
  space_id: string | null;
  space_name: string | null;
  space_color?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/** Most-recent activity first: updated covers edits, created covers new tasks. */
function recentTime(t: { updated_at?: string | null; created_at?: string | null } | { updatedAt?: unknown }): number {
  const any = t as any;
  const updated = any.updated_at ?? any.updatedAt ?? null;
  const created = any.created_at ?? any.createdAt ?? null;
  const u = updated ? Date.parse(updated) : NaN;
  if (!Number.isNaN(u)) return u;
  const c = created ? Date.parse(created) : NaN;
  return Number.isNaN(c) ? 0 : c;
}

const isDone = (status: string, category?: string | null) => {
  const c = category || getTaskStatusCategory(status) || status?.toLowerCase();
  return c === 'done' || c === 'closed';
};

/** Shape a search hit / task like a goal task so it can appear instantly. */
export function asGoalTask(t: SearchHit | Task): GoalTask {
  const any = t as any;
  const status: string = typeof any.status === 'string' ? any.status : any.status?.name ?? '';
  return {
    id: t.id,
    title: t.title,
    status,
    completed: isDone(status, any.category),
    priority: (t.priority as string) ?? null,
    display_number: any.display_number ?? null,
    parent_task_id: any.parent_task_id ?? null,
    list_id: t.list_id,
    list_name: any.list_name ?? any.list?.name ?? '',
    folder_name: any.folder_name ?? null,
    space_id: any.space_id ?? '',
    space_name: any.space_name ?? any.space?.name ?? '',
    space_color: any.space_color ?? null,
    assignee_ids: any.assignee_ids ?? [],
    work_date: any.work_date ?? null,
    work_end_date: any.work_end_date ?? any.metadata?.work_end_date ?? null,
    start_date: any.start_date ?? null,
    due_date: t.due_date ?? null,
    scheduled: !!(any.work_date || any.start_date || t.due_date),
    can_edit: true,
    direct: true,
    source_ids: [],
  };
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Search tasks across the workspace and link them to a goal (⌘K-style). */
export function LinkTasksDialog({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const actions = useGoalActions();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const query = useDebounced(q.trim(), 160);
  const listRef = useRef<HTMLDivElement>(null);

  const search = useQuery<SearchHit[]>({
    queryKey: ['goal-link-search', workspaceId, query],
    queryFn: async () => (await api.get('/pm/search', { params: { workspace_id: workspaceId, q: query, limit: 40, include_subtasks: true } })).data.data.tasks,
    enabled: !!workspaceId && query.length > 0,
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });
  const { data: mine } = useMyTasks();
  const suggestions = useMemo(() => {
    if (!mine) return [] as GoalTask[];
    const seen = new Set<string>();
    const collected: Task[] = [];
    for (const b of ['focused', 'overdue', 'today', 'tomorrow', 'upcoming', 'later'] as const) {
      for (const t of mine[b] || []) {
        if (seen.has(t.id) || t.recurrence) continue;
        seen.add(t.id);
        collected.push(t);
      }
    }
    // Most recently added and updated first — not due-date bucket order.
    collected.sort((a, b) => recentTime(b) - recentTime(a));
    const out: GoalTask[] = [];
    for (const t of collected) {
      const g = asGoalTask(t);
      if (!g.completed) {
        out.push(g);
        if (out.length >= 14) break;
      }
    }
    return out;
  }, [mine]);

  const results: GoalTask[] = useMemo(() => {
    if (!query) return suggestions;
    // Server already orders by updated_at DESC; re-sort defensively so cached
    // or mixed responses still show most recently added/updated first.
    const hits = [...(search.data || [])].sort((a, b) => recentTime(b) - recentTime(a));
    return hits.map(asGoalTask);
  }, [query, search.data, suggestions]);
  const linked = new Map(goal.tasks.map((t) => [t.id, t]));

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  async function toggle(t: GoalTask) {
    if (busy.has(t.id)) return;
    const existing = linked.get(t.id);
    if (existing && !existing.direct) return;
    setBusy((b) => new Set(b).add(t.id));
    try {
      if (existing) await actions.unlinkTask(goal.id, existing);
      else await actions.linkTasks(goal.id, [t]);
    } catch { /* toast shown by actions */ } finally {
      setBusy((b) => { const n = new Set(b); n.delete(t.id); return n; });
    }
  }

  return (
    <QWindow label={`Link tasks to ${goal.name}`} width={640} className="gw-l" onClose={onClose}>
      <div className="gw-q">
        <QIcon n="search" s={18} w={2} />
        <input
          type="text" autoFocus aria-label="Search tasks" placeholder="Search tasks across your workspace…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
            if (e.key === 'Enter' && results[active]) { e.preventDefault(); void toggle(results[active]); }
          }}
        />
        {search.isFetching && <span className="gw-sp" role="status" aria-label="Searching" />}
        <button type="button" className="gw-k" title="Close" onClick={onClose}>esc</button>
      </div>
      <div className="gw-m"><b>{query ? 'Results' : 'Your open tasks'}</b><span>{goal.task_count} linked to this goal</span></div>
      <div className="gw-ls" data-n={flag(!results.length)} ref={listRef}>
        {results.map((t, i) => {
          const link = linked.get(t.id);
          const k: LinkState = !link ? 'add' : link.direct ? 'on' : 'auto';
          return (
            <button
              key={t.id} type="button" data-index={i} className="gw-r"
              data-a={flag(i === active)} data-d={flag(t.completed)}
              title={k === 'auto' ? 'Counted through a folder or list' : undefined}
              onMouseMove={() => setActive(i)} onClick={() => void toggle(t)} disabled={k === 'auto'}
            >
              <span><b className="el">{t.title}</b><small className="el">{taskPath(t)}{t.parent_task_id ? ' · subtask' : ''}</small></span>
              {busy.has(t.id) ? <span className="gw-sp" /> : <span {...stateProps(k)}><StateText k={k} add="Link" on="Linked" /></span>}
            </button>
          );
        })}
        {query && !search.isFetching && search.data && !results.length && (
          <div className="gw-em"><b>No tasks match “{query}”</b>Only tasks you and the goal’s creator can open are searchable.</div>
        )}
        {!query && !results.length && (
          <div className="gw-em"><b>Find the work that moves this goal</b>Type to search every task you have access to, including subtasks.</div>
        )}
      </div>
      <footer className="gw-f">
        <span><i className="gw-k">↑</i><i className="gw-k">↓</i>move<i className="sp" /><i className="gw-k">↵</i>link / unlink</span>
        <button type="button" className="pi k" onClick={onClose}>Done</button>
      </footer>
    </QWindow>
  );
}

/** "Add to a goal" — opened from a task's ⋯ menu. */
export function PickGoalDialog({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { data } = useGoalsData();
  const { data: task } = useTask(taskId);
  const actions = useGoalActions();
  const startCreate = useGoalsUI((s) => s.startCreate);
  const openGoal = useGoalsUI((s) => s.openGoal);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const goals = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return data.goals
      .filter((g) => !needle || g.name.toLowerCase().includes(needle))
      .sort((a, b) => Number(a.status === 'achieved') - Number(b.status === 'achieved'));
  }, [data.goals, q]);

  async function toggle(g: Goal) {
    const existing = g.tasks.find((t) => t.id === taskId);
    if (existing && !existing.direct) return;
    if (!existing && !task) return;
    setBusy(g.id);
    try {
      if (existing) await actions.unlinkTask(g.id, existing);
      else await actions.linkTasks(g.id, [asGoalTask(task as Task)]);
    } catch { /* toast shown by actions */ } finally {
      setBusy(null);
    }
  }

  return (
    <QWindow label="Add to a goal" width={560} onClose={onClose}>
      <QWindowHead title="Add to a goal" onClose={onClose}
        sub={<p className="gw-sub r"><QIcon n="task" s={16} /><span className="el">{task?.title || 'Loading task…'}</span></p>} />
      <FindField value={q} onChange={setQ} placeholder="Find a goal…" />
      <div className="gw-li">
        {goals.map((g) => {
          const project = data.projects.find((p) => p.id === g.project_id);
          const link = g.tasks.find((t) => t.id === taskId);
          const k: LinkState = !link ? 'add' : link.direct ? 'on' : 'auto';
          return (
            <div key={g.id} className="gw-i">
              <strong>{g.progress}%</strong>
              <button type="button" className="gw-go" title="Open goal" onClick={() => { onClose(); openGoal(g.id); }}>
                <b className="el">{g.name}</b>
                <small><u style={{ background: project?.color }} />{project?.name} · {STATUS_META[g.status].label}</small>
              </button>
              <button type="button" {...stateProps(k)} disabled={busy === g.id || k === 'auto' || (!link && !task)} onClick={() => void toggle(g)}>
                <StateText k={k} add="Add" on="Added" busy={busy === g.id && !link && 'Adding…'} />
              </button>
            </div>
          );
        })}
        {!goals.length && <div className="gw-n"><b>{q ? 'No goals match' : 'No goals yet'}</b>Create one and this task will be linked to it.</div>}
      </div>
      <footer className="gw-f" style={{ marginTop: 14 }}>
        <span><button type="button" className="gw-tx" onClick={() => { onClose(); startCreate({ taskIds: [taskId] }); }}><QIcon n="plus" s={16} w={2} />New goal with this task</button></span>
        <button type="button" className="pi k" onClick={onClose}>Done</button>
      </footer>
    </QWindow>
  );
}

interface Container { type: 'folder' | 'list'; id: string; name: string; path: string }

/** Auto-include every task in a folder or list (incl. tasks added later). */
export function SourceDialog({ goal, onClose, preselect }: {
  goal: Goal | null;
  onClose: () => void;
  preselect?: { type: 'folder' | 'list'; id: string; name: string };
}) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const actions = useGoalActions();
  const { data } = useGoalsData();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const containers = useQuery<Container[]>({
    queryKey: ['goal-containers', workspaceId],
    queryFn: async () => (await api.get('/pm/goals-containers', { params: { workspace_id: workspaceId } })).data.data,
    enabled: !!workspaceId && !preselect,
    staleTime: 60_000,
  });
  const needle = q.trim().toLowerCase();

  // Choosing a container for a goal…
  if (goal) {
    const items = (containers.data || []).filter((c) => !needle || `${c.name} ${c.path}`.toLowerCase().includes(needle));
    return (
      <QWindow label="Auto-include a folder or list" width={560} onClose={onClose}>
        <QWindowHead title="Auto-include a folder or list" onClose={onClose}
          sub={<p className="gw-sub">Every task inside counts toward this goal — including tasks added later.</p>} />
        <FindField value={q} onChange={setQ} placeholder="Find a folder or list…" />
        <div className="gw-li">
          {containers.isLoading && <div className="gw-n"><span className="gw-sp" role="status" aria-label="Loading" /></div>}
          {items.map((c) => {
            const on = goal.sources.some((s) => s.resource_type === c.type && s.resource_id === c.id);
            return (
              <div key={c.type + c.id} className="gw-i">
                <span className="gw-g"><QIcon n={c.type === 'folder' ? 'folder' : 'list'} s={17} /></span>
                <div><b className="el">{c.name}</b><small>{c.path} · {c.type}</small></div>
                <button type="button" {...stateProps(on ? 'on' : 'add')} disabled={on || busy === c.id}
                  onClick={async () => { setBusy(c.id); try { await actions.addSource(goal.id, { resource_type: c.type, resource_id: c.id }); } catch { /* toasted */ } finally { setBusy(null); } }}>
                  <StateText k={on ? 'on' : 'add'} add="Include" on="Included" busy={busy === c.id && !on && 'Adding…'} />
                </button>
              </div>
            );
          })}
          {!containers.isLoading && !items.length && <div className="gw-n"><b>Nothing matches</b></div>}
        </div>
      </QWindow>
    );
  }

  // …or choosing a goal for a container (from folder/list settings).
  const goals = data.goals.filter((g) => !needle || g.name.toLowerCase().includes(needle));
  return (
    <QWindow label={`Count “${preselect?.name}” toward a goal`} width={560} onClose={onClose}>
      <QWindowHead title={`Count “${preselect?.name}” toward a goal`} onClose={onClose}
        sub={<p className="gw-sub">All of its tasks — now and later — will be part of the goal you pick.</p>} />
      <FindField value={q} onChange={setQ} placeholder="Find a goal…" />
      <div className="gw-li">
        {goals.map((g) => {
          const project = data.projects.find((p) => p.id === g.project_id);
          const on = g.sources.some((s) => s.resource_type === preselect?.type && s.resource_id === preselect?.id);
          return (
            <div key={g.id} className="gw-i">
              <strong>{g.progress}%</strong>
              <div><b className="el">{g.name}</b><small><u style={{ background: project?.color }} />{project?.name}</small></div>
              <button type="button" {...stateProps(on ? 'on' : 'add')} disabled={on || busy === g.id}
                onClick={async () => { if (!preselect) return; setBusy(g.id); try { await actions.addSource(g.id, { resource_type: preselect.type, resource_id: preselect.id }); } catch { /* toasted */ } finally { setBusy(null); } }}>
                <StateText k={on ? 'on' : 'add'} add="Include" on="Included" busy={busy === g.id && !on && 'Adding…'} />
              </button>
            </div>
          );
        })}
        {!goals.length && (q
          ? <div className="gw-n"><b>No goals match</b></div>
          : <div className="gw-n"><b>No goals yet</b>Create a goal in Goals first.</div>)}
      </div>
    </QWindow>
  );
}
