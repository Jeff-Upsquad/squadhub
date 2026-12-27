import { describe, expect, it } from 'vitest';
import { formatApiFailure } from '@squadhub/shared';

describe('client API error messages', () => {
  it('shows an actionable task failure and the gateway reference for a non-JSON 502', () => {
    expect(formatApiFailure({
      method: 'post', path: '/api/pm/tasks', status: 502,
      body: '<html>Bad Gateway</html>', reference: 'btr30tzky',
    })).toBe("Couldn't confirm that the task was created. Check the list before trying again. Reference: btr30tzky");
  });

  it('keeps validation feedback and the server reference', () => {
    expect(formatApiFailure({
      status: 422, body: { error: 'Choose a future reminder time.', request_id: 'btr30tzky' },
    })).toBe('Choose a future reminder time. Reference: btr30tzky');
  });

  it('shows a connection message without inventing a reference', () => {
    expect(formatApiFailure({})).toBe('Could not reach SquadHub. Check your connection and try again.');
  });
});
