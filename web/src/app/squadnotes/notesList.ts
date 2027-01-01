import type { NoteTreeItem, NotesFolder } from '@/views/app/notes/types';

export type NotesSection = 'all' | 'recent' | 'shared' | 'trash';
export type NotesMode = NotesSection | 'folder';
export type NotesSort = 'updated' | 'title';

export const SECTION_TITLE: Record<NotesSection, string> = {
  all: 'All notes', recent: 'Recent', shared: 'Shared', trash: 'Trash',
};
export const SORT_LABEL: Record<NotesSort, string> = { updated: 'Last edited', title: 'Title A to Z' };

export const titleOf = (note: { title: string }) => note.title || 'Untitled';

// ---- dates -----------------------------------------------------------------

const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const shortDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const longDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });
const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });

/** Whole days between the date and today, or null when the date cannot be read. */
function daysAgo(date: Date): number | null {
  if (!Number.isFinite(date.valueOf())) return null;
  const now = new Date();
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).valueOf();
  return Math.max(0, Math.round((midnight(now) - midnight(date)) / 86_400_000));
}

const timeOf = (date: Date) => clock.format(date).replace(/\s/g, ' ').toLowerCase();
// A date from last December reads fine without its year. One from two years ago does not.
const yearOf = (date: Date, days: number) => (days > 330 ? ` ${date.getFullYear()}` : '');

export function dateGroup(value: string): string {
  const date = new Date(value);
  const days = daysAgo(date);
  if (days === null) return 'Earlier';
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Previous 7 days';
  return month.format(date);
}

export function shortTime(value: string): string {
  const date = new Date(value);
  const days = daysAgo(date);
  if (days === null) return '';
  if (days < 2) return timeOf(date);
  if (days < 7) return weekday.format(date);
  return shortDay.format(date) + yearOf(date, days);
}

export function shortDate(value: string): string {
  const date = new Date(value);
  const days = daysAgo(date);
  return days === null ? '' : shortDay.format(date) + yearOf(date, days);
}

export function editedLine(value: string, by: string | null): string {
  const date = new Date(value);
  const days = daysAgo(date);
  const when = days === null ? ''
    : days === 0 ? ` today at ${timeOf(date)}`
    : days === 1 ? ` yesterday at ${timeOf(date)}`
    : days < 7 ? ` on ${weekday.format(date)}`
    : ` on ${longDay.format(date)}${yearOf(date, days)}`;
  return `Edited${when}${by ? ` by ${by}` : ''}`;
}

export function joinNames(names: string[]): string {
  if (names.length < 2) return names.join('');
  if (names.length > 3) return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---- folders ---------------------------------------------------------------

export interface FolderEntry {
  id: string;
  label: string;
  /** The collection or folder this sits in. */
  parentId: string | null;
  /** A page from before folders existed that holds other pages like a folder. */
  legacy: boolean;
  canManage: boolean;
  count: number;
  latest: NoteTreeItem | null;
}

export interface NotesIndex {
  collections: NotesFolder[];
  /** Folders by what they sit in; `null` holds the ones outside any collection. */
  foldersIn: (parentId: string | null) => FolderEntry[];
  folder: (id: string) => FolderEntry | undefined;
  /** Every page in a folder, nested pages included. */
  notesIn: (folderId: string) => NoteTreeItem[];
  /** The folder a page belongs to, through the page it is nested in. */
  folderOf: (noteId: string) => FolderEntry | undefined;
  loose: NoteTreeItem[];
  hasFolders: boolean;
}

export function indexNotes(pages: NoteTreeItem[], folders: NotesFolder[], userId: string | undefined): NotesIndex {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const rootOf = (page: NoteTreeItem) => {
    const seen = new Set<string>();
    let current = page;
    while (current.parent_id && byId.has(current.parent_id) && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parent_id)!;
    }
    return current;
  };

  const actsAsFolder = new Set(folders.map((folder) => folder.parent_note_id).filter(Boolean));
  const inFolder = new Map<string, NoteTreeItem[]>();
  const loose: NoteTreeItem[] = [];
  const legacy: NoteTreeItem[] = [];
  const folderKey = (page: NoteTreeItem): string | null => {
    const root = rootOf(page);
    const home = root.folder_id ? folderById.get(root.folder_id) : undefined;
    if (home?.kind === 'folder') return home.id;
    return home?.kind === 'collection' || actsAsFolder.has(root.id) ? root.id : null;
  };
  for (const page of pages) {
    const key = folderKey(page);
    if (key) {
      inFolder.set(key, [...(inFolder.get(key) ?? []), page]);
      if (key === page.id) legacy.push(page);
    } else if (!page.parent_id || !byId.has(page.parent_id)) loose.push(page);
  }

  const summary = (id: string) => {
    const notes = inFolder.get(id) ?? [];
    return {
      count: notes.length,
      latest: notes.reduce<NoteTreeItem | null>((a, b) => (!a || b.updated_at > a.updated_at ? b : a), null),
    };
  };
  const legacyIds = new Set(legacy.map((page) => page.id));
  const entries: FolderEntry[] = [
    ...folders.filter((folder) => folder.kind === 'folder').map((folder) => ({
      id: folder.id,
      label: folder.name,
      parentId: folder.parent_id && folderById.has(folder.parent_id) ? folder.parent_id
        : folder.parent_note_id && legacyIds.has(folder.parent_note_id) ? folder.parent_note_id : null,
      legacy: false,
      canManage: true,
      ...summary(folder.id),
    })),
    ...legacy.map((page) => ({
      id: page.id,
      label: titleOf(page),
      parentId: page.folder_id && folderById.has(page.folder_id) ? page.folder_id : null,
      legacy: true,
      canManage: page.owner_id === userId,
      ...summary(page.id),
    })),
  ];
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));

  return {
    collections: folders.filter((folder) => folder.kind === 'collection'),
    foldersIn: (parentId) => entries.filter((entry) => entry.parentId === parentId),
    folder: (id) => entryById.get(id),
    notesIn: (folderId) => inFolder.get(folderId) ?? [],
    folderOf: (noteId) => {
      const page = byId.get(noteId);
      const key = page && folderKey(page);
      return key ? entryById.get(key) : undefined;
    },
    loose,
    hasFolders: folders.length > 0 || entries.length > 0,
  };
}

// ---- the list --------------------------------------------------------------

export interface NoteRow { note: NoteTreeItem; depth: number }
export interface NoteGroup { label: string; rows: NoteRow[] }

/** The pages to list, grouped by date with nested pages under their own. A search or title sort lists them flat. */
export function groupNotes({ pages, index, mode, folderId, query, sort }: {
  pages: NoteTreeItem[];
  index: NotesIndex;
  mode: NotesMode;
  folderId: string | null;
  query: string;
  sort: NotesSort;
}): NoteGroup[] {
  const scope = mode === 'trash' ? []
    : mode === 'folder' ? (folderId ? index.notesIn(folderId) : [])
    : mode === 'shared' ? pages.filter((page) => page.visibility === 'shared')
    : pages;
  const search = query.trim().toLocaleLowerCase();
  const matching = search
    ? scope.filter((page) => `${page.title || ''} ${page.snippet || ''}`.toLocaleLowerCase().includes(search))
    : scope;
  const sorted = [...matching].sort((a, b) => (sort === 'title'
    ? titleOf(a).localeCompare(titleOf(b))
    : b.updated_at.localeCompare(a.updated_at)));
  const visible = mode === 'recent' && !search ? sorted.slice(0, 30) : sorted;
  if (!visible.length) return [];
  if (search || sort === 'title') {
    return [{ label: search ? 'Results' : 'A to Z', rows: visible.map((note) => ({ note, depth: 0 })) }];
  }

  const shown = new Set(visible.map((note) => note.id));
  const inside = new Map<string, NoteTreeItem[]>();
  for (const note of visible) {
    if (note.parent_id && shown.has(note.parent_id)) {
      inside.set(note.parent_id, [...(inside.get(note.parent_id) ?? []), note]);
    }
  }
  const branch = (note: NoteTreeItem, depth: number): NoteRow[] => [
    { note, depth },
    ...(inside.get(note.id) ?? [])
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || b.updated_at.localeCompare(a.updated_at))
      .flatMap((child) => branch(child, depth + 1)),
  ];

  const groups: NoteGroup[] = [];
  for (const root of visible) {
    if (root.parent_id && shown.has(root.parent_id)) continue;
    const label = dateGroup(root.updated_at);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.rows.push(...branch(root, 0));
    else groups.push({ label, rows: branch(root, 0) });
  }
  return groups;
}
