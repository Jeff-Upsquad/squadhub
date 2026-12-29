import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  activity: [] as any[],
  stageWorkflow: true,
}));

vi.mock('../middleware/auth', () => ({ requireAuth: (_req: any, _res: any, next: any) => next() }));
vi.mock('../middleware/userType', () => ({ requireUserType: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../middleware/permissions', () => ({
  checkResourceAccess: async () => 'member',
  meetsAccessLevel: () => true,
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
  isWorkspaceAdmin: async () => false,
  isResourceLocked: async () => false,
}));
vi.mock('../utils/statusGroups', () => ({
  normalizeTaskStatusForList: async (_listId: any, status: any) => status,
  defaultTaskStatusForList: async () => 'open',
  getListStageInfo: async () => ({
    stage: state.stageWorkflow,
    placeholders: new Set(['unblocked', 'waiting_on_dependency']),
    statuses: [],
  }),
}));
vi.mock('../utils/taskActivity', () => ({
  logTaskActivity: async (...args: any[]) => { state.activity.push(args); },
}));
vi.mock('../routes/pm/workBlocks', () => ({ recordWorkBlockCompletionIfActive: async () => {} }));
vi.mock('../routes/pm/groupRuns', () => ({ recordGroupRunCompletionIfActive: async () => {} }));
vi.mock('../supabase', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const filters: ((row: any) => boolean)[] = [];
      let changes: any = null;
      const execute = () => {
        const rows = (state.tables[table] || []).filter((r) => filters.every((f) => f(r)));
        if (changes) rows.forEach((r) => Object.assign(r, changes));
        return { data: rows, count: rows.length, error: null };
      };
      const q: any = {
        select: () => q,
        eq: (key: string, val: any) => { filters.push((r) => r[key] === val); return q; },
        is: (key: string, val: any) => { filters.push((r) => r[key] === val); return q; },
        in: (key: string, vals: any[]) => { filters.push((r) => vals.includes(r[key])); return q; },
        update: (patch: any) => { changes = patch; return q; },
        maybeSingle: async () => { const result = execute(); return { ...result, data: result.data[0] || null }; },
        single: async () => { const result = execute(); return { ...result, data: result.data[0] || null }; },
        then: (resolve: any, reject: any) => Promise.resolve(execute()).then(resolve, reject),
      };
      return q;
    },
  },
}));

import { handleSubtaskCompletionUnblock } from '../routes/pm/tasks';

const USER = 'user-1';
const PARENT = 'parent-1';
const CHILD_A = 'child-a';
const CHILD_B = 'child-b';

const taskRow = (id: string, extra: Record<string, any> = {}) => ({
  id, title: id, status: 'closed', list_id: 'list-1', parent_task_id: null, metadata: {}, ...extra,
});

beforeEach(() => {
  state.stageWorkflow = true;
  state.activity = [];
  state.tables = {
    tasks: [
      taskRow(PARENT, { status: 'open' }),
      taskRow(CHILD_A, { parent_task_id: PARENT }),
      taskRow(CHILD_B, { parent_task_id: PARENT }),
    ],
    lists: [{ id: 'list-1', space_id: null }],
    space_statuses: [],
  };
});

const parent = () => state.tables.tasks.find((t) => t.id === PARENT);

describe('parent unblocks when the last subtask completes', () => {
  it('keeps the stage and flags the parent as unblocked in stage workflows', async () => {
    await handleSubtaskCompletionUnblock(CHILD_B, USER, true);
    expect(parent().status).toBe('open');
    expect(parent().metadata.auto_unblocked_stage).toBe('open');
    expect(parent().metadata.dependency_unblocked_at).toBeTruthy();
    expect(parent().metadata.subtask_unblocked_at).toBeTruthy();
    expect(parent().metadata.original_status).toBeUndefined();
    expect(state.activity).toHaveLength(0);
  });

  it('uses the Unblocked status and remembers the previous one elsewhere', async () => {
    state.stageWorkflow = false;
    await handleSubtaskCompletionUnblock(CHILD_B, USER, true);
    expect(parent().status).toBe('unblocked');
    expect(parent().metadata.original_status).toBe('open');
    expect(parent().metadata.dependency_unblocked_at).toBeTruthy();
    expect(state.activity[0][2]).toEqual([
      { event_type: 'field_change', field: 'status', old_value: 'open', new_value: 'unblocked' },
    ]);
  });

  it('waits until every subtask is complete', async () => {
    state.tables.tasks.find((t) => t.id === CHILD_A)!.status = 'open';
    await handleSubtaskCompletionUnblock(CHILD_B, USER, true);
    expect(parent().status).toBe('open');
    expect(parent().metadata.dependency_unblocked_at).toBeUndefined();
  });

  it('skips a parent that is already done, waiting, or unblocked', async () => {
    const patches: Array<Record<string, any>> = [
      { status: 'closed' },
      { status: 'cancelled' },
      { status: 'waiting_on_dependency' },
      { status: 'unblocked' },
      { status: 'open', metadata: { auto_unblocked_stage: 'open', dependency_unblocked_at: '2026-12-01T00:00:00.000Z' } },
    ];
    for (const patch of patches) {
      Object.assign(parent(), { status: 'open', metadata: {}, ...patch });
      await handleSubtaskCompletionUnblock(CHILD_B, USER, true);
      expect(parent().metadata.subtask_unblocked_at).toBeUndefined();
    }
  });
});

describe('reopening a subtask undoes the auto-unblock', () => {
  it('clears the flags in stage workflows without changing the status', async () => {
    await handleSubtaskCompletionUnblock(CHILD_B, USER, true);
    await handleSubtaskCompletionUnblock(CHILD_B, USER, false);
    expect(parent().status).toBe('open');
    expect(parent().metadata.auto_unblocked_stage).toBeUndefined();
    expect(parent().metadata.dependency_unblocked_at).toBeUndefined();
    expect(parent().metadata.subtask_unblocked_at).toBeUndefined();
  });

  it('restores the previous status outside stage workflows', async () => {
    state.stageWorkflow = false;
    await handleSubtaskCompletionUnblock(CHILD_B, USER, true);
    await handleSubtaskCompletionUnblock(CHILD_B, USER, false);
    expect(parent().status).toBe('open');
    expect(parent().metadata.original_status).toBeUndefined();
    expect(parent().metadata.dependency_unblocked_at).toBeUndefined();
    expect(parent().metadata.subtask_unblocked_at).toBeUndefined();
    expect(state.activity).toHaveLength(2);
    expect(state.activity[1][2]).toEqual([
      { event_type: 'field_change', field: 'status', old_value: 'unblocked', new_value: 'open' },
    ]);
  });

  it('leaves a parent that was moved since alone', async () => {
    await handleSubtaskCompletionUnblock(CHILD_B, USER, true);
    // Simulate a manual move: the status update route clears all three markers.
    delete parent().metadata.auto_unblocked_stage;
    delete parent().metadata.dependency_unblocked_at;
    delete parent().metadata.subtask_unblocked_at;
    parent().status = 'in_progress';
    await handleSubtaskCompletionUnblock(CHILD_B, USER, false);
    expect(parent().status).toBe('in_progress');
    expect(parent().metadata.auto_unblocked_stage).toBeUndefined();
  });
});
