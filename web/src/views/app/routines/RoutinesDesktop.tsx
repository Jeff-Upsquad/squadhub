import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { describeTaskRecurrence, type Task } from '@squadhub/shared';
import { useDeleteRoutine, useRunRoutineNow, useSetRoutinePaused, type Routine } from '../../../hooks/useRoutines';
import type { WorkBlockSummary } from '../../../hooks/useWorkBlocks';
import { usePMStore } from '../../../stores/pmStore';
import { formatTracked } from '../../../lib/formatDuration';
import { formatMinute, type Recurrence } from '../../../utils/workBlockRecurrence';
import { showToast } from '../../../components/Toast';
import { flag, QAvatar, QIcon } from '../../../components/qx';
import { formatRunDate, useWorkBlockRow } from './routineRows';
import '../../../styles/screens/routines.css';

// Monday first, as [letter, day number with Sunday = 0].
const WEEK: [string, number][] = [['M', 1], ['T', 2], ['W', 3], ['T', 4], ['F', 5], ['S', 6], ['S', 0]];

type Rule = Pick<Recurrence, 'weekdays' | 'day_of_month' | 'ends_on'> & { kind: string };

function ordinal(n: number) {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

function RepeatDays({ rule, label }: { rule: Rule | null | undefined; label: string }) {
  if (!rule || rule.kind === 'none') return <div />;
  if (rule.kind === 'monthly') {
    return <div className="md7">{rule.day_of_month ? <><b>{ordinal(rule.day_of_month)}</b>of the month</> : 'Monthly'}</div>;
  }
  const on = (d: number) => rule.kind === 'daily' || (rule.kind === 'weekdays' ? d >= 1 && d <= 5 : !!rule.weekdays?.includes(d));
  return <div className="wk7" aria-label={label}>{WEEK.map(([l, d], i) => <span key={i} data-on={flag(on(d))}>{l}</span>)}</div>;
}

function People({ task }: { task: Task }) {
  const people = task.assignees || [];
  return (
    <span className="avs">
      {people.slice(0, 3).map((u) => <QAvatar key={u.id} small seed={u.id} name={u.display_name || u.email} url={u.avatar_url} />)}
      {people.length > 3 && <span className="av s" style={{ background: 'var(--tile)', color: 'var(--ink)' }}>+{people.length - 3}</span>}
    </span>
  );
}

const pathOf = (t: Task) => [t.space?.name, t.folder?.name, t.list?.name].filter(Boolean).join(' › ');

function PauseAndDelete({ task, canPause, name }: { task: Task; canPause: boolean; name: string }) {
  const setPaused = useSetRoutinePaused();
  const remove = useDeleteRoutine();
  const [asking, setAsking] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const paused = !!task.recurrence_paused;
  const keep = canPause ? ', past copies are kept' : '';
  return (
    <>
      {canPause && (
        <button
          type="button" className="ic sm" title={paused ? 'Resume' : 'Pause'} aria-label={paused ? 'Resume' : 'Pause'} disabled={setPaused.isPending}
          onClick={() => setPaused.mutate({ id: task.id, paused: !paused })}
        ><QIcon n={paused ? 'play' : 'pause'} s={paused ? 13 : 14} /></button>
      )}
      {asking ? (
        <button type="button" className="sure" disabled={remove.isPending} onClick={() => remove.mutate(task.id, { onSuccess: () => showToast(`${name} deleted${keep}`) })}>Sure?</button>
      ) : (
        <button
          type="button" className="ic sm" title={`Delete${keep}`} aria-label={`Delete${keep}`}
          onClick={() => { setAsking(true); timer.current = window.setTimeout(() => setAsking(false), 2500); }}
        ><QIcon n="trash" s={15} /></button>
      )}
    </>
  );
}

/** Opens the task on click or Enter, without catching keys meant for the buttons inside. */
function opens(open: () => void) {
  return {
    role: 'button', tabIndex: 0, onClick: open,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      open();
    },
  } as const;
}

function Clock({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return <strong>{h ? `${h}:${two(m)}` : m}:{two(s % 60)}</strong>;
}

function BlockCard({ block }: { block: WorkBlockSummary }) {
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const { repeatsAsRoutine, paused, activeRun, cancelledToday, finishedToday, repeats, time, busy, toggle } = useWorkBlockRow(block);
  const resting = paused && !activeRun;
  const tag = activeRun ? null : paused ? 'Paused' : finishedToday ? (cancelledToday ? 'Cancelled today' : 'Done today') : null;
  const next = activeRun
    ? block.end_minute != null ? [formatMinute(block.end_minute % 1440), 'Ends'] : null
    : !paused && block.next_occurrence ? [formatRunDate(block.next_occurrence), 'Next'] : null;
  return (
    <div className="wb" data-r={flag(activeRun)} data-p={flag(resting)} title="Open work block" {...opens(() => setActiveTask(block.id))}>
      <header><span>{activeRun ? 'Working now' : time}</span>{tag && <i>{tag}</i>}</header>
      <h3 className="el">{block.title}</h3>
      <p className="el">{pathOf(block) || repeats}</p>
      {activeRun
        ? <Clock since={activeRun.run.started_at} />
        : <RepeatDays rule={(repeatsAsRoutine ? block.recurrence : block.block_recurrence) as Rule | null} label={repeats} />}
      <footer>
        <div title="Your sessions on this block">
          <b>{formatTracked(block.total_seconds) || 'No time yet'}</b>
          <small>{block.sessions ? `${block.sessions} session${block.sessions === 1 ? '' : 's'}` : 'Not started'}</small>
        </div>
        <div>{next && <><b>{next[0]}</b><small>{next[1]}</small></>}</div>
        {!activeRun && <People task={block} />}
        {activeRun ? (
          <button type="button" className="go" title="Stop this session" disabled={busy} onClick={(e) => { e.stopPropagation(); void toggle(); }}><QIcon n="stop" s={12} />Stop</button>
        ) : !paused && !finishedToday && (
          <button type="button" className="go" title="Start a session" aria-label="Start a session" disabled={busy} onClick={(e) => { e.stopPropagation(); void toggle(); }}><QIcon n="play" s={16} /></button>
        )}
      </footer>
      <div className="wt2" onClick={(e) => e.stopPropagation()}><PauseAndDelete task={block} canPause={repeatsAsRoutine} name="Work block" /></div>
    </div>
  );
}

function RoutineRow({ routine }: { routine: Routine }) {
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const runNow = useRunRoutineNow();
  const paused = !!routine.recurrence_paused;
  const repeats = describeTaskRecurrence(routine.recurrence);
  return (
    <div className="rr1" data-p={flag(paused)} title="Open routine" {...opens(() => setActiveTask(routine.id))}>
      <div style={{ minWidth: 0 }}>
        <h3 className="el">{routine.title}{paused && <span className="pz">Paused</span>}</h3>
        <p className="el">{pathOf(routine)}</p>
      </div>
      <RepeatDays rule={routine.recurrence as Rule | null} label={repeats} />
      <div>{repeats}{routine.recurrence?.ends_on && <small>until {routine.recurrence.ends_on}</small>}</div>
      <div>{routine.assignees?.length ? <People task={routine} /> : <span className="cpn">No one</span>}</div>
      <div className="cpn"><b>{routine.instance_count}</b></div>
      <div className="nx"><b>{paused ? 'Off' : formatRunDate(routine.next_occurrence)}</b></div>
      <div className="rt2" onClick={(e) => e.stopPropagation()}>
        {!paused && (
          <button
            type="button" className="run" title="Create today’s copy now" disabled={runNow.isPending}
            onClick={() => runNow.mutate(routine.id, {
              onSuccess: (data) => showToast(data.outcome === 'created' ? 'Today’s copy created' : 'Already created for today'),
            })}
          ><QIcon n="play" s={11} />Run now</button>
        )}
        <PauseAndDelete task={routine} canPause name="Routine" />
      </div>
    </div>
  );
}

function State({ query, empty }: { query: UseQueryResult<unknown>; empty: ReactNode }) {
  return (
    <div className="rl nn1">
      {query.isLoading ? 'Loading…' : query.isError && !query.data
        ? <>Couldn’t load this. <button type="button" onClick={() => query.refetch()}>Try again</button></>
        : empty}
    </div>
  );
}

export default function RoutinesDesktop({ blocks, routines, blocksQuery, routinesQuery, onCreate }: {
  blocks: WorkBlockSummary[]; routines: Routine[];
  blocksQuery: UseQueryResult<WorkBlockSummary[]>; routinesQuery: UseQueryResult<Routine[]>;
  onCreate: (kind: 'work_block' | 'routine') => void;
}) {
  return (
    <div className="qx qx-pane qx-rt">
      <div className="pn">
        <div className="rp sc">
          <header className="rh1">
            <h1 className="qh">Routines</h1>
            <button type="button" className="pi i" onClick={() => onCreate('routine')}><QIcon n="plus" s={16} w={2.1} />New routine</button>
            <button type="button" className="pi k i" onClick={() => onCreate('work_block')}><QIcon n="plus" s={16} w={2.1} />New work block</button>
          </header>

          <section aria-label="Work blocks">
            <div className="s2"><h2>Work blocks{blocks.length > 0 && <i>{blocks.length}</i>}</h2><p>Focus sessions you start and stop. Tasks you work on are saved in them.</p></div>
            {blocks.length > 0
              ? <div className="wg">{blocks.map((b) => <BlockCard key={b.id} block={b} />)}</div>
              : <State query={blocksQuery} empty="No work blocks yet. Create one to set aside time for focused work." />}
          </section>

          <section aria-label="Routines">
            <div className="s2"><h2>Recurring tasks{routines.length > 0 && <i>{routines.length}</i>}</h2><p>Each one makes a fresh copy of itself on its day.</p></div>
            {routines.length > 0 ? (
              <>
                <div className="rl">
                  <div className="hdr"><span>Routine</span><span>Days</span><span>Repeats</span><span>People</span><span>Copies</span><span>Next</span></div>
                  {routines.map((r) => <RoutineRow key={r.id} routine={r} />)}
                </div>
                <p className="ft1">New copies are made shortly after midnight (IST). Any task can become a routine: open it and set <b>Repeat</b>.</p>
              </>
            ) : <State query={routinesQuery} empty={<>No routines yet. Create one here, or open any task and set <b>Repeat</b>.</>} />}
          </section>
        </div>
      </div>
    </div>
  );
}
