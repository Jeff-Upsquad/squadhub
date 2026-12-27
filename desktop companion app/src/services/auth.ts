import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { formatApiFailure } from '@squadhub/shared';

const API_URL = 'https://api.squadhub.in';

export class DesktopAuthError extends Error {}

interface LoginResponse {
  success: boolean;
  data?: {
    access_token: string;
    refresh_token: string;
    user: {
      id: string;
      email: string;
      display_name: string;
      user_type?: string;
    };
  };
  error?: string;
}

interface RefreshResponse {
  success: boolean;
  data?: {
    access_token: string;
    refresh_token: string;
  };
  error?: string;
}

async function authRequest<T>(path: string, payload: Record<string, string>): Promise<T> {
  const options = { path, method: 'POST', fallback: "Couldn't sign you in. Try again shortly." };
  let res: Response;
  try {
    res = await tauriFetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new DesktopAuthError(formatApiFailure(options));
  }
  const body = await res.json().catch(() => null);
  if (res.ok && body?.success) return body as T;
  const error = formatApiFailure({ ...options, status: res.status, body, reference: res.headers.get('X-Request-ID') });
  if (res.status >= 500) throw new DesktopAuthError(error);
  return { success: false, error } as T;
}

export function login(email: string, password: string): Promise<LoginResponse> {
  return authRequest('/auth/login', { email, password });
}

export function refreshTokens(refreshToken: string): Promise<RefreshResponse> {
  return authRequest('/auth/refresh', { refresh_token: refreshToken });
}
