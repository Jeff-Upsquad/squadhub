import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useActiveWorkBlockRun, useStopWorkBlockRun, useWorkBlocks } from '../../../hooks/useWorkBlocks';
import { useRoutines } from '../../../hooks/useRoutines';
import { useParallelTimers } from '../../../hooks/useParallelTimers';
import { useStartToday } from '../../../hooks/useStartToday';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import { usePMStore } from '../../../stores/pmStore';
import { useAuthStore } from '../../../stores/authStore';
import { planBlocks, planMeta, planRoutines, type PlanItem } from '../../../lib/todayPlan';
import { formatTracked } from '../../../lib/formatDuration';
import { formatMinute } from '../../../utils/workBlockRecurrence';
import { showToast } from '../../../components/Toast';
import { BlocksIcon, CheckIcon, ChevronIcon, PlayIcon, RepeatIcon, StopIcon } from './homeUi';

/** Live session clock — h:mm:ss past an hour, mm:ss before. */
export function fmtClock(total: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const s = Math.max(0, total);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

const since = (startedAt: number) => Math.max(0, Math.floor((Date.now() - startedAt) / 1000));

/**
 * Today's work blocks and routines for the Home timer, and which one is
 * running. Blocks run as work-block sessions; a routine is an ordinary task, so
 * it runs on a task timer. Starting either never starts the work timer; coming
 * off a break, the shared start path asks whether to switch back to work.
 */
export function useTodayPlan() {
  const userId = useAuthStore((s) => s.user?.id) || '';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data: activeRun } = useActiveWorkBlockRun();
  const run = activeRun && !activeRun.run.ended_at && activeRun.task ? activeRun : null;
  const { timers, stopTimer } = useParallelTimers();
  const stopRun = useStopWorkBlockRun();
  const startToday = useStartToday();

  // The lists are only needed once opened, or to name what is running.
  const needed = open || !!run || timers.length > 0;
  const blocksQuery = useWorkBlocks(needed);
  const routinesQuery = useRoutines(needed);

  const timerIds = timers.map((t) => t.taskId).join();
  const blocks = useMemo(() => {
    const list = planBlocks(blocksQuery.data || [], userId, undefined, run?.task.id);
    // A session on a block that isn't on today's list (yesterday's copy still
    // running, say) has to stay stoppable from here.
    if (run && !list.some((b) => b.id === run.task.id || b.taskId === run.task.id)) {
      list.unshift({
        id: run.task.id, title: run.task.title, taskId: run.task.id, kind: 'block', source: null,
        startMinute: null, minutes: null, seconds: 0, repeats: '', done: false, now: false,
      });
    }
    return list;
    // `open` re-reads the clock, so "now" is right each time the list opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocksQuery.data, userId, run?.task.id, run?.task.title, open]);
  const routines = useMemo(
    () => planRoutines(routinesQuery.data || [], userId, undefined, timerIds ? timerIds.split(',') : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routinesQuery.data, userId, timerIds, open],
  );

  /** When the item's running session began, or null when it isn't running. */
  const liveFrom = (item: PlanItem): number | null => {
    if (item.kind === 'block') {
      return run && (run.task.id === item.taskId || run.task.id === item.id) ? new Date(run.run.started_at).getTime() : null;
    }
    return timers.find((t) => t.taskId === item.taskId)?.startedAt ?? null;
  };
  const sessionSecondsOf = (item: PlanItem) => {
    const from = liveFrom(item);
    return from == null ? 0 : since(from);
  };

  const secondsOf = (item: PlanItem) => item.seconds + sessionSecondsOf(item);

  const current = blocks.find((b) => liveFrom(b) != null) ?? routines.find((r) => liveFrom(r) != null) ?? null;

  const stop = async (item: PlanItem) => {
    if (item.kind === 'block') {
      if (run) await stopRun.mutateAsync({ run_id: run.run.id, task_id: run.task.id });
    } else if (item.taskId) {
      await stopTimer(item.taskId);
    }
  };

  const toggle = async (item: PlanItem) => {
    if (busy) return;
    const running = liveFrom(item) != null;
    setBusy(true);
    try {
      if (running || !item.source) { await stop(item); return; }
      const result = await startToday(item.source, item.kind === 'block');
      if (result === 'noop') { showToast(`Could not start ${item.title}`); return; }
      setOpen(false);
    } catch (err) {
      console.error('Block start/stop failed:', err);
      showToast(`Could not ${running ? 'stop' : 'start'} ${item.title}`);
    } finally {
      setBusy(false);
    }
  };

  return {
    open, setOpen, busy, blocks, routines, current, liveFrom, sessionSecondsOf, secondsOf, stop, toggle,
    loading: blocksQuery.isLoading || routinesQuery.isLoading,
    blocksFailed: blocksQuery.isError && !blocksQuery.data,
    routinesFailed: routinesQuery.isError && !routinesQuery.data,
    retry: () => { void blocksQuery.refetch(); void routinesQuery.refetch(); },
  };
}

type TodayPlan = ReturnType<typeof useTodayPlan>;

export function RunningBars() {
  return <span className="wc-eq" aria-hidden="true"><i /><i /><i /></span>;
}

export function BlocksButton({ plan }: { plan: TodayPlan }) {
  const { current, open } = plan;
  const { shown } = useSlidePresence(current);
  const { shown: startedAt } = useSlidePresence(current ? plan.liveFrom(current) : null);
  const elapsed = startedAt == null ? 0 : since(startedAt);
  const clock = fmtClock(elapsed);
  const total = fmtClock((shown?.seconds ?? 0) + elapsed);
  return (
    <div className="wc-blocks" data-on={!!current} data-open={open}>
      <span className="wc-block-details" aria-hidden={!current}>
        {shown && (
          <button
            type="button"
            className="wc-block-stop"
            disabled={!current || plan.busy}
            title={`Stop ${shown.title}`}
            aria-label={`Stop ${shown.title}`}
            onClick={() => { if (current) void plan.toggle(current); }}
          >
            <RunningBars />
            <span className="wc-two"><span>{shown.title}</span><b className="t-num">{clock} <small>{total} total</small></b></span>
          </button>
        )}
      </span>
      <button
        type="button"
        className="wc-block-dropdown"
        onClick={() => plan.setOpen(!open)}
        title="Work blocks and routines"
        aria-label="Work blocks and routines"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <ChevronIcon size={13} down />
      </button>
    </div>
  );
}

function GoButton({ item, live, plan }: { item: PlanItem; live: boolean; plan: TodayPlan }) {
  const label = `${live ? 'Stop' : 'Start'} ${item.title}`;
  return (
    <button type="button" className="wp-go" disabled={plan.busy} title={label} aria-label={label} onClick={() => void plan.toggle(item)}>
      {live ? <StopIcon size={12} /> : <PlayIcon size={12} />}
    </button>
  );
}

const leftToday = (items: PlanItem[]) => (items.length ? `${items.filter((i) => !i.done).length} left today` : '');
// Longer blocks stand taller, so the list reads like the day.
const blockHeight = (min: number | null) => (!min || min < 60 ? 44 : min < 90 ? 52 : min < 120 ? 62 : 72);

/** Today's blocks and routines: a popover under the clock, a bottom sheet on phones. */
export function BlocksPanel({ plan }: { plan: TodayPlan }) {
  const isMobile = useIsMobile();
  const sheet = useSlidePresence(plan.open || null);
  if (!isMobile) return plan.open ? <BlocksList plan={plan} /> : null;
  if (!sheet.shown) return null;
  return createPortal(
    <div className="wp-sheet tl tp" data-closing={sheet.closing || undefined}>
      <button type="button" className="wp-scrim" tabIndex={-1} aria-label="Close" onClick={() => plan.setOpen(false)} />
      <BlocksList plan={plan} />
    </div>,
    document.body,
  );
}

function BlocksList({ plan }: { plan: TodayPlan }) {
  const ref = useRef<HTMLDivElement>(null);
  const { setOpen } = plan;
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setActiveDashboardTab = usePMStore((s) => s.setActiveDashboardTab);

  const openItem = (item: PlanItem) => {
    setOpen(false);
    setActiveDashboardTab(null);
    setActiveTask(item.taskId ?? item.id);
  };
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const el = e.target as Element;
      // The dropdown closes the panel itself.
      if (!ref.current?.contains(el) && !el.closest?.('.wc-blocks')) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [setOpen]);

  const note = (failed: boolean, empty: string) => (
    <p className="wp-note">
      {plan.loading ? 'Loading…' : failed ? <>Couldn’t load these. <button type="button" onClick={plan.retry}>Try again</button></> : empty}
    </p>
  );

  return (
    <div ref={ref} className="wp" role="dialog" aria-label="Work blocks and routines">
      <div className="wp-cols">
        <section>
          <h4><BlocksIcon />Work blocks<span>{leftToday(plan.blocks)}</span></h4>
          {plan.blocks.length === 0 && note(plan.blocksFailed, 'No work blocks today. Add one from the Routines page.')}
          <div className="wp-rail">
            {plan.blocks.map((b) => {
              const live = plan.liveFrom(b) != null;
              return (
                <div key={b.id} className="wp-block" style={{ minHeight: blockHeight(b.minutes) }} data-run={live || undefined} data-done={(b.done && !live) || undefined} data-now={b.now || undefined} data-long={(b.minutes ?? 0) >= 90 || undefined}>
                  <span className="wp-at t-num">{b.startMinute == null ? 'Any time' : formatMinute(b.startMinute)}</span>
                  <i className="wp-dot" aria-hidden="true" />
                  <div className="wp-card">
                    <button type="button" className="wp-text wp-open" onClick={() => openItem(b)}>
                      <span className="wp-name" title={b.title}>{b.title}</span>
                      <span className="wp-meta t-num">
                        {live ? `${fmtClock(plan.secondsOf(b))}${b.minutes ? ` of ${formatTracked(b.minutes * 60)}` : ''}` : planMeta(b)}
                      </span>
                    </button>
                    <GoButton item={b} live={live} plan={plan} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        <section>
          <h4><RepeatIcon />Routines<span>{leftToday(plan.routines)}</span></h4>
          {plan.routines.length === 0 && note(plan.routinesFailed, 'No routines today.')}
          {plan.routines.map((r) => {
            const live = plan.liveFrom(r) != null;
            const done = r.done && !live;
            return (
              <div key={r.id} className="wp-routine" data-run={live || undefined} data-done={done || undefined}>
                <span className="wp-tick" role="img" aria-label={done ? 'Done' : 'Not done yet'}>{done && <CheckIcon size={12} width={2.4} />}</span>
                <button type="button" className="wp-text wp-open" onClick={() => openItem(r)}>
                  <span className="wp-name" title={r.title}>{r.title}</span>
                  <span className="wp-meta t-num">{live ? fmtClock(plan.secondsOf(r)) : planMeta(r)}</span>
                </button>
                <GoButton item={r} live={live} plan={plan} />
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
}
