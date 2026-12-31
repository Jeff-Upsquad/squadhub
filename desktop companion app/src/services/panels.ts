import { emitTo } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';

// Timer lives in the "notch" window; Add task and Tray live in "quickadd".
// Both draw the same panel in the same place, so changing tab swaps one window
// for the other without replaying the drop-in animation.
export type PanelTab = 'timer' | 'add' | 'tray';

/** Sent ahead of `quickadd:show` so that summon opens on `tab` without a drop-in. */
export const SWAP_TO_ADD = 'panel:swap';

/** The running work/break session, published by the timer window for the Tray. */
export const NOW_CHANGED = 'companion:now';
export const NOW_REQUEST = 'companion:now-request';
export const STOP_SESSION = 'companion:stop-session';

export interface NowInfo {
  status: string;
  color: string;
  startedAt: string;
}

export async function swapToAdd(tab: 'add' | 'tray'): Promise<void> {
  await emitTo('quickadd', SWAP_TO_ADD, { tab });
  await invoke('quick_add_show');
}

/** The timer window sizes itself first, then orders itself to the front. */
export function swapToTimer(): Promise<void> {
  return emitTo('notch', 'notch:expand', { swap: true });
}
