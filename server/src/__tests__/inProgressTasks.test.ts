import { beforeEach, describe, expect, it, vi } from 'vitest';

const { from, range } = vi.hoisted(() => ({ from: vi.fn(), range: vi.fn() }));
vi.mock('../supabase', () => ({ supabaseAdmin: { from } }));
import { getUserWorkedTaskHistory, staysInProgress, workDateMovedStamp } from '../utils/inProgressTasks';

describe('persistent worked task history', () => {
  const eq = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    const query = { eq, order: vi.fn(), range };
    eq.mockReturnValue(query);
    query.order.mockReturnValue(query);
    from.mockReturnValue({ select: vi.fn().mockReturnValue(query) });
  });

  it('retains older work beyond the first page and deduplicates sessions', async () => {
    range.mockResolvedValueOnce({ data: Array.from({ length: 1000 }, () => ({ task_id: 'recent', started_at: '2026-10-14T01:00:00Z' })), error: null });
    range.mockResolvedValueOnce({ data: [
      { task_id: 'older', started_at: '2026-10-13T01:00:00Z' },
      { task_id: 'recent', started_at: '2026-10-12T01:00:00Z' },
    ], error: null });
    expect(await getUserWorkedTaskHistory('jeff')).toEqual(new Map([
      ['recent', '2026-10-14T01:00:00Z'], ['older', '2026-10-13T01:00:00Z'],
    ]));
    expect(eq).toHaveBeenCalledWith('user_id', 'jeff');
    expect(range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
  });

  it('returns no history for a user who has not worked on tasks', async () => {
    range.mockResolvedValueOnce({ data: [], error: null });
    expect(await getUserWorkedTaskHistory('new-user')).toEqual(new Map());
  });

  it('reports query failures instead of silently losing carried tasks', async () => {
    const error = { message: 'database unavailable' };
    range.mockResolvedValueOnce({ data: null, error });
    await expect(getUserWorkedTaskHistory('jeff')).rejects.toEqual(error);
  });
});

describe('workDateMovedStamp', () => {
  it('stamps real work date changes only', () => {
    const at = { work_date_moved_at: expect.any(String) };
    expect(workDateMovedStamp('2026-10-14T00:00:00+00:00', '2026-10-19T00:00:00.000Z')).toEqual(at);
    expect(workDateMovedStamp(null, '2026-10-19T00:00:00.000Z')).toEqual(at);
    expect(workDateMovedStamp('2026-10-19T00:00:00+00:00', null)).toEqual(at);
    expect(workDateMovedStamp('2026-10-19T00:00:00+00:00', '2026-10-19T00:00:00.000Z')).toBeNull();
    expect(workDateMovedStamp(null, null)).toBeNull();
    expect(workDateMovedStamp('2026-10-19T00:00:00+00:00', undefined)).toBeNull();
  });
});

describe('which worked tasks stay in progress', () => {
  const now = new Date('2026-12-31T10:00:00Z');
  const stays = (task: Parameters<typeof staysInProgress>[0], workedAt = '2026-12-30T06:00:00Z') =>
    staysInProgress(task, workedAt, 'Asia/Kolkata', now);
  it('keeps unfinished work from earlier days', () => {
    expect(stays({})).toBe(true);
    expect(stays({ work_date: '2026-12-29T18:30:00Z' })).toBe(true);
  });
  it('hides snoozed tasks until they wake', () => {
    expect(stays({ snoozed_until: '2026-12-31T11:00:00Z' })).toBe(false);
    expect(stays({ snoozed_until: '2026-12-31T09:00:00Z' })).toBe(true);
  });
  it('hides removed tasks unless they are starred again', () => {
    const metadata = { focus_removed_at: '2026-12-30T07:00:00Z' };
    expect(stays({ metadata })).toBe(false);
    expect(stays({ metadata, focused_at: '2026-12-31T07:00:00Z' })).toBe(true);
  });
  it('defers a task planned for a later day, unless it was worked on today', () => {
    const work_date = '2027-01-01T18:30:00Z';
    expect(stays({ work_date })).toBe(false);
    expect(stays({ work_date }, '2026-12-31T06:00:00Z')).toBe(true);
    expect(stays({ work_date, metadata: { work_date_moved_at: '2026-12-31T07:00:00Z' } }, '2026-12-31T06:00:00Z')).toBe(false);
  });
});
