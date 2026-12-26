import { createServer } from 'node:http';
import { once } from 'node:events';
import { io as connect, type Socket } from 'socket.io-client';
import { expect, it, vi } from 'vitest';

const profiles = vi.hoisted(() => new Map([
  ['suspend-me', 'active'],
  ['jeff', 'active'],
  ['build-agent', 'active'],
]));

vi.mock('../config', () => ({ config: { nodeEnv: 'test' } }));
vi.mock('../push/chat', () => ({ sendChatPush: vi.fn() }));
vi.mock('../push/partnerPush', () => ({ sendPartnerPush: vi.fn() }));
vi.mock('../push/webPush', () => ({ sendWebPush: vi.fn() }));
vi.mock('../supabase', () => ({
  supabaseAuth: {
    auth: { getUser: async (token: string) => ({ data: { user: { id: token } } }) },
  },
  supabaseAdmin: {
    from: (table: string) => ({
      select: () => ({
        eq: (_column: string, id: string) => {
          const query = {
            abortSignal: () => query,
            maybeSingle: async () => ({ data: { status: profiles.get(id) } }),
            then: (resolve: (result: { data: unknown[] }) => void) => resolve({ data: [] }),
          };
          return query;
        },
        in: (column: string, ids: string[]) => ({
          neq: (_statusColumn: string, status: string) => ({
            abortSignal: async () => ({
              data: table === 'users'
                ? ids.filter(id => profiles.get(id) !== status).map(id => ({ [column]: id }))
                : [],
            }),
          }),
        }),
        or: async () => ({ data: [] }),
        order: () => ({
          limit: async () => ({ data: [] }),
          order: () => ({ limit: async () => ({ data: [] }) }),
        }),
        gt: () => ({
          order: () => ({ order: () => ({ limit: async () => ({ data: [] }) }) }),
        }),
      }),
    }),
  },
}));

import { setupSocketIO } from '../sockets';

it('disconnects a suspended account, rejects its valid token, and keeps active accounts connected', async () => {
  const http = createServer();
  const io = setupSocketIO(http);
  const clients: Socket[] = [];
  try {
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');

    for (const token of profiles.keys()) {
      clients.push(connect(`http://127.0.0.1:${address.port}`, {
        auth: { token }, reconnection: false, autoConnect: false,
      }));
    }
    await Promise.all(clients.map(client => {
      const connected = new Promise<void>((resolve, reject) => {
        client.once('connect', resolve);
        client.once('connect_error', reject);
      });
      client.connect();
      return connected;
    }));

    const [suspended, jeff, buildAgent] = clients;
    const disconnected = new Promise<string>(resolve => suspended.once('disconnect', resolve));
    profiles.set('suspend-me', 'suspended');
    expect(await disconnected).toBe('io server disconnect');

    const rejected = new Promise<Error>(resolve => suspended.once('connect_error', resolve));
    suspended.connect();
    expect(await rejected).toMatchObject({ message: 'SquadHub account unavailable' });
    expect(jeff.connected).toBe(true);
    expect(buildAgent.connected).toBe(true);
  } finally {
    clients.forEach(client => client.disconnect());
    await io.close();
  }
}, 12_000);
