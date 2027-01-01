import type { MouseEvent } from 'react';
import type { AppDef } from '../../../config/apps';
import { useTabsStore } from '../../../stores/tabsStore';
import { wantsNewTab, buildAppSnapshot } from '../../../lib/tabSnapshots';

/** Click opens the app here; Cmd/Ctrl-click and middle click open a new tab. */
export function appClickProps(app: AppDef, onOpenApp: (app: AppDef) => void) {
  const openTab = (e: MouseEvent, background: boolean) => {
    e.preventDefault();
    useTabsStore.getState().openInNewTab(buildAppSnapshot(app.view!, 'apps'), { background });
  };
  return {
    onClick: (e: MouseEvent) => {
      if (app.view && wantsNewTab(e)) openTab(e, e.button === 1);
      else onOpenApp(app);
    },
    onAuxClick: (e: MouseEvent) => {
      if (e.button === 1 && app.view) openTab(e, true);
    },
  };
}
