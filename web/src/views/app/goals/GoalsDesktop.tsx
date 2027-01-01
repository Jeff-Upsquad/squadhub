import type { KeyboardEvent, ReactNode } from 'react';
import type { Goal, GoalProject } from '@squadhub/shared';
import { flag, QAvatar, QIcon, QMenu, QMenuItem, QSearch } from '../../../components/qx';
import type { MemberLike } from './GoalIcons';
import { useGoalActions } from './goalsApi';
import { goalTabUrl, useGoalsUI } from './goalsStore';
import { daysBetween, formatDay, PRIORITY_META, STATUS_META, todayKey } from './goalUtils';
import { askConfirm } from '../../../components/qx/ask';
import { EmptyHero, GROUPS, type Filter, type GoalGroup, type GroupBy, type Layout } from './GoalsView';
import '../../../styles/screens/goals.css';
import '../../../styles/screens/windows.css';

/** Progress as separate pieces: one per task, up to `max`. */
export function Segments({ done, total, max = 14 }: { done: number; total: number; max?: number }) {
  const n = Math.max(1, Math.min(total, max));
  const on = total ? Math.floor((done / total) * n) : 0;
  return <span className="sgb" aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} data-on={flag(i < on)} />)}</span>;
}

export function People({ ids, memberById, max = 3 }: { ids: string[]; memberById: Map<string, MemberLike>; max?: number }) {
  const people = ids.map((id) => memberById.get(id)).filter(Boolean) as MemberLike[];
  return (
    <span className="avs">
      {people.slice(0, max).map((m) => <QAvatar key={m.id} small name={m.display_name} seed={m.id} url={m.avatar_url} />)}
      {people.length > max && <QAvatar small name={`+${people.length - max}`} title={people.slice(max).map((m) => m.display_name).join(', ')} />}
    </span>
  );
}

function dueLabel(g: Goal, today: string): { text: string; late: boolean } {
  if (g.status === 'achieved') return { text: 'Achieved', late: false };
  if (!g.due_date) return { text: '', late: false };
  const n = daysBetween(today, g.due_date);
  if (n < 0) return { text: `${-n}d overdue`, late: true };
  return { text: n === 0 ? 'Due today' : n === 1 ? '1 day left' : n <= 14 ? `${n} days left` : formatDay(g.due_date), late: false };
}

function Priority({ goal }: { goal: Goal }) {
  if (goal.priority === 'none') return <span className="prd" />;
  const meta = PRIORITY_META[goal.priority];
  return <span className="prd"><u style={{ background: meta.color }} />{meta.label}</span>;
}

const openOnKey = (open: () => void) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  open();
};

function GoalMenu({ goal }: { goal: Goal }) {
  const actions = useGoalActions();
  const openGoal = useGoalsUI((s) => s.openGoal);
  return (
      <QMenu trigger={(p) => <button type="button" className="ic sm" title="More" aria-label={`More for ${goal.name}`} {...p}><QIcon n="dots" s={16} /></button>}>
        {(close) => (
          <>
            <QMenuItem icon="open" onClick={() => { close(); openGoal(goal.id); }}>Open</QMenuItem>
            <QMenuItem icon="external" onClick={() => { close(); window.open(goalTabUrl(goal.id), '_blank', 'noopener'); }}>Open in new tab</QMenuItem>
            <QMenuItem icon="trash" danger onClick={() => {
              close();
              void askConfirm({ title: `Delete “${goal.name}”?`, body: 'Linked tasks stay where they are.' }).then(async (ok) => { if (ok) await actions.deleteGoal(goal.id); }).catch(() => undefined);
            }}>Delete goal</QMenuItem>
          </>
        )}
      </QMenu>
  );
}

export default function GoalsDesktop(p: {
  stats: { inMotion: number; active: number; achieved: number; tasks: number; done: number; dueSoon: number; overdue: number };
  total: number; groups: GoalGroup[];
  projectById: Map<string, GoalProject>; memberById: Map<string, MemberLike>;
  filter: Filter; onFilter: (f: Filter) => void;
  groupBy: GroupBy; onGroupBy: (g: GroupBy) => void;
  layout: Layout; onLayout: (l: Layout) => void;
  q: string; onQ: (q: string) => void;
  collapsed: Set<string>; onToggleGroup: (key: string) => void;
  onNewProject: () => void; onEditProject: (project: GoalProject) => void;
  /** Loading, error or first-use message shown in place of the goals. */
  notice: ReactNode;
  /** Set while there are no goals at all: the page then explains how to start. */
  onFirstGoal?: () => void;
}) {
  const startCreate = useGoalsUI((s) => s.startCreate);
  const openGoal = useGoalsUI((s) => s.openGoal);
  const today = todayKey();
  const { stats } = p;
  const pct = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

  const card = (g: Goal) => {
    const due = dueLabel(g, today);
    return (
      <div key={g.id} className="gc1" role="button" tabIndex={0} onClick={() => openGoal(g.id)} onKeyDown={openOnKey(() => openGoal(g.id))}>
        <header>
          <strong>{g.progress}<i>%</i></strong>
          {due.text && <em data-l={flag(due.late)} data-ok={flag(g.status === 'achieved')}>{due.text}</em>}
        </header>
        <h3>{g.name}</h3>
        <p className="el">{g.description || 'No description yet'}</p>
        <Segments done={g.completed_count} total={g.task_count} />
        <footer>
          <span>{g.task_count ? <><b>{g.completed_count}</b> of {g.task_count} tasks</> : 'No tasks linked'}</span>
          <em />
          <Priority goal={g} />
          <People ids={g.assignee_ids} memberById={p.memberById} />
        </footer>
        <GoalMenu goal={g} />
      </div>
    );
  };
  const row = (g: Goal) => {
    const due = dueLabel(g, today);
    return (
      <div key={g.id} className="gr1" role="button" tabIndex={0} onClick={() => openGoal(g.id)} onKeyDown={openOnKey(() => openGoal(g.id))}>
        <strong>{g.progress}%</strong>
        <div style={{ minWidth: 0 }}><h3 className="el">{g.name}</h3><p className="el">{p.projectById.get(g.project_id)?.name}</p></div>
        <Segments done={g.completed_count} total={g.task_count} />
        <span>{g.completed_count}/{g.task_count}</span>
        <span>{STATUS_META[g.status].label}</span>
        <Priority goal={g} />
        <span data-l={flag(due.late)}>{due.text || '–'}</span>
        <People ids={g.assignee_ids} memberById={p.memberById} />
      </div>
    );
  };

  return (
    <div className="qx qx-pane qx-gl">
      <div className="pn">
        <div className="gp0 sc">
          <header className="g1">
            <h1 className="qh">Goals</h1>
            <button type="button" className="pi i" onClick={p.onNewProject}><QIcon n="folder" s={16} />New project</button>
            <button type="button" className="pi k i" onClick={() => startCreate({})}><QIcon n="plus" s={16} w={2.1} />New goal</button>
          </header>
          {p.onFirstGoal ? <EmptyHero onCreate={p.onFirstGoal} /> : p.notice ?? (
            <>
              <div className="gt">
                <div>
                  <small>Linked work done</small>
                  <div><strong>{pct(stats.done, stats.tasks)}%</strong><p>{stats.done} of {stats.tasks} tasks</p></div>
                  <Segments done={stats.done} total={stats.tasks} max={20} />
                </div>
                <div><small>In motion</small><strong>{stats.inMotion}</strong><p>{stats.active} active in total</p></div>
                <div><small>Achieved</small><strong>{stats.achieved}</strong><p>Every task done</p></div>
                <div><small>Due in 7 days</small><strong>{stats.dueSoon}</strong><p>{stats.overdue > 0 ? <b>{stats.overdue} overdue</b> : 'Nothing overdue'}</p></div>
              </div>
              <div className="gl1">
                <div className="sg" role="radiogroup" aria-label="Show">
                  {([['active', 'Active', stats.active], ['achieved', 'Achieved', stats.achieved], ['all', 'All', p.total]] as const).map(([key, label, n]) => (
                    <button key={key} type="button" role="radio" aria-checked={p.filter === key} data-on={flag(p.filter === key)} onClick={() => p.onFilter(key)}>{label}<i>{n}</i></button>
                  ))}
                </div>
                <span />
                <QSearch value={p.q} onChange={p.onQ} placeholder="Search goals" />
                <div className="sg i" role="radiogroup" aria-label="Layout">
                  <button type="button" role="radio" title="Cards" aria-label="Cards" aria-checked={p.layout === 'cards'} data-on={flag(p.layout === 'cards')} onClick={() => p.onLayout('cards')}><QIcon n="grid" s={16} /></button>
                  <button type="button" role="radio" title="List" aria-label="List" aria-checked={p.layout === 'list'} data-on={flag(p.layout === 'list')} onClick={() => p.onLayout('list')}><QIcon n="list" s={16} /></button>
                </div>
                <QMenu trigger={(t) => <button type="button" className="ic" title="Group goals" aria-label="Group goals" {...t}><QIcon n="dots" s={17} /></button>}>
                  {(close) => (
                    <>
                      <div className="mt">Group by</div>
                      {GROUPS.map((g) => <QMenuItem key={g.value} selected={p.groupBy === g.value} onClick={() => { p.onGroupBy(g.value); close(); }}>{g.label}</QMenuItem>)}
                    </>
                  )}
                </QMenu>
              </div>
              {p.groups.map((group) => {
                const { project } = group;
                const open = !p.collapsed.has(group.key);
                const done = group.goals.reduce((sum, g) => sum + g.completed_count, 0);
                const total = group.goals.reduce((sum, g) => sum + g.task_count, 0);
                const addGoal = () => startCreate({ projectId: project!.id });
                return (
                  <section key={group.key} className="pj">
                    {p.groupBy !== 'none' && (
                      <header>
                        <button type="button" aria-expanded={open} onClick={() => p.onToggleGroup(group.key)}>
                          <QIcon n="down" s={16} w={2.3} />{group.color && <u style={{ background: group.color }} />}{group.label}<i>{group.goals.length}</i>
                        </button>
                        <p>{total > 0 && `${pct(done, total)}% · ${done} of ${total} tasks`}</p>
                        {project && (
                          <div className="hx1">
                            <button type="button" className="ic sm" title="Add a goal here" aria-label={`Add a goal to ${group.label}`} onClick={addGoal}><QIcon n="plus" s={17} w={2} /></button>
                            <button type="button" className="ic sm" title="Edit project" aria-label={`Edit ${group.label}`} onClick={() => p.onEditProject(project)}><QIcon n="pencil" s={16} /></button>
                          </div>
                        )}
                      </header>
                    )}
                    {open && p.layout === 'cards' && (
                      <div className="gg1">
                        {group.goals.map(card)}
                        {project && <button type="button" className="ng" onClick={addGoal}><QIcon n="plus" s={20} />Add a goal</button>}
                      </div>
                    )}
                    {open && p.layout === 'list' && (
                      <div className="gr">{group.goals.map(row)}{!group.goals.length && <div className="nt1" style={{ padding: 16 }}>No goals in this project yet.</div>}</div>
                    )}
                  </section>
                );
              })}
              {!p.groups.some((g) => g.goals.length) && (
                <div className="no">
                  <b>{p.q ? `Nothing matches “${p.q}”` : p.filter === 'achieved' ? 'No achieved goals yet' : 'No active goals'}</b>
                  {p.filter === 'achieved' ? 'A goal is achieved the moment its last task is done.' : 'Try another filter or create a goal.'}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
