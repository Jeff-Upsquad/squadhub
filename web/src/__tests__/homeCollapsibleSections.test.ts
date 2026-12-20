import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mockStorage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => mockStorage.get(key) ?? null,
      setItem: (key: string, value: string) => mockStorage.set(key, value),
      removeItem: (key: string) => mockStorage.delete(key),
      clear: () => mockStorage.clear(),
      key: (i: number) => [...mockStorage.keys()][i] ?? null,
      length: 0,
    },
    writable: true,
    configurable: true,
  });
});

import { isCollapsibleFocusSectionCollapsed } from '../lib/focusBuckets';
import { usePMStore } from '../stores/pmStore';

describe('Home collapsible sections', () => {
  beforeEach(() => {
    usePMStore.getState().reset();
  });

  it('defaults Evening / Night to expanded and Snoozed to collapsed', () => {
    const collapsed = usePMStore.getState().focusBucketCollapsed;
    expect(isCollapsibleFocusSectionCollapsed(collapsed, 'evening')).toBe(false);
    expect(isCollapsibleFocusSectionCollapsed(collapsed, 'night')).toBe(false);
    expect(isCollapsibleFocusSectionCollapsed(collapsed, 'snoozed')).toBe(true);
  });

  it('respects an explicit Snoozed collapsed or expanded state', () => {
    expect(isCollapsibleFocusSectionCollapsed({ snoozed: true }, 'snoozed')).toBe(true);
    expect(isCollapsibleFocusSectionCollapsed({ snoozed: false }, 'snoozed')).toBe(false);
    expect(isCollapsibleFocusSectionCollapsed({ evening: true }, 'evening')).toBe(true);
  });

  it('persists the Snoozed collapse toggle in the synced preferences', () => {
    usePMStore.getState().setFocusBucketCollapsed('snoozed', false);
    expect(usePMStore.getState().focusBucketCollapsed.snoozed).toBe(false);
    expect(usePMStore.getState()._getServerPayload().focusBucketCollapsed).toMatchObject({ snoozed: false });

    usePMStore.getState().setFocusBucketCollapsed('snoozed', true);
    expect(usePMStore.getState().focusBucketCollapsed.snoozed).toBe(true);
  });
});
