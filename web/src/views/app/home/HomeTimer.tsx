import { useEffect, useState } from 'react';
import type { TimerType } from '@squadhub/shared';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import { useActiveTimer, useTimeStats, useStartTimer, useStopTimer } from '../../../hooks/useTimer';
import { useTabsStore } from '../../../stores/tabsStore';
import { buildHomeSnapshot } from '../../../lib/tabSnapshots';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import { useIsPartner } from '../../../hooks/useUserType';
import { showToast } from '../../../components/Toast';
import { BlocksButton, BlocksPanel, RunningBars, fmtClock, useTodayPlan } from './HomeBlocks';
import { BreakIcon, NoWorkIcon, PlayIcon, StopIcon } from './homeUi';
import TimeActivityPanel from '../../../components/time-activity/TimeActivityPanel';

/**
 * Hero work-clock for My Home. Surfaces the SAME Work / Break / No-work timers
 * as the user's Daily Check-In → Time Tracking tab: it uses the same per-user
 * timer context the check-in section does ('partners' for partner users,
 * 'teammates' for internal staff — see MainLayout), so a timer started here is
 * the one running there and vice-versa. The day meter fills toward the user's
 * office-hours commitment and ticks live while a timer runs. The Blocks button
 * opens today's work blocks and routines, which start and stop from there.
 */

const TIMERS: { type: TimerType; label: string }[] = [
  { type: 'work', label: 'Work' },
  { type: 'break', label: 'Break' },
  { type: 'no_work', label: 'No work' },
];

const STATUS_TEXT: Record<TimerType, string> = {
  work: 'Working',
  break: 'On a break',
  no_work: 'Off task',
};

/** Compact "4h 32m" — daily totals. */
function fmtDur(total: number): string {
  if (total <= 0) return '0m';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

const ICONS: Record<TimerType, React.ReactNode> = {
  work: <PlayIcon size={15} />,
  break: <BreakIcon />,
  no_work: <NoWorkIcon />,
};

/** The day clock's state and actions, so phones can also show it in their top bar. */
export function useWorkClock() {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  // Match the context the user's own Daily Check-In uses (MainLayout passes
  // 'partners'/'teammates'), so the home clock and the Check-In Time-Tracking
  // tab read and write the same timer.
  const isPartner = useIsPartner();
  const scope = { workspaceId, context: isPartner ? 'partners' : 'teammates' };
  const { data: activeRes } = useActiveTimer(scope);
  const { data: statsRes } = useTimeStats(scope);
  const startTimer = useStartTimer(scope);
  const stopTimer = useStopTimer(scope);

  const activeSession = activeRes?.data?.session as
    | { id: string; timer_type: TimerType; start_time: string }
    | null
    | undefined;
  const activeType = activeSession?.timer_type;
  const plan = useTodayPlan();
  const stats = statsRes?.data;
  const today = stats?.today;
  const office = stats?.office_timing;

  // Tick once a second only while a timer is live, so the clock + meter grow
  // in real time without polling the server.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!activeSession && !plan.current) return;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [activeSession?.id, plan.current?.id]);

  const elapsed = activeSession
    ? Math.max(0, Math.floor((Date.now() - new Date(activeSession.start_time).getTime()) / 1000))
    : 0;

  // Live totals = today's committed seconds + the running session's elapsed.
  const work = (today?.total_work_seconds || 0) + (activeType === 'work' ? elapsed : 0);
  const brk = (today?.total_break_seconds || 0) + (activeType === 'break' ? elapsed : 0);
  const noWork = (today?.total_no_work_seconds || 0) + (activeType === 'no_work' ? elapsed : 0);

  const commitment =
    typeof office?.office_hours_total_seconds === 'number' && office.office_hours_total_seconds > 0
      ? office.office_hours_total_seconds
      : 0;
  const hasCommitment = commitment > 0;
  const tracked = work + brk + noWork;
  const denom = hasCommitment ? commitment : Math.max(tracked, 1);

  // Segments are clamped so the three never overflow 100% of the track.
  const workPct = Math.min((work / denom) * 100, 100);
  const breakPct = Math.min((brk / denom) * 100, 100 - workPct);
  const noWorkPct = Math.min((noWork / denom) * 100, 100 - workPct - breakPct);

  const busy = startTimer.isPending || stopTimer.isPending;
  const handleClick = async (type: TimerType) => {
    if (busy) return;
    const stopping = activeType === type;
    try {
      // Null when the "task timers are running" question was dismissed.
      if (stopping) await stopTimer.mutateAsync(activeSession?.id);
      else if (!(await startTimer.mutateAsync(type))) return;
      // A block is work time: it ends with the work timer or when a break or
      // off-task time starts. Starting a break already asks about task timers,
      // which is what a routine runs on, so those are left to that answer.
      const { current } = plan;
      const workEnds = stopping ? type === 'work' : type !== 'work';
      if (current && workEnds && (current.kind === 'block' || stopping)) await plan.stop(current);
    } catch (err) {
      console.error('Timer start/stop failed:', err);
      showToast('Could not update the timer');
    }
  };

  // Ring = share of the day's commitment already worked (or of everything
  // tracked so far when no commitment is set), so it always has something
  // to show once a timer has run.
  const ringPct = Math.round(hasCommitment ? workPct : tracked > 0 ? (work / tracked) * 100 : 0);

  return {
    workspaceId, context: scope.context, plan, calendarOpen, setCalendarOpen, activeSession, activeType, elapsed,
    work, commitment, hasCommitment, workPct, breakPct, noWorkPct, ringPct, busy, handleClick,
  };
}

type WorkClock = ReturnType<typeof useWorkClock>;

/** The clock card itself: ring, day total, meter and the timer buttons. */
export function WorkClockCard({ clock }: { clock: WorkClock }) {
  const {
    plan, calendarOpen, setCalendarOpen, activeSession, activeType, elapsed,
    work, commitment, hasCommitment, workPct, breakPct, noWorkPct, ringPct, busy, handleClick,
  } = clock;
  return (
    <div className="wc" data-state={activeType || 'idle'} style={{ '--pct': `${ringPct}%` } as React.CSSProperties}>
      <button type="button" className="wc-ring" onClick={() => setCalendarOpen(true)} title="View tracked time calendar" aria-label="View tracked time calendar" aria-haspopup="dialog" aria-expanded={calendarOpen}>
        <span className="t-num">{ringPct}<small>%</small></span>
      </button>

      <div className="wc-body">
        <span className="wc-worked t-num">{fmtDur(work)}<em>{hasCommitment ? `of ${fmtDur(commitment)}` : 'worked'}</em></span>
        <div className="wc-bar" aria-hidden="true">
          <div data-seg="work" style={{ width: `${workPct}%` }} />
          <div data-seg="break" style={{ width: `${breakPct}%` }} />
          <div data-seg="no_work" style={{ width: `${noWorkPct}%` }} />
        </div>
        <span className="wc-status t-num" data-running={!!activeSession}>
          <i aria-hidden="true" />{activeSession ? STATUS_TEXT[activeSession.timer_type] : 'Not tracking'}
        </span>
      </div>

      <div className="wc-ctrls">
        {TIMERS.map((cfg) => {
          const on = activeType === cfg.type;
          return (
            <button
              key={cfg.type}
              type="button"
              data-type={cfg.type}
              data-on={on}
              disabled={busy}
              onClick={() => void handleClick(cfg.type)}
              title={on ? `Stop ${cfg.label.toLowerCase()}` : `Start ${cfg.label.toLowerCase()}`}
              aria-label={on ? `Stop ${cfg.label.toLowerCase()} (${fmtClock(elapsed)})` : `Start ${cfg.label.toLowerCase()}`}
            >
              {on ? (
                <>
                  <RunningBars />
                  <span className="wc-sq"><StopIcon size={12} /></span>
                  <b className="t-num">{fmtClock(elapsed)}</b>
                </>
              ) : (
                <>{ICONS[cfg.type]}{cfg.type === 'work' && <span>{cfg.label}</span>}</>
              )}
            </button>
          );
        })}
        <i className="wc-rule" aria-hidden="true" />
        <BlocksButton plan={plan} />
      </div>
    </div>
  );
}

/** What the clock card opens: today's blocks and the tracked-time calendar. */
export function WorkClockPanels({ clock }: { clock: WorkClock }) {
  const { plan, workspaceId, context, calendarOpen, setCalendarOpen } = clock;
  const calendar = useSlidePresence(calendarOpen || null);
  return (
    <>
      <BlocksPanel plan={plan} />
      {calendar.shown && workspaceId && <TimeActivityPanel closing={calendar.closing} workspaceId={workspaceId} context={context} onClose={() => setCalendarOpen(false)}
        onOpenInTab={() => { setCalendarOpen(false); useTabsStore.getState().openInNewTab(buildHomeSnapshot('time-overview')); }} />}
    </>
  );
}

export default function HomeTimer() {
  const clock = useWorkClock();
  if (!clock.workspaceId) return null;
  return (
    <>
      <WorkClockCard clock={clock} />
      <WorkClockPanels clock={clock} />
    </>
  );
}
