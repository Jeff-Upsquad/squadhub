import { HomeSnoozed, HomeUpcoming, useHomeUpcoming } from './HomeUpcoming';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePMStore } from '../../../stores/pmStore';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useNewTasks, useReviewTask, type NewTask } from '../../../hooks/useNewTasks';
import { useTaskTypes } from '../../../hooks/useTaskTypes';
import { groupTasks, type GroupBy } from '../../../lib/taskGrouping';
import NewTaskRow from './NewTaskRow';
import HomeSlider, { GroupMenu, SliderEmpty, SliderLoading, TileList } from './HomeSlider';
import { CloseIcon } from './homeUi';

// Persisted scope so the New Tasks tab remembers its grouping like every
// other Home surface (Focus list, Today/Overdue/Tomorrow/All, cards).
const GROUP_SCOPE = 'home:new-tasks';

// The "New Tasks" review queue: a wide slider over My Home. Portaled to
// <body> and kept transform-free so the field pickers' fixed positioning stays
// anchored to the viewport. Phones have no room for the table, so there the
// queue is a list slide-in like the other tiles, with a Reviewed button.
export default function NewTasksPanel() {
  const open = usePMStore((s) => s.newTasksOpen);
  const setOpen = usePMStore((s) => s.setNewTasksOpen);
  const { shown, closing } = useSlidePresence(open || null);
  const [showReviewed, setShowReviewed] = useState(false);

  const isMobile = useIsMobile();
  const reviewTask = useReviewTask();
  const setActiveList = usePMStore((s) => s.setActiveList);

  const { data, isLoading } = useNewTasks({ includeReviewed: showReviewed, enabled: open });
  const { data: taskTypes } = useTaskTypes();
  const tasks = data || [];
  const { active, upcoming, snoozed } = useHomeUpcoming(tasks);
  const reviewedCount = showReviewed ? tasks.filter((t) => t.reviewed).length : 0;

  const groupBy = (usePMStore((s) => s.groupByScope[GROUP_SCOPE] ?? s.todayListGroupBy ?? 'none')) as GroupBy;
  const setScopedGroupBy = usePMStore((s) => s.setScopedGroupBy);
  const fadingTaskIds = usePMStore((s) => s.fadingTaskIds);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const grouped = useMemo(
    () => (groupBy === 'none' ? [] : groupTasks(active, groupBy, tz, fadingTaskIds, taskTypes)),
    [active, groupBy, tz, fadingTaskIds, taskTypes],
  );

  useEffect(() => {
    if (!shown) setShowReviewed(false);
  }, [shown]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // A task detail panel opened from a row sits on top — let it take Escape first
      // so closing the task doesn't also close this popup.
      if (usePMStore.getState().activeTaskId) return;
      // Don't swallow Escape meant for an open picker's search box.
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!shown || typeof document === 'undefined') return null;

  const count = tasks.length;
  const sub = isLoading
    ? 'Loading…'
    : count === 0
      ? showReviewed ? 'No reviewed tasks yet' : 'You’re all caught up'
      : upcoming.length || snoozed.length
        ? `${active.length} active`
        : `${count} ${count === 1 ? 'task' : 'tasks'} ${showReviewed ? 'in your queue' : 'to review'}`;

  const renderTiles = (list: NewTask[]) => (
    <TileList tasks={list} groupBy={groupBy}
      onOpenContainer={(c) => { setOpen(false); if (c.type === 'list') setActiveList(c.id); }}
      extras={(t) => {
        const reviewed = !!(t as NewTask).reviewed;
        return { acknowledged: reviewed, onAcknowledge: () => reviewTask.mutate({ taskId: t.id, reviewed: !reviewed }) };
      }} />
  );

  if (isMobile) {
    return (
      <HomeSlider title="New Tasks" sub={sub} closing={closing} onClose={() => setOpen(false)}
        actions={count > 0 && <GroupMenu value={groupBy} onChange={(next) => setScopedGroupBy(GROUP_SCOPE, next)} />}>
        {isLoading ? <SliderLoading /> : count === 0 ? (
          <SliderEmpty title={showReviewed ? 'No reviewed tasks' : 'All caught up'} sub="New tasks assigned to you land here for review." />
        ) : (
          <>
            {active.length > 0 && renderTiles(active)}
            <HomeUpcoming count={upcoming.length}>{renderTiles(upcoming)}</HomeUpcoming>
            <HomeSnoozed tasks={snoozed} />
          </>
        )}
        <button type="button" className="sl-more" onClick={() => setShowReviewed((v) => !v)}>
          {showReviewed ? 'Hide reviewed' : 'Show reviewed'}
        </button>
      </HomeSlider>
    );
  }

  return createPortal(
    <div className="nt-overlay slide-root tl tp" data-closing={closing || undefined}>
      <div className="nt-backdrop slide-backdrop" onClick={() => setOpen(false)} />
      <div className="nt-modal slide-panel" role="dialog" aria-modal="true" aria-label="New Tasks">
        <div className="nt-head">
          <div className="nt-head-text">
            <h2 className="t-h3">New Tasks</h2>
            <p className="t-num">{sub}</p>
          </div>
          <button type="button" className="sl-chip" aria-pressed={showReviewed} onClick={() => setShowReviewed((v) => !v)} title="Include tasks you've already reviewed">
            {showReviewed ? 'Hide reviewed' : 'Show reviewed'}
          </button>
          {count > 0 && <GroupMenu value={groupBy} onChange={(next) => setScopedGroupBy(GROUP_SCOPE, next)} />}
          <span aria-hidden="true" className="sl-esc">esc</span>
          <button type="button" className="sl-x" aria-label="Close" title="Close" onClick={() => setOpen(false)}><CloseIcon /></button>
        </div>

        <div className="nt-scroll">
          <div className="nt-table">
            <div className="nt-head-row">
              <div className="nt-col nt-c-review">Review</div>
              <div className="nt-col nt-c-task">Task</div>
              <div className="nt-col nt-c-list">List</div>
              <div className="nt-col nt-c-assignee">Assignee</div>
              <div className="nt-col nt-c-priority">Priority</div>
              <div className="nt-col nt-c-status">Status</div>
              <div className="nt-col nt-c-type">Task type</div>
              <div className="nt-col nt-c-date">Due date</div>
              <div className="nt-col nt-c-date">Start date</div>
              <div className="nt-col nt-c-date">Work date</div>
              <div className="nt-col nt-c-estimate">Estimate</div>
            </div>

            {isLoading ? (
              <div className="nt-skel-wrap" aria-hidden="true">
                <div className="nt-skel" />
                <div className="nt-skel" style={{ animationDelay: '0.12s' }} />
                <div className="nt-skel" style={{ animationDelay: '0.24s' }} />
              </div>
            ) : count === 0 ? (
              <div className="nt-empty">
                <div className="rule" />
                <div className="h">{showReviewed ? 'No reviewed tasks' : 'All caught up'}</div>
                <div className="p">
                  {showReviewed
                    ? 'Tasks you tick as reviewed appear here so you can undo.'
                    : 'New tasks assigned to you — and tasks you created but haven’t assigned yet — land here for review.'}
                </div>
              </div>
            ) : groupBy === 'none' ? (
              active.map((task) => (
                <NewTaskRow key={task.id} task={task} showReviewed={showReviewed} taskTypes={taskTypes} />
              ))
            ) : (
              grouped.map((g) => (
                <div key={g.key} className="nt-group">
                  <div className="nt-head-row nt-group-row">
                    <div className="nt-col nt-c-task" style={{ gridColumn: '1 / -1' }}>
                      {g.color && (
                        <span aria-hidden="true" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, background: g.color, marginRight: 6, verticalAlign: '1px' }} />
                      )}
                      {g.label} · {g.tasks.length}
                    </div>
                  </div>
                  {g.tasks.map((task) => (
                    <NewTaskRow key={task.id} task={task} showReviewed={showReviewed} taskTypes={taskTypes} />
                  ))}
                </div>
              ))
            )}
          </div>
          <HomeUpcoming count={upcoming.length}>{renderTiles(upcoming)}</HomeUpcoming>
          <HomeSnoozed tasks={snoozed} />
        </div>

        {showReviewed && reviewedCount > 0 && (
          <div className="nt-foot">{reviewedCount} reviewed — untick to restore to your queue</div>
        )}
      </div>
    </div>,
    document.body,
  );
}
