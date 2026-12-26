import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { refreshParentsOf } from '../lib/subtasks';
import api from '../services/api';
import type { Task, SpaceStatus, TaskComment, TaskMetadata, TaskRecurrence, Space, List, TaskListPath } from '@squadhub/shared';
import { getTaskStatusCategory } from '@squadhub/shared';
import { showToastCard } from '../components/Toast';
import { isWorkDateChange } from '../lib/inProgressTasks';
import { usePMStore } from '../stores/pmStore';
import { flushTimerShares } from './useParallelTimers';

// Invalidate every query key that contributes to a task-list UI so all views
// (List, Folder, Space, My Tasks, Emergency, Day Planner) refresh after a
// mutation without requiring the user to reload.
function invalidateTaskLists(qc: QueryClient, listId: string | null, opts?: { deferDayPlans?: boolean }) {
  void qc.invalidateQueries({ queryKey: ['goals'] });
  qc.invalidateQueries({ queryKey: ['tasks', listId] });
  qc.invalidateQueries({ queryKey: ['folder-tasks'] });
  qc.invalidateQueries({ queryKey: ['space-tasks'] });
  qc.invalidateQueries({ queryKey: ['my-tasks'] });
  qc.invalidateQueries({ queryKey: ['my-tasks-summary'] });
  qc.invalidateQueries({ queryKey: ['lms-open-sop-tasks'] });
  qc.invalidateQueries({ queryKey: ['lms-open-knowledge-tasks'] });
  qc.invalidateQueries({ queryKey: ['emergency-tasks'] });
  // Routines page: templates and work blocks are tasks too.
  qc.invalidateQueries({ queryKey: ['routines'] });
  qc.invalidateQueries({ queryKey: ['work-block', 'list'] });
  // When a Work date is edited inside the open task panel, the calendar refresh
  // is deferred until the panel closes (DayCalendar / DayPlannerView refetch on
  // activeTaskId → null) so the block stays put while editing and only then
  // animates out.
  if (opts?.deferDayPlans) return;
  // Day Planner candidate list depends on due_date / work_date / start_date /
  // focused_at — any task edit can flip membership, so re-evaluate on server.
  // Clearing a date or unfocusing here will drop the task from the list.
  qc.invalidateQueries({ queryKey: ['day-planner'] });
  // Day Planner calendar blocks pull a hydrated task summary (title/status) —
  // refresh those too so a "done" task greys out as soon as it's completed.
  qc.invalidateQueries({ queryKey: ['day-plans'] });
}

// Decide whether a status being written represents task completion (a
// "done"/"closed" bucket). Covers the three forms callers actually send: the
// literal 'done'/'closed' strings (TaskRow, TodayList, Inbox), a built-in
// catalog key (e.g. 'closed' from the task-type detail panel), and a space's
// custom status NAME — resolved against any cached space_statuses.
function statusMeansComplete(qc: QueryClient, status: string | undefined): boolean {
  if (!status) return false;
  const lower = status.toLowerCase().trim();
  if (lower === 'done' || lower === 'closed' || lower === 'cancelled') return true;
  const cat = getTaskStatusCategory(status);
  if (cat === 'done' || cat === 'closed') return true;
  const spaceHasDoneStatus = (space: unknown): boolean => {
    const list = (space as { space_statuses?: SpaceStatus[] } | null)?.space_statuses;
    return Array.isArray(list)
      && list.some((s) => s.name.toLowerCase() === lower && (s.category === 'done' || s.category === 'closed'));
  };
  for (const [, data] of qc.getQueriesData({ queryKey: ['space'] })) {
    if (spaceHasDoneStatus(data)) return true;
  }
  for (const [, data] of qc.getQueriesData({ queryKey: ['spaces'] })) {
    if (Array.isArray(data) && data.some(spaceHasDoneStatus)) return true;
  }
  return false;
}

// If a per-task timer is running for the task being completed, stop it and log
// the closed segment's shares — closing a task shouldn't leave its timer
// ticking. Only this task's timer stops; any parallel timers keep running.
async function stopRunningTimerOnComplete(qc: QueryClient, taskId: string) {
  const { timers, stopParallelTimer } = usePMStore.getState();
  if (!timers.some((t) => t.taskId === taskId)) return;
  const res = stopParallelTimer(taskId);
  if (!res) return;
  try {
    await flushTimerShares(qc, res.shares);
  } catch (err) {
    console.error('Failed to save tracked time on completion:', err);
  }
}

export function useTasks(listId: string | null, filters?: { status?: string; priority?: string; sort?: string; includeSubtasks?: boolean }) {
  return useQuery<Task[]>({
    queryKey: ['tasks', listId, filters],
    queryFn: async () => {
      const params = new URLSearchParams({ list_id: listId! });
      if (filters?.status) params.set('status', filters.status);
      if (filters?.priority) params.set('priority', filters.priority);
      if (filters?.sort) params.set('sort', filters.sort);
      // Include subtasks as their own flat rows (each shows its parent) instead
      // of hiding them. Default endpoint behaviour still filters them out.
      if (filters?.includeSubtasks) params.set('include_subtasks', 'true');
      const res = await api.get(`/pm/tasks?${params}`);
      return res.data.data;
    },
    enabled: !!listId,
  });
}

export function useEmergencyTasks() {
  return useQuery<Task[]>({
    queryKey: ['emergency-tasks'],
    queryFn: async () => {
      const res = await api.get('/pm/tasks/emergency');
      return res.data.data;
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export type MyTasksBuckets = {
  overdue: Task[];
  today: Task[];
  tomorrow: Task[];
  upcoming: Task[];
  later: Task[];
  focused: Task[];
  // Unfinished tasks worked on any day, newest first (legacy bucket name).
  // Home uses each caller's latest saved work to defer rescheduled tasks.
  in_progress_today: Task[];
  worked_at_by_task?: Record<string, string>;
  day_planner?: Task[];
  unscheduled?: Task[];
};

const myTasksBucketKeys = [
  'overdue', 'today', 'tomorrow', 'upcoming', 'later', 'focused',
  'in_progress_today', 'day_planner', 'unscheduled',
] as const;

export async function syncHomeTaskCompletion(
  qc: QueryClient,
  { taskId, completed }: { taskId: string; completed: boolean },
) {
  const filters = { queryKey: ['my-tasks'] };
  if (completed) {
    await qc.cancelQueries(filters);
    qc.setQueriesData<MyTasksBuckets>(filters, (buckets) => {
      if (!buckets) return buckets;
      let next = buckets;
      for (const key of myTasksBucketKeys) {
        const tasks = buckets[key];
        if (!tasks?.some((task) => task.id === taskId)) continue;
        if (next === buckets) next = { ...buckets };
        next[key] = tasks.filter((task) => task.id !== taskId);
      }
      return next;
    });
  }
  void qc.invalidateQueries(filters);
  void qc.invalidateQueries({ queryKey: ['task', taskId] });
}

export function useMyTasks({ includeOwnUnassigned = false } = {}) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useQuery<MyTasksBuckets>({
    queryKey: ['my-tasks', tz, includeOwnUnassigned],
    queryFn: async () => {
      const params = new URLSearchParams({ tz });
      if (includeOwnUnassigned) params.set('include_own_unassigned', 'true');
      const res = await api.get(`/pm/tasks/my?${params.toString()}`);
      return res.data.data;
    },
    staleTime: 30_000,
  });
}

export type PersonalSpace = { space: Space; list: List };

/**
 * The caller's private personal space + its default list (get-or-create on the
 * server). Backs the "My Tasks" view and the desktop quick-add. Only the owner
 * can see it; it's hidden from the normal Spaces sidebar. Rarely changes, so a
 * long staleTime keeps it cached across navigation.
 */
export function usePersonalList(enabled = true) {
  return useQuery<PersonalSpace>({
    queryKey: ['personal-space'],
    queryFn: async () => {
      const res = await api.get('/pm/personal');
      return res.data.data;
    },
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useTask(taskId: string | null) {
  return useQuery<Task>({
    queryKey: ['task', taskId],
    queryFn: async () => {
      const res = await api.get(`/pm/tasks/${taskId}`);
      return res.data.data;
    },
    enabled: !!taskId,
  });
}

export function useCreateTask(listId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      title: string;
      time_estimate?: number | null;
      initial_logged_seconds?: number;
      initial_time_source?: 'manual' | 'timer';
      status?: string;
      priority?: string;
      description?: string;
      due_date?: string;
      work_date?: string;
      start_date?: string;
      assignee_ids?: string[];
      metadata?: TaskMetadata;
      list_id?: string;
      parent_task_id?: string | null;
      task_type_id?: string | null;
      recurrence?: TaskRecurrence | null;
      tag_id?: string | null;
    }) => {
      const targetListId = body.list_id || listId;
      const res = await api.post('/pm/tasks', { ...body, list_id: targetListId });
      return res.data.data;
    },
    onSuccess: (data, vars) => {
      const targetListId = vars.list_id || listId;
      invalidateTaskLists(qc, targetListId);
      if (vars.initial_logged_seconds) {
        qc.invalidateQueries({ queryKey: ['task-time-entries'] });
        qc.invalidateQueries({ queryKey: ['folder-time-summary'] });
      }
      qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
      if (vars.parent_task_id) {
        qc.invalidateQueries({ queryKey: ['task', vars.parent_task_id] });
        qc.invalidateQueries({ queryKey: ['task-activity', vars.parent_task_id] });
      }
      if (data?.id) {
        showToastCard({
          subtitle: vars.parent_task_id ? 'New subtask' : 'New task',
          title: data.title || vars.title || 'Untitled task',
          onClick: () => usePMStore.getState().setActiveTask(data.id),
        });
      }
    },
  });
}

export function useUpdateTask(listId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: {
      id: string;
      title?: string;
      status?: string;
      priority?: string;
      description?: string | null;
      due_date?: string | null;
      work_date?: string | null;
      start_date?: string | null;
      task_type_id?: string | null;
      time_estimate?: number | null;
      time_tracked?: number;
      assignee_ids?: string[];
      metadata?: TaskMetadata;
      list_id?: string;
      recurrence?: TaskRecurrence | null;
      propagate_estimate_to_future?: boolean;
    }) => {
      const res = await api.put(`/pm/tasks/${id}`, body);
      return res.data.data;
    },
    // Optimistic update — patch cached task data immediately so the UI updates
    // without waiting for the server round-trip. Captures snapshots for rollback.
    onMutate: async (vars) => {
      const taskKey = ['task', vars.id];
      // Cancel in-flight refetches so they don't overwrite our optimistic update
      await qc.cancelQueries({ queryKey: taskKey });

      const snapshots: Array<[readonly unknown[], unknown]> = [];
      const patch = (() => {
        const { id: _id, ...rest } = vars;
        return rest as Record<string, unknown>;
      })();
      // Mirror the server's work_date_moved_at stamp so a rescheduled task
      // leaves Home's In progress right away.
      const applyPatch = (old: object): object => {
        const prev = old as Partial<Task>;
        const next = { ...prev, ...patch } as Partial<Task>;
        if (vars.work_date !== undefined && isWorkDateChange(prev.work_date, vars.work_date)) {
          next.metadata = { ...prev.metadata, ...vars.metadata, work_date_moved_at: new Date().toISOString() };
        }
        return next;
      };

      // Patch single-task cache (open view)
      const prevTask = qc.getQueryData(taskKey);
      if (prevTask !== undefined) {
        snapshots.push([taskKey, prevTask]);
        qc.setQueryData(taskKey, (old: unknown) => (old && typeof old === 'object' ? applyPatch(old) : old));
      }

      // Patch every list / folder / space task query that contains this task
      const patchInArray = (arr: unknown): unknown => {
        if (!Array.isArray(arr)) return arr;
        let changed = false;
        const next = arr.map((t) => {
          if (t && typeof t === 'object' && (t as { id?: string }).id === vars.id) {
            changed = true;
            return applyPatch(t);
          }
          return t;
        });
        return changed ? next : arr;
      };

      for (const [key, data] of qc.getQueriesData({ queryKey: ['tasks'] })) {
        const next = patchInArray(data);
        if (next !== data) {
          snapshots.push([key, data]);
          qc.setQueryData(key, next);
        }
      }
      for (const queryKey of [['folder-tasks'], ['space-tasks']] as const) {
        for (const [key, data] of qc.getQueriesData({ queryKey: queryKey as readonly unknown[] })) {
          // folder-tasks / space-tasks shape: { listId, listName, tasks: Task[], ... }
          if (data && typeof data === 'object' && 'tasks' in data) {
            const tasks = (data as { tasks?: unknown }).tasks;
            const nextTasks = patchInArray(tasks);
            if (nextTasks !== tasks) {
              snapshots.push([key, data]);
              qc.setQueryData(key, { ...(data as object), tasks: nextTasks });
            }
          }
        }
      }

      // Patch my-tasks queries so the Home Focus list and In progress
      // update instantly without waiting for the server roundtrip.
      for (const [key, data] of qc.getQueriesData({ queryKey: ['my-tasks'] })) {
        if (!data || typeof data !== 'object') continue;
        const b = data as Record<string, unknown>;
        let changed = false;
        const nextBuckets: Record<string, unknown> = {};
        for (const k of myTasksBucketKeys) {
          if (Array.isArray(b[k])) {
            const patched = patchInArray(b[k]);
            if (patched !== b[k]) changed = true;
            nextBuckets[k] = patched;
          } else {
            nextBuckets[k] = b[k];
          }
        }
        if (changed) {
          snapshots.push([key, data]);
          qc.setQueryData(key, { ...b, ...nextBuckets });
        }
      }

      // Patch this task's row inside any open parent detail's `subtasks` array —
      // the subtask checkbox and done counter in TaskDetailPanel render from the
      // PARENT's cache, not the subtask's own ['task', id] entry.
      for (const [key, data] of qc.getQueriesData({ queryKey: ['task'] })) {
        if (!data || typeof data !== 'object') continue;
        const subtasks = (data as { subtasks?: unknown }).subtasks;
        const nextSubtasks = patchInArray(subtasks);
        if (nextSubtasks !== subtasks) {
          snapshots.push([key, data]);
          qc.setQueryData(key, { ...(data as object), subtasks: nextSubtasks });
        }
      }

      // Auto-stop a running per-task timer when this update completes the task.
      if (statusMeansComplete(qc, vars.status)) {
        void stopRunningTimerOnComplete(qc, vars.id);
      }
      return { snapshots };
    },
    onError: (err, vars, context) => {
      const snapshots = (context as { snapshots?: Array<[readonly unknown[], unknown]> } | undefined)?.snapshots;
      if (snapshots) {
        for (const [key, data] of snapshots) {
          qc.setQueryData(key, data);
        }
      }
      // Server-side completion gate (open subtasks / unchecked checklist
      // items): the write bounced and the optimistic update just rolled back —
      // explain why, wherever the click happened (board drag, home rows and
      // the status dropdown all funnel through this mutation).
      const resp = (err as { response?: { data?: { code?: string; error?: string } } })?.response?.data;
      if (resp?.code === 'INCOMPLETE_ITEMS') {
        showToastCard({
          subtitle: 'Task not completed',
          title: resp.error || 'Complete all subtasks and checklist items first',
          onClick: () => usePMStore.getState().setActiveTask(vars.id),
        });
      }
    },
    onSuccess: (data, vars) => {
      // Work date edited while the task panel is open → hold the calendar
      // refresh until the panel closes (DayCalendar / DayPlannerView refetch on
      // activeTaskId → null) so the block stays put while editing and animates
      // out only on return.
      const deferDayPlans =
        vars.work_date !== undefined && usePMStore.getState().activeTaskId != null;
      invalidateTaskLists(qc, listId, { deferDayPlans });
      if (vars.list_id && vars.list_id !== listId) {
        invalidateTaskLists(qc, vars.list_id, { deferDayPlans });
        qc.invalidateQueries({ queryKey: ['list', vars.list_id] });
      }
      qc.invalidateQueries({ queryKey: ['task', vars.id] });
      // Updating a subtask must also refresh the parent's detail — its
      // `subtasks` array drives the checkbox + N/M counter in the panel.
      const parentId = (data as { parent_task_id?: string | null } | undefined)?.parent_task_id;
      if (parentId) {
        qc.invalidateQueries({ queryKey: ['task', parentId] });
        qc.invalidateQueries({ queryKey: ['task-activity', parentId] });
      }
      qc.invalidateQueries({ queryKey: ['task-activity', vars.id] });
      qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
      // Keep My Home's "New Tasks" review queue in sync — completing/closing a task
      // (e.g. from the detail panel opened off a New Tasks row) should drop it from the list.
      qc.invalidateQueries({ queryKey: ['new-tasks'] });
    },
  });
}

// Manual edit of task.time_tracked. Requires can_edit_time_logs on primary role server-side.
export function useUpdateTaskTimeTracked(listId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, time_tracked }: { id: string; time_tracked: number }) => {
      const res = await api.patch(`/pm/tasks/${id}/time-tracked`, { time_tracked });
      return res.data.data;
    },
    onSuccess: (_data, vars) => {
      invalidateTaskLists(qc, listId);
      qc.invalidateQueries({ queryKey: ['task', vars.id] });
      qc.invalidateQueries({ queryKey: ['task-activity', vars.id] });
      qc.invalidateQueries({ queryKey: ['task-time-entries'] });
      qc.invalidateQueries({ queryKey: ['folder-time-summary'] });
    },
  });
}

export function useDeleteTask(listId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: string) => {
      await api.delete(`/pm/tasks/${taskId}`);
      return taskId;
    },
    onSuccess: (taskId) => {
      invalidateTaskLists(qc, listId);
      refreshParentsOf(qc, [taskId]);
      qc.removeQueries({ queryKey: ['task', taskId] });
    },
  });
}

// Every list a task belongs to: primary (is_primary) + added links, each as a
// resolved space → folder → list path. Backs the secondary-list breadcrumbs and
// the remove (×) controls on the task detail panel.
export function useTaskLists(taskId: string | null) {
  return useQuery<TaskListPath[]>({
    queryKey: ['task-lists', taskId],
    queryFn: async () => {
      const res = await api.get(`/pm/tasks/${taskId}/lists`);
      return res.data.data;
    },
    enabled: !!taskId,
  });
}

// Add a task to one or more additional lists (multi-homing). Refreshes the
// task's list-path strip and every newly-targeted list view.
export function useAddTaskToLists(taskId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (listIds: string[]) => {
      const res = await api.post(`/pm/tasks/${taskId}/lists`, { list_ids: listIds });
      return res.data.data as { added: string[] };
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['task-lists', taskId] });
      qc.invalidateQueries({ queryKey: ['task-activity', taskId] });
      for (const lid of data?.added || []) invalidateTaskLists(qc, lid);
    },
  });
}

// Remove a task from one added list (its primary list can't be removed here).
export function useRemoveTaskFromList(taskId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (listId: string) => {
      await api.delete(`/pm/tasks/${taskId}/lists/${listId}`);
      return listId;
    },
    onSuccess: (listId) => {
      qc.invalidateQueries({ queryKey: ['task-lists', taskId] });
      qc.invalidateQueries({ queryKey: ['task-activity', taskId] });
      invalidateTaskLists(qc, listId);
    },
  });
}

export function useTaskComments(taskId: string | null) {
  return useQuery<TaskComment[]>({
    queryKey: ['task-comments', taskId],
    queryFn: async () => {
      const res = await api.get(`/pm/tasks/${taskId}/comments`);
      return res.data.data;
    },
    enabled: !!taskId,
  });
}

// One entry in a task's unified Activity feed (GET /pm/tasks/:id/activity).
export interface TaskActivityEntry {
  id: string;
  event_type: string;
  field: string | null;
  old_value: unknown;
  new_value: unknown;
  created_at: string;
  user_id: string | null;
  user: { id: string; display_name: string | null; email: string | null; avatar_url: string | null } | null;
}

// Activity is collapsed by default in the detail panel, so the query only runs
// once the section is opened (pass `enabled`).
export function useTaskActivity(taskId: string | null, enabled = true) {
  return useQuery<TaskActivityEntry[]>({
    queryKey: ['task-activity', taskId],
    queryFn: async () => {
      const res = await api.get(`/pm/tasks/${taskId}/activity`);
      return res.data.data;
    },
    enabled: !!taskId && enabled,
  });
}

export function useAddComment(taskId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: string | { content: string; mentions?: string[] }) => {
      const payload = typeof input === 'string' ? { content: input } : input;
      const res = await api.post(`/pm/tasks/${taskId}/comments`, payload);
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['task-comments', taskId] });
      qc.invalidateQueries({ queryKey: ['task-activity', taskId] });
      qc.invalidateQueries({ queryKey: ['task', taskId] });
      qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
    },
  });
}

// "Build now" — dispatch the task into the build-agent pipeline
// (POST /pm/tasks/:id/build-dispatch). Server moves it to ready_to_code and
// stamps metadata.build_requested_at so the agent queue serves it first.
export function useDispatchBuild(taskId: string | null, listId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.post(`/pm/tasks/${taskId}/build-dispatch`);
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['task', taskId] });
      qc.invalidateQueries({ queryKey: ['task-activity', taskId] });
      if (listId) qc.invalidateQueries({ queryKey: ['tasks', listId] });
    },
  });
}

// Helper: group tasks by status. For task_type='task' tasks, task.status holds
// a TASK_STATUS_CATALOG key — resolve it to the legacy 4-bucket category so the
// same board layout keeps working.
//
// `fadingMap` is REQUIRED (not optional) so callers can't silently re-open the
// task-completion-animation regression. For fading tasks we read the pre-fade
// status snapshot instead of `task.status` (which has already been flipped by
// the optimistic update in useUpdateTask.onMutate) so the row stays in its
// original status bucket while the CSS slide-out plays. Pass EMPTY_FADING_MAP
// only from genuine non-UI contexts.
export function groupTasksByStatus(
  tasks: Task[],
  statuses: SpaceStatus[],
  fadingMap: ReadonlyMap<string, string>,
) {
  const matchesExact = (status: SpaceStatus, raw: unknown): boolean => {
    if (raw == null) return false;
    if (typeof raw === 'object') {
      const o = raw as { id?: string; name?: string; key?: string };
      const candidates = [o.id, o.name, o.key]
        .filter((v): v is string => typeof v === 'string')
        .map((s) => s.toLowerCase().trim());
      if (candidates.length === 0) return false;
      if (candidates.includes(status.id.toLowerCase().trim())) return true;
      if (candidates.includes(status.name.toLowerCase().trim())) return true;
      const statusKey = (status as unknown as { key?: string }).key;
      if (statusKey && candidates.includes(statusKey.toLowerCase().trim())) return true;
      return false;
    }
    const lower = String(raw).toLowerCase().trim();
    if (!lower) return false;
    if (status.id.toLowerCase().trim() === lower) return true;
    if (status.name.toLowerCase().trim() === lower) return true;
    const statusKey = (status as unknown as { key?: string }).key;
    if (statusKey && statusKey.toLowerCase().trim() === lower) return true;
    return false;
  };
  const groups: { status: SpaceStatus; tasks: Task[] }[] = statuses.map((status) => ({ status, tasks: [] }));
  if (groups.length === 0) return groups;
  const byId = new Map(groups.map((g) => [g.status.id.toLowerCase().trim(), g]));
  const byName = new Map(groups.map((g) => [g.status.name.toLowerCase().trim(), g]));
  const unmatched: Task[] = [];
  for (const t of tasks) {
    const snapshot = fadingMap.get(t.id);
    const raw: unknown = snapshot !== undefined
      ? snapshot
      : ((t as unknown as { status?: unknown }).status ?? (t as unknown as { status_id?: unknown }).status_id);
    let placed = false;
    if (raw != null && raw !== '') {
      if (typeof raw === 'string') {
        const lower = raw.toLowerCase().trim();
        const g = byId.get(lower) || byName.get(lower)
          || groups.find((x) => ((x.status as unknown as { key?: string }).key || '').toLowerCase().trim() === lower);
        if (g) { g.tasks.push(t); placed = true; }
      } else {
        const g = groups.find((x) => matchesExact(x.status, raw));
        if (g) { g.tasks.push(t); placed = true; }
      }
    }
    if (!placed) unmatched.push(t);
  }
  // Legacy fallback: tasks whose status is a bare category ('todo'/'done') or
  // an unknown key still need to show up exactly once — never duplicated
  // across every status sharing that category (the old filter matched by
  // category, so OPEN+EMPTY each showed the same row).
  for (const t of unmatched) {
    const snapshot = fadingMap.get(t.id);
    const raw: unknown = snapshot !== undefined
      ? snapshot
      : ((t as unknown as { status?: unknown }).status ?? (t as unknown as { status_id?: unknown }).status_id);
    let target = groups[0];
    if (typeof raw === 'string' && raw) {
      const lower = raw.toLowerCase().trim();
      const direct = byId.get(lower) || byName.get(lower);
      if (direct) target = direct;
      else {
        const mapped = getTaskStatusCategory(raw);
        const cat = mapped || (['todo', 'active', 'done', 'closed'].includes(lower) ? lower : null);
        if (cat) target = groups.find((g) => g.status.category === cat) || groups[0];
      }
    }
    target.tasks.push(t);
  }
  return groups.filter((g) => g.tasks.length > 0);
}
