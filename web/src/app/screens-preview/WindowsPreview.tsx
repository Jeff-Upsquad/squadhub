'use client';

import { useEffect, useState, type ReactNode } from 'react';
import GoalsView from '../../views/app/goals/GoalsView';
import { LinkTasksDialog, PickGoalDialog, SourceDialog } from '../../views/app/goals/GoalLinkDialog';
import GoalCreateDialog from '../../views/app/goals/GoalCreateDialog';
import { useGoalsUI } from '../../views/app/goals/goalsStore';
import MyTasksView from '../../views/app/MyTasksView';
import TaskCreatePanel from '../../views/app/pm/TaskCreatePanel';
import ManageMembersModal from '../../views/app/pm/ManageMembersModal';
import SendTaskModal from '../../views/app/learning/SendTaskModal';
import { askValue } from '../../components/qx/ask';
import { PEOPLE } from './inboxData';
import { goalsData, personalTasks } from './screensData';

/** Shows a window until it asks to close. */
function Once({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(true);
  return open ? children(() => setOpen(false)) : null;
}
const Create = ({ prefill }: { prefill?: { taskIds?: string[] } }) => {
  const open = useGoalsUI((s) => s.create);
  useEffect(() => { useGoalsUI.getState().startCreate(prefill || {}); }, [prefill]);
  return open ? <GoalCreateDialog /> : null;
};
const Ask = () => {
  // After AskHost, a later sibling, has mounted.
  useEffect(() => { const t = setTimeout(() => void askValue({ title: 'Link URL', value: 'https://', placeholder: 'https://' })); return () => clearTimeout(t); }, []);
  return null;
};
const heading = (text: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const lessons = [{ id: 'le1', title: 'File names', blocks: [{ type: 'text', position: 0, text_content: { content: [heading('The pattern'), heading('Examples', 3)] } }] }, { id: 'le2', title: 'Folders', blocks: [] }];
const NewTask = ({ kind, empty }: { kind?: 'design_task'; empty?: boolean }) => (
  <Once>{(close) => <TaskCreatePanel
    pickable workspaceId="ws-preview" initialSpaceId="sp-client" initialListId={empty ? null : 'l-site'} onClose={close}
    isDesignTask={!!kind} designTaskTypeId={kind ? 'tt-design' : undefined}
    initialDraft={empty ? undefined : {
      title: 'Landing page copy', description: 'Short text for the top section and three benefits.', status: 'in_progress', priority: 'high',
      assignee_ids: ['u-me', 'u-anu'], work_date: '2027-01-04', work_end_date: '2027-01-06', start_date: null, due_date: '2027-01-10', logged_time: '', timer_seconds: 0,
      task_type_id: 'tt-task', time_estimate: 120, goal_ids: ['g1'], recurrence: null, subtaskSections: [],
      subtasks: [{ id: 's1', title: 'Write the headline' }, { id: 's2', title: 'Three benefits' }],
      checklists: [{ id: 'c1', title: 'Before sending', items: [{ id: 'i1', content: 'Check spelling', is_done: true }, { id: 'i2', content: 'Ask Anu to read it', is_done: false }] }],
    } as any}
  />}</Once>
);

/** The pop-up windows, each over the screen it opens from. */
export const WINDOWS: Record<string, () => ReactNode> = {
  'goals-empty': () => <GoalsView />,
  'goal-new': () => <><GoalsView /><Create /></>,
  'goal-new-linked': () => <><GoalsView /><Create prefill={LINKED} /></>,
  'goal-link': () => <><GoalsView /><Once>{(close) => <LinkTasksDialog goal={goalsData.goals[0]} onClose={close} />}</Once></>,
  'goal-link-none': () => <><GoalsView /><Once>{(close) => <LinkTasksDialog goal={goalsData.goals[0]} onClose={close} />}</Once></>,
  'goal-pick': () => <><MyTasksView /><Once>{(close) => <PickGoalDialog taskId={personalTasks[0].id} onClose={close} />}</Once></>,
  'goal-include': () => <><GoalsView /><Once>{(close) => <SourceDialog goal={goalsData.goals[0]} onClose={close} />}</Once></>,
  'goal-count': () => <><GoalsView /><Once>{(close) => <SourceDialog goal={null} preselect={{ type: 'list', id: 'l-blog', name: 'Blog' }} onClose={close} />}</Once></>,
  'task-new': () => <><MyTasksView /><NewTask empty /></>,
  'task-filled': () => <><MyTasksView /><NewTask /></>,
  'task-design': () => <><MyTasksView /><NewTask kind="design_task" /></>,
  members: () => <><MyTasksView /><Once>{(close) => <ManageMembersModal resourceType="list" resourceId="l-site" resourceName="Website" onClose={close} />}</Once></>,
  'send-task': () => <><MyTasksView /><Once>{(close) => <SendTaskModal itemId="it1" itemTitle="Naming files" itemKind="post" itemTrack="sop" lessons={lessons} initialLessonId="le1" onClose={close} />}</Once></>,
  ask: () => <><MyTasksView /><Ask /></>,
};
const LINKED = { taskIds: ['e1'] };

const lists = [{ id: 'l-site', name: 'Website', task_count: 12 }, { id: 'l-blog', name: 'Blog', task_count: 4 }].map((l) => ({ ...l, space_id: 'sp-client', my_access_level: 'manager' }));
const space = { id: 'sp-client', name: 'Client A', color: '#0C9FB0', my_access_level: 'manager', lists, folders: [], space_statuses: [] };
const user = (key: keyof typeof PEOPLE) => ({ ...PEOPLE[key], email: `${key}@example.com`, user_type: 'internal', status: 'active' });
const memberships = [['m1', 'me', 'manager'], ['m2', 'anu', 'member']].map(([id, who, access_level]) => ({ id, user_id: PEOPLE[who as 'me'].id, access_level, user: user(who as 'me') }));
const type = (id: string, key: string, name: string, color: string, extra = {}) => ({ id, key, name, color, is_default: key === 'task', fields: [], ...extra });
const types = [
  type('tt-task', 'task', 'Task', '#4C82F7'), type('tt-todo', 'todo', 'To-do', '#0CA678'), type('tt-block', 'work_block', 'Work block', '#7C5CFF'),
  type('tt-design', 'design_task', 'Design', '#E64980', { fields: [
    { id: 'f1', key: 'brief_type', label: 'What do you need?', field_type: 'multi_select', options: [{ value: 'logo', label: 'Logo' }, { value: 'post', label: 'Social post' }], allow_other: true, position: 0 },
    { id: 'f2', key: 'size', label: 'Size', field_type: 'text', options: [], position: 1 },
    { id: 'f3', key: 'ref', label: 'Reference link', field_type: 'url', options: [], position: 2 },
  ] }),
];

/** Sample answers for what only the windows ask for. */
export function windowReply(screen: string, method: string, path: string, query: URLSearchParams): unknown {
  if (method === 'post' && path === '/memberships') return {};
  if (method !== 'get') return undefined;
  if (path === '/pm/goals' && screen === 'goals-empty') return { projects: [], goals: [] };
  if (path === '/pm/search') return screen === 'goal-link-none' ? { tasks: [] } : { tasks: personalTasks.slice(0, 6) };
  const task = personalTasks.find((t) => path === `/pm/tasks/${t.id}`);
  if (task) return task;
  if (path === '/pm/goals-containers') return [
    { type: 'folder', id: 'f1', name: 'Development', path: 'UpSquad' }, { type: 'list', id: 'l-web', name: 'SquadBooks', path: 'UpSquad › Development' },
    { type: 'list', id: 'l-site', name: 'Website', path: 'Client A' },
  ];
  if (path === '/pm/spaces') return [space];
  if (path === '/pm/spaces/sp-client') return space;
  if (/^\/pm\/(lists|spaces)\/[^/]+\/assignable-users$/.test(path)) return Object.keys(PEOPLE).map((k) => user(k as 'me'));
  if (path === '/pm/task-types') return types;
  if (path === '/memberships') return memberships;
  if (path === '/pm/labels') return { can_create: true, groups: [{ group: { id: 'lg', name: 'General' }, labels: [{ id: 'lb1', name: 'Website', color: '#4C82F7' }, { id: 'lb2', name: 'Copy', color: '#F0A030' }] }] };
  if (/^\/lms\/collab\/items\/[^/]+\/shares$/.test(path)) return [
    { principal_type: 'user', principal_id: 'u-anu', user: user('anu') }, { principal_type: 'role', principal_id: 'r1', role: { name: 'Designers', color: '#E64980' } },
  ];
  if (path === '/lms/collab/principals/users') return Object.keys(PEOPLE).map((k) => user(k as 'me')).filter((u) => u.display_name.toLowerCase().includes((query.get('q') || '').toLowerCase()));
  if (path === '/lms/collab/principals/roles') return [{ id: 'r1', name: 'Designers', color: '#E64980' }, { id: 'r2', name: 'Editors', color: '#0CA678' }];
  return undefined;
}
