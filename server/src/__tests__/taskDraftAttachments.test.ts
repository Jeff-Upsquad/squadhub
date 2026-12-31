import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

// Files are uploaded while a task is still being written, then attached to it
// or thrown away. A user must only ever reach their own drafts.
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const TASK = '33333333-3333-4333-8333-333333333333';
const TASK_2 = '44444444-4444-4444-8444-444444444444';

const state = vi.hoisted(() => ({ rows: [] as any[], deleted: [] as string[], presigned: [] as any[] }));

vi.mock('../middleware/auth', () => ({ requireAuth: (req: any, _res: any, next: any) => { req.userId = '11111111-1111-4111-8111-111111111111'; next(); } }));
vi.mock('../middleware/userType', () => ({ requireUserType: () => (_q: any, _s: any, next: any) => next() }));
vi.mock('../middleware/permissions', () => ({ checkResourceAccess: async () => 'member', meetsAccessLevel: () => true }));
vi.mock('../utils/taskActivity', () => ({ logTaskActivity: async () => {} }));
vi.mock('../config', () => ({ config: { r2PublicUrl: 'https://files.test', r2BucketName: 'b' } }));
vi.mock('../r2', () => ({
  TASK_ATTACHMENT_MAX_BYTES: 1000,
  r2Client: {},
  taskDraftPrefix: (id: string) => `tasks/drafts/${id}/`,
  generateTaskUploadUrl: async (target: any) => { state.presigned.push(target); return { uploadUrl: 'https://put.test', objectKey: 'k', publicUrl: 'p' }; },
  headR2Object: async () => ({ contentLength: 10, contentType: 'image/png' }),
  deleteR2Object: async (key: string) => { state.deleted.push(key); },
}));
vi.mock('../supabase', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      let key: string | undefined;
      let inserted: any;
      const q: any = {
        select: () => q,
        eq: (column: string, value: string) => { if (column === 'object_key') key = value; return q; },
        limit: async () => ({ data: state.rows.filter((r) => r.object_key === key), error: null }),
        insert: (row: any) => { inserted = row; state.rows.push(row); return q; },
        single: async () => ({ data: table === 'tasks' ? { list_id: 'list' } : inserted, error: null }),
      };
      return q;
    },
  },
}));

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/pm', (await import('../routes/pm/task-attachments')).default);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as any).port}/pm/task-attachments`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => { state.rows = []; state.deleted = []; state.presigned = []; });

const post = async (path: string, body: object) => {
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any };
};
const confirm = (task_id: string, object_key: string) => post('/confirm', { task_id, object_key, file_name: 'a.png', mime_type: 'image/png' });
const mine = `tasks/drafts/${ME}/x_a.png`;
const theirs = `tasks/drafts/${OTHER}/x_a.png`;

describe('draft task attachments', () => {
  it('uploads without a task into the caller’s own drafts', async () => {
    const res = await post('/presign', { filename: 'a.png', content_type: 'image/png', file_size: 10 });
    expect(res.status).toBe(200);
    expect(state.presigned).toEqual([{ draftOf: ME }]);
  });

  it('attaches a draft once, and repeating the request adds nothing', async () => {
    expect((await confirm(TASK, mine)).status).toBe(200);
    expect((await confirm(TASK, mine)).status).toBe(200);
    expect(state.rows).toHaveLength(1);
    expect((await confirm(TASK_2, mine)).status).toBe(400);
  });

  it('refuses another user’s draft', async () => {
    expect((await confirm(TASK, theirs)).status).toBe(400);
    expect((await post('/draft/discard', { object_key: theirs })).status).toBe(400);
    expect((await post('/draft/discard', { object_key: `tasks/${TASK}/1_a.png` })).status).toBe(400);
    expect(state.deleted).toEqual([]);
  });

  it('deletes a discarded draft, but never one that was attached', async () => {
    expect((await post('/draft/discard', { object_key: mine })).body.data).toEqual({ deleted: true });
    expect(state.deleted).toEqual([mine]);
    await confirm(TASK, mine);
    expect((await post('/draft/discard', { object_key: mine })).body.data).toEqual({ deleted: false });
    expect(state.deleted).toEqual([mine]);
  });
});
