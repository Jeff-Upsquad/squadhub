import { dayKey, dayStart, shiftDay } from '../../components/time-activity/activityModel';

// Sample time for /screens-preview: a normal day and the days before it.
const today = dayKey();
const at = (day: number, minute: number) => new Date(dayStart(shiftDay(today, day)) + minute * 60000).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const session = (n: number, day: number, timer_type: string, from: number, to: number) => ({
  id: uuid(n), user_id: 'u-me', date: shiftDay(today, day), timer_type, start_time: at(day, from), end_time: at(day, to),
  duration_seconds: (to - from) * 60, is_auto_stopped: false, created_at: at(day, from),
});
export const timerSessions = [
  session(1, 0, 'work', 550, 785), session(2, 0, 'break', 785, 830), session(3, 0, 'no_work', 830, 845), session(4, 0, 'work', 845, 972),
  ...[-1, -2, -3].flatMap((d, i) => [session(10 + i * 3, d, 'work', 560 - i * 15, 790), session(11 + i * 3, d, 'break', 790, 835), session(12 + i * 3, d, 'work', 835, 1080 + i * 40)]),
];

const place = (space: string, list: string) => ({ space: { id: space, name: space }, list: { id: list, name: list }, folder: null });
const entry = (id: string, day: number, from: number, minutes: number, title: string, where: [string, string], extra: object = {}) => ({
  id, task_id: `t-${id}`, user_id: 'u-me', source: 'timer', started_at: at(day, from), stopped_at: at(day, from + minutes), duration_seconds: minutes * 60,
  note: null, edited_at: null, task: { id: `t-${id}`, title, list_id: 'l', time_tracked: minutes * 60, ...place(...where) }, ...extra,
});
export const timeEntries = [
  entry('e1', 0, 560, 85, 'Landing page copy', ['Client A', 'Website']),
  entry('e2', 0, 650, 120, 'Design time', ['UpSquad', 'Design'], { source: 'work_block', work_block_run_id: 'r1', children: [
    { task_id: 'c1', title: 'January post set', seconds: 4200, completed: false }, { task_id: 'c2', title: 'Story templates', seconds: 2100, completed: true },
  ] }),
  entry('e3', 0, 660, 70, 'January post set', ['UpSquad', 'Design']),
  entry('e4', 0, 850, 25, 'Reply to Client A', ['Client A', 'Requests'], { source: 'manual', note: 'Sent the new price list.', edited_at: at(0, 900) }),
  entry('e5', 0, 900, 50, 'Client A call', ['Client A', 'Calls']),
  entry('e6', -1, 580, 95, 'Sort old invoices', ['Accounts', 'GST']),
  entry('e7', -1, 860, 50, 'Client A call', ['Client A', 'Calls']),
  entry('e8', -2, 600, 180, 'Year-end stock count', ['Accounts', 'Tasks']),
  entry('e9', -3, 640, 75, 'Plan January', ['UpSquad', 'Tasks']),
];
export const timeStats = { office_timing: { office_hours_total_seconds: 9 * 3600 }, time_log_edit: { can_edit: true, window_hours: 0 } };
/** Two running timers, for the yellow card. */
export const runningTimers = () => [
  { taskId: 't-e3', taskTitle: 'January post set', listId: 'l', startedAt: Date.now() - 2544000, baseTracked: 0 },
  { taskId: 't-e4', taskTitle: 'Reply to client messages', listId: 'l', startedAt: Date.now() - 371000, baseTracked: 0 },
];

/** Saves a changed time the way the server does, so edits can be tried out. */
export function applyEdit(path: string, body: any) {
  const session: any = timerSessions.find((s) => path === `/timer/sessions/${s.id}`);
  const logged: any = timeEntries.find((e) => path === `/pm/tasks/${e.task_id}/time-entries/${e.id}`);
  const row = session ?? logged;
  if (!row) return false;
  if (session) {
    row.original_start_time ??= row.start_time;
    row.original_end_time ??= row.end_time;
    row.original_duration_seconds ??= row.duration_seconds;
  }
  Object.assign(row, body);
  if (session) row.duration_seconds = (Date.parse(row.end_time) - Date.parse(row.start_time)) / 1000;
  return true;
}
