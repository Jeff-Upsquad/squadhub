import { useMemo, useState } from 'react';
import { AppIcon, type AppDef } from '../../../config/apps';
import { useAvailableApps } from '../../../hooks/useApps';
import { useAppFavorites, useToggleAppFavorite } from '../../../hooks/useAppFavorites';
import { QIcon, QSearch } from '../../../components/qx';
import AppBadge from './AppBadge';
import { appClickProps } from './appClick';
import { groupAppsByCategory } from './appGroups';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/apps.css';

/** The Apps page: pinned apps on top, then every app by category. */
export default function AppsHome({ onOpenApp }: { onOpenApp: (app: AppDef) => void }) {
  const apps = useAvailableApps();
  const { data: favorites = [] } = useAppFavorites();
  const toggleFavorite = useToggleAppFavorite();
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const groups = useMemo(
    () => groupAppsByCategory(apps.filter((a) => !q || `${a.name} ${a.description}`.toLowerCase().includes(q))),
    [apps, q],
  );
  const pinned = favorites.map((slug) => apps.find((a) => a.slug === slug)).filter((a): a is AppDef => !!a);

  return (
    <div className="qx qx-pane qx-rail qx-apps">
      <div className="pn">
        <header className="aph">
          <h1 className="qh">Apps</h1>
          <QSearch value={query} onChange={setQuery} placeholder="Search apps" />
        </header>
        <div className="apb sc">
          {!q && pinned.length > 0 && (
            <section className="zw pin">
              <div style={{ gridRow: `span ${Math.ceil(pinned.length / 4)}` }}><h2>Pinned</h2><p>These also sit in your home sidebar</p></div>
              {pinned.map((app) => (
                <button key={app.slug} type="button" className="pt" {...appClickProps(app, onOpenApp)}>
                  <AppIcon paths={app.paths} className="ai" />
                  <b>{app.name}</b>
                  <AppBadge app={app} />
                </button>
              ))}
            </section>
          )}
          {groups.map(({ category, apps: list }) => (
            <section key={category} className="apc">
              <h2>{category}</h2>
              <div>
                {list.map((app) => {
                  const on = favorites.includes(app.slug);
                  const label = on ? 'Unpin from sidebar' : 'Pin to sidebar';
                  return (
                    <div key={app.slug} className="at">
                      <button type="button" {...appClickProps(app, onOpenApp)}>
                        <span className="sq"><AppIcon paths={app.paths} className="ai" /></span>
                        <span>
                          <b>{app.name}<AppBadge app={app} />{app.external && <QIcon n="open" s={14} />}</b>
                          <small>{app.description}</small>
                        </span>
                      </button>
                      <button
                        type="button" className="ic sm st" title={label} aria-label={label} aria-pressed={on}
                        onClick={() => toggleFavorite.mutate({ slug: app.slug, favorited: on })}
                      >
                        <QIcon n="star" s={17} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {groups.length === 0 && (
            <div className="zn">{q ? <><b>No app found</b>Try another word.</> : <><b>No apps yet</b>Apps you are given show up here.</>}</div>
          )}
        </div>
      </div>
    </div>
  );
}
