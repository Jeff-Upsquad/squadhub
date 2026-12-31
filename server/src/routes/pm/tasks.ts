import { logApiError } from '../../middleware/apiErrors';
import { prepareTaskReminder, ReminderValidationError } from '../../services/taskReminders';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import type { HomeCard, User, TaskRecurrence, TaskTag, TaskListPath } from '@squadhub/shared';
import { showsInHomeCard, parseReminderTitle, taskRecurrenceOccursOn, getTaskStatusCategory, isWaitingOrUnblockedStatus } from '@squadhub/shared';
import { supabaseAdmin } from '../../supabase';
import { requireAuth } from '../../middleware/auth';
import { requireUserType } from '../../middleware/userType';
import { checkResourceAccess, meetsAccessLevel, requirePermission, isWorkspaceAdmin, isResourceLocked } from '../../middleware/permissions';
import { getUserRoleIds } from '../../utils/roles';
import { PARTNER_USER_TYPES } from '@squadhub/shared';
import { copiedFieldsChanged, removeTomorrowCopy, spawnRoutineInstance, syncTomorrowCopy } from '../../services/routineSpawner';
import { validateWorkRange } from '../../utils/taskWorkRange';
import { todayIST } from '../../utils/ist';
import { logTaskTimeEntry, capTimerSeconds, MAX_TIMER_ENTRY_SECONDS, ensureAssigneeOnTimeLogged, addDailyWorkSeconds, overlapsWorkBlockRun, getOverlappingWorkBlockRun, consolidateContiguousEntries } from '../../utils/taskTime';
import { closeBrowserSegment, closeCompanionSegment } from '../../utils/companionTimerSave';
import { getExcludedTaskIds } from '../../utils/taskViewReporting';
import { logTaskActivity, type TaskActivityEvent } from '../../utils/taskActivity';
import { getUserSkillLevel, checkLoggedTimeChange, isUserAdmin } from '../../utils/skills';
import { resolveClientSource } from '../../utils/clientSource';
import { recordWorkBlockCompletionIfActive } from './workBlocks';
import { recordGroupRunCompletionIfActive } from './groupRuns';
import { getUserWorkedTaskHistory, staysInProgress, workDateMovedStamp } from '../../utils/inProgressTasks';
import { getHomeTaskCandidates } from '../../utils/homeTaskCandidates';
import { normalizeTaskStatusForList, defaultTaskStatusForList, getListStageInfo } from '../../utils/statusGroups';

const router = Router();
router.use(requireAuth);
router.use(requireUserType('internal', ...PARTNER_USER_TYPES, 'client', 'client_staff'));

// Routines: recurrence rule shape (same dialect as work_blocks, but no
// 'none' kind — "does not repeat" is recurrence = null).
const recurrenceDateRe = /^\d{4}-\d{2}-\d{2}$/;
const recurrenceSchema = z.object({
  kind: z.enum(['daily', 'weekdays', 'weekly', 'monthly']),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  day_of_month: z.number().int().min(1).max(28).optional(),
  starts_on: z.string().regex(recurrenceDateRe).optional(),
  ends_on: z.string().regex(recurrenceDateRe).nullable().optional(),
  // My Home cards the routine's tasks show in.
  show_in: z.array(z.enum(['today', 'overdue', 'tomorrow', 'new', 'all'])).max(5).optional(),
});

const createSchema = z.object({
  list_id: z.string().uuid(),
  title: z.string().min(1).max(500),
  description: z.string().optional(),
  status: z.string().optional(),
  priority: z.enum(['emergency', 'top', 'urgent', 'high', 'normal', 'low', 'none']).optional(),
  due_date: z.string().optional(),
  work_date: z.string().nullable().optional(),
  start_date: z.string().nullable().optional(),
  task_type_id: z.string().uuid().nullable().optional(),
  parent_task_id: z.string().uuid().nullable().optional(),
  assignee_ids: z.array(z.string().uuid()).optional(),
  time_estimate: z.number().int().min(0).nullable().optional(),
  start_timer: z.boolean().optional(),
  initial_logged_seconds: z.number().int().min(0).max(31536000).optional(),
  initial_time_source: z.enum(['manual', 'timer']).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  recurrence: recurrenceSchema.nullable().optional(),
  tag_id: z.string().uuid().optional(),
  tag_ids: z.array(z.string().uuid()).optional(),
  // Client platform that created the task (web|mobile_web|desktop_app|companion|
  // partner_app|internal_app|business_app|...). Prefer the X-Client-Source
  // header; this body field is the fallback for writers that can't set headers.
  client_source: z.string().optional(),
});

const updateSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  description: z.string().nullable().optional(),
  status: z.string().optional(),
  priority: z.enum(['emergency', 'top', 'urgent', 'high', 'normal', 'low', 'none']).optional(),
  due_date: z.string().nullable().optional(),
  work_date: z.string().nullable().optional(),
  start_date: z.string().nullable().optional(),
  task_type_id: z.string().uuid().nullable().optional(),
  time_estimate: z.number().int().min(0).nullable().optional(),
  time_tracked: z.number().int().min(0).optional(),
  assignee_ids: z.array(z.string().uuid()).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  list_id: z.string().uuid().optional(),
  recurrence: recurrenceSchema.nullable().optional(),
  focused_at: z.string().nullable().optional(),
  // When true and time_estimate changes on a routine template or instance,
  // the new estimate is also written to the template + future instances.
  // Absent/false → only the edited row changes (single-item update).
  propagate_estimate_to_future: z.boolean().optional(),
});

// Helper to get list_id from a task
async function getTaskListId(taskId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('tasks').select('list_id').eq('id', taskId).single();
  return data?.list_id || null;
}

// ---- Completion gate --------------------------------------------------------
// A task can only move INTO a done/closed status once every direct subtask is
// complete and every checklist item is checked. The web client shows a blocking
// prompt before it ever calls PUT; this is the authoritative backstop for every
// other write path (board drag, home rows, mobile apps).

// Custom (design/video) spaces store the status NAME on tasks, so completion
// checks must resolve the list's space statuses, not just literal categories.
async function getSpaceDoneStatusNames(listId: string | null): Promise<Set<string>> {
  const names = new Set<string>();
  if (!listId) return names;
  const { data: list } = await supabaseAdmin.from('lists').select('space_id').eq('id', listId).single();
  const spaceId = (list as any)?.space_id;
  if (!spaceId) return names;
  const { data } = await supabaseAdmin
    .from('space_statuses')
    .select('name, category')
    .eq('space_id', spaceId)
    .in('category', ['done', 'closed']);
  for (const s of (data || []) as { name: string }[]) names.add(s.name);
  return names;
}

async function isTaskStatusDone(listId: string | null, status: string | null | undefined): Promise<boolean> {
  if (!status) return false;
  if (status === 'done' || status === 'closed') return true;
  const cat = getTaskStatusCategory(status);
  if (cat === 'done' || cat === 'closed') return true;
  const doneNames = await getSpaceDoneStatusNames(listId);
  return doneNames.has(status);
}

async function publishHomeTaskCompletion(
  req: Request,
  taskId: string,
  completed: boolean,
  taskUserIds: Array<string | null | undefined>,
): Promise<void> {
  const io = req.app.get('io');
  if (!io) return;
  const users = new Set([req.userId!, ...taskUserIds.filter((id): id is string => !!id)]);
  const change = { taskId, completed };
  io.to([...users].map((id) => `chat_user:${id}`)).emit('home_task_completion_changed', change);

  // Home also lists tasks for people who logged time or started a work block
  // on them, even if those people aren't assigned to the task.
  for (const table of ['task_time_entries', 'work_block_runs'] as const) {
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      let query = supabaseAdmin.from(table).select('user_id').eq('task_id', taskId);
      if (table === 'work_block_runs') query = query.is('ended_at', null);
      const { data, error } = await query.order('id').range(offset, offset + pageSize - 1);
      if (error) {
        console.error('Could not find Home task completion recipients:', error);
        break;
      }
      const rooms = [];
      for (const { user_id } of data ?? []) {
        if (!user_id || users.has(user_id)) continue;
        users.add(user_id);
        rooms.push(`chat_user:${user_id}`);
      }
      if (rooms.length) io.to(rooms).emit('home_task_completion_changed', change);
      if (!data || data.length < pageSize) break;
    }
  }
}

// Open (not yet complete) direct subtasks + unchecked checklist items.
async function countOpenCompletionItems(
  taskId: string,
  isDoneStatus: (st: string | null | undefined) => boolean,
): Promise<{ open_subtasks: number; open_checklist_items: number }> {
  const { data: subs } = await supabaseAdmin
    .from('tasks')
    .select('status')
    .eq('parent_task_id', taskId);
  const open_subtasks = (subs || []).filter((s: any) => !isDoneStatus(s.status)).length;

  const { data: cls } = await supabaseAdmin
    .from('task_checklists')
    .select('id')
    .eq('task_id', taskId);
  let open_checklist_items = 0;
  if (cls && cls.length > 0) {
    const { count } = await supabaseAdmin
      .from('task_checklist_items')
      .select('id', { count: 'exact', head: true })
      .in('checklist_id', cls.map((c: any) => c.id))
      .eq('is_done', false);
    open_checklist_items = count || 0;
  }
  return { open_subtasks, open_checklist_items };
}

// Helper to attach hydrated assignees to one or more task rows.
// Tasks are stored with `assignee_ids: UUID[]`; the frontend expects
// `assignees: User[]` on each task.
export async function hydrateAssignees<T extends { assignee_ids?: string[] | null }>(
  tasks: T[],
): Promise<(T & { assignees: User[] })[]> {
  const allIds = Array.from(new Set(tasks.flatMap(t => t.assignee_ids || [])));
  if (allIds.length === 0) {
    return tasks.map(t => ({ ...t, assignees: [] as User[] }));
  }
  const { data: users } = await supabaseAdmin
    .from('users')
    .select('id, display_name, email, avatar_url, user_type, is_admin, status, created_at')
    .in('id', allIds);
  const byId = new Map<string, User>((users || []).map((u: any) => [u.id, u as User]));
  return tasks.map(t => ({
    ...t,
    assignees: (t.assignee_ids || [])
      .map(id => byId.get(id))
      .filter((u): u is User => !!u),
  }));
}

// Attach hydrated labels (`tags: TaskTag[]`) to one or more task rows from the
// task_tag_assignments join. Attached labels always render on the task (read),
// regardless of the viewer's group visibility — visibility only gates the
// picker (GET /pm/labels), not labels already on a task.
export async function hydrateLabels<T extends { id: string }>(
  tasks: T[],
): Promise<(T & { tags: TaskTag[] })[]> {
  const taskIds = tasks.map(t => t.id);
  if (taskIds.length === 0) return tasks.map(t => ({ ...t, tags: [] as TaskTag[] }));

  const { data: assigns } = await supabaseAdmin
    .from('task_tag_assignments')
    .select('task_id, tag_id')
    .in('task_id', taskIds);

  const tagIds = Array.from(new Set((assigns || []).map((a: any) => a.tag_id)));
  const tagsById = new Map<string, TaskTag>();
  if (tagIds.length) {
    const { data: tags } = await supabaseAdmin
      .from('task_tags')
      .select('id, workspace_id, group_id, name, color')
      .in('id', tagIds);
    (tags || []).forEach((t: any) => tagsById.set(t.id, t as TaskTag));
  }

  const byTask = new Map<string, TaskTag[]>();
  for (const a of assigns || []) {
    const tag = tagsById.get((a as any).tag_id);
    if (!tag) continue;
    const arr = byTask.get((a as any).task_id) || [];
    arr.push(tag);
    byTask.set((a as any).task_id, arr);
  }

  return tasks.map(t => ({ ...t, tags: byTask.get(t.id) || [] }));
}

// Attach list-view metadata in batched queries so rows can render the
// Created-by, Comments, Latest-comment and Date-completed columns without
// per-row fetches:
// - `creator`: the creating user (mirrors GET /tasks/:id)
// - `comment_count` + `latest_comment` (content trimmed, author attached)
// - `last_status_change_at`: latest status-change timestamp; the client shows
//   it as "Date completed" only when the task is currently completed.
export async function hydrateTaskMeta<T extends { id: string; created_by?: string | null }>(
  tasks: T[],
): Promise<
  (T & {
    creator: Pick<User, 'id' | 'display_name' | 'email' | 'avatar_url'> | null;
    comment_count: number;
    latest_comment: {
      content: string;
      user_id: string;
      created_at: string;
      user: Pick<User, 'id' | 'display_name' | 'avatar_url'> | null;
    } | null;
    last_status_change_at: string | null;
  })[]
> {
  type Meta = {
    creator: Pick<User, 'id' | 'display_name' | 'email' | 'avatar_url'> | null;
    comment_count: number;
    latest_comment: {
      content: string;
      user_id: string;
      created_at: string;
      user: Pick<User, 'id' | 'display_name' | 'avatar_url'> | null;
    } | null;
    last_status_change_at: string | null;
  };
  const empty = (): Meta => ({ creator: null, comment_count: 0, latest_comment: null, last_status_change_at: null });
  if (tasks.length === 0) return [];
  const ids = tasks.map((t) => t.id);
  const meta = new Map<string, Meta>(ids.map((id) => [id, empty()]));

  // Creators — one batched users lookup.
  try {
    const creatorIds = Array.from(new Set(tasks.map((t) => t.created_by).filter(Boolean))) as string[];
    if (creatorIds.length) {
      const { data: users } = await supabaseAdmin
        .from('users')
        .select('id, display_name, email, avatar_url')
        .in('id', creatorIds);
      const byId = new Map<string, any>((users || []).map((u: any) => [u.id, u]));
      for (const t of tasks) {
        const c = t.created_by ? byId.get(t.created_by) : null;
        if (c) meta.get(t.id)!.creator = c;
      }
    }
  } catch { /* non-fatal: creator stays null */ }

  // Comments — newest-first so the first row per task is the latest comment
  // (content trimmed for the list payload) and the rest just bump the count.
  try {
    const { data: comments } = await supabaseAdmin
      .from('task_comments')
      .select('task_id, content, user_id, created_at, users(id, display_name, avatar_url)')
      .in('task_id', ids)
      .order('created_at', { ascending: false });
    for (const c of (comments || []) as any[]) {
      const m = meta.get(c.task_id);
      if (!m) continue;
      m.comment_count += 1;
      if (!m.latest_comment) {
        m.latest_comment = {
          content: String(c.content || '').slice(0, 140),
          user_id: c.user_id,
          created_at: c.created_at,
          user: c.users
            ? { id: c.users.id, display_name: c.users.display_name, avatar_url: c.users.avatar_url }
            : null,
        };
      }
    }
  } catch { /* table may not exist: counts stay 0 */ }

  // Latest status change per task (client gates display on completed status).
  try {
    const { data: acts } = await supabaseAdmin
      .from('task_activity')
      .select('task_id, created_at')
      .in('task_id', ids)
      .eq('event_type', 'field_change')
      .eq('field', 'status')
      .order('created_at', { ascending: false });
    for (const a of (acts || []) as any[]) {
      const m = meta.get(a.task_id);
      if (m && !m.last_status_change_at) m.last_status_change_at = a.created_at;
    }
  } catch { /* table may not exist: stays null */ }

  return tasks.map((t) => ({ ...t, ...meta.get(t.id)! }));
}

// Attach each task's direct subtasks (`subtasks`) in one batched query, so list
// payloads can render an expandable subtask dropdown without an extra fetch per
// row (the detail panel keeps its own richer copy via GET /tasks/:id). Children
// include done/closed rows so completed subtasks render struck-through.
export async function hydrateSubtasks<T extends { id: string }>(
  tasks: T[],
): Promise<(T & { subtasks: any[] })[]> {
  if (tasks.length === 0) return [];
  const ids = tasks.map(t => t.id);
  const { data: children } = await supabaseAdmin
    .from('tasks')
    .select('id, title, list_id, status, priority, due_date, work_date, parent_task_id, assignee_ids, metadata, created_at, time_tracked, snoozed_until, snooze_notify_user_id')
    .in('parent_task_id', ids)
    .order('created_at', { ascending: true });
  const hydratedChildren = await hydrateLists(await hydrateAssignees(children || []));
  const byParent = new Map<string, any[]>();
  for (const c of hydratedChildren) {
    const pid = (c as any).parent_task_id as string;
    const arr = byParent.get(pid);
    if (arr) arr.push(c);
    else byParent.set(pid, [c]);
  }
  return tasks.map(t => ({ ...t, subtasks: byParent.get(t.id) || [] }));
}

// Attach `list: { id, name }`, `folder: { id, name }`, `space: { id, name }`,
// and `project: { id, name }` to each task so the frontend can show the task's
// parent list/folder/space and project without a second round-trip.
type GroupContainer = { type: 'list' | 'folder' | 'space'; id: string; name: string } | null;

// For each given list id, resolve its full list/folder/space chain plus the
// nearest ancestor with Group Tasks ON (innermost-first: list → folder → space)
// and the nearest container assigned to a project. Shared by hydrateLists (a
// task's primary list) and hydrateMultiHomeGroups (a task's secondary "ALSO IN"
// lists).
async function resolveListContainers(
  listIds: string[],
): Promise<Map<string, {
  list: { id: string; name: string };
  folder: { id: string; name: string } | null;
  space: { id: string; name: string } | null;
  group_container: GroupContainer;
  project: { id: string; name: string } | null;
}>> {
  const out = new Map<string, {
    list: { id: string; name: string };
    folder: { id: string; name: string } | null;
    space: { id: string; name: string } | null;
    group_container: GroupContainer;
    project: { id: string; name: string } | null;
  }>();
  if (listIds.length === 0) return out;
  const { data: lists } = await supabaseAdmin
    .from('lists')
    .select('id, name, space_id, folder_id, group_tasks, project_id')
    .in('id', listIds);
  const spaceIds = Array.from(new Set((lists || []).map((l: any) => l.space_id).filter(Boolean)));
  const folderIds = Array.from(new Set((lists || []).map((l: any) => l.folder_id).filter(Boolean)));
  const [{ data: spaces }, { data: folders }] = await Promise.all([
    spaceIds.length
      ? supabaseAdmin.from('spaces').select('id, name, group_tasks, project_id').in('id', spaceIds)
      : Promise.resolve({ data: [] as any[] }),
    folderIds.length
      ? supabaseAdmin.from('folders').select('id, name, group_tasks, project_id').in('id', folderIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const spaceById = new Map<string, { id: string; name: string; group_tasks?: boolean; project_id?: string | null }>(
    (spaces || []).map((s: any) => [s.id, s]),
  );
  const folderById = new Map<string, { id: string; name: string; group_tasks?: boolean; project_id?: string | null }>(
    (folders || []).map((f: any) => [f.id, f]),
  );
  // Nearest-wins: a list's own project, else its folder's, else the space's.
  const projectOf = (l: any, f: { project_id?: string | null } | null | undefined, s: { project_id?: string | null } | null | undefined) =>
    l.project_id || f?.project_id || s?.project_id || null;
  const projectIds = new Set<string>();
  for (const l of lists || []) {
    const pid = projectOf(l, l.folder_id ? folderById.get(l.folder_id) : null, l.space_id ? spaceById.get(l.space_id) : null);
    if (pid) projectIds.add(pid);
  }
  const projectById = new Map<string, { id: string; name: string }>();
  if (projectIds.size) {
    const { data: projectRows } = await supabaseAdmin
      .from('projects')
      .select('id, name')
      .in('id', [...projectIds])
      .is('deleted_at', null);
    for (const p of (projectRows || []) as any[]) projectById.set(p.id, p);
  }
  for (const l of lists || []) {
    const s = l.space_id ? spaceById.get(l.space_id) : null;
    const f = l.folder_id ? folderById.get(l.folder_id) : null;
    const group_container: GroupContainer = l.group_tasks
      ? { type: 'list', id: l.id, name: l.name }
      : f?.group_tasks
        ? { type: 'folder', id: f.id, name: f.name }
        : s?.group_tasks
          ? { type: 'space', id: s.id, name: s.name }
          : null;
    const pid = projectOf(l, f, s);
    const project = pid ? projectById.get(pid) : null;
    out.set(l.id, {
      list: { id: l.id, name: l.name },
      folder: f ? { id: f.id, name: f.name } : null,
      space: s ? { id: s.id, name: s.name } : null,
      group_container,
      project: project ? { id: project.id, name: project.name } : null,
    });
  }
  return out;
}

export async function hydrateLists<T extends { list_id: string }>(
  tasks: T[],
): Promise<(T & {
  list: { id: string; name: string } | null;
  folder: { id: string; name: string } | null;
  space: { id: string; name: string } | null;
  group_container: GroupContainer;
  project: { id: string; name: string } | null;
})[]> {
  const listIds = Array.from(new Set(tasks.map(t => t.list_id).filter(Boolean)));
  if (listIds.length === 0) {
    return tasks.map(t => ({ ...t, list: null, folder: null, space: null, group_container: null, project: null }));
  }
  const byList = await resolveListContainers(listIds);
  return tasks.map(t => {
    const c = byList.get(t.list_id);
    // Innermost-first: a task collapses under the nearest ancestor with grouping
    // ON (its own list, else folder, else space).
    return {
      ...t,
      list: c?.list ?? null,
      folder: c?.folder ?? null,
      space: c?.space ?? null,
      group_container: c?.group_container ?? null,
      project: c?.project ?? null,
    };
  });
}

// Multi-homing: augment each already-list-hydrated task with `group_containers`,
// the deduped set of grouped containers it belongs to — its PRIMARY list chain
// (group_container) PLUS any secondary "ALSO IN" list (task_list_links) whose
// chain has Group Tasks ON. Home renders the task inside EACH of these groups.
// Only used by GET /pm/tasks/my; other endpoints leave group_containers undefined
// and the frontend falls back to [group_container].
export async function hydrateMultiHomeGroups<T extends { id: string; group_container: GroupContainer }>(
  tasks: T[],
): Promise<(T & { group_containers: NonNullable<GroupContainer>[] })[]> {
  const taskIds = Array.from(new Set(tasks.map(t => t.id).filter(Boolean)));
  if (taskIds.length === 0) {
    return tasks.map(t => ({ ...t, group_containers: t.group_container ? [t.group_container] : [] }));
  }
  const { data: links } = await supabaseAdmin
    .from('task_list_links')
    .select('task_id, list_id')
    .in('task_id', taskIds);
  const secondaryListIds = Array.from(new Set((links || []).map((r: any) => r.list_id).filter(Boolean)));
  const byList = await resolveListContainers(secondaryListIds);
  const secondaryByTask = new Map<string, GroupContainer[]>();
  for (const r of links || []) {
    const gc = byList.get((r as any).list_id)?.group_container;
    if (!gc) continue;
    const arr = secondaryByTask.get((r as any).task_id) || [];
    arr.push(gc);
    secondaryByTask.set((r as any).task_id, arr);
  }
  return tasks.map(t => {
    const containers: NonNullable<GroupContainer>[] = [];
    const seen = new Set<string>();
    for (const gc of [t.group_container, ...(secondaryByTask.get(t.id) || [])]) {
      if (gc && !seen.has(gc.id)) {
        seen.add(gc.id);
        containers.push(gc);
      }
    }
    return { ...t, group_containers: containers };
  });
}

// Attach `parent_task: { id, title } | null` to each task so the frontend
// can show parent context on subtask rows without a second round-trip.
async function hydrateParents<T extends { parent_task_id: string | null }>(
  tasks: T[],
): Promise<(T & { parent_task: { id: string; title: string } | null })[]> {
  const parentIds = Array.from(
    new Set(tasks.map(t => t.parent_task_id).filter((id): id is string => !!id)),
  );
  if (parentIds.length === 0) {
    return tasks.map(t => ({ ...t, parent_task: null }));
  }
  const { data: parents } = await supabaseAdmin
    .from('tasks')
    .select('id, title')
    .in('id', parentIds);
  const byId = new Map<string, { id: string; title: string }>(
    (parents || []).map((p: any) => [p.id, { id: p.id, title: p.title }]),
  );
  return tasks.map(t => ({
    ...t,
    parent_task: t.parent_task_id ? byId.get(t.parent_task_id) || null : null,
  }));
}

// GET /pm/task-types — task types the caller can use when creating a task.
// Admins see every type. Non-admins get is_enabled types, with custom
// (non-system) types gated by task_type_role_access or task_type_user_access.
// ?space_id=&folder_id=&list_id= resolves the effective task type group.
// ?include_ids=id1,id2 forces-include specific types (used when rendering a
// task whose current type isn't in the user's accessible set).
router.get('/task-types', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const includeIds = (req.query.include_ids as string || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    const spaceId = (req.query.space_id as string) || undefined;
    const folderId = (req.query.folder_id as string) || undefined;
    const listId = (req.query.list_id as string) || undefined;

    // Admin bypass
    const { data: me } = await supabaseAdmin
      .from('users')
      .select('is_admin')
      .eq('id', userId)
      .single();
    const isAdmin = !!(me as any)?.is_admin;

    const { resolveEffectiveTaskTypeGroup } = await import('../../utils/taskTypeGroups');

    let types: any[] = [];
    if (spaceId || folderId || listId) {
      const resolved = await resolveEffectiveTaskTypeGroup({ spaceId, folderId, listId });
      if (resolved && resolved.task_types.length > 0) {
        types = resolved.task_types;
      }
    }

    // Fallback if not resolved via container: check default group or all types
    if (types.length === 0) {
      const resolvedDefault = await resolveEffectiveTaskTypeGroup({});
      if (resolvedDefault && resolvedDefault.task_types.length > 0) {
        types = resolvedDefault.task_types;
      } else {
        const { data: allTypes, error: typesErr } = await supabaseAdmin
          .from('task_types')
          .select('*')
          .order('position', { ascending: true })
          .order('created_at', { ascending: true });
        if (typesErr) {
          res.status(500).json({ success: false, error: typesErr.message });
          return;
        }
        types = allTypes || [];
      }
    }

    // If includeIds were requested, ensure those types are also present
    if (includeIds.length > 0) {
      const existingIds = new Set(types.map((t: any) => t.id));
      const missingIds = includeIds.filter((id) => !existingIds.has(id));
      if (missingIds.length > 0) {
        const { data: extraTypes } = await supabaseAdmin
          .from('task_types')
          .select('*')
          .in('id', missingIds);
        if (extraTypes && extraTypes.length > 0) {
          types = [...types, ...extraTypes];
        }
      }
    }

    let visible = types || [];

    if (!isAdmin) {
      // Caller's workspace roles (primary + secondary)
      const roleIds = await getUserRoleIds(userId);

      // Access row sets (pulled once for all types)
      let accessibleTypeIds = new Set<string>();

      const { data: userAccess } = await supabaseAdmin
        .from('task_type_user_access')
        .select('task_type_id')
        .eq('user_id', userId);
      (userAccess || []).forEach((ua: any) => accessibleTypeIds.add(ua.task_type_id));

      if (roleIds.length > 0) {
        const { data: roleAccess } = await supabaseAdmin
          .from('task_type_role_access')
          .select('task_type_id')
          .in('role_id', roleIds);
        (roleAccess || []).forEach((ra: any) => accessibleTypeIds.add(ra.task_type_id));
      }

      visible = visible.filter((t: any) => {
        if (includeIds.includes(t.id)) return true;
        if (!t.is_enabled) return false;
        if (t.is_system) return true;
        return accessibleTypeIds.has(t.id);
      });
    }

    const visibleIds = visible.map((t: any) => t.id);
    const { data: fields, error: fieldsErr } = visibleIds.length
      ? await supabaseAdmin
          .from('task_type_fields')
          .select('*')
          .in('task_type_id', visibleIds)
          .order('position', { ascending: true })
      : { data: [] as any[], error: null };
    if (fieldsErr) {
      res.status(500).json({ success: false, error: fieldsErr.message });
      return;
    }

    const byType = new Map<string, any[]>();
    for (const f of fields || []) {
      const list = byType.get(f.task_type_id) || [];
      list.push(f);
      byType.set(f.task_type_id, list);
    }

    const result = visible.map((t: any) => ({ ...t, fields: byType.get(t.id) || [] }));
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('Get task types error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks?list_id=xxx — requires viewer access on the list
router.get('/tasks', async (req: Request, res: Response) => {
  try {
    const listId = req.query.list_id as string;
    if (!listId) {
      res.status(400).json({ success: false, error: 'list_id is required' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this list' });
      return;
    }

    // Multi-homing: a list shows its own tasks (list_id = listId) PLUS any tasks
    // ADDED into it from elsewhere (task_list_links). Fetch the linked task ids
    // first, then OR them into the query.
    const { data: linkRows } = await supabaseAdmin
      .from('task_list_links')
      .select('task_id')
      .eq('list_id', listId);
    const linkedIds = Array.from(new Set((linkRows || []).map((r: any) => r.task_id).filter(Boolean)));

    let query = supabaseAdmin
      .from('tasks')
      .select('*')
      // Routine templates never render in list views — only their spawned copies do.
      .is('recurrence', null);

    if (linkedIds.length) {
      query = query.or(`list_id.eq.${listId},id.in.(${linkedIds.join(',')})`);
    } else {
      query = query.eq('list_id', listId);
    }

    // Filters
    if (req.query.status) query = query.eq('status', req.query.status as string);
    if (req.query.priority) query = query.eq('priority', req.query.priority as string);

    // Subtasks are shown inside their parent's detail panel, not in the list
    if (req.query.include_subtasks !== 'true') {
      query = query.is('parent_task_id', null);
    }

    // Sort — default is creation order (oldest first) so newly added tasks
    // land at the bottom of their group in list / folder / area views. Explicit
    // sorts (due_date, priority, etc.) still take precedence when requested.
    const sort = (req.query.sort as string) || 'created_at';
    if (sort === 'due_date') {
      query = query.order('due_date', { ascending: true, nullsFirst: false });
    } else if (sort === 'priority') {
      query = query.order('priority').order('created_at', { ascending: true });
    } else {
      query = query.order('created_at', { ascending: true });
    }

    const { data, error } = await query;

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const withAssignees = await hydrateAssignees(data || []);
    const withParents = await hydrateParents(withAssignees);
    // Hydrate labels so list rows can render minimal tag pills without an
    // extra fetch per row (same shape as GET /pm/tasks/my + detail).
    const labeled = await hydrateLabels(withParents);
    // Hydrate list/folder/space so the list view's Group By menu can bucket by
    // Space, Folder and List — same annotations GET /pm/tasks/my provides.
    // Linked (multi-homed) tasks resolve to their PRIMARY list chain here.
    const hydrated = await hydrateLists(labeled);
    // Creator + comment stats + last status change for the Created-by,
    // Comments, Latest-comment and Date-completed columns (batched).
    const withMeta = await hydrateTaskMeta(hydrated);
    // Flag rows that are only in this view because they were ADDED to this list
    // (their primary list_id points elsewhere) so the UI can badge them.
    const linkedSet = new Set(linkedIds);
    const flagged = withMeta.map((t: any) =>
      t.list_id !== listId && linkedSet.has(t.id) ? { ...t, linked_in_list: true } : t,
    );
    res.json({ success: true, data: flagged });
  } catch (err) {
    console.error('Get tasks error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// Attach each routine copy's chosen My Home cards, read from its template so a
// change applies to copies that already exist.
async function hydrateHomeCards(tasks: any[]): Promise<any[]> {
  const templateIds = [...new Set(tasks.map((t) => t.recurring_parent_id).filter(Boolean))] as string[];
  const cards = new Map<string, HomeCard[]>();
  for (let i = 0; i < templateIds.length; i += 100) {
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .select('id, recurrence')
      .in('id', templateIds.slice(i, i + 100));
    if (error) throw error;
    for (const t of (data || []) as any[]) {
      if (t.recurrence?.show_in) cards.set(t.id, t.recurrence.show_in);
    }
  }
  return tasks.map((t) => (cards.has(t.recurring_parent_id) ? { ...t, home_cards: cards.get(t.recurring_parent_id) } : t));
}

// GET /pm/tasks/my — returns the logged-in user's assigned tasks and, on
// request, their own unassigned tasks,
// bucketed by due-date in the requested timezone. Today and Tomorrow
// buckets also match on work_date and start_date. Overdue is due-date only
// (work-date overdue lives in the separate Work Overdue card).
// Used by the partner mobile app's Tasks tab.
router.get('/tasks/my', async (req: Request, res: Response) => {
  try {
    const tz = (req.query.tz as string) || 'Asia/Kolkata';
    const includeDone = req.query.include_done === 'true';

    const kind = req.query.include_own_unassigned === 'true'
      ? 'assigned_or_own_unassigned'
      : 'assigned';
    const data = await getHomeTaskCandidates(req.userId!, kind, { includeDone });

    const withAssignees = await hydrateAssignees(data || []);
    const withLists = await hydrateLists(withAssignees);
    // Multi-home grouping: a task also collapses into any secondary "ALSO IN"
    // list whose chain has Group Tasks ON, not just its primary list chain.
    const withGroups = await hydrateMultiHomeGroups(withLists);
    const withParents = await hydrateParents(withGroups);
    // Attach Labels (`tags`) so the Home "disappearing cards" (Recordings /
    // Meetings / Calls) can filter by label name client-side, plus each task's
    // direct subtasks so Home rows can expand their subtask list inline.
    const tasks = await hydrateSubtasks(await hydrateLabels(withParents));

    // Resolve done/closed statuses across the spaces these tasks belong to
    // so custom status names (or 'Done'/'Closed' in any case) are properly
    // identified as complete.
    const spaceIds = Array.from(new Set(tasks.map((t: any) => t.space?.id).filter(Boolean)));
    let doneStatusKeys = new Set<string>();
    if (spaceIds.length > 0) {
      const { data: spaceStatuses } = await supabaseAdmin
        .from('space_statuses')
        .select('space_id, name, category')
        .in('space_id', spaceIds as string[]);
      doneStatusKeys = new Set(
        (spaceStatuses || [])
          .filter((s: any) => s.category === 'done' || s.category === 'closed')
          .map((s: any) => `${s.space_id}::${String(s.name).toLowerCase()}`),
      );
    }

    const isTaskDone = (t: any): boolean => {
      const st = t.status;
      if (!st) return false;
      const lower = String(st).toLowerCase().trim();
      if (lower === 'done' || lower === 'closed' || lower === 'cancelled') return true;
      const cat = getTaskStatusCategory(st);
      if (cat === 'done' || cat === 'closed') return true;
      if (t.space?.id && doneStatusKeys.has(`${t.space.id}::${lower}`)) return true;
      return false;
    };

    const openTasks = await hydrateHomeCards(includeDone ? tasks : tasks.filter((t: any) => !isTaskDone(t)));

    // Compute day boundaries in user's timezone
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const now = new Date();
    const todayStr = fmt.format(now);
    const dayMs = 24 * 60 * 60 * 1000;
    const yesterdayStr = fmt.format(new Date(now.getTime() - dayMs));
    const tomorrowStr = fmt.format(new Date(now.getTime() + dayMs));
    const upcomingCutoffStr = fmt.format(new Date(now.getTime() + 7 * dayMs));

    const buckets: Record<'overdue' | 'today' | 'tomorrow' | 'upcoming' | 'later' | 'focused' | 'in_progress_today' | 'day_planner' | 'unscheduled', any[]> = {
      overdue: [], today: [], tomorrow: [], upcoming: [], later: [], focused: [], in_progress_today: [], day_planner: [], unscheduled: [],
    };

    // All three date fields are TIMESTAMPTZ (migration 034 promoted
    // work_date and start_date from DATE). Format each into the user's
    // timezone before comparing — the naive YYYY-MM-DD slice off the raw
    // UTC timestamp drops a full day for users east of UTC.
    const toTzDay = (v: unknown): string | null => {
      if (!v) return null;
      return fmt.format(new Date(v as string));
    };

    for (const t of openTasks) {
      const dueStr = toTzDay(t.due_date);
      const workStr = toTzDay(t.work_date);
      const startStr = toTzDay(t.start_date);
      const focusedAtDay = toTzDay((t as any).focused_at);
      const isSnoozed = (t as any).snoozed_until && new Date((t as any).snoozed_until as string) > now;
      const dateStrs = [dueStr, workStr, startStr].filter(Boolean) as string[];

      const hasToday = dateStrs.includes(todayStr);
      const hasTomorrow = dateStrs.includes(tomorrowStr);

      // Day Planner list: union of all four membership rules, minus snoozed.
      // A task can appear here *and* in today/tomorrow/overdue below.
      const isDueOverdue   = dueStr   && dueStr   <  todayStr;
      const isWorkTodayOr  = workStr  && workStr  <= todayStr;
      const isFocusedRecent = focusedAtDay && (focusedAtDay === todayStr || focusedAtDay === yesterdayStr);
      const isStartSoon    = startStr && (startStr === todayStr || startStr === tomorrowStr);
      if (!isSnoozed && (isDueOverdue || isWorkTodayOr || isFocusedRecent || isStartSoon)) {
        buckets.day_planner.push(t);
      }

      // Unscheduled: assigned + open tasks with no dates at all (no work, due,
      // or start). These never match the day_planner rules above (unless
      // focused, in which case they already appear there — so keep them out of
      // here to avoid duplicates). Surfaced in the Day Planner bottom section.
      if (!isSnoozed && !dueStr && !workStr && !startStr && !isFocusedRecent) {
        buckets.unscheduled.push(t);
      }

      // Today and tomorrow take priority — so a task with work_date today but
      // due_date yesterday shows up on the user's Today list, not Overdue.
      if (hasToday) { buckets.today.push(t); continue; }
      if (hasTomorrow) { buckets.tomorrow.push(t); continue; }

      // Overdue: due_date only. Work-date overdue tasks belong to the
      // separate Work Overdue card — they must not land in this bucket.
      // Tasks that are only work/start overdue fall through to the
      // due_date-based upcoming/later buckets below.
      const isOverdue = !!(dueStr && dueStr < todayStr);
      if (isOverdue) { buckets.overdue.push(t); continue; }

      // Everything else buckets by due_date only.
      if (!dueStr) { buckets.later.push(t); continue; }
      if (dueStr <= upcomingCutoffStr) buckets.upcoming.push(t);
      else buckets.later.push(t);
    }

    // Starred ("Focus") tasks are tracked server-side via the tasks.focused_at
    // column (set by PATCH /tasks/:id/focus from any device, incl. the desktop
    // app), so the focus list is cross-device. Surface the caller's focused
    // tasks: any they're assigned to (already fetched above) plus any they
    // created (which may be unassigned or dateless, so missing from that set).
    {
      // Focus is persistent: a star stays until explicitly cleared (focused_at
      // set to null). It does NOT reset overnight. The future-work-date gate
      // (hide a starred task until its work_date arrives) is applied client-side
      // in the Home Today list, so this bucket carries all focused tasks.
      const isFocused = (t: any) => t.focused_at != null;
      const existingIds = new Set(tasks.map((t: any) => t.id));
      const fromExisting = (openTasks as any[]).filter(isFocused);
      const createdFocused = await getHomeTaskCandidates(req.userId!, 'focused', { includeDone });
      let extra = (createdFocused ?? []).filter((t: any) => !existingIds.has(t.id) && isFocused(t));
      if (!includeDone) {
        extra = extra.filter((t: any) => {
          const lower = String(t.status || '').toLowerCase().trim();
          if (lower === 'done' || lower === 'closed' || lower === 'cancelled') return false;
          const cat = getTaskStatusCategory(t.status);
          if (cat === 'done' || cat === 'closed') return false;
          return true;
        });
      }
      const hydratedExtra = await hydrateSubtasks(await hydrateLabels(await hydrateParents(await hydrateLists(await hydrateAssignees(extra)))));
      const filteredExtra = includeDone ? hydratedExtra : hydratedExtra.filter((t: any) => !isTaskDone(t));
      buckets.focused = [...fromExisting, ...filteredExtra];
    }

    // In progress persists across dates for tasks the caller has worked on.
    // Keep the legacy bucket name for existing clients; membership is no longer
    // limited to today's entries. Completed tasks are excluded below.
    const workedHistory = await getUserWorkedTaskHistory(req.userId!);
    const workedIds = [...workedHistory.keys()];

    const { data: activeWbRuns } = await supabaseAdmin
      .from('work_block_runs')
      .select('task_id, started_at')
      .eq('user_id', req.userId!)
      .is('ended_at', null);

    const seenWorked = new Set(workedIds);
    for (const run of activeWbRuns || []) {
      const id = run.task_id;
      if (id && !seenWorked.has(id)) {
        seenWorked.add(id);
        workedIds.unshift(id);
      }
    }

    if (workedIds.length > 0) {
      const have = new Map(tasks.map((t: any) => [t.id, t]));
      const missingWorked = workedIds.filter((id) => !have.has(id));
      let workedExtras: any[] = [];
      if (missingWorked.length > 0) {
        // The user has time entries on these, so they had access — no created_by
        // gate here (unlike the focus bucket). Still hide done/closed unless asked.
        const extraRows = await getHomeTaskCandidates(req.userId!, 'worked', { includeDone, taskIds: missingWorked });
        let preFiltered = (extraRows ?? []);
        if (!includeDone) {
          preFiltered = preFiltered.filter((t: any) => {
            const lower = String(t.status || '').toLowerCase().trim();
            if (lower === 'done' || lower === 'closed' || lower === 'cancelled') return false;
            const cat = getTaskStatusCategory(t.status);
            if (cat === 'done' || cat === 'closed') return false;
            return true;
          });
        }
        workedExtras = await hydrateSubtasks(await hydrateLabels(await hydrateParents(await hydrateMultiHomeGroups(await hydrateLists(await hydrateAssignees(preFiltered))))));

        const extraSpaceIds = Array.from(new Set(workedExtras.map((t: any) => t.space?.id).filter(Boolean)))
          .filter((sId) => !spaceIds.includes(sId));
        if (extraSpaceIds.length > 0) {
          const { data: extraSpaceStatuses } = await supabaseAdmin
            .from('space_statuses')
            .select('space_id, name, category')
            .in('space_id', extraSpaceIds as string[]);
          for (const s of extraSpaceStatuses || []) {
            if ((s as any).category === 'done' || (s as any).category === 'closed') {
              doneStatusKeys.add(`${(s as any).space_id}::${String((s as any).name).toLowerCase()}`);
            }
          }
        }
      }
      const workedById = new Map<string, any>([
        ...have,
        ...workedExtras.map((t: any) => [t.id, t] as [string, any]),
      ]);
      buckets.in_progress_today = workedIds
        .map((id) => workedById.get(id))
        .filter(Boolean)
        .filter((t) => includeDone || !isTaskDone(t));
    }

    res.json({ success: true, data: { ...buckets, worked_at_by_task: Object.fromEntries(workedHistory) } });
  } catch (err) {
    console.error('Get my tasks error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/in-progress — the caller's My Home "In progress" tasks, most
// recently worked on first, in the few fields the desktop companion shows.
// Work blocks are left out: they are timed as runs, which it can't control.
// MUST stay declared before '/tasks/:id' below.
router.get('/tasks/in-progress', async (req: Request, res: Response) => {
  try {
    let timeZone = 'Asia/Kolkata';
    if (typeof req.query.tz === 'string') {
      try {
        new Intl.DateTimeFormat('en-CA', { timeZone: req.query.tz });
        timeZone = req.query.tz;
      } catch {
        res.status(400).json({ success: false, error: 'Unknown time zone' });
        return;
      }
    }

    const workedAt = await getUserWorkedTaskHistory(req.userId!);
    if (workedAt.size === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const rows = await getHomeTaskCandidates(req.userId!, 'worked', { taskIds: [...workedAt.keys()] });
    const isOpen = (status: string | null | undefined) =>
      !['done', 'closed'].includes(getTaskStatusCategory(status ?? '') ?? '');
    const kept = await hydrateLists(rows.filter((t) =>
      isOpen(t.status) && staysInProgress(t, workedAt.get(t.id)!, timeZone)));

    const spaceIds = [...new Set(kept.map((t: any) => t.space?.id).filter(Boolean))] as string[];
    const [{ data: blockTypes, error: typesError }, { data: doneStatuses, error: statusesError }] = await Promise.all([
      supabaseAdmin.from('task_types').select('id').eq('key', 'work_block'),
      spaceIds.length
        ? supabaseAdmin.from('space_statuses').select('space_id, name').in('space_id', spaceIds).in('category', ['done', 'closed'])
        : { data: [] as { space_id: string; name: string }[], error: null },
    ]);
    if (typesError || statusesError) throw typesError || statusesError;
    const blockTypeIds = new Set((blockTypes || []).map((t: any) => t.id));
    const doneKeys = new Set((doneStatuses || []).map((s: any) => `${s.space_id}::${String(s.name).toLowerCase()}`));

    res.json({
      success: true,
      data: kept
        .filter((t: any) => !blockTypeIds.has(t.task_type_id)
          && !doneKeys.has(`${t.space?.id}::${String(t.status || '').toLowerCase().trim()}`))
        .sort((a: any, b: any) => Date.parse(workedAt.get(b.id)!) - Date.parse(workedAt.get(a.id)!))
        .map((t: any) => ({
          id: t.id,
          title: t.title,
          list_name: t.list?.name ?? null,
          due_date: t.due_date ?? null,
          time_tracked: Math.max(0, t.time_tracked || 0),
        })),
    });
  } catch (err) {
    console.error('Get in-progress tasks error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/new — the My Home "New Tasks" review queue: open tasks the caller
// is assigned to, PLUS open tasks they created that are still unassigned. Tasks the
// caller has already ticked as reviewed (task_reviews) drop out, unless
// ?include_reviewed=true, in which case every row carries a `reviewed` boolean so
// the popup can render its "Show reviewed" mode and un-review.
//
// MUST stay declared before '/tasks/:id' below, or that param route swallows "new".
router.get('/tasks/new', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const includeReviewed = req.query.include_reviewed === 'true';

    // Resolve assignment and review eligibility beside the data. Downloading all
    // creator tasks here used to discard most of their full bodies immediately.
    const candidates = await getHomeTaskCandidates(userId, 'new', { includeReviewed });
    const byId = new Map<string, any>(candidates.map((t: any) => [t.id, t]));

    // Which of THESE has the caller already reviewed? Scope the lookup to the
    // candidate IDs: an unbounded select hits PostgREST's 1000-row cap, so once
    // a user accumulates >1000 total reviews the newest rows fall outside the
    // set and freshly-reviewed tasks reappear in the queue. Chunked to keep
    // the query string small for users with very large queues.
    const reviewedSet = new Set<string>();
    const candidateIds = Array.from(byId.keys());
    for (let i = 0; i < candidateIds.length; i += 100) {
      const reviewedRes = await supabaseAdmin
        .from('task_reviews')
        .select('task_id')
        .eq('user_id', userId)
        .in('task_id', candidateIds.slice(i, i + 100));
      if (reviewedRes.error) {
        res.status(500).json({ success: false, error: reviewedRes.error.message });
        return;
      }
      for (const r of (reviewedRes.data || []) as any[]) reviewedSet.add(r.task_id as string);
    }

    let rows = Array.from(byId.values());
    if (!includeReviewed) rows = rows.filter((t) => !reviewedSet.has(t.id));
    // A copy made ahead for the Tomorrow card counts as new on its own day.
    const today = todayIST();
    rows = (await hydrateHomeCards(rows)).filter((t) =>
      showsInHomeCard(t, 'new') && !(t.recurrence_instance_date > today));
    // Newest first — a review queue reads top-down as "what just landed".
    rows.sort((a, b) =>
      a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
    );

    let hydrated = await hydrateLabels(await hydrateParents(await hydrateLists(await hydrateAssignees(rows))));

    // Drop tasks completed under a custom (space) status whose category is done/closed.
    // Catalog (task_type='task') completes resolve to 'closed'/'cancelled' and were already removed by
    // the status NOT IN (done,closed,cancelled) filter above; this catches custom task types whose
    // "done" status is a space-specific name (e.g. "Delivered", "Shipped").
    const spaceIds = Array.from(new Set(hydrated.map((t: any) => t.space?.id).filter(Boolean)));
    if (spaceIds.length > 0) {
      const { data: spaceStatuses } = await supabaseAdmin
        .from('space_statuses')
        .select('space_id, name, category')
        .in('space_id', spaceIds as string[]);
      const doneStatusKeys = new Set(
        (spaceStatuses || [])
          .filter((s: any) => s.category === 'done' || s.category === 'closed')
          .map((s: any) => `${s.space_id}::${String(s.name).toLowerCase()}`),
      );
      if (doneStatusKeys.size > 0) {
        hydrated = hydrated.filter(
          (t: any) => !(t.space?.id && doneStatusKeys.has(`${t.space.id}::${String(t.status || '').toLowerCase()}`)),
        );
      }
    }

    const data = hydrated.map((t: any) => ({ ...t, reviewed: reviewedSet.has(t.id) }));

    res.json({ success: true, data });
  } catch (err) {
    console.error('Get new tasks error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/emergency — all active EMERGENCY tasks the caller can see.
// Feeds the global EMERGENCY banner.
router.get('/tasks/emergency', async (req: Request, res: Response) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .select('*')
      .eq('priority', 'emergency')
      .not('status', 'in', '(done,closed,cancelled,Done,Closed,Cancelled)')
      .is('parent_task_id', null)
      .is('recurrence', null)
      .order('created_at', { ascending: false });

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const rows = data || [];
    const listIds = Array.from(new Set(rows.map((t: any) => t.list_id).filter(Boolean)));
    const accessCache = new Map<string, boolean>();
    await Promise.all(listIds.map(async (listId) => {
      const level = await checkResourceAccess(req.userId!, 'list', listId as string);
      accessCache.set(listId as string, !!level);
    }));

    const visible = rows.filter((t: any) => accessCache.get(t.list_id) === true);
    const hydrated = await hydrateAssignees(visible);
    res.json({ success: true, data: hydrated });
  } catch (err) {
    console.error('Get emergency tasks error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/my-time-entries — returns the caller's task time entries
// (per-session history) joined with task + list/folder/space + parent_task for
// the Time Sheet panel. Sorted newest first; client groups by local date.
router.get('/tasks/my-time-entries', async (req: Request, res: Response) => {
  try {
    const range = z.object({
      from: z.string().datetime({ offset: true }),
      to: z.string().datetime({ offset: true }),
      workspace_id: z.string().uuid(),
    }).refine(({ from, to }) => Date.parse(to) > Date.parse(from)
      && Date.parse(to) - Date.parse(from) <= 8 * 86400000);
    const hasRange = req.query.from !== undefined || req.query.to !== undefined;
    const parsed = hasRange ? range.safeParse(req.query) : null;
    if (parsed && !parsed.success) {
      res.status(400).json({ success: false, error: 'A valid workspace and date range of up to eight days are required' });
      return;
    }
    const entries: any[] = [];
    for (let offset = 0; ; offset += 1000) {
      let query = supabaseAdmin.from('task_time_entries').select('*')
        .eq('user_id', req.userId!).order('started_at', { ascending: false })
        .order('id', { ascending: true });
      if (parsed?.success) query = query.eq('workspace_id', parsed.data.workspace_id)
        .lt('started_at', parsed.data.to).gt('stopped_at', parsed.data.from);
      const { data, error } = await query.range(offset, offset + (hasRange ? 999 : 499));
      if (error) throw error;
      entries.push(...(data || []));
      if (!hasRange || !data || data.length < 1000) break;
    }

    const rows = entries || [];
    if (rows.length === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const taskIds = Array.from(new Set(rows.map((e: any) => e.task_id)));
    const { data: tasks } = await supabaseAdmin
      .from('tasks')
      .select('id, title, description, list_id, metadata, parent_task_id, time_tracked')
      .in('id', taskIds);

    const excludedIds = await getExcludedTaskIds((tasks || []) as any[]);
    const effectiveRows = req.query.exclude_unreported === 'true'
      ? rows.filter((e: any) => !excludedIds.has(e.task_id))
      : rows;

    const hydratedTasks = await hydrateParents(await hydrateLists(tasks || []));
    const taskById = new Map<string, any>(hydratedTasks.map((t: any) => [t.id, t]));

    // Work-block entries carry a sub-breakdown: the tasks worked on / completed
    // during the run, shown nested under the block in the Time Sheet.
    const runIds = Array.from(new Set(
      effectiveRows
        .filter((e: any) => e.source === 'work_block' && e.work_block_run_id)
        .map((e: any) => e.work_block_run_id as string),
    ));
    const childrenByRun = new Map<string, { task_id: string; title: string; seconds: number; completed: boolean }[]>();
    if (runIds.length > 0) {
      const [{ data: times }, { data: comps }] = await Promise.all([
        supabaseAdmin
          .from('work_block_task_times')
          .select('run_id, task_id, duration_seconds')
          .in('run_id', runIds),
        supabaseAdmin
          .from('work_block_completions')
          .select('run_id, completed_task_id')
          .in('run_id', runIds),
      ]);

      // Aggregate seconds per (run, task); union in completed-without-timer tasks.
      const perRun = new Map<string, Map<string, { seconds: number; completed: boolean }>>();
      const ensure = (runId: string, taskId: string) => {
        let m = perRun.get(runId);
        if (!m) { m = new Map(); perRun.set(runId, m); }
        let a = m.get(taskId);
        if (!a) { a = { seconds: 0, completed: false }; m.set(taskId, a); }
        return a;
      };
      for (const t of (times || []) as any[]) ensure(t.run_id, t.task_id).seconds += t.duration_seconds || 0;
      for (const c of (comps || []) as any[]) ensure(c.run_id, c.completed_task_id).completed = true;

      const childTaskIds = Array.from(new Set(
        Array.from(perRun.values()).flatMap((m) => Array.from(m.keys())),
      ));
      const { data: childTasks } = childTaskIds.length
        ? await supabaseAdmin.from('tasks').select('id, title').in('id', childTaskIds)
        : { data: [] as any[] };
      const titleById = new Map((childTasks || []).map((t: any) => [t.id, t.title as string]));

      for (const [runId, m] of perRun.entries()) {
        childrenByRun.set(runId, Array.from(m.entries())
          .map(([taskId, a]) => ({
            task_id: taskId,
            title: titleById.get(taskId) || 'Task',
            seconds: a.seconds,
            completed: a.completed,
          }))
          .sort((x, y) => y.seconds - x.seconds));
      }
    }

    const data = effectiveRows.map((e: any) => ({
      ...e,
      in_time_report: !excludedIds.has(e.task_id),
      task: taskById.get(e.task_id) || null,
      children: e.source === 'work_block' && e.work_block_run_id
        ? (childrenByRun.get(e.work_block_run_id) || [])
        : undefined,
    }));
    res.json({ success: true, data: consolidateContiguousEntries(data) });
  } catch (err) {
    console.error('Get my time entries error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// A reconnecting browser uses this receipt to discard an already saved clock.
router.get('/tasks/:id/companion-segment-stop', async (req: Request, res: Response) => {
  const parsed = z.string().datetime().safeParse(req.query.started_at);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Invalid segment start' });
    return;
  }
  const transition = await supabaseAdmin.from('companion_timer_transitions')
    .select('stopped_at, stopped_task_ids').eq('user_id', req.userId!)
    .eq('started_at', parsed.data).maybeSingle();
  if (transition.error) {
    res.status(500).json({ success: false, error: 'Could not check the timer transition' });
    return;
  }
  if (transition.data) {
    res.json({ success: true, data: transition.data });
    return;
  }
  const { data, error } = await supabaseAdmin.from('companion_timer_segment_receipts')
    .select('stopped_at').eq('user_id', req.userId!).eq('task_id', req.params.id as string)
    .eq('started_at', parsed.data).maybeSingle();
  if (error) {
    res.status(500).json({ success: false, error: 'Could not check the timer' });
    return;
  }
  res.json({ success: true, data });
});

// POST /pm/tasks/:id/time-entries — record one timer session. Creates a row
// in task_time_entries AND atomically bumps tasks.time_tracked so existing
// aggregate UIs (task detail "Logged" field) stay in sync.
// duration_seconds must be positive: negative correction entries are disabled —
// reduce over-logged time by editing the entry down instead.
const createTimeEntrySchema = z.object({
  started_at: z.string(),
  stopped_at: z.string().datetime().optional(),
  duration_seconds: z.number().int().min(1, 'Negative time entries are disabled'),
  note: z.string().trim().max(500).optional().nullable(),
  source: z.enum(['timer', 'manual']).optional(),
  exclusive_segment: z.boolean().optional(),
  managed_segment: z.number().int().min(1).max(6).optional(),
});

router.post('/tasks/:id/time-entries', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;
    const { started_at, stopped_at, duration_seconds: requestedSeconds, note, source, exclusive_segment, managed_segment } = createTimeEntrySchema.parse(req.body);
    const duration_seconds = capTimerSeconds(requestedSeconds, source ?? 'timer');

    // Access control: caller must have access to the task's list.
    const { data: task } = await supabaseAdmin
      .from('tasks')
      .select('id, list_id')
      .eq('id', taskId)
      .single();
    if (!task) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', (task as any).list_id);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this task' });
      return;
    }

    // Negative time entries are disabled across all time-logged features.
    // Reduce over-logged time by editing the entry down instead.
    if (duration_seconds <= 0) {
      res.status(400).json({ success: false, error: 'Negative time entries are disabled' });
      return;
    }

    if (stopped_at !== undefined) {
      const startMs = Date.parse(started_at);
      const stopMs = Date.parse(stopped_at);
      const elapsedMs = stopMs - startMs;
      if (source === 'manual' || !(elapsedMs > 0) || elapsedMs > MAX_TIMER_ENTRY_SECONDS * 1000
        || requestedSeconds > Math.round(elapsedMs / 1000) || stopMs > Date.now() + 60_000) {
        res.status(400).json({ success: false, error: 'Invalid timed segment' });
        return;
      }
    }
    // If this timer overlapped a work-block run, the block already counts this
    // wall-clock toward the daily total — log the entry (per-task history +
    // "Logged" field) but skip the daily aggregate so we don't double-count.
    const stoppedAt = stopped_at ?? new Date(
      new Date(started_at).getTime() + Math.max(0, duration_seconds) * 1000,
    ).toISOString();
    const overlappingWbRun = await getOverlappingWorkBlockRun(req.userId!, started_at, stoppedAt);
    const withinBlock = !!overlappingWbRun;

    if (managed_segment && source !== 'manual' && !note && meetsAccessLevel(userLevel, 'member')) {
      const result = await closeBrowserSegment(req.userId!, taskId, started_at, stoppedAt,
        duration_seconds, managed_segment, overlappingWbRun?.id ?? null);
      res.json({ success: true, data: { id: result.id } });
      return;
    }

    if (exclusive_segment && !stopped_at && source !== 'manual' && !note && userLevel && meetsAccessLevel(userLevel, 'member') && !overlappingWbRun) {
      const result = await closeCompanionSegment(req.userId!, taskId, started_at, duration_seconds);
      res.json({ success: true, data: { id: result.id } });
      return;
    }

    const result = await logTaskTimeEntry({
      taskId,
      userId: req.userId!,
      startedAt: started_at,
      stoppedAt: stopped_at,
      durationSeconds: duration_seconds,
      source: source ?? 'timer',
      workBlockRunId: overlappingWbRun?.id ?? null,
      note: note ?? null,
      skipDailySummary: withinBlock,
    });
    if (!result.ok) {
      res.status(result.error === 'Task not found' ? 404 : 500)
        .json({ success: false, error: result.error });
      return;
    }

    if (!result.reused && overlappingWbRun && taskId !== overlappingWbRun.task_id) {
      // Record this task under the work block run so it shows in "Activity during this run"
      // and nested under the work block in the Time Sheet.
      await supabaseAdmin.from('work_block_task_times').insert({
        run_id: overlappingWbRun.id,
        task_id: taskId,
        started_at: started_at,
        ended_at: stoppedAt,
        duration_seconds: duration_seconds,
      });

      // If there are other open task timers running inside this work block (e.g. Task A),
      // split their open interval if it overlaps with this manual entry
      const { data: openWbTimes } = await supabaseAdmin
        .from('work_block_task_times')
        .select('id, task_id, started_at')
        .eq('run_id', overlappingWbRun.id)
        .neq('task_id', taskId)
        .is('ended_at', null);

      if (openWbTimes && openWbTimes.length > 0) {
        const manualStartMs = new Date(started_at).getTime();
        const manualEndMs = new Date(stoppedAt).getTime();
        for (const openRow of openWbTimes as any[]) {
          const openStartMs = new Date(openRow.started_at).getTime();
          const overlapStart = Math.max(openStartMs, manualStartMs);
          const overlapEnd = Math.min(Date.now(), manualEndMs);
          if (overlapEnd > overlapStart) {
            const overlapSec = Math.round((overlapEnd - overlapStart) / 1000);
            const splitShare = Math.max(1, Math.round(overlapSec / 2));
            const beforeSec = overlapStart > openStartMs ? Math.round((overlapStart - openStartMs) / 1000) : 0;
            const closedDuration = beforeSec + splitShare;
            // Close the open row at overlapEnd with the split duration
            await supabaseAdmin
              .from('work_block_task_times')
              .update({
                ended_at: new Date(overlapEnd).toISOString(),
                duration_seconds: closedDuration,
              })
              .eq('id', openRow.id);
            // Open a new row for that running task from overlapEnd forward
            await supabaseAdmin
              .from('work_block_task_times')
              .insert({
                run_id: overlappingWbRun.id,
                task_id: openRow.task_id,
                started_at: new Date(overlapEnd).toISOString(),
                ended_at: null,
              });
          }
        }
      }
    }

    res.json({ success: true, data: result.entry });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Create time entry error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/:id/time-entries — this task's logged sessions (every user's),
// newest first, with the logger hydrated. Feeds the "Recent" list inside the
// Log time popover; the rail Time Sheet keeps using /tasks/my-time-entries.
router.get('/tasks/:id/time-entries', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;

    const listId = await getTaskListId(taskId);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this task' });
      return;
    }

    const { data: entries, error } = await supabaseAdmin
      .from('task_time_entries')
      .select('*')
      .eq('task_id', taskId)
      .order('started_at', { ascending: false })
      .limit(50);
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const rows = (entries || []) as any[];
    const userIds = Array.from(new Set([...rows.map((e) => e.user_id), ...rows.map((e) => e.edited_by)] as string[])).filter(Boolean);
    const { data: users } = userIds.length
      ? await supabaseAdmin.from('users').select('id, display_name, email').in('id', userIds)
      : { data: [] as any[] };
    const byId = new Map<string, any>((users || []).map((u: any) => [u.id, u]));

    const mapped = rows.map((e) => ({ ...e, user: byId.get(e.user_id) ?? null, edited_by_user: e.edited_by ? (byId.get(e.edited_by) ?? null) : null }));
    res.json({
      success: true,
      // Recent rows are editable by ID, so each must match one stored entry.
      data: mapped,
    });
  } catch (err) {
    console.error('Get task time entries error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/tasks/:id/time-entries/:entryId — remove one logged session and
// unwind the two aggregates it fed (tasks.time_tracked + the day's summary), so
// the popover's "Recent" list is the correction path for a mis-logged block.
// Gated by the edit_logged_time skill for every entry, your own included.
// Work-block rows may be removed too, but only as a reduce (they hold positive
// time, so deleting lowers the total) — never to add time back.
router.delete('/tasks/:id/time-entries/:entryId', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;
    const entryId = req.params.entryId as string;

    const listId = await getTaskListId(taskId);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required' });
      return;
    }

    const { data: entry } = await supabaseAdmin
      .from('task_time_entries')
      .select('id, task_id, user_id, workspace_id, started_at, duration_seconds, source, work_block_run_id')
      .eq('id', entryId)
      .eq('task_id', taskId)
      .maybeSingle();
    if (!entry) {
      res.status(404).json({ success: false, error: 'Time entry not found' });
      return;
    }
    // Removing an entry changes the logged total, so it is gated by the
    // edit_logged_time skill exactly like editing the entry down to zero. That
    // keeps the restriction from being sidestepped by deleting instead of
    // editing — and means 'reduce' cannot delete a negative adjustment, which
    // would put time back on. Admins editing someone else's entry are capped
    // to reduce-only even though they hold 'full'.
    const level = await getUserSkillLevel(req.userId!, 'edit_logged_time');
    const isOther = (entry as any).user_id !== req.userId!;
    const effectiveLevel = isOther && (await isUserAdmin(req.userId!)) && level === 'full' ? 'reduce' : level;
    const denied = checkLoggedTimeChange(effectiveLevel, (entry as any).duration_seconds, 0);
    if (denied) {
      res.status(403).json({ success: false, error: denied });
      return;
    }

    const { error: delErr } = await supabaseAdmin
      .from('task_time_entries')
      .delete()
      .eq('id', entryId);
    if (delErr) {
      res.status(500).json({ success: false, error: delErr.message });
      return;
    }

    if ((entry as any).work_block_run_id) {
      await supabaseAdmin
        .from('work_block_task_times')
        .delete()
        .eq('run_id', (entry as any).work_block_run_id)
        .eq('task_id', taskId)
        .eq('started_at', (entry as any).started_at);
    }

    // Unwind the aggregates the entry fed. tasks.time_tracked is a plain cache;
    // the daily summary is nudged by the inverse on the entry's own day.
    const seconds = (entry as any).duration_seconds as number;
    const { data: taskRow } = await supabaseAdmin
      .from('tasks').select('time_tracked').eq('id', taskId).single();
    await supabaseAdmin
      .from('tasks')
      .update({ time_tracked: Math.max(0, ((taskRow as any)?.time_tracked || 0) - seconds) })
      .eq('id', taskId);
    // Only unwind the day if this entry ever fed it. A timer that overlapped a
    // work-block run was logged with skipDailySummary (the block owns that
    // wall-clock), so subtracting here would remove time the day never counted.
    // A work-block entry itself always fed the day at closeRun, so it unwinds.
    if ((entry as any).workspace_id) {
      const entryStoppedAt = new Date(
        new Date((entry as any).started_at).getTime() + Math.max(0, seconds) * 1000,
      ).toISOString();
      const fedTheDay = (entry as any).source === 'work_block' || !(await overlapsWorkBlockRun(
        (entry as any).user_id,
        (entry as any).started_at,
        entryStoppedAt,
      ));
      if (fedTheDay) {
        await addDailyWorkSeconds({
          userId: (entry as any).user_id,
          workspaceId: (entry as any).workspace_id,
          startedAt: (entry as any).started_at,
          durationSeconds: -seconds,
        });
      }
    }

    // The row is gone, so the folded time_logged item disappears too — leave a
    // durable trace so the Activity feed still shows the removal.
    await logTaskActivity(taskId, req.userId!, [{
      event_type: 'time_removed',
      old_value: {
        duration_seconds: seconds,
        started_at: (entry as any).started_at,
        source: (entry as any).source ?? 'timer',
      },
    }]);

    res.json({ success: true, data: { id: entryId } });
  } catch (err) {
    console.error('Delete task time entry error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// PATCH /pm/tasks/:id/time-entries/:entryId — change an already logged entry
// (credited duration, start, end, note) in place. Gated by the edit_logged_time skill:
// 'reduce' may only lower the entry's duration, 'full' may change it either
// way — except work-block rows, which anyone may only reduce, never raise.
// The entry keeps its logger (user_id); edited_at/edited_by record the
// change. Both aggregates it fed are moved by the difference: tasks.time_tracked
// by the delta, and the daily summary by unwinding the old day and re-adding on
// the (possibly new) day — each only if that window actually fed the day
// (a work-block row always fed it at closeRun).
const updateTimeEntrySchema = z.object({
  duration_seconds: z.number().int().min(1, 'Negative time entries are disabled').optional(),
  started_at: z.string().datetime().optional(),
  stopped_at: z.string().datetime().optional(),
  note: z.string().trim().max(500).optional().nullable(),
});

router.patch('/tasks/:id/time-entries/:entryId', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;
    const entryId = req.params.entryId as string;
    const body = updateTimeEntrySchema.parse(req.body);

    const listId = await getTaskListId(taskId);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required' });
      return;
    }

    const { data: entry } = await supabaseAdmin
      .from('task_time_entries')
      .select('id, task_id, user_id, workspace_id, started_at, stopped_at, duration_seconds, source, note')
      .eq('id', entryId)
      .eq('task_id', taskId)
      .maybeSingle();
    if (!entry) {
      res.status(404).json({ success: false, error: 'Time entry not found' });
      return;
    }
    const e = entry as any;
    const isBlockEntry = e.source === 'work_block';

    const oldSeconds = e.duration_seconds as number;
    const newSeconds = body.duration_seconds ?? oldSeconds;
    // Negative time entries are disabled — reduce by lowering to a smaller
    // positive value instead of logging a negative adjustment.
    if (newSeconds <= 0) {
      res.status(400).json({ success: false, error: 'Negative time entries are disabled' });
      return;
    }
    // Work-block rows are auto-logged by their run: anyone may reduce them but
    // no one may raise them, whatever skill level they hold.
    if (isBlockEntry && newSeconds > oldSeconds) {
      res.status(403).json({ success: false, error: 'Time-block time can only be reduced, not increased' });
      return;
    }
    // A negative entry is stored with its pair reordered (see logTaskTimeEntry),
    // so the moment the user logged "from" is stopped_at, not started_at.
    const oldAnchor = oldSeconds < 0 ? e.stopped_at as string : e.started_at as string;
    const newAnchor = body.started_at ?? oldAnchor;

    // Any edit — even a note or a moved start — is changing logged time, so
    // the skill is required throughout; 'reduce' additionally can't raise it.
    // Admins editing someone else's entry are capped to reduce-only.
    const level = await getUserSkillLevel(req.userId!, 'edit_logged_time');
    const isOther = e.user_id !== req.userId!;
    const effectiveLevel = isOther && (await isUserAdmin(req.userId!)) && level === 'full' ? 'reduce' : level;
    const denied = checkLoggedTimeChange(effectiveLevel, oldSeconds, newSeconds);
    if (denied) {
      const msg = isOther && effectiveLevel === 'reduce' && newSeconds > oldSeconds
        ? 'Admins can only reduce logged time, not increase it'
        : denied;
      res.status(403).json({ success: false, error: msg });
      return;
    }

    const anchorMs = Date.parse(newAnchor);
    const oldEndMs = Date.parse(e.stopped_at);
    const oldSpanMs = oldEndMs - Date.parse(oldAnchor);
    const hasSeparateCredit = oldSeconds > 0 && Math.round(oldSpanMs / 1000) !== oldSeconds;
    const spanMs = hasSeparateCredit || newSeconds === oldSeconds
      ? oldSpanMs
      : newSeconds * 1000;
    const newEdgeMs = body.stopped_at === undefined
      ? anchorMs + (oldSeconds < 0 ? newSeconds * 1000 : spanMs)
      : Date.parse(body.stopped_at);
    if (newEdgeMs <= anchorMs) {
      res.status(400).json({ success: false, error: 'End time must be after start time' });
      return;
    }
    if (newEdgeMs > Date.now() + 60_000) {
      res.status(400).json({ success: false, error: "That entry would end in the future" });
      return;
    }
    const newStoppedAt = new Date(newEdgeMs).toISOString();

    const { data: updated, error: updErr } = await supabaseAdmin
      .from('task_time_entries')
      .update({
        duration_seconds: newSeconds,
        started_at: newAnchor,
        stopped_at: newStoppedAt,
        note: body.note !== undefined ? (body.note || null) : e.note,
        edited_at: new Date().toISOString(),
        edited_by: req.userId!,
      })
      .eq('id', entryId)
      .select()
      .single();
    if (updErr) {
      res.status(500).json({ success: false, error: updErr.message });
      return;
    }

    const delta = newSeconds - oldSeconds;
    if (delta !== 0) {
      const { data: taskRow } = await supabaseAdmin
        .from('tasks').select('time_tracked').eq('id', taskId).single();
      await supabaseAdmin
        .from('tasks')
        .update({ time_tracked: Math.max(0, ((taskRow as any)?.time_tracked || 0) + delta) })
        .eq('id', taskId);
      await logTaskActivity(taskId, req.userId!, [{
        event_type: 'field_change', field: 'time_tracked',
        old_value: (taskRow as any)?.time_tracked || 0,
        new_value: Math.max(0, ((taskRow as any)?.time_tracked || 0) + delta),
      }]);
    }

    // Move the day's aggregate: take the old window off the day it fed, put
    // the new one on the day it lands. A window inside a work-block run never
    // fed the day (the block owns that wall-clock), so skip it on either side —
    // but a work-block row itself always fed the day at closeRun, so it moves.
    if (e.workspace_id && (delta !== 0 || newAnchor !== oldAnchor)) {
      // Same window the log path asked about: [anchor, anchor + positive span].
      const windowEnd = (anchor: string, secs: number) =>
        new Date(new Date(anchor).getTime() + Math.max(0, secs) * 1000).toISOString();
      const oldFed = isBlockEntry || !(await overlapsWorkBlockRun(e.user_id, oldAnchor, windowEnd(oldAnchor, oldSeconds)));
      if (oldFed) {
        await addDailyWorkSeconds({
          userId: e.user_id, workspaceId: e.workspace_id, startedAt: oldAnchor, durationSeconds: -oldSeconds,
        });
      }
      const newFeeds = isBlockEntry || !(await overlapsWorkBlockRun(e.user_id, newAnchor, windowEnd(newAnchor, newSeconds)));
      if (newFeeds) {
        await addDailyWorkSeconds({
          userId: e.user_id, workspaceId: e.workspace_id, startedAt: newAnchor, durationSeconds: newSeconds,
        });
      }
    }

    res.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Update task time entry error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/:id — requires viewer access on parent list
router.get('/tasks/:id', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;

    const listId = await getTaskListId(id);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this task' });
      return;
    }

    const { data: task, error } = await supabaseAdmin
      .from('tasks')
      .select('*, task_types(key)')
      .eq('id', id)
      .single();

    if (error || !task) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    // Get comment count (task_comments table may not exist)
    let commentCount = 0;
    try {
      const { count } = await supabaseAdmin
        .from('task_comments')
        .select('*', { count: 'exact', head: true })
        .eq('task_id', id);
      commentCount = count || 0;
    } catch { /* table may not exist */ }

    // Get creator
    const { data: creator } = await supabaseAdmin
      .from('users')
      .select('id, display_name, email, avatar_url')
      .eq('id', task.created_by)
      .single();

    // Fetch subtasks (direct children)
    const { data: subtasks } = await supabaseAdmin
      .from('tasks')
      .select('id, title, list_id, parent_task_id, status, priority, due_date, work_date, focused_at, assignee_ids, metadata, created_at, display_number, time_tracked, snoozed_until, snooze_notify_user_id, task_type_id, task_types(key)')
      .eq('parent_task_id', id)
      .order('created_at', { ascending: true });

    const [withAssignees] = await hydrateAssignees([task]);
    // Attach `parent_task: { id, title } | null` so the detail panel can show
    // (and link to) the parent when this task is a subtask.
    const [withParent] = await hydrateParents([withAssignees]);
    // Attach `tags: TaskTag[]` (Labels) so the detail panel renders them.
    const [hydratedTask] = await hydrateLabels([withParent]);
    const hydratedSubtasks = (await hydrateAssignees(subtasks || [])).map(({ task_types: type, ...st }: any) => ({
      ...st,
      task_type_key: type?.key || null,
    }));

    // Spawned routine copies link back to their template so the detail
    // panel can show "Part of routine" with the rule and a jump link.
    let routineTemplate: { id: string; title: string; recurrence: unknown } | null = null;
    if ((task as any).recurring_parent_id) {
      const { data: tpl } = await supabaseAdmin
        .from('tasks')
        .select('id, title, recurrence')
        .eq('id', (task as any).recurring_parent_id)
        .maybeSingle();
      if (tpl) routineTemplate = tpl as any;
    }

    res.json({
      success: true,
      data: {
        ...hydratedTask,
        task_type_key: (task as any).task_types?.key || null,
        subtasks: hydratedSubtasks,
        comment_count: commentCount,
        creator,
        routine_template: routineTemplate,
      },
    });
  } catch (err) {
    console.error('Get task error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// A companion-created timer starts at task creation. Until Squadra opens, the
// marker lives on the task so its original start survives app/browser restarts.
// Claiming removes it exactly once; the web app then owns the running timer in
// its existing persisted PM store and logs it through the normal time API.
router.get('/companion-timers', async (req: Request, res: Response) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .select('id, title, list_id, time_tracked, metadata')
      .eq('created_by', req.userId!)
      .contains('metadata', { companion_timer_pending: true })
      .order('created_at', { ascending: true })
      .limit(20);
    if (error) throw error;
    res.json({ success: true, data: (data || []).map((task: any) => ({
      id: task.id,
      title: task.title,
      list_id: task.list_id,
      time_tracked: task.time_tracked || 0,
      started_at: task.metadata?.companion_timer_started_at,
    })).filter((task: any) => typeof task.started_at === 'string') });
  } catch (err) {
    console.error('Get companion timers error:', err);
    res.status(500).json({ success: false, error: 'Could not load companion timers' });
  }
});

router.post('/tasks/:id/companion-timer/claim', async (req: Request, res: Response) => {
  try {
    const { data: task, error } = await supabaseAdmin
      .from('tasks')
      .select('id, title, list_id, time_tracked, metadata')
      .eq('id', req.params.id as string)
      .eq('created_by', req.userId!)
      .maybeSingle();
    if (error) throw error;
    const metadata = (task as any)?.metadata || {};
    const startedAt = metadata.companion_timer_started_at;
    if (!task || !metadata.companion_timer_pending || typeof startedAt !== 'string') {
      res.status(409).json({ success: false, error: 'This timer has already been picked up' });
      return;
    }
    const level = await checkResourceAccess(req.userId!, 'list', (task as any).list_id);
    if (!level || !meetsAccessLevel(level, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to track time' });
      return;
    }
    const nextMetadata = { ...metadata };
    delete nextMetadata.companion_timer_pending;
    delete nextMetadata.companion_timer_started_at;
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from('tasks')
      .update({ metadata: nextMetadata })
      .eq('id', task.id)
      .contains('metadata', { companion_timer_pending: true, companion_timer_started_at: startedAt })
      .select('id')
      .maybeSingle();
    if (claimError) throw claimError;
    if (!claimed) {
      res.status(409).json({ success: false, error: 'This timer has already been picked up' });
      return;
    }
    res.json({ success: true, data: {
      id: task.id,
      title: task.title,
      list_id: task.list_id,
      time_tracked: (task as any).time_tracked || 0,
      started_at: startedAt,
    } });
  } catch (err) {
    console.error('Claim companion timer error:', err);
    res.status(500).json({ success: false, error: 'Could not start the task timer' });
  }
});

// POST /pm/tasks/:id/companion-timer/start — announce a mobile timer start AFTER
// task creation so the web app can pick it up via GET /pm/companion-timers.
// Creation-time `start_timer` only covers timers started at creation; the
// mobile detail-screen stopwatch starts later and is otherwise local-only,
// which is why those timers never appeared on web. Merges into metadata so
// existing keys (e.g. work_end_date) are preserved.
router.post('/tasks/:id/companion-timer/start', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { data: task, error } = await supabaseAdmin
      .from('tasks')
      .select('id, list_id, metadata')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!task) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const level = await checkResourceAccess(req.userId!, 'list', (task as any).list_id);
    if (!level || !meetsAccessLevel(level, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to track time' });
      return;
    }
    const startedAt = new Date().toISOString();
    const metadata = { ...((task as any)?.metadata || {}), companion_timer_pending: true, companion_timer_started_at: startedAt };
    const { error: updateError } = await supabaseAdmin
      .from('tasks')
      .update({ metadata })
      .eq('id', id);
    if (updateError) throw updateError;
    res.json({ success: true, data: { id, started_at: startedAt } });
  } catch (err) {
    console.error('Start companion timer error:', err);
    res.status(500).json({ success: false, error: 'Could not start the task timer' });
  }
});

// POST /pm/tasks/:id/companion-timer/cancel — withdraw a pending handoff when
// the mobile timer stops before the web app claims it. Idempotent: succeeds
// even if nothing was pending (e.g. web already claimed it).
router.post('/tasks/:id/companion-timer/cancel', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { data: task, error } = await supabaseAdmin
      .from('tasks')
      .select('id, list_id, metadata')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!task) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const level = await checkResourceAccess(req.userId!, 'list', (task as any).list_id);
    if (!level || !meetsAccessLevel(level, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to track time' });
      return;
    }
    const metadata = (task as any)?.metadata || {};
    if (metadata.companion_timer_pending || typeof metadata.companion_timer_started_at === 'string') {
      const nextMetadata = { ...metadata };
      delete nextMetadata.companion_timer_pending;
      delete nextMetadata.companion_timer_started_at;
      const { error: updateError } = await supabaseAdmin
        .from('tasks')
        .update({ metadata: nextMetadata })
        .eq('id', id);
      if (updateError) throw updateError;
    }
    res.json({ success: true, data: { id } });
  } catch (err) {
    console.error('Cancel companion timer error:', err);
    res.status(500).json({ success: false, error: 'Could not cancel the task timer' });
  }
});

// ------------------------------------------------------------
// Task Relationships: waiting_on and blocks dependencies
// ------------------------------------------------------------

/**
 * Where a task goes once its last dependency clears. In a stage workflow it
 * returns to the stage it was parked from (remembered as
 * auto_unblocked_stage so a reopened blocker can park it again); elsewhere it
 * shows the legacy UNBLOCKED status.
 */
async function unblockedPatch(task: { status: string; list_id?: string | null; metadata?: any }): Promise<{ status: string; metadata: any }> {
  const meta = { ...(task.metadata || {}) };
  const orig = meta.original_status;
  if (task.list_id && orig) {
    const info = await getListStageInfo(task.list_id);
    if (info.stage && !info.placeholders.has(orig)) {
      delete meta.original_status;
      meta.auto_unblocked_stage = orig;
      return { status: orig, metadata: meta };
    }
  }
  return { status: 'unblocked', metadata: meta };
}

/**
 * When a task is completed, any task waiting on it will move to 'unblocked'
 * (provided all other tasks it is waiting on are also completed).
 * Symmetrically, if a completed task is reopened, dependent tasks currently in
 * 'unblocked' move back to 'waiting_on_dependency'.
 */
async function handleTaskCompletionDependencies(taskId: string, userId: string, isCompleted: boolean): Promise<void> {
  try {
    // 1. Find all candidate tasks that are waiting on taskId:
    // a) From taskId's own metadata: relationships where type === 'blocks'
    const { data: currentTask } = await supabaseAdmin
      .from('tasks')
      .select('id, metadata')
      .eq('id', taskId)
      .maybeSingle();

    const candidateIds = new Set<string>();
    const rels: Array<{ type: string; target_task_id: string }> =
      Array.isArray((currentTask as any)?.metadata?.relationships)
        ? (currentTask as any).metadata.relationships
        : [];
    for (const r of rels) {
      if (r.type === 'blocks' && r.target_task_id) {
        candidateIds.add(r.target_task_id);
      }
    }

    // b) Also query tasks whose metadata relationships contain waiting_on this taskId
    try {
      const { data: waitingTasks } = await supabaseAdmin
        .from('tasks')
        .select('id')
        .contains('metadata', { relationships: [{ target_task_id: taskId, type: 'waiting_on' }] });
      if (waitingTasks) {
        for (const wt of waitingTasks) {
          candidateIds.add(wt.id);
        }
      }
    } catch {
      // Ignored: candidateIds already populated from taskId's metadata
    }

    if (candidateIds.size === 0) return;

    if (isCompleted) {
      // Task completed -> check each dependent task and unblock if all its blockers are resolved
      for (const targetId of candidateIds) {
        const { data: depTask } = await supabaseAdmin
          .from('tasks')
          .select('id, status, list_id, metadata')
          .eq('id', targetId)
          .maybeSingle();
        if (!depTask) continue;

        // If the dependent task is already done/closed/cancelled, leave it as is
        const isDepDone = await isTaskStatusDone((depTask as any).list_id, (depTask as any).status);
        if (isDepDone) continue;

        // Check if depTask is waiting on any OTHER tasks that are not yet done
        const depRels: Array<{ type: string; target_task_id: string }> =
          Array.isArray((depTask as any).metadata?.relationships)
            ? (depTask as any).metadata.relationships
            : [];
        const otherWaitingOn = depRels.filter(
          (r) => r.type === 'waiting_on' && r.target_task_id && r.target_task_id !== taskId
        );

        let allOtherBlockersDone = true;
        if (otherWaitingOn.length > 0) {
          const otherTargetIds = otherWaitingOn.map((r) => r.target_task_id);
          const { data: otherTasks } = await supabaseAdmin
            .from('tasks')
            .select('id, status, list_id')
            .in('id', otherTargetIds);

          for (const ot of (otherTasks || [])) {
            const otDone = await isTaskStatusDone(ot.list_id, ot.status);
            if (!otDone) {
              allOtherBlockersDone = false;
              break;
            }
          }
        }

        if (allOtherBlockersDone && (depTask as any).status === 'waiting_on_dependency') {
          const oldStatus = (depTask as any).status;
          const next = await unblockedPatch(depTask as any);
          next.metadata.dependency_unblocked_at = new Date().toISOString();
          const { data: updated, error } = await supabaseAdmin
            .from('tasks')
            .update({ status: next.status, metadata: next.metadata, last_modified_by: userId })
            .eq('id', targetId)
            .eq('status', oldStatus)
            .select('id')
            .maybeSingle();
          if (error) throw error;
          if (!updated) continue;

          await logTaskActivity(targetId, userId, [
            {
              event_type: 'field_change',
              field: 'status',
              old_value: oldStatus,
              new_value: next.status,
            },
          ]);
        }
      }
    } else {
      // Task reopened from done/closed -> any dependent task that is in 'unblocked'
      // returns to 'waiting_on_dependency'
      for (const targetId of candidateIds) {
        const { data: depTask } = await supabaseAdmin
          .from('tasks')
          .select('id, status, list_id, metadata')
          .eq('id', targetId)
          .maybeSingle();
        if (!depTask) continue;

        // Stage workflow: it went back to its stage when unblocked — park it
        // again (only if nobody has moved it since).
        const depMeta = (depTask as any).metadata || {};
        if (depMeta.auto_unblocked_stage && (depTask as any).status === depMeta.auto_unblocked_stage) {
          const nextMeta = { ...depMeta, original_status: depMeta.auto_unblocked_stage };
          delete nextMeta.auto_unblocked_stage;
          delete nextMeta.dependency_unblocked_at;
          await supabaseAdmin
            .from('tasks')
            .update({ status: 'waiting_on_dependency', metadata: nextMeta, last_modified_by: userId })
            .eq('id', targetId);
          await logTaskActivity(targetId, userId, [
            { event_type: 'field_change', field: 'status', old_value: (depTask as any).status, new_value: 'waiting_on_dependency' },
          ]);
          continue;
        }

        if ((depTask as any).status === 'unblocked') {
          const nextMeta = { ...depMeta };
          delete nextMeta.dependency_unblocked_at;
          await supabaseAdmin
            .from('tasks')
            .update({ status: 'waiting_on_dependency', metadata: nextMeta, last_modified_by: userId })
            .eq('id', targetId);

          await logTaskActivity(targetId, userId, [
            {
              event_type: 'field_change',
              field: 'status',
              old_value: 'unblocked',
              new_value: 'waiting_on_dependency',
            },
          ]);
        }
      }
    }
  } catch (err) {
    console.error('Error handling task completion dependencies:', err);
  }
}

/**
 * When the last open subtask of a task is completed, mark the parent as
 * unblocked the same way a completed blocker unblocks a waiting task — and
 * undo that when a subtask is reopened (unless the parent was moved since).
 */
export async function handleSubtaskCompletionUnblock(taskId: string, userId: string, isCompleted: boolean): Promise<void> {
  try {
    const { data: subtask } = await supabaseAdmin
      .from('tasks')
      .select('id, parent_task_id')
      .eq('id', taskId)
      .maybeSingle();
    const parentId = (subtask as any)?.parent_task_id as string | null | undefined;
    if (!parentId) return;

    const { data: parent } = await supabaseAdmin
      .from('tasks')
      .select('id, status, list_id, metadata')
      .eq('id', parentId)
      .maybeSingle();
    if (!parent) return;

    const parentStatus = ((parent as any).status || '') as string;
    const parentListId = ((parent as any).list_id || null) as string | null;
    const meta = { ...(((parent as any).metadata || {}) as Record<string, any>) };

    if (isCompleted) {
      const parentDone = await isTaskStatusDone(parentListId, parentStatus);
      if (parentDone || parentStatus.trim().toLowerCase() === 'cancelled') return;
      // Already waiting on another blocker or marked unblocked.
      if (parentStatus === 'waiting_on_dependency' || parentStatus === 'unblocked') return;
      if (meta.dependency_unblocked_at || meta.auto_unblocked_stage) return;

      const { data: subtasks } = await supabaseAdmin
        .from('tasks')
        .select('id, status, list_id')
        .eq('parent_task_id', parentId);
      for (const s of (subtasks || []) as any[]) {
        if (!(await isTaskStatusDone(s.list_id || parentListId, s.status))) return;
      }

      const info = await getListStageInfo(parentListId);
      const parked = { ...meta };
      if (parentStatus && !info.placeholders.has(parentStatus)) parked.original_status = parentStatus;
      delete parked.auto_unblocked_stage;
      delete parked.dependency_unblocked_at;
      delete parked.subtask_unblocked_at;
      const next = await unblockedPatch({ status: parentStatus, list_id: parentListId, metadata: parked });
      const now = new Date().toISOString();
      next.metadata.dependency_unblocked_at = now;
      next.metadata.subtask_unblocked_at = now;

      const { data: updated, error } = await supabaseAdmin
        .from('tasks')
        .update({ status: next.status, metadata: next.metadata, last_modified_by: userId })
        .eq('id', parentId)
        .eq('status', parentStatus)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!updated) return;

      if (next.status !== parentStatus) {
        await logTaskActivity(parentId, userId, [
          {
            event_type: 'field_change',
            field: 'status',
            old_value: parentStatus,
            new_value: next.status,
          },
        ]);
      }
      return;
    }

    // A subtask was reopened: undo an untouched subtask-driven unblock.
    if (!meta.subtask_unblocked_at) return;

    if (meta.auto_unblocked_stage && parentStatus === meta.auto_unblocked_stage) {
      const nextMeta = { ...meta };
      delete nextMeta.auto_unblocked_stage;
      delete nextMeta.dependency_unblocked_at;
      delete nextMeta.subtask_unblocked_at;
      await supabaseAdmin
        .from('tasks')
        .update({ metadata: nextMeta, last_modified_by: userId })
        .eq('id', parentId)
        .eq('status', parentStatus);
      return;
    }

    if (parentStatus === 'unblocked') {
      const prev = typeof meta.original_status === 'string' && meta.original_status !== 'unblocked'
        ? meta.original_status
        : null;
      const nextMeta = { ...meta };
      delete nextMeta.auto_unblocked_stage;
      delete nextMeta.dependency_unblocked_at;
      delete nextMeta.subtask_unblocked_at;
      delete nextMeta.original_status;
      await supabaseAdmin
        .from('tasks')
        .update({ ...(prev ? { status: prev } : {}), metadata: nextMeta, last_modified_by: userId })
        .eq('id', parentId)
        .eq('status', parentStatus);
      if (prev) {
        await logTaskActivity(parentId, userId, [
          {
            event_type: 'field_change',
            field: 'status',
            old_value: parentStatus,
            new_value: prev,
          },
        ]);
      }
    }
  } catch (err) {
    console.error('Error handling subtask completion unblock:', err);
  }
}

// GET /pm/tasks/:id/relationships — get waiting_on and blocks tasks
router.get('/tasks/:id/relationships', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const listId = await getTaskListId(id);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'viewer')) {
      res.status(403).json({ success: false, error: 'Access denied' });
      return;
    }

    const { data: task, error } = await supabaseAdmin
      .from('tasks')
      .select('id, metadata')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!task) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    const rawRels: Array<{ type: 'waiting_on' | 'blocks'; target_task_id: string; created_at?: string }> =
      Array.isArray((task as any).metadata?.relationships) ? (task as any).metadata.relationships : [];

    if (!rawRels.length) {
      res.json({ success: true, data: { waiting_on: [], blocks: [] } });
      return;
    }

    const targetIds = Array.from(new Set(rawRels.map((r) => r.target_task_id).filter(Boolean)));
    const { data: targetTasks, error: targetsError } = await supabaseAdmin
      .from('tasks')
      .select('id, title, status, priority, list_id, lists(id, name, space_id, spaces(id, name, color)), due_date, display_number, metadata')
      .in('id', targetIds);
    if (targetsError) throw targetsError;

    const taskMap = new Map((targetTasks || []).map((t: any) => [t.id, t]));

    const waitingOnList: any[] = [];
    const blocksList: any[] = [];

    for (const rel of rawRels) {
      const t: any = taskMap.get(rel.target_task_id);
      if (!t) continue;
      const cat = getTaskStatusCategory(t.status) || t.status?.toLowerCase();
      const completed = cat === 'done' || cat === 'closed';
      const shaped = {
        id: t.id,
        title: t.title,
        status: t.status,
        original_status: (t.metadata as any)?.original_status || null,
        priority: t.priority,
        display_number: t.display_number,
        due_date: t.due_date,
        completed,
        list_id: t.list_id,
        list_name: t.lists?.name || null,
        space_id: t.lists?.spaces?.id || null,
        space_name: t.lists?.spaces?.name || null,
        space_color: t.lists?.spaces?.color || null,
        created_at: rel.created_at || null,
      };
      if (rel.type === 'waiting_on') {
        waitingOnList.push(shaped);
      } else if (rel.type === 'blocks') {
        blocksList.push(shaped);
      }
    }

    res.json({
      success: true,
      data: {
        waiting_on: waitingOnList,
        blocks: blocksList,
      },
    });
  } catch (err) {
    console.error('Get task relationships error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

async function canLinkTasksInList(userId: string, listId: string): Promise<boolean> {
  const level = await checkResourceAccess(userId, 'list', listId);
  return !!level && meetsAccessLevel(level, 'member');
}

// Check the same list permissions as the relationship write for visible candidates.
router.get('/tasks/:id/relationships/linkable', async (req: Request, res: Response) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const targetIds = z.string().transform((value) => value.split(','))
      .pipe(z.array(z.string().uuid()).min(1).max(30)).parse(req.query.target_ids);
    const userId = req.userId!;
    const listId = await getTaskListId(id);
    if (!listId || !(await canLinkTasksInList(userId, listId))) {
      res.json({ success: true, data: [] });
      return;
    }

    const { data: targets, error } = await supabaseAdmin.from('tasks')
      .select('id, list_id').in('id', targetIds).neq('id', id);
    if (error) throw error;

    const listIds = [...new Set(targets.map((task) => task.list_id))];
    const permissions = await Promise.all(listIds.map(async (targetListId) => [
      targetListId,
      targetListId === listId || await canLinkTasksInList(userId, targetListId),
    ] as const));
    const canLink = new Map(permissions);
    res.json({ success: true, data: targets.filter((task) => canLink.get(task.list_id)).map((task) => task.id) });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: 'Invalid task IDs' });
      return;
    }
    console.error('Check task relationship permissions error:', err);
    res.status(500).json({ success: false, error: 'Could not check which tasks you can link' });
  }
});

// POST /pm/tasks/:id/relationships — connect tasks (waiting_on or blocks)
router.post('/tasks/:id/relationships', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const body = z.object({
      type: z.enum(['waiting_on', 'blocks']),
      target_task_id: z.string().uuid(),
    }).parse(req.body);

    if (id === body.target_task_id) {
      res.status(400).json({ success: false, error: 'A task cannot have a relationship with itself' });
      return;
    }

    const listIdA = await getTaskListId(id);
    const listIdB = await getTaskListId(body.target_task_id);
    if (!listIdA || !listIdB) {
      res.status(404).json({ success: false, error: 'One or both tasks not found' });
      return;
    }

    const [canLinkA, canLinkB] = await Promise.all([
      canLinkTasksInList(req.userId!, listIdA),
      canLinkTasksInList(req.userId!, listIdB),
    ]);
    if (!canLinkA || !canLinkB) {
      res.status(403).json({ success: false, error: 'Member access required on both tasks to connect them' });
      return;
    }

    const [source, target] = await Promise.all([
      supabaseAdmin.from('tasks').select('id, status, metadata').eq('id', id).eq('list_id', listIdA).maybeSingle(),
      supabaseAdmin.from('tasks').select('id, status, metadata').eq('id', body.target_task_id).eq('list_id', listIdB).maybeSingle(),
    ]);
    if (source.error || target.error) throw source.error || target.error;
    const taskA = source.data;
    const taskB = target.data;

    if (!taskA || !taskB) {
      res.status(404).json({ success: false, error: 'One or both tasks not found' });
      return;
    }

    const relsA = (Array.isArray((taskA as any).metadata?.relationships) ? (taskA as any).metadata.relationships : [])
      .filter((r: any) => r.target_task_id !== body.target_task_id);
    const inverseType = body.type === 'waiting_on' ? 'blocks' : 'waiting_on';
    const relsB = (Array.isArray((taskB as any).metadata?.relationships) ? (taskB as any).metadata.relationships : [])
      .filter((r: any) => r.target_task_id !== id);

    const now = new Date().toISOString();
    relsA.push({ type: body.type, target_task_id: body.target_task_id, created_at: now, created_by: req.userId! });
    relsB.push({ type: inverseType, target_task_id: id, created_at: now, created_by: req.userId! });

    const nextMetaA = { ...((taskA as any).metadata || {}), relationships: relsA };
    const nextMetaB = { ...((taskB as any).metadata || {}), relationships: relsB };

    const patchA: Record<string, any> = { metadata: nextMetaA };
    const patchB: Record<string, any> = { metadata: nextMetaB };

    // Move to 'waiting_on_dependency' or 'unblocked' status:
    // If Task A is waiting on Task B:
    //   If Task B is already completed -> Task A moves to 'unblocked'
    //   Otherwise -> Task A moves to 'waiting_on_dependency'
    // If Task A blocks Task B (so Task B is waiting on Task A):
    //   If Task A is already completed -> Task B moves to 'unblocked'
    //   Otherwise -> Task B moves to 'waiting_on_dependency'
    // Park the waiting task, remembering its real stage. A task already in a
    // placeholder (e.g. ON HOLD) keeps the stage it was parked from.
    const park = async (task: any, listIdT: string, meta: any, blockerDone: boolean) => {
      const info = await getListStageInfo(listIdT);
      const parked = { ...meta };
      if (task.status && !info.placeholders.has(task.status)) parked.original_status = task.status;
      delete parked.auto_unblocked_stage;
      delete parked.subtask_unblocked_at;
      if (!blockerDone) {
        delete parked.dependency_unblocked_at;
        return { status: 'waiting_on_dependency', metadata: parked };
      }
      return unblockedPatch({ status: task.status, list_id: listIdT, metadata: parked });
    };
    if (body.type === 'waiting_on') {
      const isDoneB = await isTaskStatusDone(listIdB, (taskB as any).status);
      const next = await park(taskA, listIdA, nextMetaA, isDoneB);
      patchA.status = next.status;
      patchA.metadata = next.metadata;
    } else if (body.type === 'blocks') {
      const isDoneA = await isTaskStatusDone(listIdA, (taskA as any).status);
      const next = await park(taskB, listIdB, nextMetaB, isDoneA);
      patchB.status = next.status;
      patchB.metadata = next.metadata;
    }

    const { error: saveError } = await supabaseAdmin.rpc('pm_save_task_relationship', {
      p_tasks: [
        { ...taskA, list_id: listIdA, patch: patchA },
        { ...taskB, list_id: listIdB, patch: patchB },
      ],
    });
    if (saveError?.code === '40001') {
      res.status(409).json({ success: false, error: 'A task changed while linking. Try connecting again.' });
      return;
    }
    if (saveError) throw saveError;

    // Log activities
    const eventsA: any[] = [{ event_type: 'field_change', field: 'relationships', old_value: null, new_value: { type: body.type, target_task_id: body.target_task_id } }];
    if (patchA.status && patchA.status !== (taskA as any).status) {
      eventsA.push({ event_type: 'field_change', field: 'status', old_value: (taskA as any).status, new_value: patchA.status });
    }
    await logTaskActivity(id, req.userId!, eventsA);

    const eventsB: any[] = [{ event_type: 'field_change', field: 'relationships', old_value: null, new_value: { type: inverseType, target_task_id: id } }];
    if (patchB.status && patchB.status !== (taskB as any).status) {
      eventsB.push({ event_type: 'field_change', field: 'status', old_value: (taskB as any).status, new_value: patchB.status });
    }
    await logTaskActivity(body.target_task_id, req.userId!, eventsB);

    res.json({
      success: true,
      data: {
        task_id: id,
        target_task_id: body.target_task_id,
        type: body.type,
        status_updated: body.type === 'waiting_on' ? id : body.target_task_id,
      },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0]?.message || 'Validation error' });
      return;
    }
    console.error('Create task relationship error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/tasks/:id/relationships/:targetTaskId — remove relationship between two tasks
router.delete('/tasks/:id/relationships/:targetTaskId', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const targetId = req.params.targetTaskId as string;

    const listIdA = await getTaskListId(id);
    const listIdB = await getTaskListId(targetId);
    if (!listIdA || !listIdB) {
      res.status(404).json({ success: false, error: 'One or both tasks not found' });
      return;
    }

    const [levelA, levelB] = await Promise.all([
      checkResourceAccess(req.userId!, 'list', listIdA),
      checkResourceAccess(req.userId!, 'list', listIdB),
    ]);
    if (!levelA || !meetsAccessLevel(levelA, 'member') || !levelB || !meetsAccessLevel(levelB, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to remove relationship' });
      return;
    }

    const [{ data: taskA }, { data: taskB }] = await Promise.all([
      supabaseAdmin.from('tasks').select('id, status, metadata').eq('id', id).single(),
      supabaseAdmin.from('tasks').select('id, status, metadata').eq('id', targetId).single(),
    ]);

    if (taskA) {
      const relsA = (Array.isArray((taskA as any).metadata?.relationships) ? (taskA as any).metadata.relationships : [])
        .filter((r: any) => r.target_task_id !== targetId);
      const nextMetaA = { ...((taskA as any).metadata || {}), relationships: relsA };
      const patchA: Record<string, any> = { metadata: nextMetaA };
      const hasOtherWaitingOn = relsA.some((r: any) => r.type === 'waiting_on');
      const shouldUnblockA = (taskA as any).status === 'waiting_on_dependency' && !hasOtherWaitingOn;
      if (shouldUnblockA) {
        const next = await unblockedPatch({ status: (taskA as any).status, list_id: listIdA, metadata: nextMetaA });
        patchA.status = next.status;
        patchA.metadata = next.metadata;
      }
      await supabaseAdmin.from('tasks').update(patchA).eq('id', id);
      const eventsA: any[] = [{ event_type: 'field_change', field: 'relationships', old_value: { target_task_id: targetId }, new_value: null }];
      if (shouldUnblockA) {
        eventsA.push({ event_type: 'field_change', field: 'status', old_value: 'waiting_on_dependency', new_value: patchA.status });
      }
      await logTaskActivity(id, req.userId!, eventsA);
    }

    if (taskB) {
      const relsB = (Array.isArray((taskB as any).metadata?.relationships) ? (taskB as any).metadata.relationships : [])
        .filter((r: any) => r.target_task_id !== id);
      const nextMetaB = { ...((taskB as any).metadata || {}), relationships: relsB };
      const patchB: Record<string, any> = { metadata: nextMetaB };
      const hasOtherWaitingOn = relsB.some((r: any) => r.type === 'waiting_on');
      const shouldUnblockB = (taskB as any).status === 'waiting_on_dependency' && !hasOtherWaitingOn;
      if (shouldUnblockB) {
        const next = await unblockedPatch({ status: (taskB as any).status, list_id: listIdB, metadata: nextMetaB });
        patchB.status = next.status;
        patchB.metadata = next.metadata;
      }
      await supabaseAdmin.from('tasks').update(patchB).eq('id', targetId);
      const eventsB: any[] = [{ event_type: 'field_change', field: 'relationships', old_value: { target_task_id: id }, new_value: null }];
      if (shouldUnblockB) {
        eventsB.push({ event_type: 'field_change', field: 'status', old_value: 'waiting_on_dependency', new_value: patchB.status });
      }
      await logTaskActivity(targetId, req.userId!, eventsB);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Delete task relationship error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// In-flight task creations keyed by `${userId}:${listId}:${normalizedTitle}` to deduplicate
// concurrent requests (e.g. rapid keypresses, double-clicks, or event bubbling).
const inFlightTaskCreations = new Map<string, Promise<any>>();

// Native clients share the same natural-language parser as web and companion.
router.post('/reminders/preview', async (req: Request, res: Response) => {
  const input = z.object({ title: z.string().max(500), force: z.boolean().optional(), timezone_offset: z.number().min(-840).max(840).optional() }).safeParse(req.body);
  if (!input.success) { res.status(400).json({ success: false, error: 'Invalid reminder title' }); return; }
  try {
    const parsed = parseReminderTitle(input.data.title, new Date(), input.data.timezone_offset ?? 330, input.data.force);
    const { data, error } = await supabaseAdmin.from('task_types').select('id').eq('key', 'reminders').maybeSingle();
    if (error) throw error;
    res.json({ success: true, data: { intent: parsed.intent, title: parsed.title, due_date: parsed.dueDate, task_type_id: data?.id || null } });
  } catch (err) { res.status(500).json({ success: false, error: 'Could not parse reminder' }); }
});

// Reminder actions require both a notification addressed to this user and current task access.
router.post('/tasks/:id/reminder-action', async (req: Request, res: Response) => {
  try {
    const { notification_id, action, minutes } = z.object({
      notification_id: z.string().uuid(), action: z.enum(['snooze', 'complete']),
      minutes: z.number().int().refine(n => [5, 10, 15, 30, 60, 1440].includes(n)).optional(),
    }).parse(req.body);
    const { data: notification, error: notificationError } = await supabaseAdmin.from('notifications').select('*')
      .eq('id', notification_id).eq('user_id', req.userId!).eq('type', 'task_reminder').eq('reference_id', req.params.id).maybeSingle();
    if (notificationError) throw notificationError;
    if (!notification) { res.status(404).json({ success: false, error: 'Reminder not found' }); return; }
    const { data: task, error: taskError } = await supabaseAdmin.from('tasks').select('*, task_types(key)').eq('id', req.params.id).maybeSingle();
    if (taskError) throw taskError;
    if (!task) { res.status(404).json({ success: false, error: 'Task not found' }); return; }
    const level = await checkResourceAccess(req.userId!, 'list', task.list_id);
    if (!level || !meetsAccessLevel(level, 'member') || (!await isWorkspaceAdmin(req.userId!) && await isResourceLocked('list', task.list_id))) {
      res.status(403).json({ success: false, error: 'Member access to an unlocked list required' }); return;
    }
    if (task.task_types?.key !== 'reminders' || await isTaskStatusDone(task.list_id, task.status)
      || Date.parse(task.due_date) !== Date.parse(notification.metadata?.due_at)) {
      res.status(409).json({ success: false, error: 'This reminder has already changed. Open the task to see its current state.' }); return;
    }
    const changes: Record<string, unknown> = { last_modified_by: req.userId! };
    if (action === 'complete') {
      const doneNames = await getSpaceDoneStatusNames(task.list_id);
      const counts = await countOpenCompletionItems(task.id, st => !!st && (doneNames.has(st) || ['done','closed'].includes(getTaskStatusCategory(st) || '')));
      if (counts.open_subtasks || counts.open_checklist_items) {
        res.status(409).json({ success: false, error: 'Finish this task’s subtasks and checklist items first.', ...counts }); return;
      }
      changes.status = await normalizeTaskStatusForList(task.list_id, 'done');
      if (!changes.status) throw new Error('No completion status for this list');
    } else {
      changes.due_date = new Date(Date.now() + (minutes || 10) * 60_000).toISOString();
    }
    const { data, error } = await supabaseAdmin.from('tasks').update(changes).eq('id', task.id).eq('due_date', task.due_date).eq('status', task.status).select().maybeSingle();
    if (error) throw error;
    if (!data) { res.status(409).json({ success: false, error: 'Reminder changed on another device. Open the task to continue.' }); return; }
    if (action === 'complete') {
      await publishHomeTaskCompletion(req, task.id, true, [task.created_by, ...(task.assignee_ids ?? [])]);
    }
    const { data: read, error: readError } = await supabaseAdmin.from('notifications').update({ is_read: true }).eq('type', 'task_reminder')
      .eq('reference_id', task.id).eq('metadata->>due_at', notification.metadata.due_at).select('id, user_id');
    if (readError) throw readError;
    for (const row of read || []) req.app.get('io')?.to(`chat_user:${row.user_id}`).emit('notifications_read', { kind: 'ids', ids: [row.id] });
    await logTaskActivity(task.id, req.userId!, [{ event_type: 'field_change', field: action === 'complete' ? 'status' : 'due_date', old_value: action === 'complete' ? task.status : task.due_date, new_value: action === 'complete' ? data.status : data.due_date }]);
    if (action === 'complete') await Promise.allSettled([
      recordWorkBlockCompletionIfActive(req.userId!, task.id), recordGroupRunCompletionIfActive(req.userId!, task.id),
      handleSubtaskCompletionUnblock(task.id, req.userId!, true),
    ]);
    res.json({ success: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) { res.status(400).json({ success: false, error: err.errors[0].message }); return; }
    console.error('Reminder action failed:', err);
    res.status(500).json({ success: false, error: 'Could not update reminder' });
  }
});

// POST /pm/tasks — requires member access on the list
router.post('/tasks', async (req: Request, res: Response) => {
  let inflightKey: string | null = null;
  let resolveInflight: any = null;
  let rejectInflight: any = null;
  try {
    const body = createSchema.parse(req.body);
    validateWorkRange(body.work_date, body.metadata?.work_end_date);

    const userLevel = await checkResourceAccess(req.userId!, 'list', body.list_id);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to create tasks' });
      return;
    }

    const adminUser = await isWorkspaceAdmin(req.userId!);
    if (!adminUser && await isResourceLocked('list', body.list_id)) {
      res.status(403).json({ success: false, error: 'This list is locked' });
      return;
    }

    await prepareTaskReminder(body, undefined, (Number.isFinite(Number(req.headers['x-timezone-offset'])) ? Number(req.headers['x-timezone-offset']) : 330));

    // Concurrent deduplication: if an identical create request is already in-flight, await it
    inflightKey = `${req.userId!}:${body.list_id}:${body.title.trim().toLowerCase()}:${body.due_date || ''}:${body.task_type_id || ''}`;
    const existingInflight = inFlightTaskCreations.get(inflightKey);
    if (existingInflight) {
      try {
        const existingResult = await existingInflight;
        res.status(200).json({ success: true, data: existingResult, deduplicated: true });
        return;
      } catch {
        // Fall through to normal creation if the in-flight one failed
      }
    }

    // Recent duplicate check: if the exact same task was just created within 5 seconds, return it
    const fiveSecondsAgo = new Date(Date.now() - 5000).toISOString();
    let duplicateQuery = supabaseAdmin
      .from('tasks')
      .select('*')
      .eq('created_by', req.userId!)
      .eq('list_id', body.list_id)
      .eq('title', body.title.trim())
      .gte('created_at', fiveSecondsAgo)
      .order('created_at', { ascending: false })
      .limit(1);
    duplicateQuery = body.due_date ? duplicateQuery.eq('due_date', body.due_date) : duplicateQuery.is('due_date', null);
    const { data: recentDuplicate } = await duplicateQuery.maybeSingle();

    if (recentDuplicate) {
      const [hydratedTask] = await hydrateAssignees([recentDuplicate]);
      res.status(200).json({ success: true, data: hydratedTask, deduplicated: true });
      return;
    }

    const taskPromise = new Promise((resolve, reject) => {
      resolveInflight = resolve;
      rejectInflight = reject;
    });
    void taskPromise.catch(() => {}); // The owner returns errors over HTTP even when no duplicate request is waiting.
    inFlightTaskCreations.set(inflightKey, taskPromise);

    // If the list is under a client-tagged folder, assign a per-client
    // sequential display_number. Non-client tasks get null.
    let displayNumber: number | null = null;
    // Auto-assign: gather each container level's configured members so we can
    // pick the nearest non-empty going up the tree (list -> folder -> space).
    let listAutoIds: string[] = [];
    let folderAutoIds: string[] = [];
    let spaceAutoIds: string[] = [];
    let listDefaultTypeId: string | null = null;
    let folderDefaultTypeId: string | null = null;
    let spaceDefaultTypeId: string | null = null;

    const { data: parentList } = await supabaseAdmin
      .from('lists')
      .select('folder_id, space_id, auto_assignee_ids, default_task_type_id')
      .eq('id', body.list_id)
      .single();
    listAutoIds = (parentList?.auto_assignee_ids as string[] | null) || [];
    listDefaultTypeId = (parentList as any)?.default_task_type_id || null;

    if (parentList?.folder_id) {
      const { data: parentFolder } = await supabaseAdmin
        .from('folders')
        .select('client_id, auto_assignee_ids, default_task_type_id')
        .eq('id', parentList.folder_id)
        .single();
      folderAutoIds = (parentFolder?.auto_assignee_ids as string[] | null) || [];
      folderDefaultTypeId = (parentFolder as any)?.default_task_type_id || null;
      if (parentFolder?.client_id) {
        const { data: n, error: nErr } = await supabaseAdmin.rpc(
          'increment_client_task_counter',
          { p_client_id: parentFolder.client_id },
        );
        if (nErr) {
          console.warn('[pm/tasks] increment_client_task_counter failed:', nErr);
        } else if (typeof n === 'number') {
          displayNumber = n;
        }
      }
    }
    if (parentList?.space_id) {
      const { data: parentSpace } = await supabaseAdmin
        .from('spaces')
        .select('auto_assignee_ids, default_task_type_id')
        .eq('id', parentList.space_id)
        .single();
      spaceAutoIds = (parentSpace?.auto_assignee_ids as string[] | null) || [];
      spaceDefaultTypeId = (parentSpace as any)?.default_task_type_id || null;
    }
    // Nearest-wins down the tree, then merge with the creator's manual picks.
    const inheritedAutoIds = listAutoIds.length ? listAutoIds
      : folderAutoIds.length ? folderAutoIds
      : spaceAutoIds;
    const mergedAssigneeIds = Array.from(
      new Set([...(body.assignee_ids || []), ...inheritedAutoIds]),
    );

    const containerDefaultTypeId = listDefaultTypeId || folderDefaultTypeId || spaceDefaultTypeId || null;

    // Resolve task_type_id + key: use supplied value, container default (list -> folder -> space), or fall back to global default type
    let resolvedTypeId: string | null = body.task_type_id ?? containerDefaultTypeId ?? null;
    let resolvedTypeKey: string | null = null;
    if (resolvedTypeId) {
      const { data: t } = await supabaseAdmin
        .from('task_types')
        .select('id, key')
        .eq('id', resolvedTypeId)
        .maybeSingle();
      if (t) {
        resolvedTypeKey = (t as any)?.key ?? null;
      } else {
        resolvedTypeId = null;
      }
    }
    if (!resolvedTypeId) {
      const { data: defaultType } = await supabaseAdmin
        .from('task_types')
        .select('id, key')
        .eq('is_default', true)
        .maybeSingle();
      resolvedTypeId = (defaultType as any)?.id ?? null;
      resolvedTypeKey = (defaultType as any)?.key ?? null;
    }

    if (resolvedTypeKey === 'reminders') {
      body.task_type_id = resolvedTypeId;
      await prepareTaskReminder(body, undefined, (Number.isFinite(Number(req.headers['x-timezone-offset'])) ? Number(req.headers['x-timezone-offset']) : 330));
    }

    // Status must come from the list's effective group (list > folder >
    // space > template > default). Normalize casing variants ('OPEN' -> 'open')
    // so a second bucket can never be created again.
    let resolvedStatus: string;
    if (body.status) {
      const normalized = await normalizeTaskStatusForList(body.list_id, body.status);
      if (!normalized) {
        res.status(400).json({ success: false, error: `Invalid status '${body.status}' for this list's status group` });
        return;
      }
      resolvedStatus = normalized;
    } else {
      // Catalog-driven task type uses the group's default; legacy types still use 'todo'.
      resolvedStatus = resolvedTypeKey === 'task' || resolvedTypeKey === 'reminders' || (await getListStageInfo(body.list_id)).stage
        ? await defaultTaskStatusForList(body.list_id)
        : 'todo';
    }

    const insertData: Record<string, any> = {
      list_id: body.list_id,
      title: body.title,
      description: body.description || null,
      status: resolvedStatus,
      priority: body.priority || 'none',
      time_estimate: body.time_estimate ?? null,
      due_date: body.due_date || null,
      work_date: body.work_date || null,
      start_date: body.start_date || null,
      task_type_id: resolvedTypeId,
      parent_task_id: body.parent_task_id || null,
      assignee_ids: mergedAssigneeIds,
      metadata: body.start_timer
        ? { ...(body.metadata || {}), companion_timer_pending: true, companion_timer_started_at: new Date().toISOString() }
        : body.metadata || {},
      created_by: req.userId!,
      created_via: resolveClientSource(req, { explicit: (body as any).client_source }),
    };
    if (displayNumber != null) {
      insertData.display_number = displayNumber;
    }
    // A recurrence rule makes this task a routine template (hidden from
    // list views; the spawner materialises dated copies).
    if (body.recurrence) {
      insertData.recurrence = body.recurrence;
    }

    const { data: task, error } = await supabaseAdmin
      .from('tasks')
      .insert(insertData)
      .select()
      .single();

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    // Log creation-time work through the same history/reporting path as task timers.
    if (body.initial_logged_seconds) {
      const initialSource = body.initial_time_source || 'manual';
      const initialSeconds = capTimerSeconds(body.initial_logged_seconds, initialSource);
      const startedAt = new Date(Date.now() - initialSeconds * 1000).toISOString();
      const withinBlock = await overlapsWorkBlockRun(req.userId!, startedAt, new Date().toISOString());
      const logged = await logTaskTimeEntry({
        taskId: task.id, userId: req.userId!, startedAt,
        durationSeconds: initialSeconds,
        source: initialSource, skipDailySummary: withinBlock,
      });
      if (!logged.ok) {
        // No time entry was written: remove the new task so retry cannot duplicate it.
        await supabaseAdmin.from('tasks').delete().eq('id', task.id);
        res.status(500).json({ success: false, error: `Could not save logged time: ${logged.error}` });
        return;
      }
      task.time_tracked = initialSeconds;
      if (!task.assignee_ids?.length) task.assignee_ids = [req.userId!];
    }

    // If the brand-new routine already fires today, materialise today's copy
    // immediately so the user sees it without waiting for the midnight cron.
    if (body.recurrence && taskRecurrenceOccursOn(body.recurrence as TaskRecurrence, todayIST())) {
      await spawnRoutineInstance(task, todayIST());
    }
    if (body.recurrence) await syncTomorrowCopy(task);

    // Attach initial label/tags if requested on creation
    if (body.tag_id) {
      await supabaseAdmin.from('task_tag_assignments').insert({ task_id: (task as any).id, tag_id: body.tag_id });
    }
    if (Array.isArray(body.tag_ids)) {
      for (const tid of body.tag_ids) {
        await supabaseAdmin.from('task_tag_assignments').insert({ task_id: (task as any).id, tag_id: tid });
      }
    }

    // Activity: the task's own "created" event, plus a "subtask_added" event on
    // the parent when this is a subtask (so the parent's feed shows it too).
    await logTaskActivity((task as any).id, req.userId!, [{ event_type: 'created' }]);
    if ((task as any).parent_task_id) {
      await logTaskActivity((task as any).parent_task_id, req.userId!, [{
        event_type: 'subtask_added',
        new_value: { id: (task as any).id, title: (task as any).title },
      }]);
    }

    // Auto-record completion if task was created in a done/closed state
    // while the user has an active work block or group run.
    if (task && (task as any).status) {
      const isDone = await isTaskStatusDone(body.list_id, (task as any).status);
      if (isDone) {
        await Promise.allSettled([
          recordWorkBlockCompletionIfActive(req.userId!, (task as any).id),
          recordGroupRunCompletionIfActive(req.userId!, (task as any).id),
        ]);
      }
    }

    const [hydratedTask] = await hydrateAssignees([task]);
    if (resolveInflight) resolveInflight(hydratedTask);
    res.status(201).json({ success: true, data: hydratedTask });
  } catch (err) {
    if (rejectInflight) rejectInflight(err);
    if (err instanceof ReminderValidationError) {
      res.status(422).json({ success: false, code: err.code, error: err.message, suggested_date: err.suggestedDate });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    logApiError(req, err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  } finally {
    if (inflightKey) {
      inFlightTaskCreations.delete(inflightKey);
    }
  }
});

// PUT /pm/tasks/:id — requires member access on parent list
router.put('/tasks/:id', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const body = updateSchema.parse(req.body);

    const listId = await getTaskListId(id);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to update tasks' });
      return;
    }

    const adminUser = await isWorkspaceAdmin(req.userId!);
    if (!adminUser && await isResourceLocked('list', listId)) {
      res.status(403).json({ success: false, error: 'This list is locked' });
      return;
    }

    if (body.list_id && body.list_id !== listId) {
      const { data: destList } = await supabaseAdmin
        .from('lists')
        .select('id, deleted_at')
        .eq('id', body.list_id)
        .single();
      if (!destList || destList.deleted_at) {
        res.status(400).json({ success: false, error: 'Destination list does not exist' });
        return;
      }
      const destLevel = await checkResourceAccess(req.userId!, 'list', body.list_id);
      if (!destLevel || !meetsAccessLevel(destLevel, 'member')) {
        res.status(403).json({ success: false, error: 'Member access required on destination list' });
        return;
      }
      if (!adminUser && await isResourceLocked('list', body.list_id)) {
        res.status(403).json({ success: false, error: 'Destination list is locked' });
        return;
      }
    }

    // Snapshot the prior row before updating so we can diff what actually moved
    // for both the estimate audit (task_estimate_changes, migration 134) and the
    // activity feed (task_activity, migration 147). One lightweight read.
    const { data: prior } = await supabaseAdmin
      .from('tasks')
      .select('time_estimate, list_id, title, description, status, priority, due_date, work_date, start_date, task_type_id, assignee_ids, recurrence, recurring_parent_id, recurrence_instance_date, metadata, parent_task_id')
      .eq('id', id)
      .single();
    validateWorkRange(
      body.work_date !== undefined ? body.work_date : prior?.work_date,
      body.metadata !== undefined ? body.metadata.work_end_date : prior?.metadata?.work_end_date,
    );

    await prepareTaskReminder(body, prior || undefined, (Number.isFinite(Number(req.headers['x-timezone-offset'])) ? Number(req.headers['x-timezone-offset']) : 330));

    const priorEstimate: number | null = (prior as any)?.time_estimate ?? null;
    const estimateListId: string | null = (prior as any)?.list_id ?? null;

    // Status must belong to the (destination) list's effective group.
    // Normalize casing variants so 'OPEN' saves as 'open' instead of forking
    // a second board column.
    if (body.status !== undefined) {
      const targetListId = body.list_id || listId;
      const normalized = await normalizeTaskStatusForList(targetListId, body.status);
      if (!normalized) {
        res.status(400).json({ success: false, error: `Invalid status '${body.status}' for this list's status group` });
        return;
      }
      (body as any).status = normalized;
    }

    // Completion gate: only fires on the transition INTO a done/closed status —
    // tasks already complete can be re-saved (or moved between done states)
    // freely. Rejects with structured counts so clients can explain the bounce.
    // 'cancelled' bypasses the gate: cancelling is precisely how you abandon a
    // task with work left undone.
    if (body.status !== undefined && body.status !== 'cancelled') {
      const doneNames = await getSpaceDoneStatusNames(listId);
      const isDoneStatus = (st: string | null | undefined): boolean => {
        if (!st) return false;
        if (st === 'done' || st === 'closed') return true;
        const cat = getTaskStatusCategory(st);
        if (cat === 'done' || cat === 'closed') return true;
        return doneNames.has(st);
      };
      if (isDoneStatus(body.status) && !isDoneStatus((prior as any)?.status)) {
        const { open_subtasks, open_checklist_items } = await countOpenCompletionItems(id, isDoneStatus);
        if (open_subtasks > 0 || open_checklist_items > 0) {
          const parts: string[] = [];
          if (open_subtasks > 0) parts.push(`${open_subtasks} subtask${open_subtasks === 1 ? '' : 's'}`);
          if (open_checklist_items > 0) parts.push(`${open_checklist_items} checklist item${open_checklist_items === 1 ? '' : 's'}`);
          res.status(409).json({
            success: false,
            code: 'INCOMPLETE_ITEMS',
            error: `Complete ${parts.join(' and ')} before closing this task`,
            details: { open_subtasks, open_checklist_items },
          });
          return;
        }
      }
    }

    const updatePayload: Record<string, any> = { ...body, last_modified_by: req.userId! };
    // Internal-only flag — never a tasks column.
    delete updatePayload.propagate_estimate_to_future;

    const priorMeta = (prior as any)?.metadata || {};
    const nextMeta = body.metadata !== undefined ? { ...priorMeta, ...body.metadata } : { ...priorMeta };
    const movedStamp = workDateMovedStamp((prior as any)?.work_date, body.work_date);
    if (movedStamp) Object.assign(nextMeta, movedStamp);

    if (body.status !== undefined) {
      const priorStatus = (prior as any)?.status;
      // Placeholder ("current status") stages park a task: remember the real
      // stage it came from; any move to a real stage clears it.
      const { placeholders } = await getListStageInfo(body.list_id || listId);
      const isPlaceholder = (k: string | null | undefined) => !!k && (placeholders.has(k) || isWaitingOrUnblockedStatus(k));
      const isNextPlaceholder = isPlaceholder(body.status);
      const isPriorPlaceholder = isPlaceholder(priorStatus);

      if (isNextPlaceholder) {
        if (!isPriorPlaceholder && priorStatus) {
          nextMeta.original_status = priorStatus;
        } else if (isPriorPlaceholder) {
          nextMeta.original_status = priorMeta.original_status || priorStatus;
        }
      } else {
        delete nextMeta.original_status;
      }
      // A manual status change ends the "auto-returned from WAITING" link and
      // clears any auto-unblock marker (so it leaves the Home Unblocked card).
      if (body.status !== priorStatus) {
        delete nextMeta.auto_unblocked_stage;
        delete nextMeta.dependency_unblocked_at;
        delete nextMeta.subtask_unblocked_at;
      }
      updatePayload.metadata = nextMeta;
    } else if (body.metadata !== undefined || movedStamp) {
      updatePayload.metadata = nextMeta;
    }
    if (body.recurrence !== undefined) {
      if (body.recurrence) {
        // Task becomes (or updates) a routine template. If it was itself a
        // spawned copy, detach it from its old routine first — a task is
        // either a template or an instance, never both.
        updatePayload.recurring_parent_id = null;
        updatePayload.recurrence_instance_date = null;
      } else {
        // Rule removed: back to a normal task; clear pause so a future
        // re-enable starts fresh.
        updatePayload.recurrence_paused = false;
      }
    }

    const { data, error } = await supabaseAdmin
      .from('tasks')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    if (body.due_date !== undefined || body.task_type_id !== undefined || body.status !== undefined) {
      const { data: retired } = await supabaseAdmin.from('notifications').select('id, user_id')
        .eq('type', 'task_reminder').eq('reference_id', id).eq('is_read', true);
      for (const row of retired || []) req.app.get('io')?.to(`chat_user:${row.user_id}`).emit('notifications_read', { kind: 'ids', ids: [row.id] });
    }

    // Auto-record completion if task moved into a done/closed state
    // while the user has an active work block or group run.
    if (body.status !== undefined) {
      const priorStatus = (prior as any)?.status;
      const nextStatus = (data as any)?.status ?? body.status;
      const targetListId = body.list_id || listId;
      const [wasDone, isNowDone] = await Promise.all([
        isTaskStatusDone(listId, priorStatus),
        isTaskStatusDone(targetListId, nextStatus),
      ]);
      // Home also hides cancelled tasks.
      const wasHidden = wasDone || priorStatus?.trim().toLowerCase() === 'cancelled';
      const isHidden = isNowDone || nextStatus?.trim().toLowerCase() === 'cancelled';
      if (wasHidden !== isHidden) {
        await publishHomeTaskCompletion(req, id, isHidden, [
          (data as any)?.created_by,
          ...((prior as any)?.assignee_ids ?? []),
          ...((data as any)?.assignee_ids ?? []),
        ]);
      }
      if (isNowDone && !wasDone) {
        await Promise.allSettled([
          recordWorkBlockCompletionIfActive(req.userId!, id),
          recordGroupRunCompletionIfActive(req.userId!, id),
          handleTaskCompletionDependencies(id, req.userId!, true),
          handleSubtaskCompletionUnblock(id, req.userId!, true),
        ]);
      } else if (!isNowDone && wasDone) {
        await Promise.allSettled([
          handleTaskCompletionDependencies(id, req.userId!, false),
          handleSubtaskCompletionUnblock(id, req.userId!, false),
        ]);
      }
    }

    // If the task was MOVED into a list it was also LINKED into, drop the now
    // redundant link so it isn't double-counted (primary + link) in that list.
    if (body.list_id && body.list_id !== listId) {
      await supabaseAdmin
        .from('task_list_links')
        .delete()
        .eq('task_id', id)
        .eq('list_id', body.list_id);
    }

    // Work date moved → drop the caller's stale calendar blocks. A real
    // task_day_plans row outranks the date-derived virtual occurrence, so
    // without this a task rescheduled to tomorrow via its Work date keeps its
    // old timed block on today even though the virtual now fires tomorrow.
    // Deleting the caller's rows lets tomorrow render via the virtual (timed
    // if the new work_date carries a time, all-day if date-only). Best-effort:
    // never fail the task update.
    if (body.work_date !== undefined
      && body.work_date !== null
      && (prior as any)?.work_date !== body.work_date) {
      try {
        await supabaseAdmin
          .from('task_day_plans')
          .delete()
          .eq('task_id', id)
          .eq('user_id', req.userId!);
      } catch (planErr) {
        console.error('Stale day-plan cleanup failed:', planErr);
      }
    }

    // Rule just set/changed and fires today → materialise today's copy now
    // (idempotent: skipped if today's instance already exists).
    if (body.recurrence && !(data as any).recurrence_paused
      && taskRecurrenceOccursOn(body.recurrence as TaskRecurrence, todayIST())) {
      await spawnRoutineInstance(data, todayIST());
    }
    if (((prior as any)?.recurrence || (data as any).recurrence) && copiedFieldsChanged(prior, data)) {
      await syncTomorrowCopy(data);
    }

    // Record who changed the time estimate (only when the value actually moved).
    // Best-effort and isolated: an audit failure must never fail the task update.
    if (body.time_estimate !== undefined && (body.time_estimate ?? null) !== (priorEstimate ?? null)) {
      try {
        let workspaceId: string | null = null;
        if (estimateListId) {
          const { data: list } = await supabaseAdmin
            .from('lists').select('space_id').eq('id', estimateListId).single();
          const { data: space } = (list as any)?.space_id
            ? await supabaseAdmin.from('spaces').select('workspace_id').eq('id', (list as any).space_id).single()
            : { data: null as any };
          workspaceId = (space as any)?.workspace_id ?? null;
        }
        await supabaseAdmin.from('task_estimate_changes').insert({
          task_id: id,
          user_id: req.userId!,
          workspace_id: workspaceId,
          old_estimate: priorEstimate ?? null,
          new_estimate: body.time_estimate ?? null,
        });
      } catch (auditErr) {
        console.error('Estimate-change audit insert failed:', auditErr);
      }
    }

    // Duration propagation for repetitive tasks: when the caller confirms
    // "update future recurrences", the new estimate is written to the routine
    // template + every instance on/after the edited occurrence. Without the
    // flag only the edited row changes. Best-effort — never fails the update.
    if (body.time_estimate !== undefined
      && (body as any).propagate_estimate_to_future === true
      && (body.time_estimate ?? null) !== (priorEstimate ?? null)) {
      try {
        const edited: any = data;
        const templateId: string | null = edited?.recurrence
          ? edited.id
          : (edited?.recurring_parent_id ?? (prior as any)?.recurring_parent_id ?? null);
        if (templateId) {
          const anchorDate: string = edited?.recurrence_instance_date
            ?? (prior as any)?.recurrence_instance_date
            ?? todayIST();
          const newEstimate: number | null = body.time_estimate ?? null;
          if (templateId !== edited.id) {
            await supabaseAdmin.from('tasks').update({ time_estimate: newEstimate }).eq('id', templateId);
          }
          await supabaseAdmin
            .from('tasks')
            .update({ time_estimate: newEstimate })
            .eq('recurring_parent_id', templateId)
            .gte('recurrence_instance_date', anchorDate)
            .neq('id', edited.id);
        }
      } catch (propErr) {
        console.error('Estimate future-propagation failed:', propErr);
      }
    }

    // Activity feed: append one event per tracked field that actually changed.
    // Best-effort — name lookups and the insert must never fail the update.
    try {
      const events: TaskActivityEvent[] = [];
      const p: any = prior || {};

      // Scalar fields. time_estimate is audited separately (folded in at read
      // time); time_tracked is timer noise — both intentionally excluded.
      const SCALAR_FIELDS = ['title', 'description', 'status', 'priority', 'due_date', 'work_date', 'start_date'] as const;
      for (const f of SCALAR_FIELDS) {
        if ((body as any)[f] === undefined) continue;
        const oldV = p[f] ?? null;
        const newV = (body as any)[f] ?? null;
        if (oldV === newV) continue;
        events.push({ event_type: 'field_change', field: f, old_value: oldV, new_value: newV });
      }

      // Task type change → snapshot {id, name} both sides.
      if (body.task_type_id !== undefined && (body.task_type_id ?? null) !== (p.task_type_id ?? null)) {
        const ids = [p.task_type_id, body.task_type_id].filter(Boolean) as string[];
        const nameById = new Map<string, string>();
        if (ids.length) {
          const { data: types } = await supabaseAdmin.from('task_types').select('id, name').in('id', ids);
          for (const t of (types || []) as any[]) nameById.set(t.id, t.name);
        }
        events.push({
          event_type: 'field_change', field: 'task_type_id',
          old_value: p.task_type_id ? { id: p.task_type_id, name: nameById.get(p.task_type_id) ?? null } : null,
          new_value: body.task_type_id ? { id: body.task_type_id, name: nameById.get(body.task_type_id) ?? null } : null,
        });
      }

      // Moved to another list → snapshot {id, name} both sides.
      if (body.list_id && body.list_id !== estimateListId) {
        const ids = [estimateListId, body.list_id].filter(Boolean) as string[];
        const nameById = new Map<string, string>();
        if (ids.length) {
          const { data: lists } = await supabaseAdmin.from('lists').select('id, name').in('id', ids);
          for (const l of (lists || []) as any[]) nameById.set(l.id, l.name);
        }
        events.push({
          event_type: 'moved',
          old_value: estimateListId ? { id: estimateListId, name: nameById.get(estimateListId) ?? null } : null,
          new_value: { id: body.list_id, name: nameById.get(body.list_id) ?? null },
        });
      }

      // Assignees → one added/removed event per person.
      if (body.assignee_ids !== undefined) {
        const before = new Set<string>((p.assignee_ids as string[] | null) || []);
        const after = new Set<string>(body.assignee_ids || []);
        const added = [...after].filter((x) => !before.has(x));
        const removed = [...before].filter((x) => !after.has(x));
        if (added.length || removed.length) {
          const nameById = new Map<string, string>();
          const { data: users } = await supabaseAdmin
            .from('users').select('id, display_name, email').in('id', [...added, ...removed]);
          for (const u of (users || []) as any[]) nameById.set(u.id, u.display_name || u.email);
          for (const uid of added) events.push({ event_type: 'assignee_added', new_value: { id: uid, name: nameById.get(uid) ?? null } });
          for (const uid of removed) events.push({ event_type: 'assignee_removed', old_value: { id: uid, name: nameById.get(uid) ?? null } });
        }
      }

      // Recurrence rule set / changed / removed. The rule object is small, so
      // snapshot both sides; the feed reads "set the task to repeat" vs "removed
      // recurrence" from whether new_value is null.
      if (body.recurrence !== undefined) {
        const oldR = (p.recurrence ?? null) as unknown;
        const newR = (body.recurrence ?? null) as unknown;
        if (JSON.stringify(oldR) !== JSON.stringify(newR)) {
          events.push({ event_type: 'field_change', field: 'recurrence', old_value: oldR, new_value: newR });
        }
      }

      // Metadata bag changed → record that details moved. Values omitted: the bag
      // is free-form and can be large; the feed just says "updated details".
      if (body.metadata !== undefined
        && JSON.stringify(p.metadata ?? null) !== JSON.stringify(body.metadata ?? null)) {
        events.push({ event_type: 'field_change', field: 'metadata', old_value: null, new_value: null });
      }

      await logTaskActivity(id, req.userId!, events);

      // Subtask status transitions also surface on the surviving PARENT's feed
      // (the mirror of subtask_added/subtask_removed): checking off a subtask
      // from the parent's panel would otherwise leave no trace there. Only the
      // done-ness transition is logged — the subtask's own feed keeps the full
      // field-level history.
      if (body.status !== undefined && p.parent_task_id && body.status !== p.status) {
        const doneNames = await getSpaceDoneStatusNames(listId);
        const isDoneStatus = (st: string | null | undefined): boolean => {
          if (!st) return false;
          if (st === 'done' || st === 'closed') return true;
          const cat = getTaskStatusCategory(st);
          if (cat === 'done' || cat === 'closed') return true;
          return doneNames.has(st);
        };
        const doneNow = isDoneStatus(body.status);
        const doneBefore = isDoneStatus(p.status);
        if (doneNow !== doneBefore) {
          await logTaskActivity(p.parent_task_id, req.userId!, [{
            event_type: doneNow ? 'subtask_completed' : 'subtask_reopened',
            new_value: { id, title: (data as any)?.title ?? p.title ?? null },
          }]);
        }
      }
    } catch (activityErr) {
      console.error('Activity diff logging failed:', activityErr);
    }

    const [hydratedTask] = await hydrateAssignees([data]);
    res.json({ success: true, data: hydratedTask });
  } catch (err) {
    if (err instanceof ReminderValidationError) {
      res.status(422).json({ success: false, code: err.code, error: err.message, suggested_date: err.suggestedDate });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Update task error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// Resolve space → folder → list display info for a set of lists. Used to render
// the secondary-list breadcrumbs on the task detail panel.
async function buildListPaths(
  listIds: string[],
): Promise<Map<string, Omit<TaskListPath, 'is_primary'>>> {
  const ids = Array.from(new Set(listIds.filter(Boolean)));
  const out = new Map<string, Omit<TaskListPath, 'is_primary'>>();
  if (!ids.length) return out;
  const { data: lists } = await supabaseAdmin
    .from('lists')
    .select('id, name, space_id, folder_id')
    .in('id', ids);
  const spaceIds = Array.from(new Set((lists || []).map((l: any) => l.space_id).filter(Boolean)));
  const folderIds = Array.from(new Set((lists || []).map((l: any) => l.folder_id).filter(Boolean)));
  const [{ data: spaces }, { data: folders }] = await Promise.all([
    spaceIds.length
      ? supabaseAdmin.from('spaces').select('id, name, color').in('id', spaceIds)
      : Promise.resolve({ data: [] as any[] }),
    folderIds.length
      ? supabaseAdmin.from('folders').select('id, name').in('id', folderIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);
  const spaceById = new Map((spaces || []).map((s: any) => [s.id, s]));
  const folderById = new Map((folders || []).map((f: any) => [f.id, f]));
  for (const l of lists || []) {
    const s = (l as any).space_id ? spaceById.get((l as any).space_id) : null;
    const f = (l as any).folder_id ? folderById.get((l as any).folder_id) : null;
    out.set((l as any).id, {
      list_id: (l as any).id,
      list_name: (l as any).name,
      folder_id: f ? (f as any).id : null,
      folder_name: f ? (f as any).name : null,
      space_id: s ? (s as any).id : null,
      space_name: s ? (s as any).name : null,
      space_color: s ? (s as any).color ?? null : null,
    });
  }
  return out;
}

// GET /pm/tasks/:id/lists — every list this task belongs to, as resolved paths.
// First entry is the primary list (tasks.list_id); the rest are added links.
router.get('/tasks/:id/lists', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const primaryListId = await getTaskListId(id);
    if (!primaryListId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const userLevel = await checkResourceAccess(req.userId!, 'list', primaryListId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this task' });
      return;
    }

    const { data: links } = await supabaseAdmin
      .from('task_list_links')
      .select('list_id, created_at')
      .eq('task_id', id)
      .order('created_at', { ascending: true });
    const linkIds = (links || []).map((l: any) => l.list_id).filter((lid: string) => lid !== primaryListId);

    const paths = await buildListPaths([primaryListId, ...linkIds]);
    const primary = paths.get(primaryListId);
    const result: TaskListPath[] = [];
    if (primary) result.push({ ...primary, is_primary: true });
    for (const lid of linkIds) {
      const p = paths.get(lid);
      if (p) result.push({ ...p, is_primary: false });
    }
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('Get task lists error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// POST /pm/tasks/:id/lists — add the task to one or more additional lists.
// Body: { list_ids: string[] }. Requires member access on the task's primary
// list AND on every target list. Skips the primary list and existing links.
router.post('/tasks/:id/lists', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const parsed = z
      .object({ list_ids: z.array(z.string().uuid()).min(1) })
      .parse(req.body);

    const primaryListId = await getTaskListId(id);
    if (!primaryListId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const userLevel = await checkResourceAccess(req.userId!, 'list', primaryListId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to add this task to lists' });
      return;
    }

    const adminUser = await isWorkspaceAdmin(req.userId!);
    const targets = Array.from(new Set(parsed.list_ids)).filter((lid) => lid !== primaryListId);

    // Drop lists the task is already linked into.
    const { data: existing } = await supabaseAdmin
      .from('task_list_links')
      .select('list_id')
      .eq('task_id', id);
    const existingIds = new Set((existing || []).map((r: any) => r.list_id));
    const toAdd = targets.filter((lid) => !existingIds.has(lid));

    const inserted: string[] = [];
    for (const lid of toAdd) {
      const { data: destList } = await supabaseAdmin
        .from('lists')
        .select('id, deleted_at')
        .eq('id', lid)
        .single();
      if (!destList || (destList as any).deleted_at) {
        res.status(400).json({ success: false, error: 'A destination list does not exist' });
        return;
      }
      const destLevel = await checkResourceAccess(req.userId!, 'list', lid);
      if (!destLevel || !meetsAccessLevel(destLevel, 'member')) {
        res.status(403).json({ success: false, error: 'Member access required on a destination list' });
        return;
      }
      if (!adminUser && await isResourceLocked('list', lid)) {
        res.status(403).json({ success: false, error: 'A destination list is locked' });
        return;
      }
      const { error: insErr } = await supabaseAdmin
        .from('task_list_links')
        .insert({ task_id: id, list_id: lid, created_by: req.userId! });
      // Ignore unique-violation races; surface anything else.
      if (insErr && (insErr as any).code !== '23505') {
        res.status(500).json({ success: false, error: insErr.message });
        return;
      }
      inserted.push(lid);
    }

    // Activity: one "added to list" event per newly-linked list, name snapshotted.
    if (inserted.length) {
      const nameById = new Map<string, string>();
      const { data: lists } = await supabaseAdmin.from('lists').select('id, name').in('id', inserted);
      for (const l of (lists || []) as any[]) nameById.set(l.id, l.name);
      await logTaskActivity(id, req.userId!, inserted.map((lid) => ({
        event_type: 'list_link_added',
        new_value: { id: lid, name: nameById.get(lid) ?? null },
      })));
    }

    res.json({ success: true, data: { added: inserted } });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Add task to lists error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/tasks/:id/lists/:listId — remove one added-list link. The primary
// list cannot be removed this way (use "Move to another list" instead).
router.delete('/tasks/:id/lists/:listId', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const listId = req.params.listId as string;

    const primaryListId = await getTaskListId(id);
    if (!primaryListId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    if (listId === primaryListId) {
      res.status(400).json({ success: false, error: 'Cannot remove the task from its primary list' });
      return;
    }
    const userLevel = await checkResourceAccess(req.userId!, 'list', primaryListId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to change this task' });
      return;
    }

    const { error } = await supabaseAdmin
      .from('task_list_links')
      .delete()
      .eq('task_id', id)
      .eq('list_id', listId);
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const { data: removedList } = await supabaseAdmin
      .from('lists').select('id, name').eq('id', listId).maybeSingle();
    await logTaskActivity(id, req.userId!, [{
      event_type: 'list_link_removed',
      old_value: { id: listId, name: (removedList as any)?.name ?? null },
    }]);

    res.json({ success: true });
  } catch (err) {
    console.error('Remove task from list error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// PATCH /pm/tasks/:id/time-tracked — manual edit of the "Logged" value on a task.
// Requires the edit_logged_time skill ('reduce' may only lower it). This is
// separate from PUT /pm/tasks/:id so that ActiveTimer can keep writing through
// PUT without tripping the role check. Negative adjustments are disabled, so
// lowering the total here is rejected — reduce by editing entries down instead.
const patchTimeTrackedSchema = z.object({
  time_tracked: z.number().int().min(0),
});

router.patch('/tasks/:id/time-tracked', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { time_tracked } = patchTimeTrackedSchema.parse(req.body);

    const listId = await getTaskListId(id);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required' });
      return;
    }

    // Read the old aggregate + workspace_id to compute the delta and attribute
    // the entry correctly. If old == new, skip the entry (no-op edit).
    const { data: existing } = await supabaseAdmin
      .from('tasks')
      .select('time_tracked, list_id, assignee_ids')
      .eq('id', id)
      .single();
    const oldTotal = (existing as any)?.time_tracked || 0;
    const delta = time_tracked - oldTotal;

    const level = await getUserSkillLevel(req.userId!, 'edit_logged_time');
    const denied = checkLoggedTimeChange(level, oldTotal, time_tracked);
    if (denied) {
      res.status(403).json({ success: false, error: denied });
      return;
    }
    // Negative time entries are disabled: lowering the total would write a
    // negative compensating entry, so reject it here.
    if (delta < 0) {
      res.status(400).json({ success: false, error: 'Negative time entries are disabled — edit entries down to reduce time' });
      return;
    }

    const { data, error } = await supabaseAdmin
      .from('tasks')
      .update({ time_tracked })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    if (delta !== 0) {
      // Activity: manual "Logged" edit. Timer writes go through PUT /pm/tasks/:id
      // and are deliberately not logged (per-tick noise); this endpoint is the
      // role-gated manual override, so it IS worth recording.
      await logTaskActivity(id, req.userId!, [{
        event_type: 'field_change', field: 'time_tracked',
        old_value: oldTotal, new_value: time_tracked,
      }]);

      const { data: list } = await supabaseAdmin
        .from('lists').select('space_id').eq('id', (existing as any).list_id).single();
      const { data: space } = list?.space_id
        ? await supabaseAdmin.from('spaces').select('workspace_id').eq('id', (list as any).space_id).single()
        : { data: null as any };
      const workspaceId = (space as any)?.workspace_id;
      if (workspaceId) {
        const now = new Date().toISOString();
        await supabaseAdmin.from('task_time_entries').insert({
          task_id: id,
          user_id: req.userId!,
          workspace_id: workspaceId,
          started_at: now,
          stopped_at: now,
          duration_seconds: delta,
          source: 'manual',
        });

        if (delta > 0) {
          await ensureAssigneeOnTimeLogged(id, req.userId!, ((existing as any).assignee_ids as string[] | null) ?? null);
        }

        // Also update daily_time_summaries for the dashboard
        const IST_OFFSET = 5.5 * 60 * 60 * 1000;
        const startedIst = new Date(new Date(now).getTime() + IST_OFFSET);
        const entryDate = `${startedIst.getUTCFullYear()}-${String(startedIst.getUTCMonth() + 1).padStart(2, '0')}-${String(startedIst.getUTCDate()).padStart(2, '0')}`;

        const { data: existingSummary } = await supabaseAdmin
          .from('daily_time_summaries')
          .select('id, total_work_seconds')
          .eq('user_id', req.userId!)
          .eq('workspace_id', workspaceId)
          .eq('date', entryDate)
          .eq('context', 'default')
          .maybeSingle();

        if (existingSummary) {
          await supabaseAdmin
            .from('daily_time_summaries')
            .update({
              total_work_seconds: existingSummary.total_work_seconds + delta,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existingSummary.id);
        } else {
          await supabaseAdmin
            .from('daily_time_summaries')
            .insert({
              user_id: req.userId!,
              workspace_id: workspaceId,
              context: 'default',
              date: entryDate,
              total_work_seconds: delta,
              total_break_seconds: 0,
              total_no_work_seconds: 0,
              session_count: 1,
              first_start: now,
              last_stop: now,
            });
        }
      }
    }

    const [hydrated] = await hydrateAssignees([data]);
    res.json({ success: true, data: hydrated });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ success: false, error: err.errors[0].message });
      return;
    }
    console.error('Patch time_tracked error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/tasks/:id — requires member access on parent list
router.delete('/tasks/:id', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;

    const listId = await getTaskListId(id);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel || !meetsAccessLevel(userLevel, 'member')) {
      res.status(403).json({ success: false, error: 'Member access required to delete tasks' });
      return;
    }

    const adminUser = await isWorkspaceAdmin(req.userId!);
    if (!adminUser && await isResourceLocked('list', listId)) {
      res.status(403).json({ success: false, error: 'This list is locked' });
      return;
    }

    // Snapshot parent + title BEFORE the row is gone. A top-level task's own feed
    // cannot record its deletion (task_activity cascades on task delete), but a
    // subtask deletion can surface in the surviving PARENT's feed — the mirror of
    // the subtask_added event written on create.
    const { data: doomed } = await supabaseAdmin
      .from('tasks').select('parent_task_id, title, recurrence').eq('id', id).maybeSingle();

    // Must run while the copy still points at its routine.
    if ((doomed as any)?.recurrence) {
      await removeTomorrowCopy(id).catch((e) => console.error('Tomorrow copy cleanup failed for routine', id, e));
    }

    const { error } = await supabaseAdmin.from('tasks').delete().eq('id', id);

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    if ((doomed as any)?.parent_task_id) {
      await logTaskActivity((doomed as any)?.parent_task_id, req.userId!, [{
        event_type: 'subtask_removed',
        old_value: { id, title: (doomed as any)?.title ?? null },
      }]);
    }

    // Remove any notifications this task generated (task_* triggers stamp
    // reference_type='task', reference_id=id). Otherwise participants keep a
    // dead inbox entry and unread badge pointing at a task that no longer
    // exists. Best-effort; the inbox/unread polls pick up the removal on
    // their next tick.
    try {
      await supabaseAdmin
        .from('notifications')
        .delete()
        .eq('reference_type', 'task')
        .eq('reference_id', id);
    } catch (e) {
      console.error('Notification cleanup failed for deleted task', id, e);
    }

    res.json({ success: true, message: 'Task deleted' });
  } catch (err) {
    console.error('Delete task error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/:id/assignable-users — users with viewer+ access to the
// task's parent list (direct membership on list, or inherited from the
// parent folder / space). Used by the assignee picker in the UI.
router.get('/tasks/:id/assignable-users', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;

    const listId = await getTaskListId(taskId);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
    if (!userLevel) {
      res.status(403).json({ success: false, error: 'You do not have access to this task' });
      return;
    }

    // Resolve the chain of resources that grant access to this list:
    // list → folder → space. A user who is a member of any of those
    // is an assignable candidate.
    const resourceFilters: Array<{ type: string; id: string }> = [
      { type: 'list', id: listId },
    ];

    const { data: list } = await supabaseAdmin
      .from('lists')
      .select('folder_id, space_id')
      .eq('id', listId)
      .single();
    if ((list as any)?.folder_id) {
      resourceFilters.push({ type: 'folder', id: (list as any).folder_id });
    }
    if ((list as any)?.space_id) {
      resourceFilters.push({ type: 'space', id: (list as any).space_id });
    }

    // Union-query across the (type, id) pairs.
    const orClauses = resourceFilters
      .map(f => `and(resource_type.eq.${f.type},resource_id.eq.${f.id})`)
      .join(',');

    const { data: memberships, error } = await supabaseAdmin
      .from('resource_memberships')
      .select('user_id, users!resource_memberships_user_id_fkey(id, display_name, email, avatar_url, user_type, is_admin, status, created_at)')
      .or(orClauses);

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    // Dedupe by user_id, drop inactive users.
    const seen = new Set<string>();
    const users: User[] = [];
    for (const m of (memberships || []) as any[]) {
      if (!m.users || seen.has(m.user_id)) continue;
      if (m.users.status && m.users.status !== 'active') continue;
      seen.add(m.user_id);
      users.push(m.users as User);
    }

    users.sort((a, b) => (a.display_name || a.email).localeCompare(b.display_name || b.email));

    res.json({ success: true, data: users });
  } catch (err) {
    console.error('Get assignable users error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/:id/comments — requires viewer access on parent list
router.get('/tasks/:id/comments', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;

    const listId = await getTaskListId(taskId);
    if (listId) {
      const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
      if (!userLevel) {
        res.status(403).json({ success: false, error: 'You do not have access to this task' });
        return;
      }
    }

    const { data, error } = await supabaseAdmin
      .from('task_comments')
      .select('*, users(id, display_name, email, avatar_url)')
      .eq('task_id', taskId)
      .order('created_at');

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    const comments = (data || []).map((c: any) => ({
      ...c,
      user: c.users,
      users: undefined,
    }));

    res.json({ success: true, data: comments });
  } catch (err) {
    console.error('Get comments error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// GET /pm/tasks/:id/activity — the unified change history for a task (viewer
// access). Merges four sources, newest-first:
//   1. task_activity rows (field changes, assignees, labels, move, attachments…)
//   2. task_comments (each surfaced as an event_type='comment')
//   3. task_estimate_changes (folded in as field_change/time_estimate so legacy
//      estimate history pre-dating task_activity still appears)
//   4. task_time_entries (each surfaced as event_type='time_logged' with
//      {duration_seconds, started_at, stopped_at, source, note} so timer
//      start/stop details appear in the feed without extra polling)
// Actor display names are resolved here so the client renders without extra
// lookups.
router.get('/tasks/:id/activity', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;

    const listId = await getTaskListId(taskId);
    if (listId) {
      const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
      if (!userLevel) {
        res.status(403).json({ success: false, error: 'You do not have access to this task' });
        return;
      }
    }

    const [activityRes, commentRes, estimateRes, taskRes, timeRes] = await Promise.all([
      supabaseAdmin
        .from('task_activity')
        .select('id, user_id, event_type, field, old_value, new_value, created_at')
        .eq('task_id', taskId)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('task_comments')
        .select('id, user_id, created_at')
        .eq('task_id', taskId)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('task_estimate_changes')
        .select('id, user_id, old_estimate, new_estimate, created_at')
        .eq('task_id', taskId)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('tasks')
        .select('created_by, created_at')
        .eq('id', taskId)
        .maybeSingle(),
      supabaseAdmin
        .from('task_time_entries')
        .select('id, user_id, started_at, stopped_at, duration_seconds, source, note, edited_at, created_at')
        .eq('task_id', taskId)
        .order('stopped_at', { ascending: false })
        .limit(50),
    ]);

    type FeedItem = {
      id: string;
      event_type: string;
      field: string | null;
      old_value: unknown;
      new_value: unknown;
      created_at: string;
      user_id: string | null;
    };
    const items: FeedItem[] = [];

    for (const a of (activityRes.data || []) as any[]) {
      items.push({
        id: a.id, event_type: a.event_type, field: a.field ?? null,
        old_value: a.old_value, new_value: a.new_value,
        created_at: a.created_at, user_id: a.user_id ?? null,
      });
    }
    for (const c of (commentRes.data || []) as any[]) {
      items.push({
        id: c.id, event_type: 'comment', field: null,
        old_value: null, new_value: null,
        created_at: c.created_at, user_id: c.user_id ?? null,
      });
    }
    for (const e of (estimateRes.data || []) as any[]) {
      items.push({
        id: e.id, event_type: 'field_change', field: 'time_estimate',
        old_value: e.old_estimate ?? null, new_value: e.new_estimate ?? null,
        created_at: e.created_at, user_id: e.user_id ?? null,
      });
    }
    // Timer / manual / work-block sessions. Surfaced as virtual feed items so
    // the detail panel shows who logged how much and when (start → stop)
    // without a second request. created_at is the stop time: that is when the
    // work finished and when the feed should order it.
    for (const t of ((timeRes as any)?.data || []) as any[]) {
      if (!t || (t.duration_seconds ?? 0) <= 0) continue;
      items.push({
        id: `te_${t.id}`, event_type: 'time_logged', field: null,
        old_value: null,
        new_value: {
          duration_seconds: t.duration_seconds,
          started_at: t.started_at,
          stopped_at: t.stopped_at,
          source: t.source ?? 'timer',
          note: t.note ?? null,
          edited: !!t.edited_at,
        },
        created_at: t.stopped_at || t.started_at || t.created_at,
        user_id: t.user_id ?? null,
      });
    }

    // Resolve actor display names in one query.
    const userIds = Array.from(new Set(items.map((i) => i.user_id).filter(Boolean) as string[]));
    const userById = new Map<string, { id: string; display_name: string | null; email: string | null; avatar_url: string | null }>();
    if (userIds.length) {
      const { data: users } = await supabaseAdmin
        .from('users').select('id, display_name, email, avatar_url').in('id', userIds);
      for (const u of (users || []) as any[]) userById.set(u.id, u);
    }

    const feed = items
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
      .map((i) => ({ ...i, user: i.user_id ? userById.get(i.user_id) ?? null : null }));

    res.json({ success: true, data: feed });
  } catch (err) {
    console.error('Get activity error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// POST /pm/tasks/:id/comments — requires commenter access on parent list
const commentSchema = z.object({
  content: z.string().min(1),
  mentions: z.array(z.string().uuid()).max(100).optional(),
});

router.post('/tasks/:id/comments', async (req: Request, res: Response) => {
  try {
    const taskId = req.params.id as string;
    const parsed = commentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: parsed.error.errors[0].message });
      return;
    }
    const { content, mentions } = parsed.data;

    if (!content.trim()) {
      res.status(400).json({ success: false, error: 'Content is required' });
      return;
    }

    const listId = await getTaskListId(taskId);
    if (listId) {
      const userLevel = await checkResourceAccess(req.userId!, 'list', listId);
      if (!userLevel || !meetsAccessLevel(userLevel, 'commenter')) {
        res.status(403).json({ success: false, error: 'Commenter access required to add comments' });
        return;
      }
    }

    const { data, error } = await supabaseAdmin
      .from('task_comments')
      .insert({
        task_id: taskId,
        user_id: req.userId!,
        content: content.trim(),
        mentions: mentions || [],
      })
      .select('*, users(id, display_name, email, avatar_url)')
      .single();

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    res.status(201).json({
      success: true,
      data: { ...data, user: (data as any).users, users: undefined },
    });
  } catch (err) {
    console.error('Create comment error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/task-comments/:id — requires can_delete_messages or member access
router.delete('/task-comments/:id', requirePermission('can_delete_messages'), async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    // Resolve the parent task before the comment row is gone, so the deletion can
    // be attributed to the right task's feed.
    const { data: comment } = await supabaseAdmin
      .from('task_comments').select('task_id').eq('id', id).maybeSingle();
    const { error } = await supabaseAdmin.from('task_comments').delete().eq('id', id);

    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    if ((comment as any)?.task_id) {
      await logTaskActivity((comment as any).task_id, req.userId!, [{ event_type: 'comment_deleted' }]);
    }

    res.json({ success: true, message: 'Comment deleted' });
  } catch (err) {
    console.error('Delete comment error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// PATCH /pm/tasks/:id/focus — set or clear the "Focus today" star on a task.
// Body: { focused: boolean }. When true, focused_at is set to now(); when false, cleared.
router.patch('/tasks/:id/focus', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const focused = !!req.body?.focused;
    const { data: prior, error: readError } = await supabaseAdmin
      .from('tasks').select('metadata').eq('id', id).single();
    if (readError) throw readError;
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .update({
        focused_at: focused ? new Date().toISOString() : null,
        metadata: { ...prior.metadata, focus_removed_at: focused ? null : new Date().toISOString() },
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    await logTaskActivity(id, req.userId!, [{ event_type: focused ? 'focus_set' : 'focus_cleared' }]);
    res.json({ success: true, data });
  } catch (err) {
    console.error('Patch focus error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// PATCH /pm/tasks/:id/snooze — set or clear the snooze timestamp on a task.
// Body: { until: ISO string | null, notify?: boolean }. Task views hide snoozed tasks until that moment.
router.patch('/tasks/:id/snooze', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { until, notify = false } = req.body ?? {};
    if (typeof notify !== 'boolean') {
      res.status(400).json({ success: false, error: 'notify must be a boolean' });
      return;
    }
    if (until !== null && typeof until !== 'string') {
      res.status(400).json({ success: false, error: 'until must be an ISO string or null' });
      return;
    }
    if (until !== null && !(Date.parse(until) > Date.now())) {
      res.status(400).json({ success: false, error: 'Choose a snooze time in the future' });
      return;
    }
    const listId = await getTaskListId(id);
    if (!listId) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    const level = await checkResourceAccess(req.userId!, 'list', listId);
    if (!level || !meetsAccessLevel(level, 'member') || (!await isWorkspaceAdmin(req.userId!) && await isResourceLocked('list', listId))) {
      res.status(403).json({ success: false, error: 'Member access to an unlocked list required' });
      return;
    }
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .update({ snoozed_until: until, snooze_notify_user_id: until && notify ? req.userId! : null })
      .eq('id', id)
      .eq('list_id', listId)
      .select('*')
      .single();
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    await logTaskActivity(id, req.userId!, [{
      event_type: until ? 'snooze_set' : 'snooze_cleared',
      new_value: until ?? null,
    }]);
    res.json({ success: true, data });
  } catch (err) {
    console.error('Patch snooze error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// POST /pm/tasks/:id/build-dispatch — "Build now" from the task panel.
// Human-triggered entry into the build-agent pipeline (workflows/agent-build.md):
// moves the task to ready_to_code (unless already there) and stamps
// metadata.build_requested_at so the agent queue serves it first. The agent
// executor still claims it through the token-authed /agent/* bridge.
router.post('/tasks/:id/build-dispatch', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;

    const { data: task } = await supabaseAdmin
      .from('tasks')
      .select('id, status, list_id, metadata')
      .eq('id', id)
      .maybeSingle();
    if (!task) {
      res.status(404).json({ success: false, error: 'Task not found' });
      return;
    }
    if (task.status === 'closed' || task.status === 'cancelled') {
      res.status(400).json({ success: false, error: 'Reopen the task before dispatching a build' });
      return;
    }

    const userLevel = await checkResourceAccess(req.userId!, 'list', task.list_id);
    if (!userLevel || !meetsAccessLevel(userLevel, 'commenter')) {
      res.status(403).json({ success: false, error: 'Commenter access required to dispatch a build' });
      return;
    }

    const now = new Date().toISOString();
    const metadata = {
      ...((task.metadata as Record<string, unknown>) || {}),
      build_requested_at: now,
      build_requested_by: req.userId,
    };
    const patch: Record<string, unknown> = { metadata };
    if (task.status !== 'ready_to_code') patch.status = 'ready_to_code';

    const { data: updated, error } = await supabaseAdmin
      .from('tasks')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }

    await logTaskActivity(id, req.userId!, [{
      event_type: 'build_dispatched',
      field: 'status',
      old_value: task.status,
      new_value: 'ready_to_code',
    }]);

    res.json({ success: true, data: updated });
  } catch (err) {
    console.error('Build dispatch error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// POST /pm/tasks/:id/review — mark a task reviewed for the caller, dropping it from
// their New Tasks card. Idempotent (re-ticking is a no-op).
router.post('/tasks/:id/review', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { error } = await supabaseAdmin
      .from('task_reviews')
      .upsert(
        { task_id: id, user_id: req.userId!, reviewed_at: new Date().toISOString() },
        { onConflict: 'task_id,user_id' },
      );
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    await logTaskActivity(id, req.userId!, [{ event_type: 'reviewed' }]);
    res.json({ success: true });
  } catch (err) {
    console.error('Review task error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// DELETE /pm/tasks/:id/review — un-review (restore the task to the caller's card).
router.delete('/tasks/:id/review', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { error } = await supabaseAdmin
      .from('task_reviews')
      .delete()
      .eq('task_id', id)
      .eq('user_id', req.userId!);
    if (error) {
      res.status(500).json({ success: false, error: error.message });
      return;
    }
    await logTaskActivity(id, req.userId!, [{ event_type: 'unreviewed' }]);
    res.json({ success: true });
  } catch (err) {
    console.error('Unreview task error:', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

export default router;
