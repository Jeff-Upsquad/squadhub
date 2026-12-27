interface ApiFailureOptions {
  status?: number;
  body?: unknown;
  reference?: unknown;
  method?: string;
  path?: string;
  fallback?: string;
}

const taskNotConfirmed = "Couldn't confirm that the task was created. Check the list before trying again.";

export function formatApiFailure({ status, body, reference, method, path, fallback }: ApiFailureOptions): string {
  const envelope = typeof body === 'object' && body !== null
    ? body as { error?: unknown; request_id?: unknown }
    : {};
  const creatingTask = method?.toUpperCase() === 'POST' && /^\/(?:api\/)?pm\/tasks\/?(?:\?|$)/.test(path ?? '');
  const validation = typeof envelope.error === 'string' && /^[^<>\r\n]{1,240}$/.test(envelope.error)
    ? envelope.error.trim()
    : '';
  let message: string;
  if (status === undefined) {
    message = creatingTask ? taskNotConfirmed : 'Could not reach SquadHub. Check your connection and try again.';
  } else if (creatingTask && status >= 500) {
    message = taskNotConfirmed;
  } else if (status >= 500) {
    message = fallback ?? 'SquadHub could not complete this request. Please try again shortly.';
  } else {
    message = validation || fallback || ({
      401: 'Sign in again to continue.',
      403: "You don't have permission to do that.",
      404: 'This item could not be found.',
      429: 'Too many requests. Wait a moment and try again.',
    } as Record<number, string>)[status] || 'SquadHub could not complete this request.';
  }
  const requestId = [reference, envelope.request_id].find(value => typeof value === 'string' && /^[a-zA-Z0-9-]{8,36}$/.test(value));
  return requestId ? `${message} Reference: ${requestId}` : message;
}
