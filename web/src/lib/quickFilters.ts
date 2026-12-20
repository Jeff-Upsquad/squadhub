import {
  getTaskStatusDef,
  stageMetaFor,
  type SpaceStatus,
  type Task,
  type TaskPriority,
  type TaskTag,
  type TaskType,
} from '@squadhub/shared';
import { stagesFromStatuses } from './stages';
import { findStatus, isPlaceholderStatus, originalStatusOf, stageKeyOf } from './stageWorkflow';

/**
 * Quick filters for Task Overview: AND across selected fields, OR within a
 * field. Kept separate from the saved TaskFilterState so the overview can
 * combine priority + stage + task type + labels without disturbing the
 * existing Filter menu.
 */
export type QuickFilterField = 'priorities' | 'stageKeys' | 'taskTypeIds' | 'tagIds';

export interface QuickFilterState {
  disabled?: boolean;
  priorities?: TaskPriority[];
  /** Stage (picker section) keys from the status directory, e.g. `in_motion`. */
  stageKeys?: string[];
  taskTypeIds?: string[];
  tagIds?: string[];
}

export const EMPTY_QUICK_FILTER: QuickFilterState = {};

export interface QuickFilterOption {
  value: string;
  label: string;
  color?: string;
  count: number;
}

export interface QuickFilterOptionSet {
  stages: QuickFilterOption[];
  taskTypes: QuickFilterOption[];
  labels: QuickFilterOption[];
}

export interface QuickFilterMatchContext {
  statuses: SpaceStatus[];
  fading?: ReadonlyMap<string, string>;
}

function cleanStringList(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out = [...new Set(
    input.filter((v): v is string => typeof v === 'string' && v.trim().length > 0),
  )];
  return out.length ? out : undefined;
}

/** Drop empty fields and de-duplicate values before storing / syncing. */
export function cleanQuickFilter(input: QuickFilterState | null | undefined): QuickFilterState {
  if (!input) return {};
  const out: QuickFilterState = {};
  const priorities = cleanStringList(input.priorities) as TaskPriority[] | undefined;
  if (priorities) out.priorities = priorities;
  const stageKeys = cleanStringList(input.stageKeys);
  if (stageKeys) out.stageKeys = stageKeys;
  const taskTypeIds = cleanStringList(input.taskTypeIds);
  if (taskTypeIds) out.taskTypeIds = taskTypeIds;
  const tagIds = cleanStringList(input.tagIds);
  if (tagIds) out.tagIds = tagIds;
  if (input.disabled === true && countQuickFilters(out) > 0) out.disabled = true;
  return out;
}

export function countQuickFilters(filters: QuickFilterState | null | undefined): number {
  if (!filters) return 0;
  return (
    (filters.priorities?.length ?? 0) +
    (filters.stageKeys?.length ?? 0) +
    (filters.taskTypeIds?.length ?? 0) +
    (filters.tagIds?.length ?? 0)
  );
}

export function isQuickFilterEmpty(filters: QuickFilterState | null | undefined): boolean {
  return countQuickFilters(filters) === 0;
}

export function toggleQuickFilterValue(
  state: QuickFilterState,
  field: QuickFilterField,
  value: string,
): QuickFilterState {
  const next: QuickFilterState = { ...state };
  if (field === 'priorities') {
    const cur = state.priorities ?? [];
    const v = value as TaskPriority;
    next.priorities = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
  } else if (field === 'stageKeys') {
    const cur = state.stageKeys ?? [];
    next.stageKeys = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
  } else if (field === 'taskTypeIds') {
    const cur = state.taskTypeIds ?? [];
    next.taskTypeIds = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
  } else {
    const cur = state.tagIds ?? [];
    next.tagIds = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
  }
  return cleanQuickFilter(next);
}

export function clearQuickFilterField(
  state: QuickFilterState,
  field: QuickFilterField,
): QuickFilterState {
  const next: QuickFilterState = { ...state };
  delete next[field];
  return cleanQuickFilter(next);
}

/** Match semantics follow the existing Filter menu: Top Priority also rides
 *  under the Urgent filter because it is effectively Urgent. */
export function quickFilterPriorityMatches(
  priority: TaskPriority | string | null | undefined,
  selected: TaskPriority[],
): boolean {
  const p = ((priority as string) || 'none') as TaskPriority;
  return selected.includes(p) || (p === 'top' && selected.includes('urgent'));
}

/**
 * The stage a task belongs to: its original stage when parked in a placeholder
 * status (e.g. Unblocked), otherwise its current status's stage section.
 */
export function quickFilterStageKey(
  task: Task,
  statuses: SpaceStatus[],
  fading?: ReadonlyMap<string, string>,
): string | null {
  const raw = stageKeyOf(task, fading);
  if (!raw) return null;
  let effective = raw;
  if (isPlaceholderStatus(statuses, raw)) {
    const orig = originalStatusOf(task);
    if (orig && !isPlaceholderStatus(statuses, orig)) effective = orig;
  }
  const status = findStatus(statuses, effective) || findStatus(statuses, raw);
  return status?.group || getTaskStatusDef(effective)?.group || getTaskStatusDef(raw)?.group || null;
}

/** Quick-filter predicate: every selected field must match; inside a field any
 *  selected value is enough. */
export function matchesQuickFilters(
  task: Task,
  filters: QuickFilterState | null | undefined,
  context: QuickFilterMatchContext,
): boolean {
  if (!filters || filters.disabled) return true;

  if (filters.priorities?.length && !quickFilterPriorityMatches(task.priority, filters.priorities)) {
    return false;
  }

  if (filters.stageKeys?.length) {
    const stage = quickFilterStageKey(task, context.statuses, context.fading);
    if (!stage || !filters.stageKeys.includes(stage)) return false;
  }

  if (filters.taskTypeIds?.length) {
    const typeId = task.task_type_id || task.task_type?.id || null;
    if (!typeId || !filters.taskTypeIds.includes(typeId)) return false;
  }

  if (filters.tagIds?.length) {
    const ids = (task.tags ?? []).map((tag) => tag.id);
    if (!filters.tagIds.some((id) => ids.includes(id))) return false;
  }

  return true;
}

export function countPriorityOptions(tasks: Task[]): Record<TaskPriority, number> {
  const counts: Record<TaskPriority, number> = {
    emergency: 0,
    top: 0,
    urgent: 0,
    high: 0,
    normal: 0,
    low: 0,
    none: 0,
  };
  for (const task of tasks) {
    const p = ((task.priority as string) || 'none') as TaskPriority;
    if (p in counts) counts[p] += 1;
    if (p === 'top') counts.urgent += 1;
  }
  return counts;
}

/** Stages that hold at least one task in the current view (plus any selected
 *  stage so an active filter can always be cleared). Ordered by workflow. */
export function buildStageOptions(
  tasks: Task[],
  statuses: SpaceStatus[],
  selected: string[] = [],
  fading?: ReadonlyMap<string, string>,
): QuickFilterOption[] {
  const knownStages = stagesFromStatuses(statuses.filter((s) => !!s.group));
  const counts = new Map<string, number>();
  const meta = new Map<string, { label: string; color?: string }>();
  for (const stage of knownStages) {
    meta.set(stage.key, { label: stage.label, color: stage.color });
  }

  for (const task of tasks) {
    const key = quickFilterStageKey(task, statuses, fading);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!meta.has(key)) {
      const fallback = stageMetaFor(key);
      meta.set(key, { label: fallback?.label || key, color: fallback?.color });
    }
  }

  const out: QuickFilterOption[] = [];
  const seen = new Set<string>();
  for (const stage of knownStages) {
    seen.add(stage.key);
    out.push({
      value: stage.key,
      label: stage.label,
      color: stage.color,
      count: counts.get(stage.key) ?? 0,
    });
  }
  for (const [key, count] of counts) {
    if (seen.has(key)) continue;
    const m = meta.get(key)!;
    seen.add(key);
    out.push({ value: key, label: m.label, color: m.color, count });
  }
  for (const key of selected) {
    if (seen.has(key)) continue;
    const fallback = stageMetaFor(key);
    out.push({
      value: key,
      label: fallback?.label || 'Unavailable stage',
      color: fallback?.color,
      count: 0,
    });
  }
  return out.filter((o) => o.count > 0 || selected.includes(o.value));
}

/** Task types present in the current view, in the picker's order. */
export function buildTaskTypeOptions(
  tasks: Task[],
  taskTypes: Pick<TaskType, 'id' | 'name' | 'color'>[] | null | undefined,
  selected: string[] = [],
): QuickFilterOption[] {
  const meta = new Map<string, { label: string; color?: string }>();
  for (const tt of taskTypes || []) {
    if (tt?.id) meta.set(tt.id, { label: tt.name || 'Task type', color: tt.color });
  }
  for (const task of tasks) {
    const id = task.task_type_id || task.task_type?.id;
    if (id && !meta.has(id)) {
      meta.set(id, { label: task.task_type?.name || 'Task type', color: task.task_type?.color });
    }
  }

  const counts = new Map<string, number>();
  for (const task of tasks) {
    const id = task.task_type_id || task.task_type?.id;
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const out: QuickFilterOption[] = [];
  for (const [id, m] of meta) {
    const count = counts.get(id) ?? 0;
    if (count > 0 || selected.includes(id)) {
      out.push({ value: id, label: m.label, color: m.color, count });
    }
  }
  for (const id of selected) {
    if (meta.has(id)) continue;
    out.push({ value: id, label: 'Unavailable type', count: 0 });
  }
  return out;
}

/** Labels present in the current view, alphabetically. */
export function buildLabelOptions(
  tasks: Task[],
  selected: string[] = [],
): QuickFilterOption[] {
  const meta = new Map<string, TaskTag>();
  const counts = new Map<string, number>();
  for (const task of tasks) {
    const seenInTask = new Set<string>();
    for (const tag of task.tags ?? []) {
      if (!tag?.id || seenInTask.has(tag.id)) continue;
      seenInTask.add(tag.id);
      if (!meta.has(tag.id)) meta.set(tag.id, tag);
      counts.set(tag.id, (counts.get(tag.id) ?? 0) + 1);
    }
  }

  const out: QuickFilterOption[] = [];
  for (const [id, tag] of meta) {
    const count = counts.get(id) ?? 0;
    if (count > 0 || selected.includes(id)) {
      out.push({ value: id, label: tag.name || 'Label', color: tag.color, count });
    }
  }
  for (const id of selected) {
    if (meta.has(id)) continue;
    out.push({ value: id, label: 'Unavailable label', count: 0 });
  }
  out.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

export function buildQuickFilterOptions(
  tasks: Task[],
  statuses: SpaceStatus[],
  taskTypes: Pick<TaskType, 'id' | 'name' | 'color'>[] | null | undefined,
  filters: QuickFilterState | null | undefined,
  fading?: ReadonlyMap<string, string>,
): QuickFilterOptionSet {
  return {
    stages: buildStageOptions(tasks, statuses, filters?.stageKeys ?? [], fading),
    taskTypes: buildTaskTypeOptions(tasks, taskTypes, filters?.taskTypeIds ?? []),
    labels: buildLabelOptions(tasks, filters?.tagIds ?? []),
  };
}
