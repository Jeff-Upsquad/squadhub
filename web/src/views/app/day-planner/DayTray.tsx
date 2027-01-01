import { useLinkedTaskTrayDrop } from '../calendar/workBlockDrag';
import { useState } from 'react';
import type { Task } from '@squadhub/shared';
import { collapseGroupedTasks, isGroupedRow, GROUP_BY_OPTIONS } from '../../../lib/taskGrouping';
import { useScheduleTaskOnDay, useSnoozeTask } from '../../../hooks/useDayPlanner';
import { showToast } from '../../../components/Toast';
import { flag, PRIORITY, QIcon, QMenu, QMenuItem, QSearch } from '../../../components/qx';
import { SubtaskMoveButton } from '../home/SubtaskMovePicker';
import GroupedTaskRow from '../home/GroupedTaskRow';
import SnoozeMenu, { snoozePresets } from './SnoozeMenu';
import { DAY_CAPACITY_MIN, fmtDuration, GROUP_SCOPE, useDayTray } from './useDayTray';

const DEFAULT_MIN = 30;

/** First gap of `length` minutes from now (or 9am) until midnight, on a quarter-hour. */
export function nextFreeStart(blocks: { start: number; end: number }[], length: number, nowMinute: number): number | null {
  let start = Math.ceil(Math.max(nowMinute, 9 * 60) / 15) * 15;
  for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
    if (b.end <= start) continue;
    if (b.start - start >= length) break;
    start = Math.ceil(b.end / 15) * 15;
  }
  return start + length <= 24 * 60 ? start : null;
}

/** Left column of My Day on desktop: how full the day is, and the tasks still to place. */
export default function DayTray() {
  const tray = useDayTray();
  const trayDrop = useLinkedTaskTrayDrop();
  const {
    tasks, isLoading, unscheduledLoading, focusTask, setActiveTask, groupBy, setScopedGroupBy, groupedExpanded,
    toggleGroupedExpanded, snoozeAnchor, setSnoozeAnchor, query, setQuery, setDraggingId, showUnscheduled,
    toggleUnscheduled, todayStr, todayPlans, scheduledContainerIds, unplannedTasks, visibleTasks, visibleUnscheduled,
    plannedMin, toPlanMin, overCapacity, groups, openContainer, openSnooze, addToAllDay, isAllDayToday, relDay,
  } = tray;
  const schedule = useScheduleTaskOnDay();
  const snooze = useSnoozeTask();
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const filtering = query.trim().length > 0;

  const planNext = (e: React.MouseEvent, t: Task) => {
    e.stopPropagation();
    const length = t.time_estimate || DEFAULT_MIN;
    const now = new Date();
    const blocks = todayPlans
      .filter((p) => !p.all_day && p.duration_minutes < 1440)
      .map((p) => ({ start: p.start_minute, end: p.start_minute + p.duration_minutes }));
    const start = nextFreeStart(blocks, length, now.getHours() * 60 + now.getMinutes());
    if (start === null) { showToast('No free time left today', 'info'); return; }
    schedule.mutate({ task_id: t.id, plan_date: todayStr, start_minute: start, duration_minutes: length });
  };

  const snoozeTo = (t: Task, date: Date, notify: boolean) => {
    snooze.mutate({ id: t.id, until: date.toISOString(), notify }, {
      onSuccess: () => setSnoozing(null),
      onError: () => showToast('Could not snooze that task', 'error'),
    });
  };

  const renderCard = (t: Task) => {
    const pri = t.priority ? PRIORITY[t.priority] : undefined;
    const path = [t.space?.name, t.folder?.name, t.list?.name].filter(Boolean).join(' › ');
    const due = t.due_date ? relDay(t.due_date) : null;
    const late = !!t.due_date && new Date(t.due_date).getTime() < new Date().setHours(0, 0, 0, 0);
    const allDay = isAllDayToday(t);
    return (
      <div key={t.id}>
        <div
          className="tc" role="button" tabIndex={0} draggable title="Click to open, drag onto the calendar to plan it"
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-task-id', t.id);
            e.dataTransfer.setData('application/x-task-estimate', String(t.time_estimate ?? DEFAULT_MIN));
            // Recurrence template id, so a drop can stick for future copies.
            e.dataTransfer.setData('application/x-task-recurring-parent', t.recurring_parent_id ?? '');
            e.dataTransfer.effectAllowed = 'copyMove';
            setDraggingId(t.id);
          }}
          onDragEnd={() => setDraggingId(null)}
          onClick={() => setActiveTask(t.id)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
            e.preventDefault();
            setActiveTask(t.id);
          }}
        >
          {path && <p className="el" title={path}>{path}</p>}
          <h3 className="el">{t.title}</h3>
          <div className="tf">
            {pri && <em style={{ flex: 'none' }}><u style={{ background: pri.color }} />{pri.label}</em>}
            {due && <span>Due <b data-l={flag(late)}>{due}</b></span>}
            {t.work_date && <span>Work <b>{relDay(t.work_date)}</b></span>}
            {!due && !t.work_date && t.start_date && <span>Starts <b>{relDay(t.start_date)}</b></span>}
            <em />
            <span data-e={flag(!t.time_estimate)} title={t.time_estimate ? 'Estimate' : 'No estimate, plans as 30m'}>
              {fmtDuration(t.time_estimate || DEFAULT_MIN)}
            </span>
          </div>
          <div className="tt">
            <button
              type="button" className="ic sm" title={t.focused_at ? 'Remove from Focus today' : 'Focus today'} aria-label="Focus today" aria-pressed={!!t.focused_at}
              onClick={(e) => { e.stopPropagation(); focusTask.mutate({ id: t.id, focused: !t.focused_at }); }}
            ><QIcon n="star" s={16} /></button>
            <button
              type="button" className="ic sm" title="Snooze" aria-label="Snooze" aria-expanded={snoozing === t.id}
              onClick={(e) => { e.stopPropagation(); setSnoozing(snoozing === t.id ? null : t.id); }}
            ><QIcon n="alarm" s={16} /></button>
            <button
              type="button" className="ic sm" title={allDay ? 'Already in all day' : 'Add to all day'} aria-label="Add to all day" aria-pressed={allDay}
              onClick={(e) => addToAllDay(e, t)}
            ><QIcon n="calendar" s={16} /></button>
            {t.parent_task_id ? <SubtaskMoveButton task={t} className="ic sm" /> : (
              <button type="button" className="ic sm" title="Plan it in the next free time" aria-label="Plan it in the next free time" onClick={(e) => planNext(e, t)}>
                <QIcon n="move" s={16} />
              </button>
            )}
          </div>
        </div>
        {snoozing === t.id && (
          <div className="sm">
            <div className="mt">Snooze until</div>
            <div>
              {snoozePresets().filter((o) => o.date > new Date()).map((o) => (
                <button key={o.label} type="button" disabled={snooze.isPending} onClick={() => snoozeTo(t, o.date, o.timed)}>{o.label}</button>
              ))}
              {t.snoozed_until && (
                <button type="button" disabled={snooze.isPending} onClick={() => snooze.mutate({ id: t.id, until: null, notify: false }, { onSuccess: () => setSnoozing(null) })}>Unsnooze</button>
              )}
              <button type="button" onClick={(e) => { openSnooze(e, t); setSnoozing(null); }}>Pick a time</button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderRows = (list: Task[]) => collapseGroupedTasks(list)
    // A group whose combined block is already on today's calendar is planned.
    .filter((item) => !(isGroupedRow(item) && scheduledContainerIds.has(item.container.id)))
    .map((item) => (isGroupedRow(item) ? (
      <GroupedTaskRow
        key={`grp:${item.key}`} row={item} draggable renderChild={renderCard} onOpenContainer={openContainer}
        expanded={!!groupedExpanded[item.key]} onToggle={() => toggleGroupedExpanded(item.key)}
      />
    ) : renderCard(item)));

  const free = DAY_CAPACITY_MIN - plannedMin;
  const [emptyTitle, emptyText] = filtering
    ? ['No tasks match', 'Try another word.']
    : tasks.length === 0
      ? ['Nothing to plan yet', 'Star a task or give it a work date to see it here.']
      : ['Everything is planned', 'Remove a block from the calendar to bring its task back.'];

  return (
    <section className="tr" aria-label="Tasks to plan" {...trayDrop}>
      <div className="he" data-ov={flag(overCapacity)}>
        <div>
          <strong>{fmtDuration(plannedMin)}</strong>
          <small>planned of 8h</small>
          <b>{overCapacity ? `${fmtDuration(-free)} over` : `${fmtDuration(free)} free`}</b>
        </div>
        <div className="bar" role="meter" aria-label="Planned time against an 8 hour day" aria-valuemin={0} aria-valuemax={DAY_CAPACITY_MIN} aria-valuenow={Math.min(plannedMin, DAY_CAPACITY_MIN)}>
          {Array.from({ length: 8 }, (_, i) => (
            <i key={i}><u style={{ width: `${Math.max(0, Math.min(1, plannedMin / 60 - i)) * 100}%` }} /></i>
          ))}
        </div>
      </div>

      <div className="th">
        <h2>To plan<i>{unplannedTasks.length}{toPlanMin > 0 && ` · ${fmtDuration(toPlanMin)}`}</i></h2>
        <QSearch value={query} onChange={setQuery} placeholder="Filter tasks" />
        <QMenu trigger={(p) => <button type="button" className="ic" title="Group tasks" aria-label="Group tasks" {...p}><QIcon n="dots" s={17} /></button>}>
          {(close) => (
            <>
              <div className="mt">Group by</div>
              {GROUP_BY_OPTIONS.map((o) => (
                <QMenuItem key={o.value} selected={groupBy === o.value} onClick={() => { setScopedGroupBy(GROUP_SCOPE, o.value); close(); }}>{o.label}</QMenuItem>
              ))}
            </>
          )}
        </QMenu>
      </div>

      <div className="tls sc">
        {isLoading && visibleTasks.length === 0 ? (
          <div className="sk" aria-label="Loading tasks"><i /><i /><i /></div>
        ) : visibleTasks.length === 0 ? (
          <div className="no"><b>{emptyTitle}</b>{emptyText}</div>
        ) : groupBy === 'none' ? renderRows(visibleTasks) : groups.map((g) => (
          <div key={g.key}>
            <div className="gh">{g.label}<span>{g.tasks.length}</span></div>
            {renderRows(g.tasks)}
          </div>
        ))}
      </div>

      <div className="nd">
        <button type="button" aria-expanded={showUnscheduled} onClick={toggleUnscheduled}>
          <span>Tasks with no date</span><i>{unscheduledLoading ? '…' : visibleUnscheduled.length}</i><QIcon n="down" s={15} w={2.2} />
        </button>
        {showUnscheduled && (
          <div className="sc">
            {visibleUnscheduled.length > 0 ? renderRows(visibleUnscheduled) : (
              <p className="nd0">{unscheduledLoading ? 'Loading…' : filtering ? 'No tasks match.' : 'No tasks without a date.'}</p>
            )}
          </div>
        )}
      </div>

      {snoozeAnchor && (
        <SnoozeMenu
          taskId={snoozeAnchor.taskId} snoozedUntil={snoozeAnchor.snoozedUntil} timed={snoozeAnchor.timed}
          anchor={snoozeAnchor.rect} onClose={() => setSnoozeAnchor(null)}
        />
      )}
    </section>
  );
}
