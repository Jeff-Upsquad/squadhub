import { HomeSnoozed, HomeUpcoming, useHomeUpcoming } from '../home/HomeUpcoming';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Goal, Task } from '@squadhub/shared';
import api from '../../../services/api';
import { usePMStore } from '../../../stores/pmStore';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import GoalIcon, { ProgressRing, SegmentBar, WavingFlag } from './GoalIcons';
import { Popover } from './GoalFields';
import GoalDetail from './GoalDetail';
import GoalCreateDialog from './GoalCreateDialog';
import { PickGoalDialog, SourceDialog } from './GoalLinkDialog';
import { useGoalsData, useTaskGoals } from './goalsApi';
import { HomeRankRow } from '../home/HomeTaskRow';
import HomeSlider from '../home/HomeSlider';
import ReorderList from '../home/ReorderList';
import { applyOrder, mergeOrder } from '../../../lib/topPriorityOrder';
import { useGoalsUI } from './goalsStore';
import { STATUS_META, daysBetween, formatDay, isGoalInMotion, isGoalOverdue, todayKey } from './goalUtils';
import './goals.css';

const GOAL_PATH = /^\/app\/goals\/([0-9a-f-]{36})\/?$/i;

/**
 * Mounted once by MainLayout: the full-screen goal, create / pick / include
 * dialogs, and the standalone tab route (/app/goals/:id).
 */
export function GoalsHost() {
  const openGoalId = useGoalsUI((s) => s.openGoalId);
  const page = useGoalsUI((s) => s.page);
  const create = useGoalsUI((s) => s.create);
  const pickFor = useGoalsUI((s) => s.pickForTaskId);
  const connectSource = useGoalsUI((s) => s.connectSource);

  useEffect(() => {
    const match = window.location.pathname.match(GOAL_PATH);
    if (!match) return;
    const id = match[1];
    useGoalsUI.getState().openGoal(id, { page: true });
    // A new tab may hold a different workspace than the goal's — switch first.
    api.get(`/pm/goals/${id}/context`).then((r) => {
      const ws = r.data?.data;
      const current = useWorkspaceStore.getState().currentWorkspace;
      if (ws?.id && current?.id !== ws.id) useWorkspaceStore.getState().setWorkspace({ ...(current || {}), ...ws });
    }).catch(() => undefined);
  }, []);

  return (
    <>
      {openGoalId && <GoalDetail key={openGoalId} goalId={openGoalId} page={page} />}
      {create && <GoalCreateDialog />}
      {pickFor && <PickGoalDialog taskId={pickFor} onClose={() => useGoalsUI.getState().pickGoalFor(null)} />}
      {connectSource && (
        <SourceDialog goal={null} preselect={connectSource} onClose={() => useGoalsUI.getState().setConnectSource(null)} />
      )}
    </>
  );
}

/** Waving flag next to a task's focus star when the task serves a goal. */
export function GoalTaskFlag({ taskId, size = 15, className = '', tip = false }: {
  taskId: string; size?: number; className?: string;
  /** The surrounding toolbar draws its own tooltip from `data-tip`. */
  tip?: boolean;
}) {
  const goals = useTaskGoals(taskId);
  const { data } = useGoalsData();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  if (!goals.length) return null;
  // The goal view sits beneath the task panel, so step out of the task first.
  const openGoal = (id: string) => {
    const pm = usePMStore.getState();
    if (pm.activeTaskId) pm.setActiveTask(null);
    if (pm.peekTaskId) pm.setPeekTask(null);
    useGoalsUI.getState().openGoal(id);
  };
  const color = data.projects.find((p) => p.id === goals[0].project_id)?.color;
  const label = goals.length === 1 ? `Goal: ${goals[0].name}` : `Part of ${goals.length} goals`;
  return (
    <>
      <button
        type="button"
        className={`gl-task-flag ${className}`}
        aria-label={label}
        title={tip ? undefined : label}
        data-tip={tip ? label : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (goals.length === 1) openGoal(goals[0].id);
          else setAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <WavingFlag size={size} color={color || '#7c5cff'} />
        {goals.length > 1 && <span className="gl-task-flag-n">{goals.length}</span>}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={260}>
          <div className="gl-root" onClick={(e) => e.stopPropagation()}>
            <div className="gl-pop-title">Part of these goals</div>
            {goals.map((g) => {
              const p = data.projects.find((x) => x.id === g.project_id);
              return (
                <button key={g.id} type="button" className="gl-pop-item" onClick={() => { setAnchor(null); openGoal(g.id); }}>
                  <ProgressRing progress={g.progress} size={22} stroke={3} color={p?.color} />
                  <span className="gl-pop-label">{g.name}</span>
                  <small className="gl-pop-aside">{g.progress}%</small>
                </button>
              );
            })}
          </div>
        </Popover>
      )}
    </>
  );
}

/** Goals that have started (by date or status) and aren't done or paused. */
export function useGoalsInMotion(): Goal[] {
  const { data } = useGoalsData();
  return useMemo(() => {
    const today = todayKey();
    return data.goals.filter((g) => isGoalInMotion(g, today))
      .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
  }, [data.goals]);
}

/** Home "disappearing card": shown only while a goal is in motion. */
export function HomeGoalsChip({ goals, onOpen }: { goals: Goal[]; onOpen: () => void }) {
  if (!goals.length) return null;
  const late = goals.some((g) => isGoalOverdue(g));
  return (
    <button type="button" className="tl-card" data-late={late || undefined} onClick={onOpen}>
      <WavingFlag size={14} color="#ff6b4a" />
      Goals
      {late && <i role="img" aria-label="Has overdue goals" />}
      <b className="t-num">{goals.length}</b>
    </button>
  );
}

/**
 * The light that runs around the Top Priority border for five seconds on each
 * arrival. Home stays mounted behind other tabs, so an arrival is the card
 * showing again after it had no box; scrolling past it doesn't count.
 */
function RunningLight() {
  const ref = useRef<HTMLSpanElement>(null);
  const [run, setRun] = useState(0);
  const [done, setDone] = useState(true);
  useEffect(() => {
    const card = ref.current?.parentElement;
    if (!card) return undefined;
    let away = true;
    const seen = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        if (away) { away = false; setDone(false); setRun((n) => n + 1); }
      } else if (entry.boundingClientRect.width === 0) away = true;
    });
    seen.observe(card);
    return () => seen.disconnect();
  }, []);
  return (
    <span ref={ref} aria-hidden>
      {!done && <span key={run} className="op-run" onAnimationEnd={(e) => { if (e.target === e.currentTarget) setDone(true); }}><i /></span>}
    </span>
  );
}

/**
 * Home "Top Priority" card, between In progress and the Focus list. Appears
 * while at least one task or in-motion goal is marked Top Priority: tasks come
 * first, then goals with their progress, until the user drags them into an
 * order of their own.
 */
export function HomeTopPriorityGoals({ tasks = [], liveByTask }: { tasks?: Task[]; liveByTask?: ReadonlyMap<string, number> }) {
  const openGoal = useGoalsUI((s) => s.openGoal);
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const order = usePMStore((s) => s.topPriorityOrder);
  const setOrder = usePMStore((s) => s.setTopPriorityOrder);
  const goals = useGoalsInMotion().filter((g) => g.priority === 'top');
  const { active, upcoming, snoozed } = useHomeUpcoming(tasks);
  if (goals.length === 0 && tasks.length === 0) return null;
  const today = todayKey();
  const items = applyOrder([
    ...active.map((t) => ({
      key: `t:${t.id}`, label: t.title,
      render: (i: number) => <HomeRankRow no={i + 1} task={t} liveSecs={liveByTask?.get(t.id) ?? 0} moves="top" onOpen={() => setActiveTask(t.id)} />,
    })),
    ...goals.map((g) => ({ key: `g:${g.id}`, label: g.name, render: (i: number) => <GoalRankRow goal={g} no={i + 1} today={today} onOpen={() => openGoal(g.id)} /> })),
  ], order);
  return (
    <section className="hs-card op-top">
      <RunningLight />
      <div className="op-h"><h2 className="t-h4">Top Priority</h2><span className="t-num">{goals.length + active.length}</span></div>
      <ReorderList items={items} onReorder={(keys) => setOrder(mergeOrder(order, keys))} />
      <HomeUpcoming count={upcoming.length}>
        {upcoming.map((t, i) => <HomeRankRow key={t.id} no={i + 1} task={t} moves="top" onOpen={() => setActiveTask(t.id)} />)}
      </HomeUpcoming>
      <HomeSnoozed tasks={snoozed} onOpen={(t) => setActiveTask(t.id)} />
    </section>
  );
}

function GoalRankRow({ goal: g, no, today, onOpen }: { goal: Goal; no: number; today: string; onOpen: () => void }) {
  const left = g.due_date ? daysBetween(today, g.due_date) : null;
  return (
    <div className="op-rk op-pl">
      <button type="button" className="op-rank" onClick={onOpen}>
        <span className="t-stat op-no">{no}</span>
        <span className="op-rank-text">
          <span className="hr-title">{g.name}</span>
          <span className="op-rank-sub t-num hr-ell">Goal{left != null && <> · {left < 0 ? <b data-late>{-left}d late</b> : left === 0 ? 'Due today' : `Due ${formatDay(g.due_date)}`}</>} · {g.completed_count}/{g.task_count} done</span>
        </span>
        <span className="op-rank-end">
          <span className="op-meter" role="img" aria-label={`${g.progress}% complete`}><i style={{ width: `${g.progress}%` }} /></span>
          <span className="op-pct t-num">{g.progress}%</span>
        </span>
      </button>
    </div>
  );
}

/** Slide-in list of goals in motion — in the same slider as the other Home chips. */
export function HomeGoalsPanel({ goals, open, onClose }: { goals: Goal[]; open: boolean; onClose: () => void }) {
  const { data } = useGoalsData();
  const openGoal = useGoalsUI((s) => s.openGoal);
  const showGoalsView = useGoalsUI((s) => s.showGoalsView);
  useEffect(() => {
    if (!open) return undefined;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useGoalsUI.getState().openGoalId) onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, onClose]);
  const { shown, closing } = useSlidePresence(open ? goals : null);
  if (!shown) return null;
  const today = todayKey();
  const tasks = shown.reduce((s, g) => s + g.task_count, 0);
  const done = shown.reduce((s, g) => s + g.completed_count, 0);
  return (
    <HomeSlider title="Goals in motion" closing={closing} sub={`${shown.length} goal${shown.length === 1 ? '' : 's'} · ${done}/${tasks} tasks done`} onClose={onClose}
      actions={<button type="button" className="sl-pill" onClick={() => { onClose(); showGoalsView(); }}>All goals<GoalIcon name="arrow" size={13} /></button>}>
        <div className="gl-root gl-hmp-list hg-list">
          {shown.map((g, i) => {
            const p = data.projects.find((x) => x.id === g.project_id);
            const left = g.due_date ? daysBetween(today, g.due_date) : null;
            return (
              <button key={g.id} type="button" className="gl-hmp-goal" style={{ '--gc': p?.color, animationDelay: `${i * 35}ms` } as CSSProperties}
                onClick={() => { onClose(); openGoal(g.id); }}>
                <ProgressRing progress={g.progress} size={46} stroke={4.5} color={p?.color}>
                  <b className="gl-card-pct">{g.progress}<small>%</small></b>
                </ProgressRing>
                <span className="gl-hmp-text">
                  <small><i />{p?.name} · {STATUS_META[g.status].label}</small>
                  <strong>{g.name}</strong>
                  <span className="gl-hmp-meta">
                    <SegmentBar done={g.completed_count} total={g.task_count} color={p?.color} />
                    <em>{g.completed_count}/{g.task_count}</em>
                  </span>
                </span>
                {left != null && (
                  <span className="gl-due" data-tone={left < 0 ? 'late' : left <= 3 ? 'soon' : undefined}>
                    {left < 0 ? `${-left}d late` : left === 0 ? 'Today' : left <= 14 ? `${left}d left` : formatDay(g.due_date)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
    </HomeSlider>
  );
}
