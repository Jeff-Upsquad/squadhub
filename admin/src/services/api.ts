import { formatApiFailure } from '@squadhub/shared';
import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import { useAuthStore } from '../stores/authStore';

// Extend axios request config to track retry attempts
interface RetriableConfig extends AxiosRequestConfig {
  _retried?: boolean;
}

// API client configured to talk to our backend
const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
});

// Shared in-flight refresh promise so concurrent 401s trigger exactly one /auth/refresh.
let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  const { refreshToken, updateTokens, logout } = useAuthStore.getState();
  if (!refreshToken) {
    logout();
    return null;
  }

  refreshPromise = (async () => {
    try {
      // Use bare axios (not `api`) to avoid recursion through the interceptor.
      const res = await axios.post('/api/auth/refresh', { refresh_token: refreshToken });
      const newAccess = res.data?.data?.access_token as string | undefined;
      const newRefresh = res.data?.data?.refresh_token as string | undefined;
      if (!newAccess || !newRefresh) {
        logout();
        return null;
      }
      updateTokens(newAccess, newRefresh);
      return newAccess;
    } catch {
      logout();
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

// Attach auth token to every request
api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle 401 — attempt a one-shot refresh+retry; logout only if refresh fails.
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as RetriableConfig | undefined;
    const status = error.response?.status;

    if (status !== 401 || !original) {
      return Promise.reject(error);
    }

    const url = original.url || '';
    if (url.includes('/auth/refresh') || url.includes('/auth/login')) {
      useAuthStore.getState().logout();
      return Promise.reject(error);
    }

    if (original._retried) {
      useAuthStore.getState().logout();
      return Promise.reject(error);
    }

    const newToken = await refreshAccessToken();
    if (!newToken) {
      return Promise.reject(error);
    }

    original._retried = true;
    original.headers = { ...(original.headers || {}), Authorization: `Bearer ${newToken}` };
    return api.request(original);
  },
);

const formattedErrors = new WeakSet<AxiosError>();

api.interceptors.response.use(undefined, (error: unknown) => {
  if (!axios.isAxiosError(error) || axios.isCancel(error) || formattedErrors.has(error)) return Promise.reject(error);
  formattedErrors.add(error);

  const { response, config } = error;
  const message = formatApiFailure({
    status: response?.status,
    body: response?.data,
    reference: response?.headers['x-request-id'],
    method: config?.method,
    path: config?.url,
  });
  error.message = message;
  if (response) {
    const data = response.data;
    response.data = typeof data === 'object' && data !== null && !Array.isArray(data)
      ? { ...data, error: message }
      : { success: false, error: message };
  }
  return Promise.reject(error);
});

export default api;
