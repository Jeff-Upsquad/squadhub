import { create } from 'zustand';
import type { ChatKind } from './workspaceStore';

/** One conversation's settings, or the user's defaults when null. */
export type NotificationSettingsTarget = { kind: ChatKind; id: string; title: string } | null;

// Drives the single NotificationSettings dialog mounted in app/providers.tsx,
// so every surface (chat header, side panel, mobile shell, profile menu) opens
// the same screen.
interface NotificationSettingsState {
  isOpen: boolean;
  target: NotificationSettingsTarget;
  open: (target: NotificationSettingsTarget) => void;
  close: () => void;
}

export const useNotificationSettingsStore = create<NotificationSettingsState>((set) => ({
  isOpen: false,
  target: null,
  open: (target) => set({ isOpen: true, target }),
  close: () => set({ isOpen: false }),
}));
