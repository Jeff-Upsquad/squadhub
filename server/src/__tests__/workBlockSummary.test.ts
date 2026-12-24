import { describe, expect, it, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabaseAdmin: {} }));
import { blockTimes, nextBlockDate, rollUpBlockRuns } from '../utils/workBlockSummary';

const daily = { kind: 'daily' as const };
const config = { start_minute: 540, end_minute: 600, recurrence: { kind: 'none' } };

describe('work block summary', () => {
  it('uses the routine work time, then the block schedule', () => {
    const work_date = '2026-12-25T05:30:00.000Z'; // 11:00 IST
    expect(blockTimes({ recurrence: daily, work_date, time_estimate: 90 }, config)).toEqual({ start_minute: 660, end_minute: 750 });
    expect(blockTimes({ work_date, time_estimate: 90 }, config)).toEqual({ start_minute: 540, end_minute: 600 });
    expect(blockTimes({ recurrence: daily, work_date: '2026-12-24T18:30:00.000Z' }, null)).toEqual({ start_minute: null, end_minute: null });
  });

  it('finds the next day for both ways a block can repeat', () => {
    const today = '2026-12-25';
    expect(nextBlockDate({ recurrence: daily }, null, today, true)).toBe('2026-12-26');
    expect(nextBlockDate({ recurrence: daily }, null, today, false)).toBe(today);
    expect(nextBlockDate({ recurrence: daily, recurrence_paused: true }, null, today, false)).toBeNull();
    expect(nextBlockDate({}, { ...config, recurrence: daily }, today, false)).toBe(today);
    expect(nextBlockDate({ work_date: '2026-12-27T19:00:00.000Z' }, config, today, false)).toBe('2026-12-28');
    expect(nextBlockDate({ work_date: '2026-12-20T05:00:00.000Z' }, config, today, false)).toBeNull();
  });

  it('adds sessions up under the parent block', () => {
    const totals = rollUpBlockRuns([
      { block_id: 'a', started_at: '2026-12-24T05:00:00Z', duration_seconds: 60 },
      { block_id: 'a', started_at: '2026-12-23T05:00:00Z', duration_seconds: 30 },
      { block_id: 'b', started_at: '2026-12-22T05:00:00Z', duration_seconds: 5 },
      // 00:10 IST on the 24th, still the 23rd in UTC.
      { block_id: 'c', started_at: '2026-12-23T18:40:00+00:00', duration_seconds: 7 },
    ], '2026-12-24');
    expect(totals.get('a')).toEqual({ sessions: 2, total_seconds: 90, today_seconds: 60, last_session_at: '2026-12-24T05:00:00Z' });
    expect(totals.get('b')).toMatchObject({ sessions: 1, today_seconds: 0 });
    expect(totals.get('c')?.today_seconds).toBe(7);
  });
});
