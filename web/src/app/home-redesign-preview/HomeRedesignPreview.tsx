'use client';

import { useEffect, useState } from 'react';
import Home from '../../views/app/home/Home';
import MobileShell from '../../mobile/MobileShell';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useAuthStore } from '../../stores/authStore';
import GlobalTaskDetailPanel from '../../views/app/home/GlobalTaskDetailPanel';
import GlobalTaskPeekPanel from '../../views/app/home/GlobalTaskPeekPanel';
import GroupRunDetailPanel from '../../views/app/pm/GroupRunDetailPanel';
import TimerConflictDialog from '../../components/TimerConflictDialog';
import type { WorkBlockRun } from '../../hooks/useWorkBlocks';
import { usePMStore } from '../../stores/pmStore';
import { installPreviewApi, type PreviewResponder } from '../day-planner-preview/mockApi';

// The real My Home on sample data: every section filled, nothing saved. At phone
// widths it is the real phone shell.

const at = (days: number, hour = 0, minute = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
const dateKey = (days: number) => {
  const d = new Date(at(days, 12));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ME = { id: 'u-me', display_name: 'You', email: 'preview@squadhub.local', avatar_url: null };
const ANU = { id: 'u-anu', display_name: 'Anu Mathew', email: 'anu@squadhub.local', avatar_url: null };
const PRODUCT = { id: 'sp-product', name: 'Product' };
const GROWTH = { id: 'sp-growth', name: 'Growth' };
const OPS = { id: 'sp-ops', name: 'Operations' };
const WEB = { id: 'l-web', name: 'Web app' };
const LAUNCH = { id: 'l-launch', name: 'Q4 launch' };
const ADMIN = { id: 'l-admin', name: 'Admin' };
const HIRING = { id: 'l-hiring', name: 'Hiring' };
const REELS = { type: 'list' as const, id: 'l-launch', name: 'Launch reels' };

type Bucket = 'in_progress_today' | 'today' | 'overdue' | 'tomorrow' | 'later' | 'focused' | 'new';
const sample = (bucket: Bucket, id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id: `hr-${id}`, title, bucket, assignees: [ME], space: PRODUCT, list: WEB, ...extra,
});

const LEE = { id: 'u-lee', display_name: 'Lee Thomas', email: 'lee@squadhub.local', avatar_url: null };
const PEOPLE = [ME, ANU, LEE];
// Subtasks are tasks of their own here, so each one opens and saves.
const subtask = (parent: string, id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id: `hr-${id}`, title, parent_task_id: `hr-${parent}`, status: 'todo', assignee_ids: [ME.id], space: PRODUCT, list: WEB, folder: { id: 'f-preview', name: 'Product delivery' }, metadata: {}, ...extra,
});

const workBlocks = [
  { id: 'hr-general-block', title: 'General Works', start_minute: 540, end_minute: 600 },
  { id: 'hr-coding-block', title: 'Coding Block', start_minute: 660, end_minute: 780 },
].map((block) => ({
  ...block, assignees: [ME], list: WEB, list_id: WEB.id, space: PRODUCT,
  task_type_key: 'work_block', status: 'todo', today_seconds: 0, today_copy: null,
}));

const routineCopy = { id: 'hr-daily-planning-today', title: 'Daily planning', list: WEB, list_id: WEB.id, space: PRODUCT, assignees: [ME], status: 'todo', time_tracked: 0 };
const routine = { ...routineCopy, id: 'hr-daily-planning', recurrence: { kind: 'daily' }, today_copy: routineCopy };

const samples = [
  ...workBlocks,
  routineCopy,
  subtask('pipeline', 'pipeline-a', 'Reproduce with a shared list', { status: 'done', display_number: 413, due_date: at(-2), time_tracked: 2700 }),
  subtask('pipeline', 'pipeline-b', 'List every query that joins on lists', { status: 'done', display_number: 414, due_date: at(-1), time_tracked: 4500 }),
  subtask('pipeline', 'pipeline-c', 'Write the regression test', { display_number: 415, due_date: at(3), work_date: at(0), time_tracked: 1512, description: 'Cover a task that lives in two lists, and one that lives in three.' }),
  subtask('pipeline', 'pipeline-d', 'Check the report totals', { display_number: 416, due_date: at(5), assignee_ids: [ANU.id, LEE.id, ME.id], metadata: { subtask_section_id: 'sec-qa' } }),
  subtask('pipeline', 'pipeline-e', 'Tell the Growth team', { display_number: 417, due_date: at(-1), assignee_ids: [], metadata: { subtask_section_id: 'sec-qa' } }),
  subtask('pipeline-c', 'pipeline-c1', 'Two lists', { display_number: 418 }),
  subtask('pipeline-c', 'pipeline-c2', 'Three lists', { display_number: 419, assignee_ids: [ANU.id] }),
  sample('in_progress_today', 'pipeline', 'Tasks appearing twice in the pipeline cards', {
    time_tracked: 6540, time_estimate: 120, work_date: at(-3), start_date: at(-6), due_date: at(5), priority: 'high', display_number: 412, folder: { id: 'f-preview', name: 'Product delivery' },
    description: 'A task that lives in two lists is counted once per list, so the pipeline cards show it twice and the totals drift.\n\nKeep one card per task and show the extra lists on the card instead. The report totals should come down to match the list view.',
    parent_task: { id: 'hr-release', title: 'Ship the Android release build' }, tags: [{ id: 'tag-bug', name: 'Bug', color: '#E5484D' }, { id: 'tag-pipe', name: 'Pipeline', color: '#3B82F6' }],
    status: 'in_progress', creator: ANU, created_via: 'desktop', metadata: { subtask_sections: [{ id: 'sec-qa', title: 'Before release' }] },
  }),
  sample('in_progress_today', 'invoice', 'Reconcile the partner invoices', { time_tracked: 2700, due_date: at(-2), space: OPS, list: ADMIN }),
  sample('in_progress_today', 'emails', 'Rewrite the onboarding emails', { time_tracked: 1500, work_date: at(0), space: GROWTH, list: LAUNCH, parent_task: { id: 'p1', title: 'Onboarding refresh' } }),
  sample('today', 'release', 'Ship the Android release build', { priority: 'top', work_date: at(0), due_date: at(1), time_tracked: 3600 }),
  sample('today', 'contract', 'Sign off the partner contract', { priority: 'top', work_date: at(0), space: OPS, list: ADMIN }),
  sample('today', 'hero', 'Pick the launch hero image', { priority: 'top', work_date: at(0), due_date: at(-1), space: GROWTH, list: LAUNCH }),
  sample('focused', 'copy', 'Review the onboarding flow copy with design', { task_type_id: 'tt-design', metadata: { custom: { format: ['Post', 'Story'], size: '1080 × 1350', brief: 'Short, friendly, one line per screen.' } }, priority: 'urgent', focused_at: at(0), work_date: at(0), time_estimate: 45 }),
  sample('focused', 'safari', 'Fix the drag preview on Safari', { focused_at: at(0), due_date: at(-1), time_estimate: 90, time_tracked: 1260 }),
  sample('focused', 'reel-1', 'Cut the teaser reel', { focused_at: at(0), space: GROWTH, list: LAUNCH, group_container: REELS }),
  sample('focused', 'reel-2', 'Caption the founder reel', { focused_at: at(0), space: GROWTH, list: LAUNCH, group_container: REELS }),
  sample('focused', 'reel-3', 'Export the reels for review', { focused_at: at(0), space: GROWTH, list: LAUNCH, group_container: REELS }),
  sample('focused', 'offer', 'Send the offer letter to the backend candidate', { focused_at: at(0), space: OPS, list: HIRING, time_estimate: 20 }),
  sample('focused', 'notes', 'Prepare one-to-one notes', { focused_at: at(0), space: OPS, list: HIRING }),
  sample('focused', 'plan', 'Plan tomorrow', { focused_at: at(0), space: OPS, list: ADMIN }),
  sample('focused', 'snoozed', 'Follow up with the licence vendor', { focused_at: at(0), space: OPS, list: ADMIN, snoozed_until: at(1, 9) }),
  sample('today', 'blog', 'Draft the launch announcement', { work_date: at(0), space: GROWTH, list: LAUNCH }),
  sample('today', 'flags', 'Clean up stale feature flags', { priority: 'urgent', work_date: at(0), time_tracked: 540 }),
  sample('today', 'feedback', 'Reply to the partner feedback thread', { work_date: at(0), space: GROWTH, list: LAUNCH }),
  sample('today', 'story-1', 'Resize story one', { work_date: at(0), space: GROWTH, list: LAUNCH, group_container: REELS }),
  sample('today', 'story-2', 'Resize story two', { work_date: at(0), space: GROWTH, list: LAUNCH, group_container: REELS }),
  sample('overdue', 'payroll', 'Payroll sign-off', { priority: 'urgent', due_date: at(-6), space: OPS, list: ADMIN }),
  sample('overdue', 'licences', 'Renew the design tool licences', { due_date: at(-3), work_date: at(-2), space: OPS, list: ADMIN }),
  sample('tomorrow', 'roadmap', 'Quarterly roadmap review', { work_date: at(1) }),
  sample('later', 'retro', 'Launch retro with the squad', { work_date: at(8), space: GROWTH, list: LAUNCH }),
  sample('new', 'new-1', 'Audit the pricing page on mobile', { priority: 'high', due_date: at(3) }),
  sample('new', 'new-2', 'Collect testimonials from the beta squads', { space: GROWTH, list: LAUNCH, time_estimate: 60 }),
  sample('new', 'new-3', 'Update the interview scorecard', { space: OPS, list: HIRING }),
];

const goal = {
  id: 'hr-goal', workspace_id: 'ws-preview', project_id: 'hr-project', name: 'Launch the Q4 campaign', description: '',
  status: 'in_progress', stored_status: 'in_progress', priority: 'top', assignee_ids: [ME.id], labels: [],
  work_start_date: dateKey(-5), work_end_date: dateKey(9), start_date: dateKey(-5), due_date: dateKey(9),
  created_by: ME.id, created_at: at(-5), updated_at: at(-1),
  tasks: [], dependencies: [], sources: [], task_count: 8, completed_count: 5, progress: 63, hidden_task_count: 0,
};
const project = { id: 'hr-project', workspace_id: 'ws-preview', name: 'Q4 launch', color: '#ff6b4a', created_at: at(-30), updated_at: at(-1) };

// What the task panel loads for the first sample task; the others open empty.
const files = [
  { id: 'at-1', file_name: 'pipeline-before.png', file_size: 482_000, mime_type: 'image/svg+xml', file_url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='90'%3E%3Crect width='80' height='90' fill='%233b82f6'/%3E%3Crect x='14' y='18' width='52' height='14' rx='4' fill='white'/%3E%3Crect x='14' y='40' width='52' height='14' rx='4' fill='white'/%3E%3C/svg%3E" },
  { id: 'at-2', file_name: 'Pipeline counts.xlsx', file_size: 38_400, mime_type: 'application/vnd.ms-excel', file_url: 'data:,' },
  { id: 'at-3', file_name: 'voice-note.webm', file_size: 91_000, mime_type: 'audio/webm', file_url: 'data:,' },
].map((f, i) => ({ ...f, task_id: 'hr-pipeline', object_key: f.id, uploaded_by: ANU.id, uploaded_at: at(-i, 11, 20) }));
const comments: Record<string, Record<string, unknown>[]> = {
  'hr-pipeline': [
    { id: 'c-1', content: 'Seeing this on the Growth board as well. The same three tasks show in both columns.', created_at: at(-4, 10, 12), user: ANU },
    { id: 'c-2', content: 'Found it: the query joins on every list the task sits in. Fixing the join.', created_at: at(-1, 15, 20), user: ME },
    { id: 'c-3', content: 'Can you check the report totals too before we ship?', created_at: at(-1, 16, 5), user: ANU },
    { id: 'c-4', content: 'Yes, added it as a subtask.', created_at: at(0, 0, 30), user: ME },
  ],
};
const activity = [
  { id: 'ac-1', event_type: 'created', created_at: at(-6, 9), user: ANU },
  { id: 'ac-2', event_type: 'assignee_added', new_value: { id: ME.id, name: 'You' }, created_at: at(-6, 9, 2), user: ANU },
  { id: 'c-1', event_type: 'comment', created_at: at(-4, 10, 12), user: ANU },
  { id: 'ac-3', event_type: 'field_change', field: 'priority', new_value: 'high', created_at: at(-4, 10, 20), user: ANU },
  { id: 'ac-4', event_type: 'time_logged', new_value: { duration_seconds: 4500, started_at: at(-1, 13, 40), stopped_at: at(-1, 14, 55), source: 'timer' }, created_at: at(-1, 14, 55), user: ME },
  { id: 'ac-5', event_type: 'field_change', field: 'status', new_value: 'in_progress', created_at: at(0, 0, 32), user: ME },
].map((a) => ({ field: null, old_value: null, new_value: null, ...a })).reverse();
const stages = [
  ['todo', 'To do', 'plan', 'Planning', '#94A3B8'], ['in_progress', 'In progress', 'build', 'Building', '#39C66B'],
  ['in_review', 'In review', 'build', 'Building', '#39C66B'], ['blocked', 'Blocked', 'build', 'Building', '#39C66B'], ['done', 'Done', 'done', 'Done', '#8B5CF6'],
].map(([key, name, section, section_label, color], position) => ({
  id: `st-${key}`, group_id: 'g', key, name, color, position, is_default: position === 0, category: key === 'done' ? 'closed' : key === 'todo' ? 'todo' : 'active',
  section, section_label, section_color: color, section_position: ['plan', 'build', 'done'].indexOf(section),
}));
const field = (key: string, label: string, field_type: string, position: number, values: string[] = []) => ({
  id: `f-${key}`, task_type_id: 'tt-design', key, label, field_type, position, options: values.map((v) => ({ label: v, value: v })),
  is_required: position === 0, help_text: null, help_url: null, allow_other: false, placeholder: null, created_at: at(-30), updated_at: at(-30),
});
const taskTypes = [
  { id: 'tt-task', key: 'task', name: 'Task', color: '#64748B', is_default: true, fields: [] },
  { id: 'tt-design', key: 'design_task', name: 'Design', color: '#EC4899', is_default: false, fields: [
    field('format', 'Formats', 'multi_select', 0, ['Post', 'Story', 'Banner', 'Reel cover']),
    field('size', 'Size', 'text', 1), field('copies', 'Versions', 'number', 2), field('brief', 'What should it say?', 'textarea', 3),
  ] },
].map((t, position) => ({ description: null, icon: 'check', is_system: true, is_enabled: true, position, created_at: at(-30), updated_at: at(-30), ...t }));
const checklists = [{ id: 'cl-1', title: 'Release checks', items: [
  { id: 'ci-1', content: 'Cards match the list view', is_done: true }, { id: 'ci-2', content: 'Totals match the report', is_done: false },
] }];

const entry = (task: string, started_at: string, duration_seconds: number) => ({ id: `te-${task}-${started_at}`, task_id: task, user_id: ME.id, started_at, duration_seconds, source: 'timer', user: ME });
const timeEntries = [
  entry('hr-pipeline-a', at(-2, 10), 2700), entry('hr-pipeline-b', at(-1, 11), 2700), entry('hr-pipeline-b', at(-2, 14), 1800),
  entry('hr-pipeline-c', at(-1, 15), 1512),
];

const reviewed = new Set<string>();
let clock: Record<string, unknown> | null = null;

let activeBlock: { task: typeof workBlocks[number]; run: WorkBlockRun } | null = null;

const respond: PreviewResponder = (method, path, body, tasks) => {
  if (path === '/pm/work-blocks') return workBlocks;
  if (path === '/pm/work-blocks/active') return activeBlock;
  if (path === '/pm/routines' && method === 'get') return [routine];
  const block = workBlocks.find((item) => path === `/pm/work-blocks/${item.id}` || path === `/pm/work-blocks/${item.id}/runs`);
  if (block && method === 'get') return { config: null, links: [], runs: activeBlock?.task.id === block.id ? [activeBlock.run] : [] };
  if (block && method === 'post') {
    const now = new Date().toISOString();
    const run = {
      id: `preview-run-${Date.now()}`, task_id: block.id, user_id: ME.id,
      started_at: now, created_at: now, ended_at: null, duration_seconds: null,
    };
    activeBlock = { task: block, run };
    return run;
  }
  if (activeBlock && method === 'patch' && path === `/pm/work-blocks/runs/${activeBlock.run.id}`) {
    const { task, run } = activeBlock;
    const duration_seconds = Math.floor((Date.now() - Date.parse(run.started_at)) / 1000);
    task.today_seconds += duration_seconds;
    activeBlock = null;
    return { ...run, ended_at: new Date().toISOString(), duration_seconds };
  }
  if (path === '/timer/start') { clock = { id: 'clock', user_id: ME.id, timer_type: body.timer_type, start_time: new Date().toISOString(), end_time: null }; return { session: clock }; }
  if (path === '/timer/stop') { clock = null; return {}; }
  if (path === '/timer/active') return { session: clock };
  if (path === '/timer/stats') {
    return {
      today: { total_work_seconds: 15300, total_break_seconds: 1500, total_no_work_seconds: 0 },
      active_timer: clock, week_summaries: [], office_timing: { office_hours_total_seconds: 32400 }, today_sessions: [],
    };
  }
  if (method === 'get' && path === '/pm/goals') return { projects: [project], goals: [goal] };
  if (method === 'get' && path === '/pm/tasks/my-time-entries') {
    return [['pipeline', 4500], ['invoice', 1800]].map(([id, secs]) => ({ id: `e-${id}`, task_id: `hr-${id}`, started_at: at(0, 0, 5), ended_at: at(0, 1), duration_seconds: secs }));
  }
  if (path === '/memberships/my-permissions') return { permissions: {}, workspaceRole: 'admin' };
  if (method === 'get' && path === '/pm/status-groups/effective') return { group: { id: 'g', name: 'Delivery' }, assignment: null, statuses: stages };
  if (method === 'get' && path === '/pm/task-types') return taskTypes;
  const part = path.match(/^\/pm\/tasks\/([^/]+)(?:\/(comments|attachments|checklists|lists|activity|time-entries|assignable-users))?$/);
  if (part && tasks.has(part[1])) {
    const [, id, kind] = part;
    const main = id === 'hr-pipeline';
    if (kind === 'comments') {
      const list = (comments[id] ??= []);
      if (method === 'post') list.push({ id: `c-${Date.now()}`, content: body.content, created_at: new Date().toISOString(), user: ME });
      return method === 'post' ? list.at(-1) : list;
    }
    if (kind === 'assignable-users') return PEOPLE;
    if (kind === 'time-entries') {
      if (method === 'post') {
        const added = { ...entry(id, body.started_at, body.duration_seconds), id: `te-${Date.now()}` };
        timeEntries.unshift(added);
        tasks.get(id)!.time_tracked = (tasks.get(id)!.time_tracked || 0) + body.duration_seconds;
        return added;
      }
      return timeEntries.filter((e) => e.task_id === id);
    }
    if (method === 'get' && kind === 'attachments') return main ? files : [];
    if (method === 'get' && kind === 'checklists') return main ? checklists : [];
    if (method === 'get' && kind === 'activity') return main ? activity : [];
    if (method === 'get' && kind === 'lists') {
      const t = tasks.get(id)!;
      return [
        { list_id: t.list?.id, list_name: t.list?.name, folder_id: t.folder?.id ?? null, folder_name: t.folder?.name ?? null, space_id: t.space?.id, space_name: t.space?.name, space_color: '#3B82F6', is_primary: true },
        ...(main ? [{ list_id: LAUNCH.id, list_name: LAUNCH.name, folder_id: null, folder_name: null, space_id: GROWTH.id, space_name: GROWTH.name, space_color: '#E5484D', is_primary: false }] : []),
      ];
    }
    if (method === 'get' && !kind) {
      const people = (t: Record<string, any>) => (t.assignee_ids ? { ...t, assignees: PEOPLE.filter((p) => t.assignee_ids.includes(p.id)) } : t);
      const t = tasks.get(id)!;
      const parent = t.parent_task_id && tasks.get(t.parent_task_id);
      return {
        status_id: 's-open', assignees: [ME], tags: [], comment_count: 0, creator: ME, created_via: 'web', ...people(t),
        ...(parent ? { parent_task: { id: parent.id, title: parent.title } } : {}),
        subtasks: [...tasks.values()].filter((c) => c.parent_task_id === id).map(people),
      };
    }
  }
  const review = path.match(/^\/pm\/tasks\/([^/]+)\/review$/);
  if (review) { if (method === 'post') reviewed.add(review[1]); else reviewed.delete(review[1]); return {}; }
  const mine = [...tasks.values()].filter((t) => t.id.startsWith('hr-') && !t.parent_task_id && t.status !== 'done');
  if (method === 'get' && path === '/pm/tasks/new') return mine.filter((t) => t.bucket === 'new' && !reviewed.has(t.id));
  if (method === 'get' && path === '/pm/tasks/my') {
    const today = dateKey(0);
    const day = (value: unknown) => (typeof value === 'string' ? (value.length === 10 ? value : dateKey(Math.round((new Date(value).setHours(12, 0, 0, 0) - new Date(at(0, 12)).getTime()) / 86_400_000))) : '');
    // Follow a moved work date the way the server's buckets do.
    const bucketOf = (t: Record<string, any>) => {
      if (t.bucket === 'in_progress_today' || t.bucket === 'new') return t.bucket;
      const when = day(t.work_date) || day(t.due_date);
      if (!when) return t.bucket === 'focused' ? '' : t.bucket;
      return when < today ? 'overdue' : when === today ? 'today' : when === dateKey(1) ? 'tomorrow' : 'later';
    };
    // The server reads this from the task's routine; here a task stands in for both.
    const pick = (name: string) => mine.filter((t) => bucketOf(t) === name).map((t) => ({ ...t, home_cards: t.recurrence?.show_in }));
    return {
      overdue: pick('overdue'), today: pick('today'), tomorrow: pick('tomorrow'), upcoming: [], later: pick('later'),
      in_progress_today: pick('in_progress_today'), focused: mine.filter((t) => t.focused_at),
      worked_at_by_task: { 'hr-pipeline': at(0, 0, 40), 'hr-invoice': at(0, 0, 20), 'hr-emails': at(-1, 11) },
      day_planner: [], unscheduled: [],
    };
  }
  return undefined;
};

export default function HomeRedesignPreview() {
  const [ready, setReady] = useState(false);
  const isMobile = useIsMobile();
  const user = useAuthStore((s) => s.user);

  useEffect(() => {
    installPreviewApi(samples, { respond });
    usePMStore.setState((s) => ({ focusBuckets: { ...s.focusBuckets, 'hr-notes': 'evening', 'hr-plan': 'night' } }));
    setReady(true);
  }, []);

  if (!ready) return null;

  return (
    <main style={{ height: '100dvh', background: 'var(--surface)' }}>
      {isMobile ? (
        <MobileShell
          user={user} workspaceId="ws-preview" channels={[]} dms={[]} inboxUnread={3} supportChannelId={null} supportUnread={2}
          renderPane={() => null} setActiveSection={() => {}} setHomeView={() => {}} setActiveChannel={() => {}}
          onOpenSearch={() => {}} onNewDm={() => {}} onLogout={() => {}}
        />
      ) : <Home onOpenInbox={() => {}} />}
      <GlobalTaskDetailPanel />
      {!isMobile && <GlobalTaskPeekPanel />}
      <GroupRunDetailPanel />
      <TimerConflictDialog />
    </main>
  );
}
