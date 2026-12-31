import { useState, type KeyboardEvent } from 'react';
import { PanelIcon } from './PanelIcon';
import { MenuSearch, useHighlightScroll } from './PanelMenus';

/** A list the user can add tasks to, with where it sits in the workspace. */
export interface PickableList {
  id: string;
  name: string;
  spaceId: string;
  spaceName: string;
  spaceColor: string | null;
  folderName: string | null;
  defaultTaskTypeId?: string | null;
}
export interface SelectedList {
  id: string;
  name: string;
  spaceId?: string;
  defaultTaskTypeId?: string | null;
}

const PERSONAL_COLOR = '#3a3a3a';
const FALLBACK_COLORS = ['#5b7bc0', '#a8648c', '#4f8a74', '#b07a45'];

function areaColor(list: PickableList): string {
  if (list.spaceColor) return list.spaceColor;
  const sum = [...list.spaceId].reduce((n, c) => n + c.charCodeAt(0), 0);
  return FALLBACK_COLORS[sum % FALLBACK_COLORS.length];
}
function initial(name: string): string {
  return ([...name.trim()][0] || '?').toUpperCase();
}

export function LocationTiles({ locations, lists, personalId, selectedId, onPick, columns = 4 }: {
  locations: SelectedList[];
  lists: PickableList[];
  personalId?: string;
  selectedId?: string;
  onPick: (list: SelectedList) => void;
  columns?: 2 | 4;
}) {
  return (
    <div className={`cw-tiles${columns === 2 ? ' two' : ''}`}>
      {locations.map((l) => {
        const personal = l.id === personalId;
        const known = lists.find((x) => x.id === l.id);
        const path = personal ? 'Private · only you' : known ? [known.spaceName, known.folderName].filter(Boolean).join(' / ') : '';
        return (
          <button key={l.id} type="button" className="cw-tile" aria-pressed={selectedId === l.id} title={path ? `${path} / ${l.name}` : l.name} onClick={() => onPick(l)}>
            <i className="cw-area" style={{ background: known && !personal ? areaColor(known) : PERSONAL_COLOR }}>
              {personal ? <PanelIcon name="star" size={12} /> : initial(known?.spaceName || l.name)}
            </i>
            <span><b>{l.name}</b>{path && <em>{path}</em>}</span>
          </button>
        );
      })}
    </div>
  );
}

interface Area {
  id: string;
  name: string;
  color: string;
  count: number;
  lists: PickableList[];
  folders: { name: string; lists: PickableList[] }[];
}

function groupByArea(lists: PickableList[]): Area[] {
  const areas = new Map<string, Area>();
  for (const l of lists) {
    let area = areas.get(l.spaceId);
    if (!area) {
      area = { id: l.spaceId, name: l.spaceName, color: areaColor(l), count: 0, lists: [], folders: [] };
      areas.set(l.spaceId, area);
    }
    area.count += 1;
    if (!l.folderName) {
      area.lists.push(l);
      continue;
    }
    const folder = area.folders.find((f) => f.name === l.folderName);
    if (folder) folder.lists.push(l);
    else area.folders.push({ name: l.folderName, lists: [l] });
  }
  return [...areas.values()];
}

function Highlight({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query) : -1;
  if (at < 0) return <b>{text}</b>;
  return <b>{text.slice(0, at)}<mark>{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</b>;
}

/** Every area, folder and list the user can post to, searchable by any of the three. */
export function LocationTree({ lists, error, personal, selectedId, onPick, onClose }: {
  /** null while loading. */
  lists: PickableList[] | null;
  error: string;
  personal: SelectedList | null;
  selectedId?: string;
  onPick: (list: SelectedList) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [hi, setHi] = useState(0);
  const scrollRef = useHighlightScroll(hi);
  // Open on the current list: expand the area and folder that hold it.
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const current = lists?.find((l) => l.id === selectedId);
    return new Set(current ? [current.spaceId, `${current.spaceId}/${current.folderName}`] : []);
  });
  const toggle = (key: string) => setExpanded((cur) => {
    const next = new Set(cur);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const q = query.trim().toLowerCase();
  const isOpen = (key: string) => !!q || expanded.has(key);
  const areas = groupByArea((lists || []).filter((l) =>
    l.id !== personal?.id && [l.name, l.spaceName, l.folderName].some((text) => text?.toLowerCase().includes(q))));
  const columns = [0, 1].map((side) => areas.filter((_, i) => i % 2 === side));
  const showPersonal = !!personal && `${personal.name} private personal`.toLowerCase().includes(q);

  // Rows the keyboard can reach, in the order they are drawn.
  const reachable: SelectedList[] = showPersonal ? [personal] : [];
  for (const area of columns.flat()) {
    if (!isOpen(area.id)) continue;
    reachable.push(...area.lists);
    for (const f of area.folders) if (isOpen(`${area.id}/${f.name}`)) reachable.push(...f.lists);
  }
  const highlighted = reachable[Math.min(hi, reachable.length - 1)];

  const pick = (l: SelectedList) =>
    onPick({ id: l.id, name: l.name, spaceId: l.spaceId, defaultTaskTypeId: l.defaultTaskTypeId });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setHi(Math.max(0, Math.min(reachable.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlighted) pick(highlighted);
    }
  };

  const listRow = (l: PickableList) => (
    <button key={l.id} type="button" className="cw-node" data-hi={highlighted?.id === l.id} aria-pressed={selectedId === l.id} onClick={() => pick(l)}>
      <PanelIcon name="list" size={15} weight={1.9} />
      <Highlight text={l.name} query={q} />
      {selectedId === l.id && <PanelIcon name="check" size={14} weight={2.8} />}
    </button>
  );
  const chevron = <i className="cw-chevron"><PanelIcon name="next" size={12} weight={2.4} /></i>;

  return (
    <div className="cw-menu flush">
      <MenuSearch placeholder="Search areas, folders and lists…" value={query} onKeyDown={onKeyDown} onClose={onClose}
        onChange={(value) => { setQuery(value); setHi(0); }} />
      <div className="cw-tree" ref={scrollRef}>
        {showPersonal && (
          <button type="button" className="cw-node" data-hi={highlighted?.id === personal.id} aria-pressed={selectedId === personal.id} onClick={() => pick(personal)}>
            <i className="cw-area" style={{ background: PERSONAL_COLOR }}><PanelIcon name="star" size={12} /></i>
            <Highlight text={personal.name} query={q} />
            <em>Private · only you can see these</em>
            {selectedId === personal.id && <PanelIcon name="check" size={14} weight={2.8} />}
          </button>
        )}
        <div className="cw-tree-cols">
          {columns.map((column, side) => (
            <div key={side}>
              {column.map((area) => (
                <div key={area.id}>
                  <button type="button" className="cw-node area" aria-expanded={isOpen(area.id)} onClick={() => toggle(area.id)}>
                    {chevron}
                    <i className="cw-area" style={{ background: area.color }}>{initial(area.name)}</i>
                    <Highlight text={area.name} query={q} />
                    <em>{area.count} {area.count === 1 ? 'list' : 'lists'}</em>
                  </button>
                  {isOpen(area.id) && (
                    <div className="cw-branch">
                      {area.lists.map(listRow)}
                      {area.folders.map((f) => {
                        const key = `${area.id}/${f.name}`;
                        return (
                          <div key={key}>
                            <button type="button" className="cw-node" aria-expanded={isOpen(key)} onClick={() => toggle(key)}>
                              {chevron}
                              <PanelIcon name="folder" size={15} weight={1.9} />
                              <Highlight text={f.name} query={q} />
                              <em>{f.lists.length}</em>
                            </button>
                            {isOpen(key) && <div className="cw-branch">{f.lists.map(listRow)}</div>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
        {error ? <p className="cw-none">{error}</p>
          : !lists ? <p className="cw-none">Loading lists…</p>
            : q && !areas.length && !showPersonal ? <p className="cw-none">No lists match. Try another word.</p> : null}
      </div>
      <div className="cw-tree-foot">
        <span>{q ? `${reachable.length} ${reachable.length === 1 ? 'list matches' : 'lists match'}` : 'All areas'}</span>
        <span>↑↓ to move · Enter to pick</span>
      </div>
    </div>
  );
}
