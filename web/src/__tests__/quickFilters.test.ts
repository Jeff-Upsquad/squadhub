import { describe, expect, it } from 'vitest';
import type { SpaceStatus, Task, TaskPriority, TaskTag } from '@squadhub/shared';
import {
  buildLabelOptions,
  buildQuickFilterOptions,
  buildStageOptions,
  buildTaskTypeOptions,
  cleanQuickFilter,
  clearQuickFilterField,
  countPriorityOptions,
  countQuickFilters,
  EMPTY_QUICK_FILTER,
  isQuickFilterEmpty,
  matchesQuickFilters,
  quickFilterPriorityMatches,
  quickFilterStageKey,
  toggleQuickFilterValue,
  type QuickFilterState,
} from '../lib/quickFilters';

function status(partial: Partial<SpaceStatus> & { id: string; name: string }): SpaceStatus {
  return {
    space_id: 'space-1',
    color: '#3b82f6',
    position: 0,
    is_default: false,
    category: 'active',
    ...partial,
  } as SpaceStatus;
}

const STATUSES: SpaceStatus[] = [
  status({ id: 'front_burner', name: 'Front burner', group: 'in_motion', groupLabel: 'In progress', groupPosition: 10 }),
  status({ id: 'planning', name: 'Plan', group: 'planning', groupLabel: 'Planning', groupPosition: 40 }),
  status({ id: 'unblocked', name: 'Unblocked', group: 'blocked_paused', groupLabel: 'Blocked / paused', groupPosition: 50, is_placeholder: true }),
  status({ id: 'open', name: 'Open', group: 'not_started', groupLabel: 'Not started', groupPosition: 60 }),
  status({ id: 'closed', name: 'Closed', group: 'done', groupLabel: 'Closed', groupPosition: 70, category: 'closed' }),
];

const TAG_A: TaskTag = { id: 'tag-a', workspace_id: 'ws', group_id: 'g', name: 'Alpha', color: '#f00' };
const TAG_B: TaskTag = { id: 'tag-b', workspace_id: 'ws', group_id: 'g', name: 'Beta', color: '#0f0' };
const TAG_C: TaskTag = { id: 'tag-c', workspace_id: 'ws', group_id: 'g', name: 'Gamma', color: '#00f' };

function task(partial: Record<string, unknown> & { id: string }): Task {
  return {
    title: partial.id,
    status: 'open',
    priority: 'normal',
    metadata: {},
    list_id: 'l-1',
    created_at: '2026-10-17T00:00:00.000Z',
    updated_at: '2026-10-17T00:00:00.000Z',
    ...partial,
  } as unknown as Task;
}

const TASKS: Task[] = [
  task({
    id: 'a',
    priority: 'urgent',
    status: 'planning',
    task_type_id: 'type-1',
    task_type: { id: 'type-1', name: 'Bug', color: '#ef4444' } as Task['task_type'],
    tags: [TAG_A],
  }),
  task({
    id: 'b',
    priority: 'normal',
    status: 'front_burner',
    task_type_id: 'type-2',
    task_type: { id: 'type-2', name: 'Feature', color: '#3b82f6' } as Task['task_type'],
    tags: [TAG_B, TAG_C],
  }),
  task({
    id: 'c',
    priority: 'high',
    status: 'planning',
    task_type_id: 'type-1',
    task_type: { id: 'type-1', name: 'Bug', color: '#ef4444' } as Task['task_type'],
    tags: [TAG_C],
  }),
  task({
    id: 'd',
    priority: 'top',
    status: 'front_burner',
    task_type_id: 'type-2',
    task_type: { id: 'type-2', name: 'Feature', color: '#3b82f6' } as Task['task_type'],
    tags: [TAG_A],
  }),
  task({ id: 'e', priority: 'low', status: 'open', task_type_id: null, tags: [] }),
];

describe('quickFilterStageKey', () => {
  it('uses the status group for ordinary tasks', () => {
    expect(quickFilterStageKey(TASKS[0], STATUSES)).toBe('planning');
    expect(quickFilterStageKey(TASKS[1], STATUSES)).toBe('in_motion');
  });

  it('keeps a parked task in its original stage', () => {
    const parked = task({
      id: 'p',
      status: 'unblocked',
      metadata: { original_status: 'planning' } as Task['metadata'],
    });
    expect(quickFilterStageKey(parked, STATUSES)).toBe('planning');
  });

  it('puts an unorigin parked task in the placeholder status stage', () => {
    const parked = task({ id: 'p', status: 'unblocked' });
    expect(quickFilterStageKey(parked, STATUSES)).toBe('blocked_paused');
  });

  it('respects a fading status snapshot', () => {
    const fading = new Map<string, string>([['e', 'front_burner']]);
    expect(quickFilterStageKey(TASKS[4], STATUSES, fading)).toBe('in_motion');
  });

  it('falls back to the built-in status catalog when the directory is empty', () => {
    expect(quickFilterStageKey(task({ id: 'x', status: 'planning' }), [])).toBe('planning');
    expect(quickFilterStageKey(task({ id: 'y', status: 'open' }), [])).toBe('not_started');
  });
});

describe('matchesQuickFilters', () => {
  const ctx = { statuses: STATUSES };
  const ids = (filters: QuickFilterState) => TASKS.filter((t) => matchesQuickFilters(t, filters, ctx)).map((t) => t.id);

  it('returns every task for an empty filter', () => {
    expect(ids(EMPTY_QUICK_FILTER)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(matchesQuickFilters(TASKS[0], null, ctx)).toBe(true);
  });

  it('ORs priorities inside the priority field', () => {
    expect(ids({ priorities: ['urgent', 'high'] })).toEqual(['a', 'c', 'd']);
    expect(ids({ priorities: ['low'] })).toEqual(['e']);
  });

  it('treats Top Priority as urgent, matching the existing Filter menu', () => {
    expect(quickFilterPriorityMatches('top', ['urgent'])).toBe(true);
    expect(quickFilterPriorityMatches('top', ['top'])).toBe(true);
    expect(quickFilterPriorityMatches('urgent', ['top'])).toBe(false);
  });

  it('ORs stage keys inside the stage field', () => {
    expect(ids({ stageKeys: ['planning', 'not_started'] })).toEqual(['a', 'c', 'e']);
  });

  it('matches a parked task through its original stage', () => {
    const parked = task({
      id: 'p',
      status: 'unblocked',
      metadata: { original_status: 'front_burner' } as Task['metadata'],
    });
    expect(matchesQuickFilters(parked, { stageKeys: ['in_motion'] }, ctx)).toBe(true);
    expect(matchesQuickFilters(parked, { stageKeys: ['blocked_paused'] }, ctx)).toBe(false);
  });

  it('ORs task types and labels inside their fields', () => {
    expect(ids({ taskTypeIds: ['type-1'] })).toEqual(['a', 'c']);
    expect(ids({ taskTypeIds: ['type-1', 'type-2'] })).toEqual(['a', 'b', 'c', 'd']);
    expect(ids({ tagIds: ['tag-b', 'tag-c'] })).toEqual(['b', 'c']);
  });

  it('ANDs across fields', () => {
    expect(ids({ priorities: ['urgent', 'high'], stageKeys: ['planning'] })).toEqual(['a', 'c']);
    expect(ids({ priorities: ['urgent'], stageKeys: ['in_motion'], taskTypeIds: ['type-2'], tagIds: ['tag-a'] })).toEqual(['d']);
    expect(ids({ priorities: ['low'], stageKeys: ['planning'] })).toEqual([]);
  });

  it('rejects tasks missing the selected task type or label', () => {
    expect(matchesQuickFilters(TASKS[4], { taskTypeIds: ['type-1'] }, ctx)).toBe(false);
    expect(matchesQuickFilters(TASKS[4], { tagIds: ['tag-a'] }, ctx)).toBe(false);
  });

  it('reads the joined task type when task_type_id is absent', () => {
    const joined = task({
      id: 'j',
      task_type_id: null,
      task_type: { id: 'type-9', name: 'Joined' } as Task['task_type'],
    });
    expect(matchesQuickFilters(joined, { taskTypeIds: ['type-9'] }, ctx)).toBe(true);
  });
});

describe('quick filter state helpers', () => {
  it('preserves a disabled selection so it can be applied again', () => {
    const row = task({ id: 'row', task_type_id: 'engineering' });
    const context = { statuses: [] };
    const saved = cleanQuickFilter({ taskTypeIds: ['design'], disabled: true });

    expect(saved).toEqual({ taskTypeIds: ['design'], disabled: true });
    expect(countQuickFilters(saved)).toBe(1);
    expect(matchesQuickFilters(row, saved, context)).toBe(true);
    expect(matchesQuickFilters(row, { ...saved, disabled: false }, context)).toBe(false);
    expect(clearQuickFilterField(saved, 'taskTypeIds')).toEqual({});
  });

  it('cleans empty values and de-duplicates', () => {
    expect(cleanQuickFilter({
      priorities: ['high', 'high', ''] as TaskPriority[],
      stageKeys: [],
      taskTypeIds: ['t1', 't1'],
      tagIds: ['', '  '],
    })).toEqual({ priorities: ['high'], taskTypeIds: ['t1'] });
  });

  it('counts selected values and detects emptiness', () => {
    const f: QuickFilterState = { priorities: ['high', 'low'], stageKeys: ['planning'], tagIds: ['tag-a'] };
    expect(countQuickFilters(f)).toBe(4);
    expect(isQuickFilterEmpty(f)).toBe(false);
    expect(countQuickFilters({})).toBe(0);
    expect(isQuickFilterEmpty(EMPTY_QUICK_FILTER)).toBe(true);
  });

  it('toggles values on and off', () => {
    let f = toggleQuickFilterValue({}, 'stageKeys', 'planning');
    expect(f).toEqual({ stageKeys: ['planning'] });
    f = toggleQuickFilterValue(f, 'stageKeys', 'in_motion');
    expect(f).toEqual({ stageKeys: ['planning', 'in_motion'] });
    f = toggleQuickFilterValue(f, 'stageKeys', 'planning');
    expect(f).toEqual({ stageKeys: ['in_motion'] });
    f = toggleQuickFilterValue(f, 'stageKeys', 'in_motion');
    expect(f).toEqual({});
  });

  it('clears one field without touching the others', () => {
    const f: QuickFilterState = { priorities: ['high'], stageKeys: ['planning'], tagIds: ['tag-a'] };
    expect(clearQuickFilterField(f, 'stageKeys')).toEqual({ priorities: ['high'], tagIds: ['tag-a'] });
  });
});

describe('quick filter option builders', () => {
  it('counts top priority under both top and urgent', () => {
    const counts = countPriorityOptions(TASKS);
    expect(counts.urgent).toBe(2); // a (urgent) + d (top)
    expect(counts.top).toBe(1);
    expect(counts.high).toBe(1);
    expect(counts.normal).toBe(1);
    expect(counts.low).toBe(1);
    expect(counts.emergency).toBe(0);
    expect(counts.none).toBe(0);
  });

  it('lists only populated stages in workflow order', () => {
    expect(buildStageOptions(TASKS, STATUSES).map((o) => [o.value, o.count])).toEqual([
      ['in_motion', 2],
      ['planning', 2],
      ['not_started', 1],
    ]);
  });

  it('keeps a selected stage available even when it has no matches', () => {
    const options = buildStageOptions(TASKS, STATUSES, ['blocked_paused', 'missing']);
    expect(options.find((o) => o.value === 'blocked_paused')).toMatchObject({ label: 'Blocked / paused', count: 0 });
    expect(options.find((o) => o.value === 'missing')).toMatchObject({ label: 'Unavailable stage', count: 0 });
  });

  it('includes placeholder stage counts when no original status exists', () => {
    const parked = [...TASKS, task({ id: 'p', status: 'unblocked' })];
    expect(buildStageOptions(parked, STATUSES).find((o) => o.value === 'blocked_paused')?.count).toBe(1);
  });

  it('lists task types with labels/colours from the task type directory', () => {
    const options = buildTaskTypeOptions(TASKS, [
      { id: 'type-2', name: 'Feature', color: '#3b82f6' },
      { id: 'type-1', name: 'Bug fix', color: '#ef4444' },
      { id: 'type-unused', name: 'Unused', color: '#999' },
    ]);
    expect(options.map((o) => [o.value, o.label, o.count])).toEqual([
      ['type-2', 'Feature', 2],
      ['type-1', 'Bug fix', 2],
    ]);
    const selected = buildTaskTypeOptions(TASKS, [], ['type-1', 'gone']);
    expect(selected.find((o) => o.value === 'type-1')?.label).toBe('Bug');
    expect(selected.find((o) => o.value === 'gone')?.label).toBe('Unavailable type');
  });

  it('lists labels alphabetically and counts them once per task', () => {
    const duplicate = task({
      id: 'dup',
      tags: [TAG_B, TAG_B],
    });
    const all = [...TASKS, duplicate];
    const options = buildLabelOptions(all, []);
    expect(options.map((o) => [o.label, o.count])).toEqual([
      ['Alpha', 2],
      ['Beta', 2],
      ['Gamma', 2],
    ]);
    expect(buildLabelOptions(all, ['missing']).find((o) => o.value === 'missing')).toMatchObject({
      label: 'Unavailable label',
      count: 0,
    });
  });

  it('builds the full option set with active selections preserved', () => {
    const set = buildQuickFilterOptions(TASKS, STATUSES, [], {
      stageKeys: ['planning'],
      taskTypeIds: ['type-1'],
      tagIds: ['tag-c'],
    });
    expect(set.stages.map((o) => o.value)).toContain('planning');
    expect(set.taskTypes.map((o) => o.value)).toEqual(['type-1', 'type-2']);
    expect(set.labels.map((o) => o.value)).toEqual(['tag-a', 'tag-b', 'tag-c']);
  });
});
