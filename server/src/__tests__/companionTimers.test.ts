import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { installCompanionTimers } from '../sockets/companionTimers';
import { planDetachedTimerStep, remainingBrowserShare } from '../utils/detachedTimerPlan';
import type { CompanionTaskTimer, CompanionTimerReply, CompanionTimerSnapshot, CompanionTimerSegment } from '@squadhub/shared';

let http: HttpServer;
let server: Server;
let url: string;
let clients: Socket[];
const saveDisconnected = vi.fn(async (_userId: string, _timer: CompanionTaskTimer) => ({ success: true }));
const saveSegment = vi.fn(async (_userId: string, segment: CompanionTimerSegment, taskId: string) => ({
  reply: { success: true },
  segment: { startedAt: Date.now(), timers: segment.timers.filter(t => t.taskId !== taskId) },
  stoppedSessions: segment.timers.filter(t => t.taskId === taskId).map(t => t.sessionId),
}));
const timer: CompanionTaskTimer = {
  taskId: randomUUID(), taskTitle: 'Review comps', listId: randomUUID(), status: 'running',
  elapsedSeconds: 1799, sampledAt: Date.now(), sessionId: 'session-1',
};
const state = (socket: Socket) => new Promise<CompanionTimerSnapshot>(resolve => socket.once('companion_timer_state', resolve));
async function client(userId: string) {
  const socket = connect(url, { auth: { userId }, transports: ['websocket'], forceNew: true });
  clients.push(socket);
  await new Promise<void>(resolve => socket.on('connect', resolve));
  return socket;
}
async function publish(socket: Socket, timers = [timer]) {
  const next = state(socket);
  socket.emit('companion_timer_watch');
  await next;
  const update = state(socket);
  socket.emit('companion_timer_publish', timers);
  return update;
}
function control(socket: Socket, taskId = timer.taskId, requestId = randomUUID()) {
  return new Promise<CompanionTimerReply>(resolve => socket.emit('companion_timer_control', { requestId, action: 'stop', taskId }, resolve));
}
beforeEach(async () => {
  clients = [];
  http = createServer();
  server = new Server(http);
  server.use((socket, next) => { (socket as any).userId = socket.handshake.auth.userId; next(); });
  saveDisconnected.mockClear();
  saveSegment.mockClear();
  installCompanionTimers(server, 100, saveDisconnected, saveSegment);
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(http.address() as any).port}`;
});
afterEach(async () => {
  clients.forEach(socket => socket.disconnect());
  await new Promise<void>(resolve => server.close(() => resolve()));
});

describe('authenticated companion task timer relay', () => {
  it('passes a start for an untimed task to the browser, but not other actions', async () => {
    const browser = await client('alice');
    const companion = await client('alice');
    await publish(browser);
    const untimed = randomUUID();
    browser.on('companion_timer_command', (command, reply) => reply({ success: command.action === 'start' && command.taskId === untimed }));
    const send = (action: string) => new Promise<CompanionTimerReply>(resolve =>
      companion.emit('companion_timer_control', { requestId: randomUUID(), action, taskId: untimed }, resolve));
    expect(await send('start')).toEqual({ success: true });
    expect((await send('resume')).success).toBe(false);
  });

  it('keeps timer titles and control isolated to the authenticated user', async () => {
    const owner = await client('alice');
    await publish(owner);
    const stranger = await client('bob');
    const snapshot = state(stranger);
    stranger.emit('companion_timer_watch');
    expect(await snapshot).toEqual({ available: false, timers: [] });
    expect((await control(stranger)).success).toBe(false);
  });
  it('executes a stop in only one browser and reuses its result on retries', async () => {
    const first = await client('alice');
    const second = await client('alice');
    await publish(first);
    await publish(second);
    let executions = 0;
    for (const socket of [first, second]) socket.on('companion_timer_command', (_command, reply) => {
      executions++;
      reply({ success: true });
    });
    const companion = await client('alice');
    const id = randomUUID();
    const results = await Promise.all([control(companion, timer.taskId, id), control(companion, timer.taskId, id)]);
    expect(results).toEqual([{ success: true }, { success: true }]);
    expect(executions).toBe(1);
  });
  it('does not resurrect a stopped session from a delayed peer snapshot', async () => {
    const first = await client('alice');
    const peer = await client('alice');
    await publish(first);
    await publish(peer);
    await publish(first, []);
    expect(await publish(peer)).toEqual({ available: true, timers: [] });
  });
  it('keeps a timer on a list-less task visible instead of dropping the publish', async () => {
    // The web sends `listId: task.list_id || ''`; one invalid timer used to
    // invalidate the whole array and unregister the browser as publisher.
    const owner = await client('alice');
    await publish(owner);
    const update = state(owner);
    owner.emit('companion_timer_publish', [{ ...timer, listId: '' }]);
    const snapshot = await update;
    expect(snapshot.available).toBe(true);
    expect(snapshot.timers).toEqual([{ ...timer, listId: '' }]);
  });
  it('still rejects structurally invalid publishes without registering the socket', async () => {
    const owner = await client('alice');
    const next = state(owner);
    owner.emit('companion_timer_watch');
    expect(await next).toEqual({ available: false, timers: [] });
    const afterInvalid = state(owner);
    owner.emit('companion_timer_publish', [{ ...timer, taskId: 'not-a-uuid' }]);
    // A dropped publish emits nothing; give the server a beat to prove it.
    const silence = await Promise.race([afterInvalid, new Promise(r => setTimeout(() => r('silence'), 250))]);
    expect(silence).toBe('silence');
    expect((await control(owner)).success).toBe(false);
  });
  it('rejects stale task selections without sending a command', async () => {
    const owner = await client('alice');
    await publish(owner);
    let executions = 0;
    owner.on('companion_timer_command', () => executions++);
    const companion = await client('alice');
    expect((await control(companion, randomUUID())).success).toBe(false);
    expect(executions).toBe(0);
  });
  it('saves a disconnected solo timer once and isolates it from other users', async () => {
    const owner = await client('alice');
    const solo = { ...timer, exclusiveSegmentStartedAt: timer.sampledAt - 1799_000 };
    await publish(owner, [solo]);
    const companion = await client('alice');
    const initial = state(companion);
    companion.emit('companion_timer_watch');
    await initial;
    const offline = state(companion);
    owner.disconnect();
    await offline;

    const stranger = await client('bob');
    expect((await control(stranger)).success).toBe(false);
    expect((await control(companion)).success).toBe(true);
    expect((await control(companion)).success).toBe(true);
    expect(saveDisconnected).toHaveBeenCalledExactlyOnceWith('alice', solo);
  });
  it('stops detached parallel timers one at a time and advances the surviving segment', async () => {
    const owner = await client('alice');
    const second = { ...timer, taskId: randomUUID(), sessionId: 'session-2' };
    const startedAt = timer.sampledAt - 60_000;
    const frame = { startedAt, timers: [timer, second].map(t => ({
      taskId: t.taskId, sessionId: t.sessionId, expiresAt: startedAt + 8 * 3600_000,
    })) };
    await publish(owner);
    const updated = state(owner);
    owner.emit('companion_timer_publish', [timer, second], frame);
    await updated;
    const companion = await client('alice');
    const initial = state(companion);
    companion.emit('companion_timer_watch');
    await initial;
    const offline = state(companion);
    owner.disconnect();
    await offline;
    expect((await control(companion, timer.taskId)).success).toBe(true);
    expect((await control(companion, second.taskId)).success).toBe(true);
    expect(saveSegment.mock.calls[1]?.[1].timers.map(t => t.taskId)).toEqual([second.taskId]);
    expect(saveSegment.mock.calls[1]?.[1].startedAt).toBeGreaterThan(startedAt);
  });
  it('reports disconnects and never claims that an unacknowledged stop succeeded', async () => {
    const owner = await client('alice');
    await publish(owner);
    const companion = await client('alice');
    expect((await control(companion)).success).toBe(false);
    const initial = state(companion);
    companion.emit('companion_timer_watch');
    await initial;
    const offline = state(companion);
    owner.disconnect();
    expect(await offline).toEqual({ available: false, timers: [] });
    expect((await control(companion)).success).toBe(false);
  });
});

describe('detached segment allocation', () => {
  const timers = [
    { taskId: 'first', sessionId: 'a', expiresAt: 7_000 },
    { taskId: 'second', sessionId: 'b', expiresAt: 20_000 },
  ];
  it('splits seconds equally and gives the first timer the rounding remainder', () => {
    const result = planDetachedTimerStep({ startedAt: 1_000, timers }, 'second', 6_500);
    expect(result.shares.map(share => share.seconds)).toEqual([3, 2]);
    expect(result.stoppedIds).toEqual(['second']);
  });
  it('closes expired timers at the cap before advancing the remaining segment', () => {
    const result = planDetachedTimerStep({ startedAt: 1_000, timers }, 'second', 10_000);
    expect(result.end).toBe(7_000);
    expect(result.stoppedIds).toEqual(['first']);
    expect(result.shares.map(share => share.seconds)).toEqual([3, 3]);
  });
  it('keeps a surviving timer\'s time when the browser saves after phone stops', async () => {
    const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
    const stops = new Map([
      [iso(0), { stopped_at: iso(60), stopped_task_ids: ['first'] }],
      [iso(60), { stopped_at: iso(100), stopped_task_ids: ['second'] }],
    ]);
    const save = (taskId: string) => remainingBrowserShare(
      { taskId, startedAt: iso(0), stoppedAt: iso(160), seconds: 53, timers: 3 },
      async start => stops.get(start) ?? null);
    expect(await save('first')).toBeNull();
    expect(await save('second')).toBeNull();
    expect(await save('third')).toEqual({ startedAt: iso(100), seconds: 60 });
    stops.clear();
    expect(await save('third')).toEqual({ startedAt: iso(0), seconds: 53 });
  });
});
