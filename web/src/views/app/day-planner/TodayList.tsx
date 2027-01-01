import TaskLocation from '../../../components/pm/TaskLocation';
import { useEffect, useRef, useState } from 'react';
import type { Task } from '@squadhub/shared';
import { planDateKey } from '../../../hooks/useDayPlanner';
import { collapseGroupedTasks, isGroupedRow, GROUP_BY_OPTIONS } from '../../../lib/taskGrouping';
import { SubtaskMoveButton } from '../home/SubtaskMovePicker';
import GroupedTaskRow from '../home/GroupedTaskRow';
import { useLinkedTaskTrayDrop } from '../calendar/workBlockDrag';
import SnoozeMenu from './SnoozeMenu';
import { useDayTray, fmtDuration, DAY_CAPACITY_MIN, GROUP_SCOPE } from './useDayTray';

type Badge = 'overdue' | 'today' | 'focus' | 'starts';

// Group-by options mirror Home's Focus list plus Space/Folder/List, so the
// planner palette groups exactly like every other surface. "Work date" stays
// because planning is fundamentally about when you'll do the work.
const GROUP_OPTIONS = GROUP_BY_OPTIONS;

function badgesFor(t: Task, todayStr: string, yesterdayStr: string, tomorrowStr: string): Badge[] {
  const toDay = (v: string | null) => (v ? planDateKey(new Date(v)) : null);
  const dueStr = toDay(t.due_date);
  const workStr = toDay(t.work_date);
  const startStr = toDay(t.start_date);
  const focStr = toDay(t.focused_at);
  const out: Badge[] = [];
  if (dueStr && dueStr < todayStr) out.push('overdue');
  if (workStr && workStr <= todayStr) out.push('today');
  if (focStr && (focStr === todayStr || focStr === yesterdayStr)) out.push('focus');
  if (startStr && (startStr === todayStr || startStr === tomorrowStr)) out.push('starts');
  return out;
}

function priorityChip(p: Task['priority']): { level: 'emg' | 'p0' | 'p1'; label: string } | null {
  if (p === 'emergency') return { level: 'emg', label: 'Emergency' };
  if (p === 'urgent') return { level: 'p0', label: 'Urgent' };
  if (p === 'high') return { level: 'p1', label: 'High' };
  return null;
}

export default function TodayList() {
  const trayDrop = useLinkedTaskTrayDrop();
  const {
    tasks, isLoading, unscheduledLoading, focusTask, setActiveTask, groupBy, setScopedGroupBy, groupedExpanded, toggleGroupedExpanded, snoozeAnchor, setSnoozeAnchor, query, setQuery, draggingId, setDraggingId, showUnscheduled, toggleUnscheduled, todayStr, yesterdayStr, tomorrowStr, todayLabel, scheduledContainerIds, unplannedTasks, visibleTasks, visibleUnscheduled, plannedMin, toPlanMin, plannedPct, overCapacity, groups, openContainer, openSnooze, addToAllDay, isAllDayToday, relDay,
  } = useDayTray();
  const [menuOpen, setMenuOpen] = useState(false);
  const headActionsRef = useRef<HTMLDivElement>(null);

  // Close the group-by menu on an outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (headActionsRef.current && !headActionsRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // A single draggable palette row. Used both as a top-level row and as the
  // child renderer for collapsed multi-home ("ALSO IN") groups, so a grouped
  // task drags onto the calendar exactly like any other task.
  const renderRow = (t: Task) => {
    const badges = badgesFor(t, todayStr, yesterdayStr, tomorrowStr).filter((b) => b !== 'today');
    const pri = priorityChip(t.priority);
    const isFocused = !!t.focused_at;
    const isOverdue = badges.includes('overdue');
    const crumbs = [t.space?.name, t.folder?.name, t.list?.name].filter(Boolean) as string[];
    // Every date the task carries, in planning order.
    const dates = [
      t.due_date && { key: 'due', label: 'Due', value: relDay(t.due_date), tone: isOverdue ? 'overdue' : undefined },
      t.work_date && { key: 'work', label: 'Work', value: relDay(t.work_date) },
      t.start_date && { key: 'start', label: 'Start', value: relDay(t.start_date) },
    ].filter(Boolean) as { key: string; label: string; value: string; tone?: string }[];
    const hasChips = !!pri || badges.length > 0;
    return (
      <div
        key={t.id}
        className="dp-row"
        role="button"
        tabIndex={0}
        draggable
        data-dragging={draggingId === t.id || undefined}
        data-priority={pri?.level}
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-task-id', t.id);
          e.dataTransfer.setData('application/x-task-estimate', String(t.time_estimate ?? 30));
          // Recurrence template id (empty for non-recurring) so a drop into the
          // Evening/Night window can make the section stick for future copies.
          e.dataTransfer.setData('application/x-task-recurring-parent', t.recurring_parent_id ?? '');
          // Match the slot's dropEffect='move' — see DayCalendar.
          e.dataTransfer.effectAllowed = 'copyMove';
          setDraggingId(t.id);
        }}
        onDragEnd={() => setDraggingId(null)}
        onClick={() => setActiveTask(t.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveTask(t.id); } }}
        title="Click to open · drag onto the calendar to schedule"
      >
        <span className="grip" aria-hidden="true">
          <svg width="6" height="12" viewBox="0 0 6 12" fill="currentColor">
            <circle cx="1.2" cy="1.5" r="1.1" /><circle cx="4.8" cy="1.5" r="1.1" />
            <circle cx="1.2" cy="6" r="1.1" /><circle cx="4.8" cy="6" r="1.1" />
            <circle cx="1.2" cy="10.5" r="1.1" /><circle cx="4.8" cy="10.5" r="1.1" />
          </svg>
        </span>

        {/* Header: location path + focus star */}
        <div className="dp-card-top">
          {crumbs.length > 0 ? (
            <span className="crumb" title={crumbs.join(' › ')}>
              <svg className="ico" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
              </svg>
              {crumbs.map((c, i) => (
                <span key={i} className="part" data-last={i === crumbs.length - 1 || undefined}>
                  {i > 0 && <span className="sep">/</span>}
                  <span className="name">{c}</span>
                </span>
              ))}
            </span>
          ) : <span className="crumb" />}
          <button
            type="button"
            className="star"
            data-on={isFocused}
            onClick={(e) => { e.stopPropagation(); focusTask.mutate({ id: t.id, focused: !isFocused }); }}
            title={isFocused ? 'Remove from Focus today' : 'Mark as Focus today'}
            aria-label={isFocused ? 'Remove from Focus today' : 'Mark as Focus today'}
            aria-pressed={isFocused}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill={isFocused ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round">
              <path d="M12 2.5l2.97 6.02 6.65.97-4.81 4.69 1.13 6.62L12 17.7l-5.94 3.12 1.13-6.62L2.38 9.49l6.65-.97L12 2.5z" />
            </svg>
          </button>
        </div>

        <div className="dp-card-title">{t.title}</div>
        <TaskLocation task={t} />

        {hasChips && (
          <div className="dp-card-chips">
            {pri && (
              <span className="dp-pill pri" data-level={pri.level}>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M5 21V4a1 1 0 0 1 1-1h11.4a.6.6 0 0 1 .5.9L16 7.5l1.9 3.6a.6.6 0 0 1-.5.9H7v9H5z" />
                </svg>
                {pri.label}
              </span>
            )}
            {badges.map((b) => (
              <span key={b} className={`dp-pill ${b}`}>
                {b === 'overdue' && (
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true"><path d="M12 7v6M12 17h.01" /></svg>
                )}
                {b === 'focus' && (
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="4" /></svg>
                )}
                {b === 'starts' && (
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
                )}
                {badgeLabel(b)}
              </span>
            ))}
          </div>
        )}

        {/* Footer: every date + estimate; snooze + all-day appear on hover */}
        <div className="dp-card-foot">
          <div className="dates">
            {dates.length === 0 ? (
              <span className="date empty">No dates</span>
            ) : dates.map((d) => (
              <span key={d.key} className="date" data-tone={d.tone}>
                <span className="k">{d.label}</span>
                <span className="v">{d.value}</span>
              </span>
            ))}
          </div>
          <button
            type="button"
            className="allday"
            data-on={isAllDayToday(t) || undefined}
            onClick={(e) => addToAllDay(e, t)}
            title={isAllDayToday(t) ? 'Already in All-Day' : 'Add to All-Day'}
            aria-label={isAllDayToday(t) ? 'Already in All-Day' : 'Add to All-Day'}
            aria-pressed={isAllDayToday(t)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="5" width="18" height="16" rx="3" />
              <path d="M3 10h18M8 3v4M16 3v4M12 13v6M9.5 16h5" />
            </svg>
          </button>
          {t.parent_task_id && <SubtaskMoveButton task={t} className="dp-move" />}
          <button type="button" className="snooze" onClick={(e) => openSnooze(e, t)} title="Snooze" aria-label="Snooze task">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="13" r="8" />
              <path d="M12 9v4l2.5 1.5M5 3 2.5 5.5M19 3l2.5 2.5" />
            </svg>
          </button>
          <span className="est" data-empty={!t.time_estimate || undefined} title={t.time_estimate ? 'Estimate' : 'No estimate — schedules as 30m'}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
            </svg>
            {t.time_estimate ? fmtDuration(t.time_estimate) : '30m'}
          </span>
        </div>
      </div>
    );
  };

  // Collapse multi-homed tasks into one expandable "Grouped tasks under {name}"
  // row (same as Home); plain tasks render as normal draggable rows.
  const renderRows = (list: Task[]) =>
    collapseGroupedTasks(list)
      // Hide a group whose combined block is already on today's calendar.
      .filter((item) => !(isGroupedRow(item) && scheduledContainerIds.has(item.container.id)))
      .map((item) =>
        isGroupedRow(item) ? (
          <GroupedTaskRow
            key={`grp:${item.key}`}
            row={item}
            expanded={!!groupedExpanded[item.key]}
            onToggle={() => toggleGroupedExpanded(item.key)}
            onOpenContainer={openContainer}
            renderChild={renderRow}
            draggable
          />
        ) : (
          renderRow(item)
        ),
      );

  const currentLabel = GROUP_OPTIONS.find((o) => o.value === groupBy)?.label ?? 'None';
  const filtering = query.trim().length > 0;

  return (
    <div className="dp-list" {...trayDrop}>
      <div className="dp-list-head">
        <div className="dp-list-title">
          <div className="min-w-0">
            <h2>Planner</h2>
            <div className="sub">{todayLabel}</div>
          </div>
          <div className="dp-head-actions" ref={headActionsRef}>
            <button
              type="button"
              className="hm-pill"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 6h16M7 12h10M10 18h4" />
              </svg>
              {groupBy === 'none' ? 'Group' : currentLabel}
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            {menuOpen && (
              <div className="hm-menu" role="menu">
                <div className="hm-menu-label">Group tasks by</div>
                {GROUP_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={groupBy === opt.value}
                    className="hm-menu-item"
                    data-active={groupBy === opt.value}
                    onClick={() => { setScopedGroupBy(GROUP_SCOPE, opt.value); setMenuOpen(false); }}
                  >
                    <span>{opt.label}</span>
                    {groupBy === opt.value && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Day summary: how full today's calendar is, and what's left to place. */}
        <div className="dp-summary" data-over={overCapacity || undefined}>
          <div className="dp-summary-stats">
            <span className="dp-stat"><b>{fmtDuration(plannedMin)}</b> planned</span>
            <span className="dp-stat"><b>{unplannedTasks.length}</b> to place</span>
            <span className="dp-stat"><b>{fmtDuration(toPlanMin)}</b> to plan</span>
          </div>
          <div className="dp-meter-row">
            <div
              className="dp-meter"
              role="meter"
              aria-label="Planned time against an 8 hour day"
              aria-valuemin={0}
              aria-valuemax={DAY_CAPACITY_MIN}
              aria-valuenow={Math.min(plannedMin, DAY_CAPACITY_MIN)}
            >
              <span style={{ width: `${plannedPct}%` }} />
            </div>
            <span className="dp-meter-caption" title="Against an 8h day">
              {overCapacity
                ? `${fmtDuration(plannedMin - DAY_CAPACITY_MIN)} over`
                : `${fmtDuration(DAY_CAPACITY_MIN - plannedMin)} free`}
            </span>
          </div>
        </div>

        <label className="dp-search">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
            placeholder="Filter tasks"
            aria-label="Filter tasks"
          />
          {filtering && (
            <button type="button" className="clear" onClick={() => setQuery('')} aria-label="Clear filter">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          )}
        </label>
      </div>

      <div className="dp-tray">
        <div className="dp-tray-hint">
          <span>{filtering ? `${visibleTasks.length} matching` : 'To plan'}</span>
          <span className="drag-hint">Drag onto the calendar →</span>
        </div>
        {isLoading && visibleTasks.length === 0 ? (
          <div className="dp-skeletons" aria-label="Loading tasks">
            <div className="dp-skel" /><div className="dp-skel" /><div className="dp-skel" />
          </div>
        ) : visibleTasks.length === 0 ? (
          <div className="dp-empty">
            <span className="ico" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                {tasks.length > 0 && !filtering
                  ? <path d="M5 13l4 4L19 7" />
                  : <><rect x="3" y="4.5" width="18" height="17" rx="3" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /></>}
              </svg>
            </span>
            <span className="t">
              {filtering
                ? 'No tasks match'
                : tasks.length === 0
                  ? 'Nothing to plan yet'
                  : 'Everything is scheduled'}
            </span>
            <span className="s">
              {filtering
                ? 'Try a different word, or clear the filter.'
                : tasks.length === 0
                  ? 'Star a task or give it a work date to see it here.'
                  : 'Remove a block from the calendar to bring its task back.'}
            </span>
          </div>
        ) : groupBy === 'none' ? (
          <div className="dp-cards">{renderRows(visibleTasks)}</div>
        ) : (
          groups.map((g) => (
            <div key={g.key} className="hm-group">
              <div className="hm-group-head">
                {g.color && <span className="swatch" aria-hidden="true" style={{ background: g.color }} />}
                <span>{g.label}</span>
                <span className="count">{g.tasks.length}</span>
              </div>
              <div className="dp-cards">{renderRows(g.tasks)}</div>
            </div>
          ))
        )}
      </div>

      {/* Dateless tasks assigned to you — hidden from the planner by design.
          Collapsed by default; toggle persists in localStorage. Sticky bottom
          bar so it's always visible, with a count pill so it can't be missed. */}
      <div className="dp-nodate" data-open={showUnscheduled || undefined}>
        <button
          type="button"
          className="dp-nodate-toggle"
          onClick={toggleUnscheduled}
          aria-expanded={showUnscheduled}
          title={showUnscheduled ? 'Hide tasks without dates' : 'Show tasks without dates'}
        >
          <span className="ico" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4.5" width="18" height="17" rx="3" />
              <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
              <path d="M9.5 15.5l1.2 1.2 2.8-2.8" />
            </svg>
          </span>
          <span className="txt">
            <span className="t">Tasks with no date</span>
            <span className="s">
              {showUnscheduled ? 'Drag one onto the calendar to schedule it' : 'Review and plan the ones without a date'}
            </span>
          </span>
          <span className="count" data-zero={visibleUnscheduled.length === 0 || undefined} aria-label={`${visibleUnscheduled.length} tasks with no date`}>
            {unscheduledLoading ? '…' : visibleUnscheduled.length}
          </span>
          <svg className="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 15l6-6 6 6" />
          </svg>
        </button>
        {showUnscheduled && (
          <div className="dp-nodate-body">
            {unscheduledLoading && visibleUnscheduled.length === 0 ? (
              <div className="dp-skeletons"><div className="dp-skel" /><div className="dp-skel" /></div>
            ) : visibleUnscheduled.length === 0 ? (
              <div className="dp-empty compact"><span className="s">No dateless tasks assigned to you.</span></div>
            ) : (
              <div className="dp-cards">{renderRows(visibleUnscheduled)}</div>
            )}
          </div>
        )}
      </div>

      {snoozeAnchor && (
        <SnoozeMenu
          taskId={snoozeAnchor.taskId}
          snoozedUntil={snoozeAnchor.snoozedUntil}
          timed={snoozeAnchor.timed}
          anchor={snoozeAnchor.rect}
          onClose={() => setSnoozeAnchor(null)}
        />
      )}
    </div>
  );
}

function badgeLabel(b: Badge): string {
  switch (b) {
    case 'overdue': return 'Overdue';
    case 'today': return 'Today';
    case 'focus': return 'Focus';
    case 'starts': return 'Starts soon';
  }
}
