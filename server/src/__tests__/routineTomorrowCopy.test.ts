import { beforeEach, describe, expect, it, vi } from 'vitest';

// Minimal PostgREST stand-in: filters rows, and records inserts and deletes.
const { db, from } = vi.hoisted(() => {
  const db: Record<string, any[]> = {};
  const get = (row: any, key: string) => key.split('.').reduce((v, k) => v?.[k], row);
  const from = (table: string) => {
    let mode: 'select' | 'delete' | 'insert' = 'select';
    let inserted: any = null;
    const filters: ((r: any) => boolean)[] = [];
    const run = () => {
      const rows = (db[table] ??= []);
      if (mode === 'insert') { rows.push(inserted); return [inserted]; }
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (mode === 'delete') db[table] = rows.filter((r) => !hit.includes(r));
      return hit;
    };
    const q: any = {
      select: () => q, limit: () => q, order: () => q,
      delete: () => { mode = 'delete'; return q; },
      insert: (row: any) => { mode = 'insert'; inserted = { id: `new-${(db[table] ??= []).length}`, ...row }; return q; },
      eq: (k: string, v: any) => { filters.push((r) => get(r, k) === v); return q; },
      in: (k: string, v: any[]) => { filters.push((r) => v.includes(get(r, k))); return q; },
      not: (k: string) => { filters.push((r) => get(r, k) != null); return q; },
      single: async () => ({ data: run()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (ok: any, no: any) => Promise.resolve({ data: run(), error: null }).then(ok, no),
    };
    return q;
  };
  return { db, from };
});
vi.mock('../supabase', () => ({ supabaseAdmin: { from, rpc: vi.fn() } }));
import { copiedFieldsChanged, spawnDueRoutineInstances, syncTomorrowCopy } from '../services/routineSpawner';

const TODAY = '2026-12-26';
const TOMORROW = '2026-12-27';
const template = (extra: Record<string, unknown> = {}) => ({
  id: 'tpl', list_id: 'l', title: 'Standup notes', created_by: 'u', assignee_ids: ['u'],
  recurrence: { kind: 'daily', show_in: ['today', 'tomorrow'] }, recurrence_paused: false, ...extra,
});
const copies = () => db.tasks.filter((t) => t.recurring_parent_id === 'tpl');

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T06:00:00Z`) });
  for (const k of Object.keys(db)) delete db[k];
  db.tasks = [];
});

describe("tomorrow's copy of a routine", () => {
  it('is made a day early only when the Tomorrow card is chosen', async () => {
    db.tasks = [template()];
    await spawnDueRoutineInstances();
    expect(copies().map((c) => c.recurrence_instance_date)).toEqual([TODAY, TOMORROW]);
    expect(copies()[1].due_date).toBe(`${TOMORROW}T12:30:00.000Z`);
    await spawnDueRoutineInstances();
    expect(copies()).toHaveLength(2);

    db.tasks = [template({ recurrence: { kind: 'daily' } })];
    await spawnDueRoutineInstances();
    expect(copies().map((c) => c.recurrence_instance_date)).toEqual([TODAY]);
  });

  it('follows an edit, and goes away when paused, unticked or no longer repeating', async () => {
    await syncTomorrowCopy(template());
    await syncTomorrowCopy(template({ title: 'Renamed' }));
    expect(copies().map((c) => c.title)).toEqual(['Renamed']);

    for (const off of [{ recurrence_paused: true }, { recurrence: { kind: 'daily' } }, { recurrence: null }]) {
      await syncTomorrowCopy(template());
      expect(copies()).toHaveLength(1);
      await syncTomorrowCopy(template(off));
      expect(copies()).toHaveLength(0);
    }
  });

  it('is kept as it is once someone has used it', async () => {
    await syncTomorrowCopy(template());
    const copy = copies()[0];
    db.task_comments = [{ id: 'c', task_id: copy.id }];
    await syncTomorrowCopy(template({ title: 'Renamed', recurrence_paused: true }));
    expect(copies()).toEqual([copy]);

    db.task_comments = [];
    copy.last_modified_by = 'u';
    await syncTomorrowCopy(template({ title: 'Renamed' }));
    expect(copies()).toEqual([copy]);
  });

  it('is only rebuilt for changes that reach a copy', () => {
    expect(copiedFieldsChanged(template(), template({ status: 'done' }))).toBe(false);
    expect(copiedFieldsChanged(template(), template({ title: 'Renamed' }))).toBe(true);
  });
});
