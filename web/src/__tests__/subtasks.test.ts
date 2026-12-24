import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { backLabel, groupSubtasks, hoursMinutes, isPastDay, monthCells, moveToDay, refreshParentsOf, subtaskCode, subtaskPosition, timeByDay } from '../lib/subtasks';

const parent = {
  metadata: { subtask_sections: [{ id: 's1', title: 'QA' }] },
  subtasks: [
    { id: 'a', metadata: { subtask_section_id: 's1' } },
    { id: 'b', metadata: {} },
    { id: 'c', metadata: { subtask_section_id: 'deleted' } },
  ],
} as any;
const now = new Date(2026, 11, 23, 15, 0);

describe('subtasks', () => {
  it('lists loose subtasks first, including ones whose section is gone', () => {
    const { loose, sections } = groupSubtasks(parent);
    expect(loose.map((s) => s.id)).toEqual(['b', 'c']);
    expect(sections[0].subtasks.map((s) => s.id)).toEqual(['a']);
  });

  it('steps through siblings in the order they are shown and wraps', () => {
    expect(subtaskPosition(parent, 'a')).toEqual({ index: 3, total: 3, prev: 'c', next: 'b' });
    expect(subtaskPosition(parent, 'nope')).toBeNull();
  });

  it('keeps the time of day when a date moves', () => {
    const moved = new Date(moveToDay(new Date(2026, 11, 28), new Date(2026, 11, 20, 17, 30).toISOString()));
    expect([moved.getDate(), moved.getHours(), moved.getMinutes()]).toEqual([28, 17, 30]);
    expect(new Date(moveToDay(new Date(2026, 11, 28), null)).getHours()).toBe(0);
  });

  it('calls a date late only once its day has passed', () => {
    expect(isPastDay('2026-12-22', now)).toBe(true);
    expect(isPastDay('2026-12-23', now)).toBe(false);
    expect(isPastDay(null, now)).toBe(false);
  });

  it('draws whole weeks', () => {
    const cells = monthCells(2026, 11);
    expect(cells.length % 7).toBe(0);
    expect(cells[0].getDay()).toBe(0);
    expect(cells.some((d) => d.getMonth() === 11 && d.getDate() === 31)).toBe(true);
  });

  it('says when a snoozed subtask is back', () => {
    expect(backLabel(new Date(2026, 11, 23, 21).toISOString(), now)).toBe('9 PM');
    expect(backLabel(new Date(2026, 11, 24, 9).toISOString(), now)).toBe('tomorrow');
    expect(backLabel(new Date(2026, 11, 28, 9).toISOString(), now)).toBe('Dec 28');
  });

  it('adds running time to today', () => {
    const e = (d: number, s: number) => ({ started_at: new Date(2026, 11, d, 10).toISOString(), duration_seconds: s });
    const days = timeByDay([e(23, 60), e(21, 100), e(21, 20)], 5, now);
    expect(days.map((d) => [d.seconds, d.live])).toEqual([[65, true], [120, false]]);
  });

  it('formats codes and totals', () => {
    expect([subtaskCode(7), subtaskCode(null)]).toEqual(['SQ-007', '']);
    expect([hoursMinutes(0), hoursMinutes(3600), hoursMinutes(4500)]).toEqual(['0m', '1h', '1h 15m']);
  });

  it('refreshes only the parents that show the subtask', () => {
    const qc = new QueryClient();
    qc.setQueryData(['task', 'p'], parent);
    qc.setQueryData(['task', 'other'], { subtasks: [] });
    refreshParentsOf(qc, ['b']);
    expect(qc.getQueryState(['task', 'p'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['task', 'other'])?.isInvalidated).toBe(false);
  });
});
