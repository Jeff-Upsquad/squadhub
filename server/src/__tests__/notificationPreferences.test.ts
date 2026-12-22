import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny in-memory stand-in for the two tables the route touches.
const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, channelAccess: true, sent: [] as string[] }));
const COLUMN_DEFAULTS: Record<string, any> = {
  notification_defaults: { channel_level: 'mentions', dm_level: 'all', thread_replies: true, mobile_push: true, desktop_push: true, silenced_categories: [] },
  notification_conversation_settings: { level: null, thread_replies: null, mobile_push: null, desktop_push: null },
};
vi.mock('../supabase', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const rows = (db.tables[table] ??= []);
      const filters: ((r: any) => boolean)[] = [];
      let columns = '*';
      let removing = false;
      let written: any = null;
      const pick = (r: any) => (columns === '*' ? r : Object.fromEntries(columns.split(', ').map((c) => [c, r[c]])));
      const matched = () => rows.filter((r) => filters.every((f) => f(r)));
      const q: any = {
        select(c: string) { columns = c; return q; },
        eq(k: string, v: any) { filters.push((r) => r[k] === v); return q; },
        in(k: string, v: any[]) { filters.push((r) => v.includes(r[k])); return q; },
        delete() { removing = true; return q; },
        upsert(patch: any, { onConflict }: { onConflict: string }) {
          const keys = onConflict.split(',');
          written = rows.find((r) => keys.every((k) => r[k] === patch[k]));
          if (written) Object.assign(written, patch);
          else rows.push((written = { ...COLUMN_DEFAULTS[table], ...patch }));
          return q;
        },
        single: async () => ({ data: pick(written), error: null }),
        maybeSingle: async () => ({ data: matched().map(pick)[0] ?? null, error: null }),
        then(done: any) {
          const hit = matched();
          if (removing) db.tables[table] = rows.filter((r) => !hit.includes(r));
          return Promise.resolve({ data: hit.map(pick), count: 0, error: null }).then(done);
        },
      };
      return q;
    },
  },
}));
vi.mock('../middleware/auth', () => ({ requireAuth: (req: any, _res: any, next: any) => { req.userId = 'me'; next(); } }));
vi.mock('../middleware/permissions', () => ({ checkResourceAccess: async () => (db.channelAccess ? 'member' : null) }));
vi.mock('../utils/dmAccess', () => ({ isDmParticipant: async () => true }));
vi.mock('../config', () => ({ config: { webPushVapidPublicKey: 'k', webPushVapidPrivateKey: 'k', webPushVapidSubject: 's' } }));
vi.mock('web-push', () => ({ default: { setVapidDetails: () => {}, sendNotification: async (s: any) => { db.sent.push(s.endpoint); } } }));

import router from '../routes/notification-preferences';
import { sendWebPush } from '../push/webPush';

const CH = '/channel/11111111-1111-4111-8111-111111111111';
const DM = '/dm/22222222-2222-4222-8222-222222222222';
let server: Server;
let base = '';
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, ...((await res.json()) as any) };
};
beforeAll(async () => {
  const app = express().use(express.json()).use('/', router);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { db.tables = {}; db.channelAccess = true; db.sent = []; });

describe('notification preferences API', () => {
  it('starts from the defaults, uncustomized', async () => {
    expect((await call('GET', CH)).data).toMatchObject({ customized: false, effective: { level: 'mentions', mobile_push: true } });
    expect((await call('GET', DM)).data.effective.level).toBe('all');
  });
  it('overrides one channel only, and resets', async () => {
    const saved = await call('PUT', CH, { mobile_push: false });
    expect(saved.data).toMatchObject({ customized: true, effective: { level: 'mentions', mobile_push: false, desktop_push: true } });
    expect((await call('GET', DM)).data.effective.mobile_push).toBe(true);
    expect((await call('DELETE', CH)).data).toMatchObject({ customized: false, effective: { mobile_push: true } });
    expect((await call('GET', CH)).data.customized).toBe(false);
  });
  it('keeps earlier choices when saving another', async () => {
    await call('PUT', CH, { level: 'all' });
    await call('PUT', CH, { desktop_push: false });
    expect((await call('GET', CH)).data.effective).toMatchObject({ level: 'all', desktop_push: false });
  });
  it('applies changed defaults to conversations that did not override them', async () => {
    await call('PUT', CH, { level: 'all' });
    await call('PUT', '', { channel_level: 'mute', mobile_push: false });
    expect((await call('GET', CH)).data.effective).toMatchObject({ level: 'all', mobile_push: false });
  });
  it('rejects bad input and conversations the user cannot see', async () => {
    expect((await call('PUT', CH, { level: 'loud' })).status).toBe(400);
    expect((await call('PUT', '', { user_id: 'someone-else' })).status).toBe(400);
    expect((await call('GET', '/channel/nope')).status).toBe(400);
    db.channelAccess = false;
    expect((await call('GET', CH)).status).toBe(403);
    expect((await call('PUT', CH, { level: 'all' })).status).toBe(403);
  });
});

describe('web push respects the device flags', () => {
  const n = { id: 'n', user_id: 'me', type: 'x', title: 't', body: null, reference_type: null, reference_id: null };
  it.each([
    [{}, ['pc', 'phone']],
    [{ push_mobile: false, push_desktop: true }, ['pc']],
    [{ push_mobile: true, push_desktop: false }, ['phone']],
    [{ push_mobile: false, push_desktop: false }, []],
  ])('%o', async (flags, want) => {
    db.tables.web_push_subscriptions = [
      { id: 1, user_id: 'me', endpoint: 'phone', device: 'mobile' },
      { id: 2, user_id: 'me', endpoint: 'pc', device: 'desktop' },
    ];
    await sendWebPush({ ...n, ...flags });
    expect(db.sent.sort()).toEqual(want);
  });
});
