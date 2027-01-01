import { useMemo, useState } from 'react';
import type { HomeView } from '../../../layouts/MainLayout';
import { AppIcon, type AppDef } from '../../../config/apps';
import { useAvailableApps } from '../../../hooks/useApps';
import { useAppFavorites, useToggleAppFavorite } from '../../../hooks/useAppFavorites';
import { useActiveTipAnchor } from '../../../stores/featureTipStore';
import { flag, QIcon } from '../../../components/qx';
import AppBadge from './AppBadge';
import { appClickProps } from './appClick';
import { groupAppsByCategory } from './appGroups';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/apps.css';

// The Apps list beside the page: everything this person can open, by category.
// A click opens the app in the page; the star pins it to the home sidebar.

interface AppsSidebarProps {
  /** The currently-open app view (highlights the matching row). */
  activeView: HomeView;
  /** Open an app in the content panel (internal view or SSO link-out). */
  onOpenApp: (app: AppDef) => void;
  /** Back to the page that shows every app. */
  onShowAll: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onNavBack: () => void;
  onNavForward: () => void;
  onCloseSidebar?: () => void;
}

export default function AppsSidebar({
  activeView, onOpenApp, onShowAll, canGoBack, canGoForward, onNavBack, onNavForward, onCloseSidebar,
}: AppsSidebarProps) {
  const apps = useAvailableApps();
  const { data: favorites = [] } = useAppFavorites();
  const toggleFavorite = useToggleAppFavorite();
  const groups = useMemo(() => groupAppsByCategory(apps), [apps]);
  const [shut, setShut] = useState<Record<string, boolean>>({});

  // While a feature tip points at the star (the "pin your apps" tour), keep the
  // first app's star visible so the tip has something steady to point at.
  const tourStar = useActiveTipAnchor() === 'apps.star';
  const firstSlug = groups[0]?.apps[0]?.slug ?? null;

  return (
    <div className="qx qx-rail qx-apps side-list">
      <nav className="zs" aria-label="Apps">
        <div className="zsh">
          <h2><button type="button" title="Show all apps" onClick={onShowAll}>Apps{apps.length > 0 && <i>{apps.length}</i>}</button></h2>
          <span className="hov">
            <button type="button" className="ic sm" title="Back" aria-label="Go back" disabled={!canGoBack} onClick={onNavBack}><QIcon n="left" s={15} w={2} /></button>
            <button type="button" className="ic sm" title="Forward" aria-label="Go forward" disabled={!canGoForward} onClick={onNavForward}><QIcon n="right" s={15} w={2} /></button>
          </span>
          {onCloseSidebar && (
            <button type="button" className="ic sm" title="Close sidebar" aria-label="Close sidebar" onClick={onCloseSidebar}><QIcon n="collapse" s={16} /></button>
          )}
        </div>
        <div className="zsb">
          {apps.length === 0 && <div className="zn"><b>No apps yet</b>Apps you are given show up here.</div>}
          {groups.map(({ category, apps: list }) => (
            <div key={category}>
              <button type="button" className="zg" aria-expanded={!shut[category]} onClick={() => setShut((c) => ({ ...c, [category]: !c[category] }))}>
                <svg aria-hidden="true" width="11" height="11" viewBox="0 0 18 18" fill="currentColor"><path d="M5 7h8L9 11z" /></svg>{category}
              </button>
              {!shut[category] && list.map((app) => {
                const pinned = favorites.includes(app.slug);
                const tour = tourStar && app.slug === firstSlug;
                const label = pinned ? 'Unpin from sidebar' : 'Pin to sidebar';
                return (
                  <div key={app.slug} className="ar" data-on={flag(!!app.view && activeView === app.view)}>
                    <button type="button" {...appClickProps(app, onOpenApp)}>
                      <AppIcon paths={app.paths} className="ai" />
                      <span className="el">{app.name}</span>
                      <AppBadge app={app} />
                      {app.external && <QIcon n="open" s={13} />}
                    </button>
                    <button
                      type="button" className="ic xs st" title={label} aria-label={label} aria-pressed={pinned} data-tour={flag(tour)}
                      data-tip-anchor={tour ? 'apps.star' : undefined}
                      onClick={() => toggleFavorite.mutate({ slug: app.slug, favorited: pinned })}
                    >
                      <QIcon n="star" s={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </nav>
    </div>
  );
}
