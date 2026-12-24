import { describe, expect, it } from 'vitest';
import { buildTaskFeed } from '../lib/taskFeed';

const change = (id: string, created_at: string, event_type = 'field_change', new_value: unknown = null) => ({ id, created_at, event_type, new_value });

describe('Task feed', () => {
  it('interleaves comments, voice notes and changes, oldest first', () => {
    const feed = buildTaskFeed(
      [{ id: 'c1', created_at: '2026-12-02T10:00:00Z' }],
      [{ id: 'v1', uploaded_at: '2026-12-03T10:00:00Z', file_name: 'note.webm' }],
      // Newest first, with a UTC offset, as the server sends it.
      [change('a2', '2026-12-02T15:00:00+05:30'), change('a1', '2026-12-01T10:00:00Z', 'created')],
    );
    expect(feed.map((e) => e.id)).toEqual(['a1', 'a2', 'c1', 'v1']);
  });

  it('leaves out history lines for comments and voice notes already shown', () => {
    const feed = buildTaskFeed(
      [{ id: 'c1', created_at: '2026-12-02T10:00:00Z' }],
      [{ id: 'v1', uploaded_at: '2026-12-03T10:00:00Z', file_name: 'note.webm' }],
      [
        change('c1', '2026-12-02T10:00:00Z', 'comment'),
        change('a1', '2026-12-03T10:00:00Z', 'attachment_added', { name: 'note.webm' }),
        change('a2', '2026-12-04T10:00:00Z', 'attachment_added', { name: 'brief.pdf' }),
      ],
    );
    expect(feed.map((e) => e.id)).toEqual(['c1', 'v1', 'a2']);
  });
});
