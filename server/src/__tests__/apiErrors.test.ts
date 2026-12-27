import { once } from 'node:events';
import express from 'express';
import { expect, it, vi } from 'vitest';
import { apiErrors, logApiError } from '../middleware/apiErrors';

it('returns a support reference while keeping the task creation failure in server logs', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  const tasks = express.Router();
  const cause = new Error('Database connection closed');
  app.use(apiErrors);
  tasks.post('/tasks', (req, res) => {
    logApiError(req, cause);
    res.status(500).json({ success: false, error: cause.message });
  });
  tasks.post('/validation', (_req, res) => {
    res.status(422).json({ success: false, code: 'REMINDER_SCHEDULE_REQUIRED', suggested_date: null });
  });
  app.use('/pm', tasks);

  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server port');
    const baseUrl = `http://127.0.0.1:${address.port}/pm`;
    const failed = await fetch(`${baseUrl}/tasks`, { method: 'POST' });
    const body = await failed.json();
    const requestId = failed.headers.get('X-Request-ID');

    expect(failed.status).toBe(500);
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).toMatchObject({ success: false, code: 'TASK_CREATE_FAILED', request_id: requestId });
    expect(body).toHaveProperty('error', "Couldn't confirm that the task was created. Check the list before trying again.");
    expect(log).toHaveBeenCalledWith('API failure', expect.objectContaining({ requestId, error: cause }));

    const validation = await fetch(`${baseUrl}/validation`, { method: 'POST' });
    expect(validation.status).toBe(422);
    expect(await validation.json()).toEqual({
      success: false, code: 'REMINDER_SCHEDULE_REQUIRED', suggested_date: null,
    });
  } finally {
    server.close();
    log.mockRestore();
  }
});
