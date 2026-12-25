import { describe, expect, it } from 'vitest';
import type { HomeCard, Task } from '@squadhub/shared';
import type { MyTasksBuckets } from '../hooks/useMyTasksSummary';
import { homeCardTasks } from '../lib/homeCards';

const task = (id: string, home_cards?: HomeCard[]) => ({ id, home_cards }) as Task;
const ids = (tasks: Task[]) => tasks.map((t) => t.id);

const data: MyTasksBuckets = {
  overdue: [task('late'), task('late-hidden', ['today', 'all'])],
  today: [task('now'), task('now-hidden', ['overdue']), task('now-only', ['today'])],
  tomorrow: [task('next', ['tomorrow'])],
  upcoming: [], later: [task('later')], focused: [],
};

describe('My Home cards', () => {
  it('leaves a repeating task out of the cards it was not chosen for', () => {
    expect(ids(homeCardTasks(data, 'overdue'))).toEqual(['late']);
    expect(ids(homeCardTasks(data, 'today'))).toEqual(['now', 'now-only']);
    expect(ids(homeCardTasks(data, 'tomorrow'))).toEqual(['next']);
  });

  it('applies the All tasks choice on its own', () => {
    expect(ids(homeCardTasks(data, 'all'))).toEqual(['late', 'late-hidden', 'now', 'later']);
  });

  it('is empty while loading', () => {
    expect(homeCardTasks(undefined, 'today')).toEqual([]);
  });
});
