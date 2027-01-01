import { useSyncExternalStore } from 'react';

// The browser offers the install prompt once, early in the page's life. Hold on
// to it here so any menu can offer "Install the app" later.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => { deferred = null; emit(); });
}

/** True only while the browser can actually install the app. */
export function useCanInstallApp() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => deferred !== null,
    () => false,
  );
}

export async function installApp() {
  const event = deferred;
  if (!event) return;
  deferred = null;
  emit();
  try {
    await event.prompt();
    await event.userChoice;
  } catch {
    /* the browser withdrew the prompt */
  }
}
