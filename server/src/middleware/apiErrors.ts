import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';

export function logApiError(req: Request, error: unknown) {
  console.error('API failure', {
    requestId: req.res?.getHeader('X-Request-ID'),
    method: req.method,
    route: req.route?.path,
    error,
  });
}

export const apiErrors: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  res.setHeader('X-Request-ID', requestId);
  const json = res.json.bind(res);

  res.json = (body) => {
    if (res.statusCode < 500) return json(body);

    logApiError(req, body?.error);
    const creatingTask = req.method === 'POST' && req.path === '/tasks' && req.baseUrl === '/pm';
    return json({
      success: false,
      code: creatingTask ? 'TASK_CREATE_FAILED' : 'SERVICE_ERROR',
      error: creatingTask
        ? "Couldn't confirm that the task was created. Check the list before trying again."
        : 'SquadHub could not complete this request. Please try again shortly.',
      request_id: requestId,
    });
  };
  next();
};
