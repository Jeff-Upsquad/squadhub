import ReminderCard, { useCompanionReminders } from './ReminderCard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emitTo } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize, LogicalPosition, currentMonitor } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { openWorkspace } from './services/workspace';
import { useCompanionTaskTimers } from './useCompanionTaskTimers';
import { useAuthStore } from './stores/authStore';
import {
  fetchWorkspaces,
  fetchActiveTimer,
  fetchActiveWorkBlock,
  fetchInProgressTasks,
  fetchTimerStats,
  startTimerSession,
  stopTimerSession,
  timerContextForUserType,
  type ActiveWorkBlock,
  type InProgressTask,
  type TimerType,
  type TimerSession,
  type TimerStats,
} from './services/api';
import { NOW_CHANGED, NOW_REQUEST, STOP_SESSION, swapToAdd, type NowInfo, type PanelTab } from './services/panels';
import { formatDuration } from './timeDuration';
import { PanelHeader, StopButton } from './PanelHeader';
import { PanelIcon } from './PanelIcon';
import { InProgress, type InProgressItem } from './InProgress';

// Window widths: the pill and panel (see panel.css) plus a 16px flare each side.
const PILL_W = 652;
const PANEL_W = 932;
const SHADOW_H = 28; // room under the card for its shadow
const WEB_URL = 'https://squadhub.in';

// Poll cadence mirrors the web app (active every 20s, stats every 60s) so the
// notch reflects whatever work/break/no-work session the user is running in
// SquadHub, with a 1s local tick for the live clock between polls.
const ACTIVE_POLL_MS = 10_000;
const STATS_POLL_MS = 60_000;
const MARK_SECONDS = 1800; // surface the notch at each 30-minute mark
const AUTO_HIDE_MS = 8_000;

type View = 'collapsed' | 'expanded';

const MODE_META: Record<TimerType, { label: string; tag: string; color: string; status: string }> = {
  work: { label: 'Work', tag: 'WORK', color: '#39c66b', status: 'Working' },
  break: { label: 'Break', tag: 'BREAK', color: '#ffb340', status: 'On a break' },
  no_work: { label: 'No work', tag: 'OFF', color: '#ff453a', status: 'Off task' },
};
const MODES: TimerType[] = ['work', 'break', 'no_work'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
/** The open panel shows h:mm:ss; the collapsed task wing uses m:ss below an hour. */
function formatClock(totalSeconds: number, compact = false): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return compact && h === 0 ? `${pad(m)}:${pad(sec)}` : `${h}:${pad(m)}:${pad(sec)}`;
}
function startClockLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

/** Let React commit first. Not requestAnimationFrame: it is paused while hidden. */
const nextRender = () => new Promise<void>((resolve) => window.setTimeout(resolve, 16));

export default function Notch() {
  const win = useMemo(() => getCurrentWindow(), []);
  const authHydrated = useAuthStore((s) => s.hydrated);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const userId = useAuthStore((s) => s.userId);

  const { reminder, dismiss: dismissReminder } = useCompanionReminders(isAuthenticated && authHydrated);
  const [view, setView] = useState<View>('collapsed');
  const [session, setSession] = useState<TimerSession | null>(null);
  const [stats, setStats] = useState<TimerStats | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [synced, setSynced] = useState(false);
  const taskTimers = useCompanionTaskTimers();
  const [activeWorkBlock, setActiveWorkBlock] = useState<ActiveWorkBlock | null>(null);
  const [inProgress, setInProgress] = useState<InProgressTask[]>([]);
  const [taskPickerOpen, setTaskPickerOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const taskMarks = useRef(new Map<string, number>());
  // The timer shows what is running, else the first paused task; the rest wait
  // in the In progress list below it.
  const mainTimers = useMemo(() => {
    const running = taskTimers.timers.filter(t => t.status === 'running');
    return running.length ? running : taskTimers.timers.slice(0, 1);
  }, [taskTimers.timers]);
  const task = mainTimers[0];
  const taskSeconds = task ? task.elapsedSeconds + (task.status === 'running'
    ? Math.max(0, Math.floor((now - task.sampledAt) / 1000)) : 0) : 0;
  const blockStartedAt = activeWorkBlock ? Date.parse(activeWorkBlock.run.started_at) : NaN;
  const blockTask = activeWorkBlock && !activeWorkBlock.run.ended_at && Number.isFinite(blockStartedAt)
    ? activeWorkBlock.task : null;
  const blockSeconds = Math.max(0, Math.floor((now - blockStartedAt) / 1000));

  // Resolved once per run: the workspace + context whose timer we mirror.
  const scopeRef = useRef<{ workspaceId: string; context: string } | null>(null);
  // Per-session 30-minute mark bookkeeping: the highest mark already surfaced,
  // seeded from the first poll so we never fire retroactively on launch.
  const markRef = useRef<{ sessionId: string | null; lastMark: number }>({ sessionId: null, lastMark: 0 });
  // The id of the last session we auto-surfaced the pill for, so a brand-new
  // session pops once (not on every poll) and the launch poll never pops.
  const seenSessionRef = useRef<string | null | undefined>(undefined);
  const autoHideRef = useRef<number | null>(null);
  const viewRef = useRef<View>('collapsed');
  viewRef.current = view;
  const onScreenRef = useRef(false);

  // ── window placement (top-center, hanging from the notch) ──────────────────
  const place = useCallback(async (w: number, h: number) => {
    try {
      await win.setSize(new LogicalSize(w, h));
      const mon = await currentMonitor();
      if (mon) {
        const sf = mon.scaleFactor || 1;
        const screenW = mon.size.width / sf;
        const x = mon.position.x / sf + Math.max(0, Math.round((screenW - w) / 2));
        await win.setPosition(new LogicalPosition(x, mon.position.y / sf));
      }
    } catch {
      /* placement is best-effort */
    }
  }, [win]);

  const cancelAutoHide = useCallback(() => {
    if (autoHideRef.current != null) {
      clearTimeout(autoHideRef.current);
      autoHideRef.current = null;
    }
  }, []);

  // The visible card (pill when collapsed, panel when expanded). Only one is
  // mounted at a time; the entrance/exit animation plays on this element.
  const cardRef = useRef<HTMLElement | null>(null);

  /** Size the window to whatever the card currently needs. */
  const fit = useCallback(async () => {
    const el = cardRef.current;
    if (el) await place(el.classList.contains('cw-pill') ? PILL_W : PANEL_W, el.offsetHeight + SHADOW_H);
  }, [place]);

  const ANIM_OUT_MS = 340;
  const exitTimerRef = useRef<number | null>(null);
  const cancelExit = useCallback(() => {
    if (exitTimerRef.current != null) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    cardRef.current?.classList.remove('sh-out');
  }, []);

  /** Restart the drop-in animation on the current card (runs after React paints). */
  const playEnter = useCallback(() => {
    requestAnimationFrame(() => {
      const el = cardRef.current;
      if (!el) return;
      el.classList.remove('sh-out', 'sh-in');
      void el.offsetWidth; // force reflow so the animation restarts on re-show
      el.classList.add('sh-in');
    });
  }, []);

  const dismiss = useCallback(() => {
    cancelAutoHide();
    onScreenRef.current = false;
    const el = cardRef.current;
    if (!el) {
      void win.hide();
      return;
    }
    el.classList.remove('sh-in');
    void el.offsetWidth;
    el.classList.add('sh-out');
    if (exitTimerRef.current != null) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      void win.hide();
    }, ANIM_OUT_MS);
  }, [cancelAutoHide, win]);

  const surface = useCallback(
    async (nextView: View, { autoHide = false, animate = true } = {}) => {
      cancelAutoHide();
      cancelExit();
      onScreenRef.current = true;
      setView(nextView);
      await nextRender();
      await fit();
      try {
        await invoke('notch_show');
      } catch {
        await win.show().catch(() => {});
      }
      if (animate) playEnter();
      if (autoHide) {
        autoHideRef.current = window.setTimeout(() => {
          autoHideRef.current = null;
          // Only auto-hide if the user hasn't expanded it in the meantime.
          if (viewRef.current === 'collapsed') dismiss();
        }, AUTO_HIDE_MS);
      }
    },
    [cancelAutoHide, cancelExit, fit, win, playEnter, dismiss],
  );

  const expand = useCallback(() => void surface('expanded'), [surface]);

  useEffect(() => {
    scopeRef.current = null;
    seenSessionRef.current = undefined;
    markRef.current = { sessionId: null, lastMark: 0 };
    taskMarks.current.clear();
    setSession(null);
    setStats(null);
    setActiveWorkBlock(null);
    setInProgress([]);
    setActionError(null);
    invoke('set_timer_title', { title: '' }).catch(() => {});
  }, [userId]);

  // ── resolve scope + hydrate auth ───────────────────────────────────────────
  useEffect(() => {
    useAuthStore.getState().hydrate();
  }, []);

  const resolveScope = useCallback(async (): Promise<{ workspaceId: string; context: string } | null> => {
    if (scopeRef.current) return scopeRef.current;
    try {
      const ownerId = useAuthStore.getState().userId;
      const workspaces = await fetchWorkspaces();
      if (ownerId !== useAuthStore.getState().userId) return null;
      const wid = workspaces[0]?.id;
      if (!wid) return null;
      const context = timerContextForUserType(useAuthStore.getState().userType);
      scopeRef.current = { workspaceId: wid, context };
      return scopeRef.current;
    } catch {
      return null;
    }
  }, []);

  // ── polling loops ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!authHydrated || !isAuthenticated) return;
    const controller = new AbortController();
    let fetching = false;
    const refresh = async () => {
      if (fetching || controller.signal.aborted) return;
      fetching = true;
      try {
        const block = await fetchActiveWorkBlock(controller.signal);
        if (!controller.signal.aborted && userId === useAuthStore.getState().userId) {
          setActiveWorkBlock(block);
        }
      } catch {
        // Keep the last known timer during a connection failure and retry on the next poll.
      } finally {
        fetching = false;
      }
    };
    void refresh();
    const interval = window.setInterval(refresh, ACTIVE_POLL_MS);
    const unlisten = [win.listen('notch:show', refresh), win.listen('notch:expand', refresh)];
    return () => {
      controller.abort();
      window.clearInterval(interval);
      for (const listener of unlisten) void listener.then(remove => remove());
    };
  }, [authHydrated, isAuthenticated, userId, win]);

  const pollActive = useCallback(async () => {
    if (!useAuthStore.getState().accessToken) return;
    const ownerId = useAuthStore.getState().userId;
    const scope = await resolveScope();
    if (!scope) return;
    try {
      const res = await fetchActiveTimer(scope.workspaceId, scope.context);
      if (ownerId === useAuthStore.getState().userId) {
        setSession(res.session);
        setSynced(true);
      }
    } catch {
      setSynced(false); // keep last known state; next tick retries
    }
  }, [resolveScope]);

  const pollStats = useCallback(async () => {
    if (!useAuthStore.getState().accessToken) return;
    const ownerId = useAuthStore.getState().userId;
    const scope = await resolveScope();
    if (!scope) return;
    try {
      const nextStats = await fetchTimerStats(scope.workspaceId, scope.context);
      if (ownerId === useAuthStore.getState().userId) setStats(nextStats);
    } catch {
      /* non-critical */
    }
  }, [resolveScope]);

  const pollInProgress = useCallback(async () => {
    if (!useAuthStore.getState().accessToken) return;
    const ownerId = useAuthStore.getState().userId;
    try {
      const tasks = await fetchInProgressTasks();
      if (ownerId === useAuthStore.getState().userId) setInProgress(tasks);
    } catch {
      /* keep the last list; the next pass retries */
    }
  }, []);

  // Kept fresh only while the panel is up; `view` stays expanded once hidden.
  useEffect(() => {
    if (!authHydrated || !isAuthenticated || view !== 'expanded') return;
    void pollInProgress();
    const id = window.setInterval(() => { if (onScreenRef.current) void pollInProgress(); }, STATS_POLL_MS);
    return () => window.clearInterval(id);
  }, [authHydrated, isAuthenticated, userId, view, pollInProgress]);

  useEffect(() => {
    if (!authHydrated || !isAuthenticated) return;
    void pollActive();
    void pollStats();
    const a = window.setInterval(() => void pollActive(), ACTIVE_POLL_MS);
    const s = window.setInterval(() => void pollStats(), STATS_POLL_MS);
    // Tick on each wall-clock second boundary; a free-running 1s interval
    // drifts against the floored clock and visibly skips seconds.
    let t = 0;
    const tick = () => {
      setNow(Date.now());
      t = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    tick();
    return () => {
      window.clearInterval(a);
      window.clearInterval(s);
      window.clearTimeout(t);
    };
  }, [authHydrated, isAuthenticated, userId, pollActive, pollStats]);

  // ── derived live values ─────────────────────────────────────────────────────
  const elapsed = session ? Math.max(0, Math.floor((now - new Date(session.start_time).getTime()) / 1000)) : 0;
  const mode: TimerType | null = session?.timer_type ?? null;
  const meta = mode ? MODE_META[mode] : null;

  // ── react to timer state: menu-bar title, auto-surface, 30-min marks ────────
  useEffect(() => {
    if (!session || !meta) {
      // No running session → clear the tray clock and hide the notch.
      invoke('set_timer_title', { title: task?.status === 'running' ? `TASK ${formatClock(taskSeconds)}` : '' }).catch(() => {});
      if (seenSessionRef.current !== null && !task) {
        seenSessionRef.current = null;
        dismiss();
      }
      markRef.current = { sessionId: null, lastMark: 0 };
      return;
    }

    // Live menu-bar clock, e.g. "WORK 1:23:45".
    invoke('set_timer_title', { title: `${meta.tag} ${formatClock(elapsed)}` }).catch(() => {});

    // Seed 30-minute marks on first sight of a session so we never fire for time
    // that elapsed before the companion was watching (e.g. right after launch).
    if (markRef.current.sessionId !== session.id) {
      markRef.current = { sessionId: session.id, lastMark: Math.floor(elapsed / MARK_SECONDS) };
    } else {
      const mark = Math.floor(elapsed / MARK_SECONDS);
      if (mark > markRef.current.lastMark) {
        markRef.current.lastMark = mark;
        const mins = mark * 30;
        invoke('send_notification', {
          title: `${meta.status} · ${formatClock(elapsed)}`,
          body: `You've been ${meta.status.toLowerCase()} for ${mins} minutes. Keep going or take a break.`,
          url: `${WEB_URL}/app`,
        }).catch(() => {});
        void surface('collapsed', { autoHide: true });
      }
    }

    // A newly-started session (not the launch poll) pops the pill briefly.
    if (seenSessionRef.current === undefined) {
      seenSessionRef.current = session.id; // launch: adopt silently
    } else if (seenSessionRef.current !== session.id) {
      seenSessionRef.current = session.id;
      void surface('collapsed', { autoHide: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.timer_type, elapsed, task?.taskId, task?.status, taskSeconds]);

  useEffect(() => {
    for (const timer of taskTimers.timers) {
      const seconds = timer.elapsedSeconds + (timer.status === 'running'
        ? Math.max(0, Math.floor((now - timer.sampledAt) / 1000)) : 0);
      const mark = Math.floor(seconds / MARK_SECONDS);
      const previous = taskMarks.current.get(timer.sessionId);
      taskMarks.current.set(timer.sessionId, Math.max(previous ?? 0, mark));
      if (previous != null && mark > previous && timer.status === 'running') {
        invoke('send_notification', {
          title: `${timer.taskTitle} · ${formatClock(seconds)}`,
          body: `This task timer has reached ${mark * 30} minutes.`,
          url: `${WEB_URL}/app`,
        }).catch(() => {});
        void surface('collapsed', { autoHide: true });
      }
    }
  }, [taskTimers.timers, now, surface]);

  // ── react to Rust events (tray click / menu) ────────────────────────────────
  useEffect(() => {
    const unexpand = win.listen<{ swap?: boolean } | null>('notch:expand', ({ payload }) => {
      void useAuthStore.getState().hydrate();
      if (viewRef.current === 'expanded') void pollInProgress(); // else the effect above does
      void surface('expanded', { animate: !payload?.swap });
    });
    return () => {
      void unexpand.then((f) => f());
    };
  }, [win, surface, pollInProgress]);

  // Click-away dismiss (menu-bar popover behaviour). Once the notch covers the
  // tray it can't be toggled from there, so losing focus hides it — the menu-bar
  // clock stays as the always-on indicator. A short defer swallows the transient
  // blur that fires as the panel is first ordered front.
  useEffect(() => {
    let t: number | null = null;
    const un = win.onFocusChanged(({ payload: focused }) => {
      if (focused) {
        if (t != null) { clearTimeout(t); t = null; }
      } else {
        if (t != null) clearTimeout(t);
        t = window.setTimeout(() => {
          t = null;
          dismiss();
        }, 180);
      }
    });
    return () => {
      if (t != null) clearTimeout(t);
      void un.then((f) => f());
    };
  }, [win, dismiss]);

  // The timer behaves like a hover card: once the pointer has been over the
  // panel, moving off it closes it. Add task / Tray keep click-away only.
  const hoverArmedRef = useRef(false);
  const leaveTimerRef = useRef<number | null>(null);
  const hoverCloses = view === 'expanded' && !taskPickerOpen && !busy;
  const clearLeave = useCallback(() => {
    if (leaveTimerRef.current != null) { clearTimeout(leaveTimerRef.current); leaveTimerRef.current = null; }
  }, []);
  useEffect(() => {
    hoverArmedRef.current = false;
    clearLeave();
  }, [view, clearLeave]);
  const onPanelEnter = useCallback(() => { hoverArmedRef.current = true; clearLeave(); }, [clearLeave]);
  const onPanelLeave = useCallback(() => {
    if (!hoverCloses || !hoverArmedRef.current) return;
    clearLeave();
    leaveTimerRef.current = window.setTimeout(() => { leaveTimerRef.current = null; dismiss(); }, 250);
  }, [hoverCloses, clearLeave, dismiss]);
  useEffect(() => clearLeave, [clearLeave]);

  // Esc dismisses the notch whenever it's key (works regardless of focus).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dismiss]);

  // ── actions ─────────────────────────────────────────────────────────────────
  const switchMode = useCallback(
    async (next: TimerType) => {
      if (busy || next === mode) return;
      const scope = await resolveScope();
      if (!scope) return;
      setBusy(true);
      setActionError(null);
      try {
        if (next !== 'work' && taskTimers.timers.some(t => t.status === 'running')) {
          await taskTimers.control('pause_all');
        }
        const s = await startTimerSession(next, scope.workspaceId, scope.context);
        setSession(s);
        markRef.current = { sessionId: s.id, lastMark: 0 };
        seenSessionRef.current = s.id;
        void pollStats();
      } catch (error) {
        setActionError(error instanceof Error ? error.message : 'Could not switch timers.');
      } finally {
        setBusy(false);
      }
    },
    [busy, mode, resolveScope, pollStats, taskTimers.timers, taskTimers.control],
  );

  const stopAll = useCallback(async () => {
    if (busy || !session) return;
    const scope = await resolveScope();
    if (!scope) return;
    setBusy(true);
    setActionError(null);
    try {
      await stopTimerSession(session.id, scope.workspaceId, scope.context);
      setSession(null);
      void pollStats();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not stop the timer.');
    } finally {
      setBusy(false);
    }
  }, [busy, session, resolveScope, pollStats]);

  // Add task and Tray are drawn by the quick-add window, in this same spot.
  const openTab = useCallback((next: PanelTab) => {
    if (next === 'timer') return;
    cancelAutoHide();
    onScreenRef.current = false;
    void swapToAdd(next).then(() => win.hide()).catch(() => {});
  }, [cancelAutoHide, win]);

  const openSquadHub = useCallback(() => { void openWorkspace(); dismiss(); }, [dismiss]);

  // The Tray shows (and can stop) this session from the other window.
  const nowInfo = useMemo<NowInfo | null>(
    () => (session && meta ? { status: meta.status, color: meta.color, startedAt: session.start_time } : null),
    [session, meta],
  );
  const stopAllRef = useRef(stopAll);
  stopAllRef.current = stopAll;
  useEffect(() => {
    const publish = () => void emitTo('quickadd', NOW_CHANGED, nowInfo).catch(() => {});
    publish();
    const unlisten = win.listen(NOW_REQUEST, publish);
    return () => void unlisten.then((f) => f());
  }, [win, nowInfo]);
  useEffect(() => {
    const unlisten = win.listen(STOP_SESSION, () => void stopAllRef.current());
    return () => void unlisten.then((f) => f());
  }, [win]);

  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const controlTask = async (action: 'start' | 'pause' | 'resume' | 'stop', taskId = task?.taskId, { only = false } = {}) => {
    if (!taskId || busy) return;
    setBusy(true);
    setBusyTaskId(taskId);
    setActionError(null);
    try {
      if (only && taskTimers.timers.some(t => t.status === 'running')) await taskTimers.control('pause_all');
      await taskTimers.control(action, taskId);
      await pollActive();
      await Promise.all([pollStats(), pollInProgress()]);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not update the task timer.');
    } finally { setBusy(false); setBusyTaskId(null); }
  };
  const secondsFor = (timer: (typeof taskTimers.timers)[number]) => timer.elapsedSeconds + (timer.status === 'running'
    ? Math.max(0, Math.floor((now - timer.sampledAt) / 1000)) : 0);

  // Paused tasks lead the list; each keeps showing the clock it will resume.
  const waiting = taskTimers.timers.filter((t) => !mainTimers.includes(t));
  const timed = new Set(taskTimers.timers.map((t) => t.taskId));
  const inProgressItems: InProgressItem[] = [
    ...waiting.map((t) => ({
      id: t.taskId, title: t.taskTitle, listName: t.listName ?? null, seconds: t.elapsedSeconds, paused: true,
      due: inProgress.find((x) => x.id === t.taskId)?.due_date ?? null,
    })),
    ...inProgress.filter((t) => !timed.has(t.id)).map((t) => ({
      id: t.id, title: t.title, listName: t.list_name, seconds: t.time_tracked, paused: false, due: t.due_date,
    })),
  ];
  const startItem = (item: InProgressItem, only = false) => void controlTask(item.paused ? 'resume' : 'start', item.id, { only });
  const openTask = (item: InProgressItem) => { void openWorkspace(`/app?open_task=${item.id}`); dismiss(); };

  // ── Today totals (today's logged + the live current segment) ────────────────
  const today = stats?.today;
  const liveFor = (t: TimerType) => (mode === t ? elapsed : 0);
  const workSec = (today?.total_work_seconds || 0) + liveFor('work');
  const breakSec = (today?.total_break_seconds || 0) + liveFor('break');
  const offSec = (today?.total_no_work_seconds || 0) + liveFor('no_work');
  const totals: Record<TimerType, number> = { work: workSec, break: breakSec, no_work: offSec };

  useEffect(() => { if (reminder) void surface('expanded'); }, [reminder?.id, surface, view]);

  // Rows, errors and the reminder all change the card's height; follow it.
  const cardKey = reminder ? 'reminder' : view;
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => void fit());
    observer.observe(el);
    return () => observer.disconnect();
  }, [cardKey, fit]);

  if (reminder) {
    return (
      <div className="cw cw-root">
        <div className="cw-panel" ref={cardRef as any}>
          <ReminderCard key={reminder.id} reminder={reminder} dismiss={dismissReminder} />
        </div>
      </div>
    );
  }

  // ── render: collapsed pill ──────────────────────────────────────────────────
  if (view === 'collapsed') {
    const primaryTask = task?.status === 'running' || !blockTask ? task : null;
    const moreTimers = mainTimers.length + Number(!!blockTask) - 1;
    return (
      <div className="cw cw-root">
        <button type="button" ref={cardRef as any} className="cw-pill" onClick={expand} title="Open timer">
          <span className="cw-wing">
            <i className="cw-pulse" data-run={primaryTask?.status === 'running' || !!blockTask} />
            <b>{primaryTask?.taskTitle ?? blockTask?.title ?? meta?.status ?? 'No timer'}</b>
          </span>
          <span className="cw-notch-gap" />
          <span className="cw-wing cw-wing-right">
            {moreTimers > 0 && <em>+{moreTimers}</em>}
            <strong>{primaryTask ? formatClock(taskSeconds, true) : blockTask ? formatClock(blockSeconds, true) : meta ? formatClock(elapsed, true) : '—'}</strong>
          </span>
        </button>
      </div>
    );
  }

  // ── render: expanded timer panel ────────────────────────────────────────────
  const controlsOff = busy || !taskTimers.available;
  const several = mainTimers.length > 1;
  const syncLabel = synced ? 'Synced' : 'Not synced';

  return (
    <div className="cw cw-root">
      <div className="cw-panel" ref={cardRef as any} onMouseEnter={onPanelEnter} onMouseMove={onPanelEnter} onMouseLeave={onPanelLeave}>
        <PanelHeader tab="timer" onTab={openTab} onCollapse={() => void surface('collapsed')} collapseLabel="Collapse">
          <span className="cw-sync">{session ? `Since ${startClockLabel(session.start_time)} · ${syncLabel}` : syncLabel}</span>
          {session && <StopButton disabled={busy} onClick={() => void stopAll()} />}
        </PanelHeader>

        {actionError && <div className="cw-error cw-error-row" role="alert">{actionError}</div>}

        <div className="cw-timer">
          <div className="cw-task">
            {several ? (
                <ul className="cw-rows" aria-label="Task timers">
                  {mainTimers.map((timer) => {
                    const secs = secondsFor(timer);
                    const running = timer.status === 'running';
                    return (
                      <li key={timer.taskId} className="cw-row" data-run={running} data-busy={busyTaskId === timer.taskId}>
                        <button type="button" className="cw-play small" data-run={running} disabled={controlsOff}
                          onClick={() => void controlTask(running ? 'pause' : 'resume', timer.taskId)}
                          title={running ? 'Pause' : 'Resume'} aria-label={`${running ? 'Pause' : 'Resume'} ${timer.taskTitle}`}>
                          <PanelIcon name={running ? 'pause' : 'play'} size={13} />
                        </button>
                        <div className="cw-task-info">
                          <b title={timer.taskTitle}>{timer.taskTitle}</b>
                          <TaskMeta listName={timer.listName} estimateSeconds={timer.estimateSeconds} />
                          {timer.estimateSeconds ? <Progress seconds={secs} estimate={timer.estimateSeconds} /> : null}
                        </div>
                        <strong>{formatClock(secs, true)}</strong>
                        <button type="button" className="cw-round filled stop" disabled={controlsOff}
                          onClick={() => void controlTask('stop', timer.taskId)}
                          title="Stop and log time" aria-label={`Stop ${timer.taskTitle} and log time`}>
                          <PanelIcon name="stop" size={13} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
            ) : task ? (
              <>
                <div className="cw-task-main">
                  <button type="button" className="cw-play" data-run={task.status === 'running'} disabled={controlsOff}
                    onClick={() => void controlTask(task.status === 'running' ? 'pause' : 'resume')}
                    title={task.status === 'running' ? 'Pause' : 'Resume'} aria-label={task.status === 'running' ? 'Pause task timer' : 'Resume task timer'}>
                    <PanelIcon name={task.status === 'running' ? 'pause' : 'play'} size={22} />
                  </button>
                  <div className="cw-task-info">
                    <b title={task.taskTitle}>{task.taskTitle}</b>
                    <TaskMeta listName={task.listName} estimateSeconds={task.estimateSeconds} />
                  </div>
                  <strong className="cw-clock">{formatClock(taskSeconds)}</strong>
                  <button type="button" className="cw-round filled large stop" disabled={controlsOff}
                    onClick={() => void controlTask('stop')} title="Stop and log time" aria-label="Stop task timer and log time">
                    <PanelIcon name="stop" size={14} />
                  </button>
                  <button type="button" className="cw-round filled large" disabled={busy} title="Switch task" aria-label="Switch task"
                    aria-expanded={taskPickerOpen} onClick={() => setTaskPickerOpen(v => !v)}>
                    <PanelIcon name="switch" />
                  </button>
                </div>
                {task.estimateSeconds ? (
                  <div className="cw-estimate">
                    <Progress seconds={taskSeconds} estimate={task.estimateSeconds} />
                    <span>{remainingLabel(taskSeconds, task.estimateSeconds)}</span>
                  </div>
                ) : null}
                {taskPickerOpen && (
                  <div className="cw-popover" aria-label="Switch task">
                    <small>Switch task</small>
                    {inProgressItems.slice(0, 5).map(item => (
                      <button type="button" key={item.id} disabled={controlsOff} onClick={() => { setTaskPickerOpen(false); startItem(item, true); }}>
                        <b>{item.title}</b><em>{item.paused ? 'Paused' : formatDuration(Math.round(item.seconds / 60))}</em>
                      </button>
                    ))}
                    <button type="button" onClick={openSquadHub}>
                      <b>Choose another task in SquadHub</b><PanelIcon name="external" size={15} />
                    </button>
                  </div>
                )}
              </>
            ) : !blockTask && (
              <div className="cw-empty">
                <b>{taskTimers.available ? 'No task timer running' : 'Connect your task timers'}</b>
                <p>{taskTimers.available
                  ? inProgressItems.length ? 'Pick one below, or start from SquadHub.'
                    : 'Start one from a task in SquadHub, or use “Start timer” when adding a task.'
                  : 'Open SquadHub in your browser to see and control your task timers here.'}</p>
                <button type="button" className="cw-pillbtn" onClick={openSquadHub}>
                  Open SquadHub <PanelIcon name="external" size={15} />
                </button>
              </div>
            )}
            {blockTask && (
              <div className="cw-row cw-block" data-run="true">
                <i className="cw-pulse" data-run="true" aria-hidden />
                <div className="cw-task-info">
                  <b title={blockTask.title}>{blockTask.title}</b>
                  <span className="cw-meta">Time block</span>
                </div>
                <strong>{formatClock(blockSeconds, true)}</strong>
              </div>
            )}
          </div>

          <div className="cw-modes" data-tall={several || (!!task && !!blockTask)}
            style={{ gridTemplateColumns: MODES.map((m) => (m === mode ? '138px' : 'minmax(0, 1fr)')).join(' ') }}>
            {MODES.map((m) => {
              const total = formatDuration(Math.round(totals[m] / 60));
              return (
                <button key={m} type="button" className="cw-mode" aria-pressed={mode === m} disabled={busy} onClick={() => void switchMode(m)}>
                  <span><i className="cw-dot" style={{ background: MODE_META[m].color }} />{MODE_META[m].label}</span>
                  <strong>{mode === m ? formatClock(elapsed) : total}</strong>
                  <small>{mode === m ? `${total} today` : 'today'}</small>
                </button>
              );
            })}
          </div>
        </div>

        <InProgress items={inProgressItems} disabled={controlsOff} busyId={busyTaskId}
          onStart={(item) => startItem(item)} onStop={(item) => void controlTask('stop', item.id)}
          onOpen={openTask} onOpenAll={openSquadHub} />
      </div>
    </div>
  );
}

function TaskMeta({ listName, estimateSeconds }: { listName?: string | null; estimateSeconds?: number | null }) {
  return (
    <span className="cw-meta">
      {listName || 'SquadHub task'}
      {estimateSeconds ? ` · est. ${formatDuration(Math.round(estimateSeconds / 60))}` : ''}
    </span>
  );
}

function Progress({ seconds, estimate }: { seconds: number; estimate: number }) {
  return (
    <div className="cw-progress" role="progressbar" aria-label="Time against estimate"
      aria-valuemin={0} aria-valuemax={estimate} aria-valuenow={Math.min(seconds, estimate)}>
      <i style={{ width: `${Math.min(100, (seconds / estimate) * 100)}%` }} />
    </div>
  );
}

function remainingLabel(seconds: number, estimate: number): string {
  const minutes = formatDuration(Math.round(Math.abs(estimate - seconds) / 60));
  return seconds > estimate ? `${minutes} over` : `${minutes} left`;
}
