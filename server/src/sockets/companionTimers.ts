import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import type { CompanionTaskTimer, CompanionTimerCommand, CompanionTimerReply, CompanionTimerSegment } from '@squadhub/shared';

const timersSchema = z.array(z.object({
  // Tasks can live outside any list; the web sends `task.list_id || ''` then.
  // Requiring a UUID here silently dropped the whole publish, leaving the
  // companion stuck on "Connect your task timers" for list-less tasks.
  taskId: z.string().uuid(), taskTitle: z.string().max(500),
  listId: z.string().uuid().or(z.literal('')),
  listName: z.string().max(500).optional(), estimateSeconds: z.number().finite().nonnegative().optional(),
  status: z.enum(['running', 'paused']), elapsedSeconds: z.number().finite().nonnegative(),
  sampledAt: z.number().finite().nonnegative(), sessionId: z.string().max(100),
  exclusiveSegmentStartedAt: z.number().int().nonnegative().optional(),
})).max(100);
const commandSchema = z.object({
  requestId: z.string().uuid(), action: z.enum(['start', 'pause', 'resume', 'stop', 'pause_all']),
  taskId: z.string().uuid().optional(),
  sessionId: z.string().max(100).optional(),
}).refine(c => c.action === 'pause_all' || !!c.taskId);

const segmentSchema = z.object({
  startedAt: z.number().int().nonnegative(),
  timers: z.array(z.object({
    taskId: z.string().uuid(), sessionId: z.string().max(100), expiresAt: z.number().int().nonnegative(),
  })).min(1).max(6),
});

function activeSegment(raw: unknown, timers: CompanionTaskTimer[]): CompanionTimerSegment | undefined {
  const parsed = segmentSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const frame = parsed.data;
  const running = timers.filter(timer => timer.status === 'running');
  if (running.length !== frame.timers.length || new Set(frame.timers.map(t => t.taskId)).size !== running.length) return undefined;
  return frame.timers.every(t => {
    const published = running.find(r => r.taskId === t.taskId && r.sessionId === t.sessionId);
    return published && frame.startedAt <= published.sampledAt && published.sampledAt <= Date.now() + 60_000 &&
      t.expiresAt > frame.startedAt && t.expiresAt <= frame.startedAt + 8 * 60 * 60_000;
  }) ? frame : undefined;
}

/** Relay only within the authenticated user's sockets. One browser executes each
 * command; broadcasting a stop to every tab would log the same segment twice. */
export function installCompanionTimers(
  io: Server<any, any>,
  commandTimeoutMs = 12_000,
  saveDisconnected?: (userId: string, timer: CompanionTaskTimer) => Promise<CompanionTimerReply>,
  saveDetachedSegment?: (userId: string, segment: CompanionTimerSegment, taskId: string) => Promise<{
    reply: CompanionTimerReply; segment: CompanionTimerSegment; stoppedSessions: string[];
  }>,
) {
  const retained = new Map<string, CompanionTaskTimer>();
  const detachedSegments = new Map<string, { segment: CompanionTimerSegment; timers: CompanionTaskTimer[] }>();
  const detachedStops = new Map<string, Map<string, number>>();
  const stoppedDetached = new Map<string, CompanionTaskTimer>();
  const publishers = new Map<string, Map<string, { socket: Socket; timers: CompanionTaskTimer[]; at: number; segment?: CompanionTimerSegment }>>();
  const replies = new Map<string, Map<string, Promise<CompanionTimerReply>>>();
  const busy = new Set<string>();
  const owners = new Map<string, string>();
  const seenSessions = new Map<string, Set<string>>();
  const dropLoggedAt = new Map<string, number>();
  const ownerCounts = new Map<string, number>();
  const room = (userId: string) => `companion_timers:${userId}`;
  const owner = (userId: string) => {
    const pinned = publishers.get(userId)?.get(owners.get(userId) || '');
    if (pinned?.socket.connected && Date.now() - pinned.at < 90_000) return pinned;
    return [...(publishers.get(userId)?.values() || [])]
    .filter(p => p.socket.connected && Date.now() - p.at < 90_000)
    .sort((a, b) => Number(b.timers.length > 0) - Number(a.timers.length > 0) || b.at - a.at)[0];
  };
  const publish = (userId: string) => {
    const current = owner(userId);
    // Log relay-state transitions only: publisher appearing/leaving or its
    // timer count changing. A steady 10s publish stream must not spam logs.
    const count = current ? current.timers.length : -1;
    if (count !== ownerCounts.get(userId)) {
      ownerCounts.set(userId, count);
      console.log(`[companion] relay state: user ${userId} → ${current
        ? `${current.timers.length} timer(s) from socket ${current.socket.id}`
        : 'no publisher'}`);
    }
    if (current) {
      const running = current.timers.filter(timer => timer.status === 'running');
      const stoppedSessions = detachedStops.get(userId);
      const frame = current.segment;
      if (!frame) detachedSegments.delete(userId);
      else if (frame.timers.every(timer => !stoppedSessions?.has(timer.sessionId))) {
        detachedSegments.set(userId, { segment: frame, timers: running });
      }
      const solo = running.length === 1 ? running[0] : undefined;
      if (solo?.exclusiveSegmentStartedAt != null &&
          solo.exclusiveSegmentStartedAt <= solo.sampledAt &&
          solo.sampledAt <= Date.now() + 60_000 &&
          stoppedDetached.get(userId)?.sessionId !== solo.sessionId) retained.set(userId, solo);
      else retained.delete(userId);
    }
    const cached = retained.get(userId);
    const stopped = stoppedDetached.get(userId);
    const detachment = detachedSegments.get(userId);
    const stoppedSessions = detachedStops.get(userId);
    io.to(room(userId)).emit('companion_timer_state', {
      available: !!current,
      timers: current?.timers || [],
      ...(cached && !current ? { detachedTimer: cached } : {}),
      ...(stopped ? { stoppedSessionId: stopped.sessionId } : {}),
      ...(detachment && !current ? { detachedTimers: detachment.timers } : {}),
      ...(stoppedSessions?.size ? { stoppedSessionIds: [...stoppedSessions.keys()] } : {}),
    });
  };

  io.on('connection', (socket: Socket) => {
    const userId = (socket as Socket & { userId: string }).userId;
    if (!userId) return;
    socket.on('companion_timer_watch', () => {
      void socket.join(room(userId));
      console.log(`[companion] watcher joined: user ${userId} socket ${socket.id}`);
      publish(userId);
    });
    socket.on('companion_timer_publish', (raw: unknown, rawSegment?: unknown) => {
      const parsed = timersSchema.safeParse(raw);
      if (!parsed.success) {
        // A dropped publish makes the user's companion claim the browser is
        // closed. Surface why, rate-limited — publishes retry every 10s.
        const at = Date.now();
        if (at - (dropLoggedAt.get(userId) || 0) > 60_000) {
          dropLoggedAt.set(userId, at);
          console.warn(`[companion] dropped invalid timer publish from ${userId}:`,
            parsed.error.issues[0]?.path.join('.') || 'payload', parsed.error.issues[0]?.message);
        }
        return;
      }
      if (!publishers.has(userId)) publishers.set(userId, new Map());
      const prior = owner(userId);
      const seen = seenSessions.get(userId) || new Set<string>();
      const hasNewSession = parsed.data.some(timer => !seen.has(timer.sessionId));
      if (!prior || (!prior.timers.length && hasNewSession)) owners.set(userId, socket.id);
      parsed.data.forEach(timer => seen.add(timer.sessionId));
      while (seen.size > 200) seen.delete(seen.values().next().value!);
      seenSessions.set(userId, seen);
      publishers.get(userId)!.set(socket.id, {
        socket, timers: parsed.data, at: Date.now(), segment: activeSegment(rawSegment, parsed.data),
      });
      publish(userId);
    });
    const unpublish = () => {
      publishers.get(userId)?.delete(socket.id);
      if (!publishers.get(userId)?.size) { publishers.delete(userId); owners.delete(userId); seenSessions.delete(userId); replies.delete(userId); }
      publish(userId);
    };
    socket.on('companion_timer_unpublish', unpublish);
    socket.on('disconnect', unpublish);
    socket.on('companion_timer_control', async (raw: unknown, reply: unknown) => {
      if (typeof reply !== 'function') return;
      const respond = reply as (result: CompanionTimerReply) => void;
      const parsed = commandSchema.safeParse(raw);
      if (!parsed.success) { respond({ success: false, error: 'Invalid timer action.' }); return; }
      const command: CompanionTimerCommand = parsed.data;
      const existing = replies.get(userId)?.get(command.requestId);
      if (existing) { respond(await existing); return; }
      const current = owner(userId);
      if (!current) {
        const detachment = detachedSegments.get(userId);
        const target = detachment?.segment.timers.find(t => t.taskId === command.taskId &&
          (!command.sessionId || t.sessionId === command.sessionId));
        if (command.action === 'stop' && command.sessionId && detachedStops.get(userId)?.has(command.sessionId)) {
          respond({ success: true });
          return;
        }
        if (detachment && target && saveDetachedSegment && command.action === 'stop') {
          if (busy.has(userId)) { respond({ success: false, error: 'A timer action is still in progress.' }); return; }
          busy.add(userId);
          try {
            const result = await saveDetachedSegment(userId, detachment.segment, target.taskId);
            if (result.stoppedSessions.length) {
              const stoppedIds = new Set(result.stoppedSessions);
              const recent = detachedStops.get(userId) || new Map<string, number>();
              for (const session of stoppedIds) recent.set(session, Date.now());
              detachedStops.set(userId, recent);
              if (detachedSegments.get(userId) === detachment) {
                const timers = detachment.timers.filter(timer => !stoppedIds.has(timer.sessionId));
                if (timers.length) detachedSegments.set(userId, { segment: result.segment, timers });
                else detachedSegments.delete(userId);
              }
              retained.delete(userId);
              publish(userId);
            }
            respond(result.reply);
          } catch (error) {
            console.error('[companion] detached segment save failed', error);
            respond({ success: false, error: 'Could not save this timer segment. Try again.' });
          } finally {
            busy.delete(userId);
          }
          return;
        }
        const timer = retained.get(userId);
        if (!timer && command.action === 'stop' && stoppedDetached.get(userId)?.taskId === command.taskId && (!command.sessionId || stoppedDetached.get(userId)?.sessionId === command.sessionId)) {
          respond({ success: true });
          return;
        }
        if (!timer || !saveDisconnected || timer.taskId !== command.taskId || (command.sessionId && timer.sessionId !== command.sessionId) || command.action !== 'stop') {
          respond({ success: false, error: 'Open SquadHub in your browser to control task timers.' });
          return;
        }
        if (busy.has(userId)) { respond({ success: false, error: 'A timer action is still in progress.' }); return; }
        busy.add(userId);
        try {
          const result = await saveDisconnected(userId, timer);
          if (result.success) {
            stoppedDetached.set(userId, timer);
            if (retained.get(userId) === timer) retained.delete(userId);
            publish(userId);
          }
          respond(result);
        } catch (error) {
          console.error('[companion] detached timer save failed', error);
          respond({ success: false, error: 'Could not save this timer. Try again.' });
        } finally {
          busy.delete(userId);
        }
        return;
      }
      if (busy.has(userId)) { respond({ success: false, error: 'A timer action is still in progress.' }); return; }
      if (command.taskId && command.action !== 'start' && !current.timers.some(t => t.taskId === command.taskId && (!command.sessionId || t.sessionId === command.sessionId))) {
        respond({ success: false, error: 'This task timer has changed. Try again.' }); return;
      }
      busy.add(userId);
      const result = new Promise<CompanionTimerReply>(resolve => {
        current.socket.timeout(commandTimeoutMs).emit('companion_timer_command', command,
          (error: Error | null, value: CompanionTimerReply) => {
            busy.delete(userId);
            resolve(error ? { success: false, error: 'The browser did not respond. Check SquadHub before retrying.' }
              : { success: value?.success === true, ...(value?.error ? { error: String(value.error).slice(0, 300) } : {}) });
          });
      });
      if (!replies.has(userId)) replies.set(userId, new Map());
      const cache = replies.get(userId)!;
      cache.set(command.requestId, result);
      // Bounded retry cache; duplicate requests reuse the original result.
      if (cache.size > 50) cache.delete(cache.keys().next().value!);
      respond(await result);
    });
  });
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [userId, detachment] of detachedSegments) {
      if (detachment.segment.timers.every(timer => timer.expiresAt <= now)) detachedSegments.delete(userId);
    }
    for (const [userId, sessions] of detachedStops) {
      for (const [sessionId, stoppedAt] of sessions) {
        if (now - stoppedAt >= 8 * 60 * 60_000) sessions.delete(sessionId);
      }
      if (!sessions.size) detachedStops.delete(userId);
    }
    for (const collection of [retained, stoppedDetached]) {
      for (const [userId, timer] of collection) {
        if (now >= (timer.exclusiveSegmentStartedAt ?? 0) + 8 * 60 * 60_000) collection.delete(userId);
      }
    }
    for (const [userId, clients] of publishers) {
      for (const [id, client] of clients) if (Date.now() - client.at >= 90_000) clients.delete(id);
      if (!clients.size) { publishers.delete(userId); replies.delete(userId); owners.delete(userId); seenSessions.delete(userId); }
      publish(userId);
    }
  }, 15_000);
  sweep.unref();
  io.engine.on('close', () => clearInterval(sweep));
}
