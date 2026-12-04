import { loadWorkspaceSession, signOutWorkspace, unified } from '../services/workspace';
import { create } from 'zustand';
import { emit } from '@tauri-apps/api/event';
import { load, type Store } from '@tauri-apps/plugin-store';

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  userEmail: string | null;
  displayName: string | null;
  userId: string | null;
  /** 'internal' | 'client' | 'client_staff' | 'partner' | 'partner_employee' — picks the timer context. */
  userType: string | null;
  isAuthenticated: boolean;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  setAuth: (data: {
    accessToken: string;
    refreshToken: string;
    userEmail: string;
    displayName: string;
    userId: string;
    userType?: string | null;
  }) => Promise<void>;
  updateTokens: (accessToken: string, refreshToken: string) => Promise<void>;
  logout: () => Promise<void>;
}

let store: Store | null = null;

async function getStore(): Promise<Store> {
  if (!store) {
    store = await load('auth.json');
  }
  return store;
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  refreshToken: null,
  userEmail: null,
  displayName: null,
  userId: null,
  userType: null,
  isAuthenticated: false,
  hydrated: false,

  hydrate: async () => {
    try {
      if (unified) {
        const session = await loadWorkspaceSession();
        set({
          accessToken: session?.accessToken ?? null, refreshToken: null,
          userEmail: session?.userEmail ?? null, displayName: session?.displayName ?? null,
          userId: session?.userId ?? null, userType: session?.userType ?? null,
          isAuthenticated: !!session, hydrated: true,
        });
        return;
      }
      const s = await getStore();
      const accessToken = await s.get<string>('accessToken');
      const refreshToken = await s.get<string>('refreshToken');
      const userEmail = await s.get<string>('userEmail');
      const displayName = await s.get<string>('displayName');
      const userId = await s.get<string>('userId');
      const userType = await s.get<string>('userType');

      if (accessToken && refreshToken) {
        set({
          accessToken,
          refreshToken,
          userEmail: userEmail ?? null,
          displayName: displayName ?? null,
          userId: userId ?? null,
          userType: userType ?? null,
          isAuthenticated: true,
          hydrated: true,
        });
      } else {
        set({ accessToken: null, refreshToken: null, userEmail: null, displayName: null,
          userId: null, userType: null, isAuthenticated: false, hydrated: true });
      }
    } catch {
      set({ hydrated: true });
    }
  },

  setAuth: async (data) => {
    const s = await getStore();
    await s.set('accessToken', data.accessToken);
    await s.set('refreshToken', data.refreshToken);
    await s.set('userEmail', data.userEmail);
    await s.set('displayName', data.displayName);
    await s.set('userId', data.userId);
    await s.set('userType', data.userType ?? null);

    set({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      userEmail: data.userEmail,
      displayName: data.displayName,
      userId: data.userId,
      userType: data.userType ?? null,
      isAuthenticated: true,
    });
    await emit('companion:auth-changed').catch(() => {});
  },

  updateTokens: async (accessToken, refreshToken) => {
    const s = await getStore();
    await s.set('accessToken', accessToken);
    await s.set('refreshToken', refreshToken);
    set({ accessToken, refreshToken });
    await emit('companion:auth-changed').catch(() => {});
  },

  logout: async () => {
    if (unified) {
      await signOutWorkspace();
      return;
    }
    const s = await getStore();
    await s.clear();
    set({
      accessToken: null,
      refreshToken: null,
      userEmail: null,
      displayName: null,
      userId: null,
      userType: null,
      isAuthenticated: false,
    });
    await emit('companion:auth-changed').catch(() => {});
  },
}));
