import { describe, expect, it } from 'vitest';
import { istNow, planBlocks, planMeta, planRoutines } from '../lib/todayPlan';

const me = { id: 'me' };
const now = { date: '2026-12-25', minute: 11 * 60 };
const daily = { kind: 'daily' };
const block = (id: string, x = {}) => ({
  id, title: id, created_by: 'me', assignees: [me], recurrence: daily, block_recurrence: null, today_copy: null,
  next_occurrence: now.date, start_minute: 660, end_minute: 720, today_seconds: 0, ...x,
}) as any;
const copy = (status = 'todo', time_tracked = 0) => ({ id: 'copy', title: 'c', status, list_id: 'l', time_tracked });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('today plan', () => {
  it('reads the day and time in IST', () => {
    expect(istNow(Date.parse('2026-12-24T18:40:00Z'))).toEqual({ date: '2026-12-25', minute: 10 });
  });

  it('lists only my blocks for today, in time order', () => {
    const rows = planBlocks([
      block('late', { start_minute: 900, end_minute: 960 }),
      block('undated', { recurrence: null, next_occurrence: null, start_minute: null, end_minute: null }),
      block('early', { start_minute: 540, end_minute: 600 }),
      block('tomorrow', { next_occurrence: '2026-12-26' }),
      block('past one-off', { recurrence: null, next_occurrence: null, work_date: '2026-12-20T05:00:00Z' }),
      block('paused', { recurrence_paused: true, next_occurrence: null }),
      block('someone else', { assignees: [{ id: 'other' }] }),
      block('unassigned, mine', { assignees: [], start_minute: 1000, end_minute: 1030 }),
    ], 'me', now);
    expect(ids(rows)).toEqual(['early', 'late', 'unassigned, mine', 'undated']);
  });

  it('keeps a running block listed and marks the current and finished ones', () => {
    expect(ids(planBlocks([block('x', { assignees: [{ id: 'other' }], today_copy: copy() })], 'me', now, 'copy'))).toEqual(['x']);
    expect(planBlocks([block('x')], 'me', now)[0]).toMatchObject({ now: true, minutes: 60, taskId: null });
    expect(planBlocks([block('x', { today_copy: copy('done'), next_occurrence: '2026-12-26' })], 'me', now)[0])
      .toMatchObject({ now: false, done: true, taskId: 'copy' });
    expect(planBlocks([block('x', { start_minute: 1380, end_minute: 30 })], 'me', now)[0].minutes).toBe(90);
  });

  it('lists routines without work blocks, finished ones last', () => {
    const rows = planRoutines([
      block('a done', { today_copy: copy('done', 600) }),
      block('b'),
      block('a block', { task_type_key: 'work_block' }),
    ], 'me', now);
    expect(ids(rows)).toEqual(['b', 'a done']);
    expect(planMeta(rows[1])).toBe('Every day · 10m tracked');
  });

  it('describes a block by its length and time so far', () => {
    expect(planMeta(planBlocks([block('x', { end_minute: 750, today_seconds: 1680 })], 'me', now)[0])).toBe('1h 30m · 28m tracked');
  });
});
