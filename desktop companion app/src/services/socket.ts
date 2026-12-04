import { emit } from '@tauri-apps/api/event';
import { io, type Socket } from 'socket.io-client';
import { useAuthStore } from '../stores/authStore';
import { refreshTokens } from './auth';
import { refreshWorkspaceAccessToken, unified } from './workspace';
import { showNotification } from './notifications';

const SERVER_URL = 'https://api.squadhub.in';

let socket: Socket | null = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_DELAY = 30_000;

export function connectSocket(): Socket {
  const { accessToken, userId } = useAuthStore.getState();
  if (!accessToken) throw new Error('No access token');

  if (socket?.connected) return socket;

  socket?.disconnect();

  socket = io(SERVER_URL, {
    auth: { token: accessToken },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: MAX_RECONNECT_DELAY,
    reconnectionAttempts: Infinity,
  });

  socket.on('connect', () => {
    console.log('[socket] connected');
    reconnectAttempts = 0;
    window.dispatchEvent(new CustomEvent('socket-status', { detail: 'connected' }));
  });

  socket.on('disconnect', (reason) => {
    console.log('[socket] disconnected:', reason);
    window.dispatchEvent(new CustomEvent('socket-status', { detail: 'disconnected' }));
  });

  const connection = socket;
  connection.on('connect_error', async (err) => {
    console.warn('[socket] connect error:', err.message);
    reconnectAttempts++;

    if (err.message === 'Invalid token' || err.message === 'Authentication required') {
      if (unified) {
        try {
          const rejected = (connection.auth as { token: string }).token;
          const token = await refreshWorkspaceAccessToken(rejected, userId);
          if (token && socket === connection) {
            connection.auth = { token };
            connection.connect();
          }
        } catch {
          // A transient refresh error leaves the workspace session in place.
        }
        return;
      }
      const { refreshToken, updateTokens, logout } = useAuthStore.getState();
      if (!refreshToken) {
        logout();
        return;
      }

      try {
        const res = await refreshTokens(refreshToken);
        if (res.success && res.data) {
          await updateTokens(res.data.access_token, res.data.refresh_token);
          socket!.auth = { token: res.data.access_token };
          socket!.connect();
        } else {
          logout();
        }
      } catch {
        if (reconnectAttempts > 3) logout();
      }
    }
  });

  socket.on('new_notification', (notification) => {
    void showNotification(notification);
    if (notification.type === 'task_reminder') void emit('reminder:received', notification);
  });

  socket.on('notifications_read', payload => { void emit('reminder:read', payload); });

  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  window.dispatchEvent(new CustomEvent('socket-status', { detail: 'disconnected' }));
}

export function getSocket(): Socket | null {
  return socket;
}
