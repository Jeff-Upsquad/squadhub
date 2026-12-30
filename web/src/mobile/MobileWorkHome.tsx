'use client';

/**
 * Work Home on phones — everyone except clients, who keep the spaces-first
 * MobileHome. It is the desktop My Home (views/app/home) laid out for a phone:
 * same tiles, lists, sliders and timers, restyled by styles/mobile-home.css.
 *
 * The work clock folds away behind the ring in the top bar and opens by itself
 * while a timer or block runs. Favorites and workspaces live in the menu.
 */

import { useEffect, useState, type ReactNode } from 'react';
import type { Favorite } from '@squadhub/shared';
import { useFavorites } from '../hooks/useFavorites';
import HomeHero from '../views/app/home/HomeHero';
import TodayList from '../views/app/home/TodayList';
import { HomeCards } from '../views/app/home/Home';
import { WorkClockCard, WorkClockPanels, useWorkClock } from '../views/app/home/HomeTimer';
import { MIcon } from './MobileKit';
import { MobileSpaceGroups } from './MobileHome';
import { useMobileSpaces, type OpenTarget } from './useMobileSpaces';

export default function MobileWorkHome({ banner, onOpenMenu, onOpenSearch }: {
  banner?: ReactNode;
  onOpenMenu: () => void;
  onOpenSearch: () => void;
}) {
  return (
    <div className="mh sh-view tl tp">
      <div className="mh-scroll">
        <div className="mh-col">
          <HomeTop banner={banner} onOpenMenu={onOpenMenu} onOpenSearch={onOpenSearch} />
          <TodayList
            renderCards={(listedTaskIds) => (
              <div className="mh-cards" data-tour="home-cards"><HomeCards listedTaskIds={listedTaskIds} /></div>
            )}
          />
        </div>
      </div>
    </div>
  );
}

/** Top bar, greeting and the folding work clock. Ticks on its own, so a running
    timer doesn't re-render the lists below. */
function HomeTop({ banner, onOpenMenu, onOpenSearch }: { banner?: ReactNode; onOpenMenu: () => void; onOpenSearch: () => void }) {
  const clock = useWorkClock();
  const [wanted, setWanted] = useState(false);
  const running = !!clock.activeSession || !!clock.plan.current;
  const open = running || wanted;
  // Stopping the last timer folds the clock away again.
  useEffect(() => { if (running) setWanted(false); }, [running]);

  return (
    <>
      <div className="mh-top">
        <button type="button" className="mh-ib" aria-label="Menu" onClick={onOpenMenu}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 9h16M4 15h10" /></svg>
        </button>
        <span className="mh-logo" aria-hidden="true">S</span>
        <button
          type="button"
          className="mh-ib mh-ring"
          data-away={running || undefined}
          disabled={running || !clock.workspaceId}
          aria-label={`Work clock, ${clock.ringPct}% of the day`}
          aria-expanded={open}
          onClick={() => setWanted((v) => !v)}
          style={{ '--pct': `${clock.ringPct}%` } as React.CSSProperties}
        >
          <span><b className="t-num">{clock.ringPct}</b></span>
        </button>
        <button type="button" className="mh-ib" aria-label="Search" onClick={onOpenSearch}>
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.6" /><path d="m16 16 4.2 4.2" /></svg>
        </button>
      </div>
      {banner}
      <HomeHero quoted={false} />
      {clock.workspaceId && (
        <div className="mh-clock" data-open={open} inert={!open ? true : undefined}>
          <div><WorkClockCard clock={clock} /></div>
        </div>
      )}
      <WorkClockPanels clock={clock} />
    </>
  );
}

const NAV_ICONS = {
  home: 'M11.05 4.05a1.45 1.45 0 0 1 1.9 0l6.4 5.34c.32.27.5.66.5 1.08v8.05a1.7 1.7 0 0 1-1.7 1.7H15.5v-4.55a3.5 3.5 0 0 0-7 0v4.55H5.85a1.7 1.7 0 0 1-1.7-1.7v-8.03c0-.42.18-.81.5-1.08z',
  chat: 'M12.1 4.1c4.5 0 8.1 3.1 8.1 7s-3.6 7-8.1 7a9.3 9.3 0 0 1-2.4-.3l-5.1 1.5 1.3-3.5a6.6 6.6 0 0 1-2.1-4.7c0-3.9 3.8-7 8.3-7z',
  inbox: 'M5.9 5.6A2 2 0 0 1 7.8 4.1h8.4a2 2 0 0 1 1.9 1.5l1.9 7.8V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4.6zm.35 6.55h2.1a1.5 1.5 0 0 1 1.45 1.1 2.35 2.35 0 0 0 4.5 0 1.5 1.5 0 0 1 1.45-1.1h2.1L16.1 6.4H7.9z',
};
const NavIcon = ({ d }: { d: string }) => (
  <svg width="25" height="25" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true"><path d={d} /></svg>
);

/** Floating bar on Home. The other tabs keep the shell's flat tab bar. */
export function HomeNav({ chatUnread, inboxUnread, onTab, onCreate }: {
  chatUnread: number;
  inboxUnread: number;
  onTab: (t: 'home' | 'chat' | 'inbox' | 'more') => void;
  onCreate: () => void;
}) {
  return (
    <div className="mh-navwrap">
      <nav className="mh-nav" aria-label="Main" data-tour="tabbar">
        <button type="button" data-on="true" aria-current="page" aria-label="Home" onClick={() => onTab('home')}><NavIcon d={NAV_ICONS.home} /></button>
        <button type="button" data-tour="chat-tab" aria-label={chatUnread > 0 ? `Chat, ${chatUnread} unread` : 'Chat'} onClick={() => onTab('chat')}>
          <span><NavIcon d={NAV_ICONS.chat} />{chatUnread > 0 && <em className="t-num" aria-hidden="true">{chatUnread > 99 ? '99+' : chatUnread}</em>}</span>
        </button>
        <button type="button" className="mh-new" data-tour="fab" aria-label="New task" onClick={onCreate}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13" /></svg>
        </button>
        <button type="button" aria-label={inboxUnread > 0 ? `Inbox, ${inboxUnread} unread` : 'Inbox'} onClick={() => onTab('inbox')}>
          <span><NavIcon d={NAV_ICONS.inbox} />{inboxUnread > 0 && <i aria-hidden="true" />}</span>
        </button>
        <button type="button" aria-label="More" onClick={() => onTab('more')}>
          <svg width="25" height="25" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="18.5" cy="12" r="1.8" /></svg>
        </button>
      </nav>
    </div>
  );
}

/** Bottom sheet behind the menu's Favorites and Workspaces rows. */
export function HomePlacesSheet({ kind, workspaceId, onClose, onOpen, onCreateIn, onOpenFavorite }: {
  kind: 'favorites' | 'workspaces';
  workspaceId: string | undefined;
  onClose: () => void;
  onOpen: (t: OpenTarget) => void;
  onCreateIn: (t: OpenTarget) => void;
  onOpenFavorite: (favorite: Favorite) => void;
}) {
  const { data: favorites = [], isLoading } = useFavorites(workspaceId);
  const { groups } = useMobileSpaces(workspaceId);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const then = <T,>(act: (value: T) => void) => (value: T) => { onClose(); act(value); };
  const isFavorites = kind === 'favorites';

  return (
    <div className="mph-sheet-layer">
      <button type="button" className="mph-sheet-scrim" aria-label="Close" onClick={onClose} />
      <section className="mph-bottom-sheet" role="dialog" aria-modal="true" aria-labelledby="mph-places-title">
        <div className="mph-sheet-handle" aria-hidden />
        <header className="mph-sheet-head">
          <span className="mph-sheet-head-icon">{isFavorites ? MIcon.bookmark : MIcon.space}</span>
          <span>
            <h2 id="mph-places-title">{isFavorites ? 'Favorites' : 'Workspaces'}</h2>
            <p>{isFavorites ? `${favorites.length} saved ${favorites.length === 1 ? 'item' : 'items'}` : 'Your workspaces and their areas'}</p>
          </span>
          <button type="button" className="mph-sheet-close" aria-label="Close" onClick={onClose}>{MIcon.close}</button>
        </header>
        <div className="mph-sheet-list">
          {!isFavorites ? (
            <MobileSpaceGroups groups={groups} onOpen={then(onOpen)} onCreateIn={then(onCreateIn)} />
          ) : isLoading ? (
            <SheetEmpty title="Loading favorites…" />
          ) : favorites.length === 0 ? (
            <SheetEmpty title="No favorites yet" body="Star a workspace, area, list, or channel to find it here." />
          ) : (
            favorites.map((favorite) => (
              <FavoriteSheetRow key={favorite.id} favorite={favorite} onClick={() => then(onOpenFavorite)(favorite)} />
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function FavoriteSheetRow({ favorite, onClick }: { favorite: Favorite; onClick: () => void }) {
  return (
    <button type="button" className="mph-sheet-row" onClick={onClick}>
      <span className="mph-favorite-icon">{iconForFavorite(favorite.item_type)}</span>
      <span className="mph-sheet-row-body">
        <b>{favorite.item_name || 'Untitled'}</b>
        <span>{favoriteLabel(favorite.item_type)}</span>
      </span>
      <span className="msh-row-chev">{MIcon.chevron}</span>
    </button>
  );
}

function SheetEmpty({ title, body }: { title: string; body?: string }) {
  return (
    <div className="mph-sheet-empty">
      <span>{MIcon.star}</span>
      <b>{title}</b>
      {body && <p>{body}</p>}
    </div>
  );
}

function iconForFavorite(type: Favorite['item_type']) {
  if (type === 'channel') return MIcon.chatOutline;
  if (type === 'list') return MIcon.list;
  if (type === 'folder') return MIcon.folder;
  return MIcon.space;
}

function favoriteLabel(type: Favorite['item_type']) {
  if (type === 'channel') return 'Channel';
  if (type === 'list') return 'List';
  if (type === 'folder') return 'Area';
  return 'Workspace';
}
