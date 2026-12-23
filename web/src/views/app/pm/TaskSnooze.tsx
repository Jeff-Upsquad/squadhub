import { useState } from 'react';
import type { Task } from '@squadhub/shared';
import { isTaskSnoozed } from '../../../hooks/useTaskSnoozes';
import SnoozeMenu from '../day-planner/SnoozeMenu';

export function SnoozeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5l3 2" />
    </svg>
  );
}

export function TaskSnoozeButton({ task, className = 'task-snooze-button', text, tip = false }: {
  task: Pick<Task, 'id' | 'snoozed_until' | 'snooze_notify_user_id'>;
  className?: string;
  text?: string;
  /** The surrounding toolbar draws its own tooltip from `data-tip`. */
  tip?: boolean;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const snoozed = isTaskSnoozed(task);
  const label = text ?? (snoozed ? 'Manage snooze' : 'Snooze task');
  return (
    <>
      <button type="button" className={className} title={tip ? undefined : label} data-tip={tip ? label : undefined} aria-label={label} aria-haspopup="dialog"
        aria-expanded={!!anchor} onMouseDown={(e) => { if (anchor) e.stopPropagation(); }} onKeyDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect());
        }}>
        <SnoozeIcon />{text && <span>{text}</span>}
      </button>
      {anchor && <SnoozeMenu taskId={task.id} snoozedUntil={snoozed ? task.snoozed_until : null} timed={!!task.snooze_notify_user_id} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
}

export function TaskSnoozeTabs({ selected, count, onChange }: {
  selected: boolean; count: number; onChange: (snoozed: boolean) => void;
}) {
  return (
    <nav className="task-snooze-tabs" aria-label="Task visibility">
      <button type="button" aria-pressed={!selected} onClick={() => onChange(false)}>Tasks</button>
      <button type="button" aria-pressed={selected} onClick={() => onChange(true)}>
        <SnoozeIcon /> Snoozed{count > 0 && <span>{count}</span>}
      </button>
    </nav>
  );
}

const wakeTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function SnoozedTaskList({ tasks, onOpen, canEdit = true, loading = false }: {
  tasks: Task[]; onOpen: (id: string) => void; canEdit?: boolean; loading?: boolean;
}) {
  if (loading) return <p className="task-snooze-empty">Loading tasks…</p>;
  if (!tasks.length) return <p className="task-snooze-empty">No snoozed tasks here.</p>;
  const ordered = [...tasks].sort((a, b) => Date.parse(a.snoozed_until!) - Date.parse(b.snoozed_until!));
  return (
    <ul className="task-snooze-list">
      {ordered.map((task) => (
        <li key={task.id}>
          <SnoozeIcon />
          <button type="button" onClick={() => onOpen(task.id)}>{task.title}</button>
          <time dateTime={task.snoozed_until!}>{wakeTime.format(new Date(task.snoozed_until!))}</time>
          {canEdit && <TaskSnoozeButton task={task} />}
        </li>
      ))}
    </ul>
  );
}
