import TaskLocation from '../../../components/pm/TaskLocation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getTaskStatusCategory } from '@squadhub/shared';
import { usePMStore, focusBucketForMinute } from '../../../stores/pmStore';
import { showToast } from '../../../components/Toast';
import api from '../../../services/api';
import { formatDuration } from '../../../lib/timeDuration';
import { collectFutureDayPlans, propagateDurationToFutureDayPlans } from '../../../lib/recurrenceDuration';
import RecurrenceDurationConfirm from '../../../components/pm/RecurrenceDurationConfirm';
import { useUpdateTask } from '../../../hooks/useTasks';
import { useLinkTaskToWorkBlock } from '../../../hooks/useWorkBlocks';
import {
  useDayPlansRange,
  useScheduleTaskOnDay,
  useMoveDayPlan,
  useUpdateDayPlan,
  useUnscheduleTask,
  useScheduleGroupOnDay,
  useUpdateGroupDayPlan,
  useMoveGroupDayPlan,
  useUnscheduleGroup,
} from '../../../hooks/useDayPlanner';
import {
  DND_TASK_ID,
  DND_TASK_ESTIMATE,
  DND_TASK_RECURRING_PARENT,
  DND_GROUP_CONTAINER_ID,
  DND_GROUP_CONTAINER_TYPE,
  DND_GROUP_CONTAINER_NAME,
  DND_GROUP_ESTIMATE_TOTAL,
  dayToWorkDateISO,
  slotToWorkDateISO,
  groupRunTargetFromContainer,
  priorityLevel,
  setSlimDragImage,
  dragIsTask,
  dragTaskId,
} from './calendarUtils';
import { useSlotDragCreate, SlotCreatePanel } from '../day-planner/SlotCreate';

type GroupContainer = { type: 'list' | 'folder' | 'space'; id: string; name: string };

const HOURS = 24;
const PX_PER_MIN = 1; // 60px per hour row
const SNAP_MIN = 15;
const GUTTER = 56; // px — time-label gutter on the left of the grid

interface Props {
  days: string[];   // visible day keys (YYYY-MM-DD), left → right
  todayKey: string;
  onOpenTask: (id: string) => void;
  onOpenDay: (dayKey: string) => void;
}

interface Plan {
  id: string;
  task_id: string;
  plan_date?: string;
  start_minute: number;
  duration_minutes: number;
  all_day?: boolean;
  virtual?: boolean;
  date_field?: 'work' | 'due' | 'start';
  kind?: 'work_block_occurrence' | 'date_occurrence' | 'recurrence_occurrence' | 'group_block';
  container?: GroupContainer;
  task?: {
    id: string;
    title: string;
    list?: { id: string; name: string } | null;
    folder?: { id: string; name: string } | null;
    space?: { id: string; name: string } | null;
    priority?: string | null;
    status?: string | null;
    time_estimate?: number | null;
    task_type_key?: string | null;
    task_type_color?: string | null;
    recurrence?: unknown | null;
    recurring_parent_id?: string | null;
    linked_tasks?: Array<{ id: string; title: string; status?: string | null }>;
  } | null;
}

function isLinkableBlockKey(key?: string | null): boolean {
  return key === 'work_block' || key === 'break_block';
}

// Stable identity for move/resize matching. Group blocks share task_id='' so we
// key them by container instead.
function blockKey(p: { kind?: string; container?: { id: string }; task_id: string }): string {
  return p.kind === 'group_block' && p.container ? `grp:${p.container.id}` : `task:${p.task_id}`;
}

function fmtHourLabel(h: number): string {
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

function fmtMinAsClock(m: number): string {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const hh12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  const ampm = h < 12 ? 'am' : 'pm';
  return `${hh12}:${mm.toString().padStart(2, '0')}${ampm}`;
}

function fmtTimeRange(start: number, duration: number): string {
  const s = fmtMinAsClock(start);
  if (duration < 30) return s;
  const end = Math.min(1440, start + duration);
  return `${s} – ${fmtMinAsClock(end)}`;
}

function snap(min: number): number {
  return Math.max(0, Math.min(1440 - 1, Math.round(min / SNAP_MIN) * SNAP_MIN));
}

function isAllDaySentinel(p: { start_minute: number; duration_minutes: number }) {
  return p.start_minute === 0 && p.duration_minutes === 1440;
}

function isTaskDone(status?: string | null): boolean {
  if (!status) return false;
  const s = status.toLowerCase().trim();
  if (s === 'done' || s === 'closed' || s === 'cancelled') return true;
  const cat = getTaskStatusCategory(status);
  return cat === 'closed' || cat === 'done';
}

function dateFieldLabel(f?: 'work' | 'due' | 'start'): string {
  if (f === 'due') return 'Due';
  if (f === 'start') return 'Starts';
  return 'Work';
}

// Group all-day chips by list so tasks from the same list stay together.
// Group blocks each stand alone under their container id.
function groupAllDayPlans(plans: Plan[]): Array<{ key: string; label: string; items: Plan[] }> {
  const map = new Map<string, { key: string; label: string; items: Plan[] }>();
  for (const p of plans) {
    if (p.kind === 'group_block' && p.container) {
      const key = `grp:${p.container.id}`;
      if (!map.has(key)) map.set(key, { key, label: `Grouped tasks under ${p.container.name ?? 'Group'}`, items: [] });
      map.get(key)!.items.push(p);
      continue;
    }
    const listId = (p.task as any)?.list?.id ?? (p.task as any)?.list?.name ?? null;
    const key = listId ? `list:${listId}` : `field:${p.date_field ?? 'work'}`;
    if (!map.has(key)) {
      const label = (p.task as any)?.list?.name ?? dateFieldLabel(p.date_field);
      map.set(key, { key, label, items: [] });
    }
    map.get(key)!.items.push(p);
  }
  return [...map.values()].sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
}

// Greedy overlap layout within ONE day column (mirrors DayCalendar).
interface Positioned extends Plan { col: number; cols: number }
function positionBlocks(plans: Plan[]): Positioned[] {
  const sorted = [...plans].sort((a, b) => a.start_minute - b.start_minute);
  const result: Positioned[] = [];
  const clusters: Array<{ end: number; members: number[]; cols: number }> = [];
  for (const p of sorted) {
    const end = p.start_minute + p.duration_minutes;
    let cluster = clusters[clusters.length - 1];
    if (!cluster || p.start_minute >= cluster.end) {
      cluster = { end, members: [], cols: 0 };
      clusters.push(cluster);
    } else {
      cluster.end = Math.max(cluster.end, end);
    }
    const used = new Set<number>();
    for (const idx of cluster.members) {
      const o = result[idx];
      if (o.start_minute < end && p.start_minute < o.start_minute + o.duration_minutes) used.add(o.col);
    }
    let col = 0;
    while (used.has(col)) col++;
    result.push({ ...p, col, cols: 1 });
    cluster.members.push(result.length - 1);
    cluster.cols = Math.max(cluster.cols, col + 1);
  }
  for (const c of clusters) for (const idx of c.members) result[idx].cols = c.cols;
  return result;
}

function fmtDayHead(dayKey: string): { wd: string; dom: number } {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return {
    wd: new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(dt),
    dom: d,
  };
}

export default function MultiDayCalendar({ days, todayKey, onOpenTask, onOpenDay }: Props) {
  const plansByDate = useDayPlansRange(days);
  const schedule = useScheduleTaskOnDay();
  const move = useMoveDayPlan();
  const updatePlan = useUpdateDayPlan();
  const unschedule = useUnscheduleTask();
  const scheduleGroup = useScheduleGroupOnDay();
  const updateGroupPlan = useUpdateGroupDayPlan();
  const moveGroup = useMoveGroupDayPlan();
  const unscheduleGroup = useUnscheduleGroup();
  const updateTask = useUpdateTask(null);
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setFocusBucket = usePMStore((s) => s.setFocusBucket);
  const setGroupRunPanel = usePMStore((s) => s.setGroupRunPanel);
  const qc = useQueryClient();
  // Dropping a task onto a Time Block links it to that block.
  const linkToBlock = useLinkTaskToWorkBlock();

  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const N = days.length;

  const [dragOver, setDragOver] = useState<{ date: string; start: number } | null>(null);
  // Time block currently under a dragged task — drives the link-drop highlight.
  const [wbOver, setWbOver] = useState<string | null>(null);
  // Click-and-drag on empty column space → new task in that slot.
  const slotCreate = useSlotDragCreate(PX_PER_MIN);
  const [allDayOver, setAllDayOver] = useState<string | null>(null);
  // Per-day expand state for the grouped all-day strip ("+N more").
  const [allDayExpanded, setAllDayExpanded] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<{
    key: string; fromDate: string; duration: number; previewDate: string; previewStart: number; threshold: boolean;
  } | null>(null);
  const [resizing, setResizing] = useState<{
    key: string; date: string; previewStart: number; previewDur: number;
  } | null>(null);
  // Duration edit on a repeating block awaits scope choice: confirm pushes the
  // new duration to future recurrences, cancel keeps only this item's block.
  const [recurConfirm, setRecurConfirm] = useState<{
    anchor: DOMRect;
    taskId: string;
    planDate: string;
    startMinute: number;
    duration: number;
    isWorkBlock: boolean;
  } | null>(null);
  const [nowMinute, setNowMinute] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const t = setInterval(() => {
      const d = new Date();
      setNowMinute(d.getHours() * 60 + d.getMinutes());
    }, 60_000);
    return () => clearInterval(t);
  }, []);

  // On mount / range change, scroll so the work day (or now, if today is shown)
  // is near the top of the viewport instead of midnight.
  const showsToday = days.includes(todayKey);
  useEffect(() => {
    const id = window.setTimeout(() => {
      const sc = scrollRef.current;
      if (!sc) return;
      const target = showsToday ? nowMinute : 8 * 60; // 8am default
      sc.scrollTop = Math.max(0, target * PX_PER_MIN - 40);
    }, 0);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days[0], N]);

  // Split each day's plans into all-day chips vs timed blocks. Group blocks
  // stored as a full-day sentinel surface in the strip as one grouped chip.
  const { allDayByDate, timedByDate } = useMemo(() => {
    const ad: Record<string, Plan[]> = {};
    const td: Record<string, Positioned[]> = {};
    for (const day of days) {
      const plans = (plansByDate[day] ?? []) as unknown as Plan[];
      ad[day] = plans.filter((p) => p.all_day === true || (p.kind === 'group_block' && isAllDaySentinel(p)));
      td[day] = positionBlocks(plans.filter((p) => !p.all_day && !isAllDaySentinel(p)));
    }
    return { allDayByDate: ad, timedByDate: td };
  }, [plansByDate, days]);

  // Map a pointer position to the (day, minute) it's over.
  const pointToDayMinute = (clientX: number, clientY: number): { date: string; minute: number } | null => {
    const grid = gridRef.current;
    if (!grid) return null;
    const rect = grid.getBoundingClientRect();
    const colW = (rect.width - GUTTER) / N;
    let idx = Math.floor((clientX - rect.left - GUTTER) / colW);
    idx = Math.max(0, Math.min(N - 1, idx));
    const minute = (clientY - rect.top) / PX_PER_MIN;
    return { date: days[idx], minute };
  };

  // HTML5 drop of a palette row / all-day chip onto a day column → timed plan.
  const handleColumnDrop = (date: string, e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const start = snap((e.clientY - rect.top) / PX_PER_MIN);

    // Group drop → ONE combined block sized to the summed estimate.
    const containerId = e.dataTransfer.getData(DND_GROUP_CONTAINER_ID);
    if (containerId) {
      const totalEst = Number(e.dataTransfer.getData(DND_GROUP_ESTIMATE_TOTAL));
      const dur = Number.isFinite(totalEst) && totalEst > 0 ? totalEst : 30;
      scheduleGroup.mutate({
        container_type: e.dataTransfer.getData(DND_GROUP_CONTAINER_TYPE) as GroupContainer['type'],
        container_id: containerId,
        container_name: e.dataTransfer.getData(DND_GROUP_CONTAINER_NAME),
        plan_date: date,
        start_minute: start,
        duration_minutes: Math.min(dur, 1440 - start),
      });
      return;
    }

    const taskId = e.dataTransfer.getData(DND_TASK_ID);
    if (!taskId) return;
    const est = Number(e.dataTransfer.getData(DND_TASK_ESTIMATE));
    const duration = Number.isFinite(est) && est > 0 ? est : 30;
    schedule.mutate({
      task_id: taskId,
      plan_date: date,
      start_minute: start,
      duration_minutes: Math.min(duration, 1440 - start),
    });
    // Mirror the slot onto the task: its work date AND time now reflect where
    // it sits on the calendar (the day-plan block above carries the duration).
    updateTask.mutate({ id: taskId, work_date: slotToWorkDateISO(date, start) });
    // For today, mirror the slot's time-of-day onto the Home Focus list: an
    // Evening/Night slot files it under that section, earlier slots clear it.
    // For a recurring task the section sticks against its template.
    if (date === todayKey) {
      const recurringParent = e.dataTransfer.getData(DND_TASK_RECURRING_PARENT) || undefined;
      setFocusBucket(taskId, focusBucketForMinute(start), recurringParent);
    }
  };

  // Drop on the all-day strip → set work_date (date-only) for that day. This
  // overwrites any existing work date+time, dropping the time component. A
  // dropped group becomes ONE timed group block at 9am (groups have no
  // all-day form) so the whole group stays together.
  const handleAllDayDrop = (date: string, e: React.DragEvent) => {
    e.preventDefault();
    setAllDayOver(null);
    const containerId = e.dataTransfer.getData(DND_GROUP_CONTAINER_ID);
    if (containerId) {
      const totalEst = Number(e.dataTransfer.getData(DND_GROUP_ESTIMATE_TOTAL));
      const dur = Number.isFinite(totalEst) && totalEst > 0 ? totalEst : 30;
      scheduleGroup.mutate({
        container_type: e.dataTransfer.getData(DND_GROUP_CONTAINER_TYPE) as GroupContainer['type'],
        container_id: containerId,
        container_name: e.dataTransfer.getData(DND_GROUP_CONTAINER_NAME),
        plan_date: date,
        start_minute: 9 * 60,
        duration_minutes: Math.min(dur, 1440 - 9 * 60),
      });
      showToast('Group placed at 9:00am — group blocks are timed', 'success');
      return;
    }
    const taskId = e.dataTransfer.getData(DND_TASK_ID);
    if (!taskId) return;
    const [y, m, d] = date.split('-').map(Number);
    updateTask.mutate({ id: taskId, work_date: dayToWorkDateISO(new Date(y, m - 1, d)) });
  };

  // Mousedown-drag to move a block (across time AND days). The drag outcome is
  // tracked in a closure var (not React state) so the decision in onUp is read
  // directly — side effects stay OUT of the setState updater (StrictMode invokes
  // updaters twice, which would otherwise double-fire the move mutation). A
  // press that never moves past the threshold — or one that ends back where it
  // started — counts as a CLICK and opens the task.
  const DRAG_THRESHOLD = 4;
  const startMove = (plan: Plan, day: string) => (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const originX = e.clientX;
    const originY = e.clientY;
    const isGroup = plan.kind === 'group_block' && !!plan.container;
    const origin = {
      key: blockKey(plan),
      taskId: plan.task_id,
      container: plan.container,
      isGroup,
      fromDate: day,
      duration: plan.duration_minutes,
      originStart: plan.start_minute,
    };
    let live: { previewDate: string; previewStart: number } | null = null;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - originX;
      const dy = ev.clientY - originY;
      if (!live && Math.max(Math.abs(dx), Math.abs(dy)) <= DRAG_THRESHOLD) return;
      const at = pointToDayMinute(ev.clientX, ev.clientY);
      const previewDate = at ? at.date : origin.fromDate;
      const previewStart = Math.max(0, Math.min(1440 - origin.duration, snap(origin.originStart + Math.round(dy / PX_PER_MIN))));
      live = { previewDate, previewStart };
      setMoving({ key: origin.key, fromDate: origin.fromDate, duration: origin.duration, previewDate, previewStart, threshold: true });
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      setMoving(null);
      if (live && (live.previewDate !== origin.fromDate || live.previewStart !== origin.originStart)) {
        if (origin.isGroup && origin.container) {
          moveGroup.mutate({
            container_type: origin.container.type,
            container_id: origin.container.id,
            from_date: origin.fromDate,
            to_date: live.previewDate,
            start_minute: live.previewStart,
            duration_minutes: origin.duration,
          });
        } else {
          move.mutate({
            task_id: origin.taskId,
            from_date: origin.fromDate,
            to_date: live.previewDate,
            start_minute: live.previewStart,
            duration_minutes: origin.duration,
          });
          // Re-file on the Home Focus list: landing on today's Evening/Night
          // window → that section; earlier today, or any other day, → main list.
          setFocusBucket(origin.taskId, live.previewDate === todayKey ? focusBucketForMinute(live.previewStart) : null);
        }
      } else if (origin.isGroup && origin.container) {
        setGroupRunPanel(groupRunTargetFromContainer(qc, origin.container)); // open the group session panel
      } else {
        setActiveTask(origin.taskId); // click (or no-net-move drag) → open the task
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  // Resize via top/bottom handle (same day only). Same closure-var pattern so
  // the commit runs once, outside the setState updater.
  const startResize = (plan: Plan, day: string, edge: 'top' | 'bottom') => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const origin = { y: e.clientY, start: plan.start_minute, dur: plan.duration_minutes };
    const key = blockKey(plan);
    setResizing({ key, date: day, previewStart: origin.start, previewDur: origin.dur });
    const MIN = 15;
    let live: { previewStart: number; previewDur: number } = { previewStart: origin.start, previewDur: origin.dur };
    const onMove = (ev: MouseEvent) => {
      const dy = ev.clientY - origin.y;
      const delta = Math.round(dy / PX_PER_MIN);
      let previewStart = origin.start;
      let previewDur = origin.dur;
      if (edge === 'top') {
        const startDelta = Math.max(-origin.start, Math.min(origin.dur - MIN, delta));
        previewStart = snap(origin.start + startDelta);
        previewDur = origin.start + origin.dur - previewStart;
      } else {
        const target = Math.max(MIN, Math.min(1440 - origin.start, origin.dur + delta));
        previewDur = Math.max(MIN, Math.round(target / SNAP_MIN) * SNAP_MIN);
      }
      live = { previewStart, previewDur };
      setResizing({ key, date: day, previewStart, previewDur });
    };
    const onUp = (ev: MouseEvent) => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      setResizing(null);
      if (live.previewStart !== origin.start || live.previewDur !== origin.dur) {
        if (plan.kind === 'group_block' && plan.container) {
          updateGroupPlan.mutate({
            container_type: plan.container.type,
            container_id: plan.container.id,
            plan_date: day,
            start_minute: live.previewStart,
            duration_minutes: live.previewDur,
          });
        } else {
          updatePlan.mutate({ task_id: plan.task_id, plan_date: day, start_minute: live.previewStart, duration_minutes: live.previewDur });
          // Repeating block: the day-plan write above covers only this item —
          // a small pop-up right here offers to push it to future recurrences.
          const repeating = plan.kind === 'recurrence_occurrence'
            || plan.kind === 'work_block_occurrence'
            || !!(plan.task as any)?.recurrence
            || !!(plan.task as any)?.recurring_parent_id
            || (plan.virtual === true && isLinkableBlockKey(plan.task?.task_type_key));
          if (repeating) {
            const anchor = new DOMRect(ev.clientX - 132, ev.clientY, 264, 10);
            setRecurConfirm({
              anchor,
              taskId: plan.task_id,
              planDate: day,
              startMinute: live.previewStart,
              duration: live.previewDur,
              isWorkBlock: isLinkableBlockKey(plan.task?.task_type_key),
            });
          }
        }
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const colLeft = (idx: number) => `calc(${GUTTER}px + ${idx} * (100% - ${GUTTER}px) / ${N})`;
  const colWidth = `calc((100% - ${GUTTER}px) / ${N})`;

  return (
    <div className="cal-tt">
      {/* Day headers */}
      <div className="cal-tt-head">
        <div className="cal-tt-corner" />
        {days.map((day) => {
          const { wd, dom } = fmtDayHead(day);
          const isToday = day === todayKey;
          return (
            <button key={day} type="button" className="cal-tt-dayhead" data-today={isToday || undefined} data-past={day < todayKey || undefined} onClick={() => onOpenDay(day)}>
              <span className="wd">{wd}</span>
              <span className="dom" data-today={isToday || undefined}>{dom}</span>
            </button>
          );
        })}
      </div>

      {/* All-day strip — always rendered so it's a drop target even when empty
          (drop here to set the task's work date with no time-of-day). */}
      <div className="cal-tt-allday">
          <div className="cal-tt-allday-lbl">all-day</div>
          {days.map((day) => (
            <div
              key={day}
              className="cal-tt-allday-cell"
              data-dragover={allDayOver === day || undefined}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setAllDayOver(day); }}
              onDragLeave={() => setAllDayOver((c) => (c === day ? null : c))}
              onDrop={(e) => handleAllDayDrop(day, e)}
            >
              {(() => {
                const list = allDayByDate[day] ?? [];
                const LIMIT = N === 1 ? 4 : 2;
                const expanded = allDayExpanded.has(day);
                const visible = expanded ? list : list.slice(0, LIMIT);
                const hidden = list.length - visible.length;
                const groups = groupAllDayPlans(list);
                const multiGroup = groups.length > 1;
                const renderChip = (p: Plan) => {
                  const isGroup = p.kind === 'group_block';
                  return (
                    <div
                      key={p.id}
                      className="cal-chip cal-tt-allday-chip"
                      draggable
                      data-level={priorityLevel((p.task?.priority ?? 'none') as any)}
                      data-type={isGroup ? 'group_block' : undefined}
                      onDragStart={(e) => {
                        if (isGroup && p.container) {
                          e.dataTransfer.setData(DND_GROUP_CONTAINER_ID, p.container.id);
                          e.dataTransfer.setData(DND_GROUP_CONTAINER_TYPE, p.container.type);
                          e.dataTransfer.setData(DND_GROUP_CONTAINER_NAME, p.container.name ?? 'Group');
                          e.dataTransfer.setData(DND_GROUP_ESTIMATE_TOTAL, '30');
                        } else {
                          e.dataTransfer.setData(DND_TASK_ID, p.task_id);
                          e.dataTransfer.setData(DND_TASK_ESTIMATE, String(p.task?.time_estimate ?? 30));
                          e.dataTransfer.setData(DND_TASK_RECURRING_PARENT, (p.task as any)?.recurring_parent_id ?? '');
                        }
                        e.dataTransfer.effectAllowed = 'copyMove';
                        setSlimDragImage(e, isGroup ? `Grouped tasks under ${p.container?.name ?? 'Group'}` : (p.task?.title ?? 'Task'));
                      }}
                      onClick={() => {
                        if (isGroup && p.container) setGroupRunPanel(groupRunTargetFromContainer(qc, p.container));
                        else onOpenTask(p.task_id);
                      }}
                      title={`${isGroup ? `Grouped tasks under ${p.container?.name ?? 'Group'}` : (p.task?.title ?? 'Task')} · ${isGroup ? 'Group' : dateFieldLabel(p.date_field)} · drag onto the grid to give it a time`}
                    >
                      <span className="cal-chip-dot" />
                      <span className="cal-chip-title">{isGroup ? `Grouped tasks under ${p.container?.name ?? 'Group'}` : (p.task?.title ?? 'Task')}<TaskLocation task={p.task} /></span>
                      <span className="cal-chip-flag">{isGroup ? 'Group' : dateFieldLabel(p.date_field)}</span>
                    </div>
                  );
                };
                return (
                  <>
                    {expanded && multiGroup
                      ? groups.map((g) => (
                          <div key={g.key} className="cal-tt-allday-group">
                            <div className="cal-tt-allday-grouphead" title={`${g.label} · ${g.items.length} task${g.items.length === 1 ? '' : 's'}`}>
                              {g.label} · {g.items.length}
                            </div>
                            {g.items.map(renderChip)}
                          </div>
                        ))
                      : visible.map(renderChip)}
                    {hidden > 0 && (
                      <button
                        type="button"
                        className="cal-tt-allday-more"
                        onClick={() => {
                          setAllDayExpanded((prev) => new Set(prev).add(day));
                        }}
                        title={multiGroup ? groups.map((g) => `${g.label} (${g.items.length})`).join(' · ') : `${hidden} more all-day task${hidden === 1 ? '' : 's'}`}
                      >
                        +{hidden} more{multiGroup ? ` · ${groups.length} groups` : ''}
                      </button>
                    )}
                    {expanded && list.length > LIMIT && (
                      <button
                        type="button"
                        className="cal-tt-allday-more"
                        onClick={() => {
                          setAllDayExpanded((prev) => {
                            const next = new Set(prev);
                            next.delete(day);
                            return next;
                          });
                        }}
                      >
                        Show less
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          ))}
      </div>

      {/* Scrollable timed grid */}
      <div className="cal-tt-scroll" ref={scrollRef}>
        <div className="cal-tt-grid" ref={gridRef} style={{ height: HOURS * 60 * PX_PER_MIN }}>
          {/* Hour labels in the gutter */}
          {Array.from({ length: HOURS }).map((_, h) => (
            <div key={h} className="cal-tt-hourlabel" style={{ top: h * 60 * PX_PER_MIN }}>
              {h > 0 && fmtHourLabel(h)}
            </div>
          ))}

          {/* Day columns */}
          {days.map((day, idx) => (
            <div
              key={day}
              className="cal-tt-col"
              data-today={day === todayKey || undefined}
              data-past={day < todayKey || undefined}
              style={{ left: colLeft(idx), width: colWidth }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setDragOver({ date: day, start: snap((e.clientY - rect.top) / PX_PER_MIN) });
              }}
              onDragLeave={() => setDragOver((c) => (c?.date === day ? null : c))}
              onDrop={(e) => handleColumnDrop(day, e)}
              onMouseDown={(e) => {
                // Only empty space — blocks own their own move/resize drags.
                if ((e.target as HTMLElement).closest('.cal-tt-block')) return;
                slotCreate.begin(day, e, e.currentTarget as HTMLElement);
              }}
            >
              {slotCreate.selection?.date === day && (
                <div
                  className="cal-tt-new"
                  style={{ top: slotCreate.selection.start * PX_PER_MIN, height: Math.max(18, slotCreate.selection.dur * PX_PER_MIN - 2) }}
                  aria-hidden="true"
                >
                  <span className="t">New task</span>
                  <span className="m">{fmtTimeRange(slotCreate.selection.start, slotCreate.selection.dur)}</span>
                </div>
              )}
              {/* Live drop preview — shows exactly where (and when) it'll land */}
              {dragOver?.date === day && (
                <div className="cal-tt-drop" style={{ top: dragOver.start * PX_PER_MIN, height: 30 * PX_PER_MIN }}>
                  <span className="cal-tt-drop-time">{fmtMinAsClock(dragOver.start)}</span>
                </div>
              )}

              {(timedByDate[day] ?? []).map((p) => {
                const key = blockKey(p);
                const isResizing = resizing?.key === key && resizing.date === day;
                const isMoving = moving?.key === key && moving.threshold;
                const renderStart = isResizing ? resizing!.previewStart : p.start_minute;
                const renderDur = isResizing ? resizing!.previewDur : p.duration_minutes;
                const done = isTaskDone(p.task?.status);
                const isWb = isLinkableBlockKey(p.task?.task_type_key);
                const isGroup = p.kind === 'group_block';
                const groupName = p.container?.name ?? 'Group';
                const wbColor = p.task?.task_type_color || '#8b5cf6';
                const title = isGroup ? `Grouped tasks under ${groupName}` : p.task?.title ?? 'Task';
                return (
                  <div
                    key={p.id}
                    className="cal-tt-block"
                    data-level={priorityLevel((p.task?.priority ?? 'none') as any)}
                    data-done={done || undefined}
                    data-type={isGroup ? 'group_block' : isWb ? 'work_block' : undefined}
                    data-virtual={p.virtual || undefined}
                    data-hidden={isMoving || undefined}
                    data-size={renderDur < 30 ? 'xs' : renderDur < 45 ? 'sm' : renderDur < 75 ? 'md' : undefined}
                    data-now={(day === todayKey && nowMinute >= renderStart && nowMinute < renderStart + renderDur) || undefined}
                    style={{
                      top: renderStart * PX_PER_MIN + 1,
                      height: Math.max(18, renderDur * PX_PER_MIN - 3),
                      left: `calc(${p.col} * (100% - 6px) / ${p.cols})`,
                      width: `calc((100% - 6px) / ${p.cols} - 2px)`,
                      ...(isWb ? { background: `color-mix(in oklch, ${wbColor} 22%, var(--surface))`, borderLeftColor: wbColor, color: `color-mix(in oklch, ${wbColor} 45%, var(--sh-ink))` } : {}),
                    }}
                    title={`${title} · ${fmtTimeRange(renderStart, renderDur)}${isWb ? ' · drop a task here to link it' : ''}`}
                    data-wbdrop={isWb && wbOver === p.id ? 'true' : undefined}
                    onDragOver={(e) => {
                      // Time Blocks are link targets: accept a dragged task so
                      // it links instead of falling through to the column below.
                      if (!isWb || !dragIsTask(e.dataTransfer)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      // 'move' — every task drag source sets effectAllowed to
                      // copyMove, and a dropEffect outside that set is rejected.
                      e.dataTransfer.dropEffect = 'move';
                      if (wbOver !== p.id) {
                        setWbOver(p.id);
                        // Drop the time ghost — it would otherwise paint over
                        // this block while the task hovers here.
                        setDragOver(null);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!isWb) return;
                      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                      setWbOver((c) => (c === p.id ? null : c));
                    }}
                    onDrop={(e) => {
                      if (!isWb) return;
                      const dropped = dragTaskId(e.dataTransfer);
                      if (!dropped || dropped === p.task_id) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setWbOver(null);
                      linkToBlock.mutate(
                        { work_block_task_id: p.task_id, linked_task_id: dropped },
                        {
                          onSuccess: () => showToast('Task linked to the time block', 'success'),
                          onError: (err) => {
                            console.error('Failed to link task to time block:', err);
                            showToast('Could not link that task to the time block', 'error');
                          },
                        },
                      );
                    }}
                  >
                    <div className="cal-tt-block-handle top" onMouseDown={startResize(p, day, 'top')} title="Drag to change start" />
                    <div className="cal-tt-block-body" onMouseDown={startMove(p, day)}>
                      {!p.virtual && (
                        <button
                          type="button"
                          className="cal-tt-block-x"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isGroup && p.container) unscheduleGroup.mutate({ container_type: p.container.type, container_id: p.container.id, plan_date: day });
                            else unschedule.mutate({ task_id: p.task_id, plan_date: day });
                          }}
                          aria-label="Remove from calendar"
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                        </button>
                      )}
                      <div className="cal-tt-block-title">{title}</div>
                      <TaskLocation task={p.task} />
                      {renderDur >= 30 && <div className="cal-tt-block-time">{fmtTimeRange(renderStart, renderDur)}</div>}
                      {isWb && (p.task?.linked_tasks?.length ?? 0) > 0 && renderDur >= 45 && (
                        <div className="cal-tt-block-links" onMouseDown={(e) => e.stopPropagation()}>
                          {(p.task!.linked_tasks ?? []).slice(0, renderDur >= 120 ? 6 : 3).map((lt) => (
                            <button
                              key={lt.id}
                              type="button"
                              className="cal-tt-block-link"
                              data-done={isTaskDone(lt.status) || undefined}
                              title={lt.title}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenTask(lt.id);
                              }}
                            >
                              <span className="cal-tt-block-link-dot" aria-hidden="true" />
                              <span className="cal-tt-block-link-title">{lt.title}</span>
                            </button>
                          ))}
                          {(p.task!.linked_tasks ?? []).length > (renderDur >= 120 ? 6 : 3) && (
                            <span className="cal-tt-block-link-more">
                              +{(p.task!.linked_tasks ?? []).length - (renderDur >= 120 ? 6 : 3)} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="cal-tt-block-handle bottom" onMouseDown={startResize(p, day, 'bottom')} title="Drag to change end" />
                  </div>
                );
              })}
            </div>
          ))}

          {/* Moving preview — floats over the target column */}
          {moving?.threshold && (() => {
            const idx = days.indexOf(moving.previewDate);
            if (idx < 0) return null;
            return (
              <div
                className="cal-tt-block cal-tt-preview"
                style={{
                  top: moving.previewStart * PX_PER_MIN + 1,
                  height: Math.max(18, moving.duration * PX_PER_MIN - 3),
                  left: colLeft(idx),
                  width: colWidth,
                }}
              >
                <div className="cal-tt-block-body">
                  <div className="cal-tt-block-time">{fmtTimeRange(moving.previewStart, moving.duration)}</div>
                </div>
              </div>
            );
          })()}

          {/* Now line on today's column */}
          {showsToday && (() => {
            const idx = days.indexOf(todayKey);
            return (
              <div className="cal-tt-now" style={{ top: nowMinute * PX_PER_MIN, left: colLeft(idx), width: colWidth, '--now-col': idx } as React.CSSProperties}>
                <span className="cal-tt-now-chip">{fmtMinAsClock(nowMinute)}</span>
              </div>
            );
          })()}
        </div>
      </div>

      {slotCreate.pending && (
        <SlotCreatePanel slot={slotCreate.pending} today={todayKey} onClose={slotCreate.clear} />
      )}

      {recurConfirm && (
        <RecurrenceDurationConfirm
          anchorRect={recurConfirm.anchor}
          minutes={recurConfirm.duration}
          onConfirm={() => {
            const rc = recurConfirm;
            setRecurConfirm(null);
            updateTask.mutate({ id: rc.taskId, time_estimate: rc.duration, propagate_estimate_to_future: true });
            if (rc.isWorkBlock) {
              const patchConfig = () => api.patch(`/pm/work-blocks/${rc.taskId}`, {
                start_minute: rc.startMinute,
                end_minute: Math.min(1440, rc.startMinute + rc.duration),
              });
              const patchFutureOverrides = () => {
                const rows = collectFutureDayPlans(qc, rc.taskId, rc.planDate);
                if (rows.length === 0) return Promise.resolve();
                return propagateDurationToFutureDayPlans(rows, rc.taskId, rc.duration);
              };
              const done = () => {
                qc.invalidateQueries({ queryKey: ['work-block', rc.taskId] });
                qc.invalidateQueries({ queryKey: ['day-plans'] });
                showToast(`Future recurrences updated to ${formatDuration(rc.duration)}`, 'success');
              };
              patchConfig().then(
                () => patchFutureOverrides().then(done, (err) => {
                  console.error('Failed to update future time-block overrides:', err);
                  qc.invalidateQueries({ queryKey: ['day-plans'] });
                  showToast('Config updated, but some future blocks kept their time', 'error');
                }),
                (err) => {
                  // No config row (individually placed repeats): the future is
                  // the other placed blocks — update those instead.
                  if (err?.response?.status === 404) {
                    patchFutureOverrides().then(
                      () => {
                        qc.invalidateQueries({ queryKey: ['day-plans'] });
                        showToast(`Future recurrences updated to ${formatDuration(rc.duration)}`, 'success');
                      },
                      (overrideErr) => {
                        console.error('Failed to update future time-block occurrences:', overrideErr);
                        showToast('Could not update future occurrences', 'error');
                      },
                    );
                    return;
                  }
                  console.error('Failed to update future time-block recurrences:', err);
                  showToast('Could not update future recurrences', 'error');
                },
              );
            } else {
              qc.invalidateQueries({ queryKey: ['day-plans'] });
              showToast(`Future recurrences updated to ${formatDuration(rc.duration)}`, 'success');
            }
          }}
          onCancel={() => {
            setRecurConfirm(null);
            showToast('Only this occurrence was updated', 'info');
          }}
        />
      )}
    </div>
  );
}
