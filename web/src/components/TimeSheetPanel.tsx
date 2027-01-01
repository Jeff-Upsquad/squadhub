import { useCallback, useEffect, useMemo, useState } from 'react';
import type { TaskTimeEntry } from '@squadhub/shared';
import { usePMStore } from '../stores/pmStore';
import { useMyTimeEntries } from '../hooks/useTaskTimeEntries';
import { useParallelTimers } from '../hooks/useParallelTimers';
import { formatTracked, formatClock, formatTimeRange, formatDateHeader, toLocalDateKey } from '../lib/formatDuration';
import { QIcon, flag } from './qx';
import RailCard from './qx/RailCard';
import '../styles/screens/rail-time.css';

/** Time sheet: the timers running now and what was logged each day. */
export default function TimeSheetPanel({ onClose }: { onClose: () => void }) {
  const { data: entries, isLoading } = useMyTimeEntries(true);
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const { timers, requestStartTimer, stopTimer } = useParallelTimers();
  const [now, setNow] = useState(() => Date.now());

  // One shared tick drives every running timer.
  useEffect(() => {
    if (!timers.length) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timers.length]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      // The rail button closes the card by itself.
      if (!target.closest('.ztm, [data-tip-anchor="rail.timesheet"]')) onClose();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [onClose]);

  const days = useMemo(() => {
    const byDate = new Map<string, TaskTimeEntry[]>();
    for (const e of consolidateEntries(entries ?? [])) {
      if (!e.task) continue;
      const key = toLocalDateKey(e.started_at);
      byDate.set(key, [...(byDate.get(key) ?? []), e]);
    }
    return Array.from(byDate, ([key, items]) => ({ key, items, seconds: items.reduce((sum, e) => sum + e.duration_seconds, 0) }));
  }, [entries]);

  const openTask = useCallback((taskId: string) => { setActiveTask(taskId); onClose(); }, [setActiveTask, onClose]);
  const elapsed = (startedAt: number) => formatClock(Math.max(0, Math.floor((now - startedAt) / 1000)));
  const [main, ...others] = timers;

  return (
    <RailCard title="Time sheet" look="qx-rtm" className="ztm" onClose={onClose}>
      <div className="zb sc">
        {main && (
          <article className="zy">
            <small>Main timer</small>
            <button type="button" className="zy-n el" title="Open task" onClick={() => openTask(main.taskId)}>{main.taskTitle}</button>
            <div className="r1">
              <strong>{elapsed(main.startedAt)}</strong>
              <button type="button" className="stp" onClick={() => stopTimer(main.taskId)}><QIcon n="stop" s={11} />Stop</button>
            </div>
            {others.map((t) => (
              <div key={t.taskId} className="r2">
                <div>
                  <small>Second timer</small>
                  <button type="button" className="zy-n el" title="Open task" onClick={() => openTask(t.taskId)}>{t.taskTitle}</button>
                </div>
                <strong>{elapsed(t.startedAt)}</strong>
                <button type="button" className="stp" title="Stop" aria-label={`Stop ${t.taskTitle}`} onClick={() => stopTimer(t.taskId)}><QIcon n="stop" s={11} /></button>
              </div>
            ))}
          </article>
        )}
        {isLoading && <div className="zn">Loading…</div>}
        {!isLoading && !days.length && !main && <div className="zn"><b>No time logged yet</b>Start a timer on a task and it shows up here.</div>}
        {days.map((day) => (
          <section key={day.key} className="zdy">
            <header>{formatDateHeader(day.key)}<b>{formatTracked(day.seconds) || '0m'}</b></header>
            {day.items.map((entry) => (
              <EntryRow
                key={entry.id} entry={entry} onOpen={openTask}
                running={timers.some((t) => t.taskId === entry.task?.id)}
                // With a timer already running, this asks whether to add a second one.
                onPlay={() => { const t = entry.task!; void requestStartTimer({ taskId: t.id, taskTitle: t.title, listId: t.list_id, baseTracked: t.time_tracked || 0 }); }}
              />
            ))}
          </section>
        ))}
      </div>
    </RailCard>
  );
}

function howLogged(entry: TaskTimeEntry) {
  const how = entry.source === 'manual' ? 'Added by hand'
    : entry.source === 'work_block' ? 'Work block'
    // "9:10 – 9:42 AM": the first AM/PM is left out when both are the same.
    : formatTimeRange(entry.started_at, entry.stopped_at).replace(/^(\S+)\s(AM|PM) – (.*\2)$/i, '$1 – $3');
  return entry.edited_at ? `${how}, edited` : how;
}

function EntryRow({ entry, running, onOpen, onPlay }: {
  entry: TaskTimeEntry; running: boolean; onOpen: (taskId: string) => void; onPlay: () => void;
}) {
  const task = entry.task!;
  const place = [task.space?.name, task.folder?.name, task.list?.name].filter(Boolean).join(' › ');
  const playLabel = running ? 'Timer is running' : 'Start timer again';
  return <>
    <div className="ze">
      <button type="button" className="ze-n" title="Open task" onClick={() => onOpen(task.id)}>
        <b className="el">{task.title}</b>
        {place && <small className="el">{place}</small>}
        {task.parent_task && <small className="el">Part of {task.parent_task.title}</small>}
        <small title={entry.edited_at ? `Edited ${new Date(entry.edited_at).toLocaleString()}` : undefined}>{howLogged(entry)}</small>
      </button>
      <strong data-neg={flag(entry.duration_seconds < 0)}>{formatTracked(entry.duration_seconds) || '–'}</strong>
      {entry.source !== 'work_block' && (
        <button type="button" className="ply" title={playLabel} aria-label={playLabel} aria-disabled={running} onClick={() => { if (!running) onPlay(); }}><QIcon n="play" s={12} /></button>
      )}
    </div>
    {entry.source === 'work_block' && !!entry.children?.length && (
      <div className="zk">
        {entry.children.map((c) => (
          <button key={c.task_id} type="button" data-d={flag(c.completed)} title="Open task" onClick={() => onOpen(c.task_id)}>
            <span className="el">{c.title}</span>{c.completed && <QIcon n="check" s={14} w={2.6} />}<span>{c.seconds > 0 ? formatTracked(c.seconds) : ''}</span>
          </button>
        ))}
      </div>
    )}
  </>;
}

function consolidateEntries(entries: TaskTimeEntry[]): TaskTimeEntry[] {
  if (!entries || entries.length <= 1) return entries || [];
  const sorted = [...entries].sort(
    (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
  );
  const merged: TaskTimeEntry[] = [];
  for (const entry of sorted) {
    if (merged.length === 0) {
      merged.push({ ...entry });
      continue;
    }
    const prev = merged[merged.length - 1];
    const sameTask = (prev.task?.id || prev.task_id) === (entry.task?.id || entry.task_id);
    const sameSource = (prev.source || 'timer') === (entry.source || 'timer');
    const sameRun = (prev.work_block_run_id ?? null) === (entry.work_block_run_id ?? null);
    const sameEdited = Boolean(prev.edited_at) === Boolean(entry.edited_at);
    const bothPositive = prev.duration_seconds > 0 && entry.duration_seconds > 0;

    if (sameTask && sameSource && sameRun && sameEdited && bothPositive) {
      const prevEnd = new Date(prev.stopped_at).getTime();
      const currStart = new Date(entry.started_at).getTime();
      const currEnd = new Date(entry.stopped_at).getTime();

      if (currStart <= prevEnd + 5000) {
        if (currEnd > prevEnd) {
          prev.stopped_at = entry.stopped_at;
          if (currStart >= prevEnd - 1000) {
            prev.duration_seconds += entry.duration_seconds;
          } else {
            const addedSec = Math.max(0, Math.round((currEnd - prevEnd) / 1000));
            prev.duration_seconds += addedSec;
          }
        }
        if (entry.children && entry.children.length > 0) {
          const childMap = new Map<string, { task_id: string; title: string; seconds: number; completed: boolean }>();
          for (const c of prev.children || []) childMap.set(c.task_id, { ...c });
          for (const c of entry.children) {
            const existing = childMap.get(c.task_id);
            if (existing) {
              existing.seconds += c.seconds || 0;
              existing.completed = existing.completed || c.completed;
            } else {
              childMap.set(c.task_id, { ...c });
            }
          }
          prev.children = Array.from(childMap.values()).sort((a, b) => b.seconds - a.seconds);
        }
        continue;
      }
    }
    merged.push({ ...entry });
  }
  return merged.sort(
    (a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime()
  );
}

