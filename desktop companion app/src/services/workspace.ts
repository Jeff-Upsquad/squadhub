/// <reference types="vite/client" />

import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-shell';
import { useAuthStore } from '../stores/authStore';

export const unified = import.meta.env.VITE_SQUADHUB_UNIFIED === '1';

export interface WorkspaceSession {
  accessToken: string;
  userId: string;
  userEmail: string | null;
  displayName: string | null;
  userType: string | null;
}

export function loadWorkspaceSession() {
  return invoke<WorkspaceSession | null>('workspace_session');
}

export function openWorkspace(path = '/app') {
  return unified ? invoke<void>('open_workspace', { path }) : open(`https://squadhub.in${path}`);
}

export function openWorkspaceSignIn() {
  return openWorkspace('/login');
}

export function signOutWorkspace() {
  return invoke('sign_out_workspace');
}

let refreshing: { ownerId: string; result: Promise<string | null> } | undefined;

/** The web window owns token rotation. Companion windows never receive the refresh credential. */
export function refreshWorkspaceAccessToken(
  previousToken: string | null,
  ownerId: string | null,
): Promise<string | null> {
  const current = useAuthStore.getState();
  if (!ownerId || current.userId !== ownerId || !previousToken) return Promise.resolve(null);
  if (current.accessToken && current.accessToken !== previousToken) {
    return Promise.resolve(current.accessToken);
  }
  if (refreshing?.ownerId === ownerId) return refreshing.result;
  const result = (async () => {
    await invoke('refresh_workspace_session');
    const deadline = Date.now() + 16_000;
    while (Date.now() < deadline) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 300));
      const session = await loadWorkspaceSession();
      if (session?.userId !== ownerId) return null;
      if (session.accessToken !== previousToken) {
        await useAuthStore.getState().hydrate();
        const latest = useAuthStore.getState();
        return latest.userId === ownerId ? latest.accessToken : null;
      }
    }
    return null;
  })().finally(() => {
    if (refreshing?.result === result) refreshing = undefined;
  });
  refreshing = { ownerId, result };
  return result;
}
