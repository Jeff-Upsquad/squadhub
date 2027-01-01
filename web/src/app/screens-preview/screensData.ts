import type { Goal, GoalTask, GoalsData } from '@squadhub/shared';
import { ago } from './inboxData';

const key = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ── Routines ───────────────────────────────────────────────────────────────

const block = (id: string, title: string, start: number, end: number, weekdays: number[], today_seconds: number, extra: object = {}) => ({
  id, title, list_id: 'l-personal', start_minute: start, end_minute: end,
  block_recurrence: { kind: 'weekly', weekdays }, recurrence: null, today_copy: null, next_occurrence: key(1),
  sessions: 14, total_seconds: 52_000, today_seconds, last_session_at: ago(0, 9), ...extra,
});
export const workBlocks = [
  block('wb1', 'Design hours', 600, 720, [1, 2, 3, 4, 5], 2700),
  block('wb2', 'Client replies', 960, 990, [1, 2, 3, 4, 5], 0),
  block('wb3', 'Weekly accounts', 660, 780, [6], 0, { next_occurrence: key(2) }),
];
export const activeBlock = {
  run: { id: 'run1', task_id: 'wb1', user_id: 'u-me', started_at: new Date(Date.now() - 1_460_000).toISOString(), ended_at: null, duration_seconds: null },
  task: { id: 'wb1', title: 'Design hours', list_id: 'l-personal', task_type_id: null },
};
const routine = (id: string, title: string, recurrence: object, next: string, count: number, extra: object = {}) => ({
  id, title, recurrence, recurrence_paused: false, next_occurrence: next, instance_count: count, last_instance_date: key(-1),
  today_copy: null, list_id: 'l-web', list: { id: 'l-web', name: 'Social posts' }, space: { id: 'sp-product', name: 'Client A' }, folder: null,
  priority: 'normal', status: 'todo', assignees: [{ id: 'u-anu', display_name: 'Anu', email: '', avatar_url: null }], ...extra,
});
export const routines = [
  routine('r1', 'Post the daily story', { kind: 'weekdays' }, key(0), 84),
  routine('r2', 'Send the weekly client report', { kind: 'weekly', weekdays: [5] }, key(3), 21),
  routine('r3', 'Pay the office bills', { kind: 'monthly', day_of_month: 5 }, key(4), 9),
  routine('r4', 'Back up project files', { kind: 'weekly', weekdays: [6] }, key(1), 33, { recurrence_paused: true, next_occurrence: null }),
];

// ── My Tasks ───────────────────────────────────────────────────────────────

const personal = (id: string, title: string, extra: object = {}) => ({
  id, title, list_id: 'l-personal', list: { id: 'l-personal', name: 'My Tasks' }, space: { id: 'sp-personal', name: 'My Tasks' }, folder: null,
  parent_task_id: null, description: null, status: 'open', status_id: null, priority: 'normal', position: 0, tags: [], subtasks: [],
  assignees: [{ id: 'u-me', display_name: 'Jeff', email: '', avatar_url: null }], due_date: null, work_date: null, start_date: null, focused_at: null,
  time_estimate: null, time_tracked: 0, metadata: {}, snoozed_until: null, created_at: ago(4, 10), updated_at: ago(1, 10), ...extra,
});
export const personalTasks = [
  personal('p1', 'Send GST papers to the accountant', { priority: 'urgent', due_date: ago(0, 12), work_date: ago(0, 9), focused_at: ago(0, 9), time_tracked: 1500 }),
  personal('p2', 'Review the January post set', { priority: 'high', work_date: ago(0, 9), focused_at: ago(0, 9), time_tracked: 3900 }),
  personal('p3', 'Plan the team lunch', {
    work_date: ago(-2, 9), time_tracked: 600, tags: [{ id: 'tag1', name: 'Office', color: '#5B7BC0' }],
    subtasks: [personal('p3a', 'Ask everyone for a date', { parent_task_id: 'p3', status: 'closed' }), personal('p3b', 'Book the table', { parent_task_id: 'p3' })],
  }),
  personal('p4', 'Renew the domain', { priority: 'high', due_date: ago(3, 9) }),
  personal('p5', 'Write interview questions', { status: 'time_tracked', priority: 'low', time_tracked: 2400 }),
  personal('p6', 'Clean up the shared drive', { status: 'closed', priority: 'none', time_tracked: 5400 }),
  personal('p7', 'Update the price list', { status: 'closed' }),
];

const listView = (id: string, name: string, view_type: string, position: number) => ({
  id, list_id: 'l-personal', view_type, name, position, is_default: position === 0, is_private: false, owner_id: null, config: {},
  created_by: 'u-me', created_at: ago(9, 9), updated_at: ago(9, 9),
});
export const listViews = [listView('v1', 'List', 'list', 0), listView('v2', 'Board', 'board', 1)];

// ── Goals ──────────────────────────────────────────────────────────────────

const goalTask = (id: string, title: string, from: number | null, to: number | null, extra: Partial<GoalTask> = {}): GoalTask => ({
  id, title, status: extra.completed ? 'done' : 'todo', completed: false, priority: 'normal', display_number: 1, parent_task_id: null,
  list_id: 'l-web', list_name: 'SquadBooks', folder_name: 'Development', space_id: 'sp-product', space_name: 'UpSquad', space_color: '#7C5CFF',
  assignee_ids: ['u-rahul'], work_date: from == null ? null : key(from), work_end_date: to == null ? null : key(to), start_date: null, due_date: null,
  scheduled: from != null, can_edit: true, direct: true, source_ids: [], ...extra,
});
const plain = (prefix: string, count: number, done: number) =>
  Array.from({ length: count }, (_, i) => goalTask(`${prefix}${i}`, `Task ${i + 1}`, null, null, { completed: i < done }));

function goal(id: string, project_id: string, name: string, description: string, due: number, tasks: GoalTask[], extra: Partial<Goal> = {}): Goal {
  const done = tasks.filter((t) => t.completed).length;
  return {
    id, workspace_id: 'ws-preview', project_id, name, description, status: done === tasks.length ? 'achieved' : 'in_progress', stored_status: 'in_progress',
    priority: 'normal', assignee_ids: ['u-anu'], labels: [], work_start_date: key(-9), work_end_date: key(6), start_date: key(-14), due_date: key(due),
    created_by: 'u-me', created_at: ago(29, 10), updated_at: ago(0, 9), tasks, dependencies: [], sources: [],
    task_count: tasks.length, completed_count: done, progress: Math.round((done / tasks.length) * 100), hidden_task_count: 0, ...extra,
  };
}
const launch = [
  goalTask('e0', 'Client list and access', -12, -11, { completed: true, assignee_ids: ['u-me'] }),
  goalTask('e1', 'Purchase bill entry', -12, -9, { completed: true }),
  goalTask('e2', 'Sales bill entry', -11, -8, { completed: true }),
  goalTask('e3', 'Ledger page', -10, -7, { completed: true }),
  goalTask('e4', 'Bank matching screen', -9, -4, { completed: true, start_date: key(-9), due_date: key(-4) }),
  goalTask('e5', 'Backup every night', -8, -7, { completed: true }),
  goalTask('e6', 'GST report', -6, -1, { completed: true, start_date: key(-6), due_date: key(-1) }),
  goalTask('e7', 'Bill printing', -3, 1, { start_date: key(-4), due_date: key(2) }),
  goalTask('e8', 'Import old ledgers', -2, -1, { start_date: key(-2), due_date: key(-1), assignee_ids: ['u-meera'] }),
  goalTask('e9', 'Test with two clients', 2, 5, { start_date: key(2), due_date: key(6), assignee_ids: ['u-me', 'u-meera'] }),
  goalTask('e10', 'Write the welcome email', 4, 6, { assignee_ids: ['u-anu'] }),
  goalTask('e11', 'Record a short demo', null, null, { assignee_ids: ['u-anu'] }),
  goalTask('e12', 'Price list for clients', null, null, { due_date: key(7), scheduled: false }),
  goalTask('e13', 'Set up support inbox', null, null),
];
const dep = (id: string, from: string, to: string) => ({ id, goal_id: 'g1', from_task_id: from, to_task_id: to, from_endpoint: 'end' as const, to_endpoint: 'start' as const });
export const goalsData: GoalsData = {
  projects: [
    { id: 'gp1', workspace_id: 'ws-preview', name: 'SquadBooks', color: '#7C5CFF' },
    { id: 'gp2', workspace_id: 'ws-preview', name: 'Studio', color: '#17A673' },
  ] as GoalsData['projects'],
  goals: [
    goal('g1', 'gp1', 'Launch SquadBooks to the first ten clients', 'Bills, GST and bank matching ready for daily use.', 9, launch, {
      priority: 'high', assignee_ids: ['u-me', 'u-meera'], labels: ['Launch'], dependencies: [dep('d1', 'e7', 'e9'), dep('d2', 'e9', 'e10')],
      sources: [{ id: 's1', goal_id: 'g1', resource_type: 'list', resource_id: 'l-web', name: 'SquadBooks', path: 'UpSquad › Development' }],
    }),
    goal('g2', 'gp1', 'Help pages for every screen', 'Short pages with pictures.', -2, plain('h', 10, 6)),
    goal('g3', 'gp2', 'January content for all clients', 'Nine posts and four stories each.', 3, plain('j', 13, 5), { priority: 'urgent', assignee_ids: ['u-anu', 'u-rahul', 'u-me'] }),
    goal('g4', 'gp2', 'New portfolio site', '', 90, plain('n', 1, 0), { priority: 'low', status: 'planned', stored_status: 'planned', assignee_ids: ['u-rahul'] }),
    goal('g5', 'gp2', 'Move files to the new drive', 'All client folders in one place.', -12, plain('m', 4, 4)),
  ],
};
