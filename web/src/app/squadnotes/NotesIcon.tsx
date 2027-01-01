const PATHS = {
  note: 'M6.5 4h8L19 8.5V20a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM14 4v5h5',
  notes: 'M6.5 4h8L19 8.5V20a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM14 4v5h5M9 13h6M9 16.5h4',
  recent: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 7.5V12l3 1.8',
  shared: 'M9 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM3.5 20a5.5 5.5 0 0 1 11 0M16 5.5a2.8 2.8 0 0 1 0 5.4M18 14.5a4.4 4.4 0 0 1 3 4.2',
  trash: 'M5 7h14M10 4.5h4M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.5h6.4a1.5 1.5 0 0 0 1.5-1.5l.8-12M10 11v6M14 11v6',
  folder: 'M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z',
  folderNew: 'M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5zM12 11v5M9.5 13.5h5',
  collection: 'M4 8h16v11H4zM6.5 5h11',
  sidebar: 'M6.5 4.5h11a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3ZM9.5 4.5v15',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  down: 'm6 9 6 6 6-6',
  right: 'm9 5 7 7-7 7',
  back: 'm15 5-7 7 7 7',
  hideList: 'm13 6-6 6 6 6M19 6l-6 6 6 6',
  showList: 'm5 6 6 6-6 6M11 6l6 6-6 6',
  sort: 'M8 5v14m0 0-3.5-3.5M8 19l3.5-3.5M16 19V5m0 0-3.5 3.5M16 5l3.5 3.5',
  search: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12ZM15 15l5 5',
  outline: 'M4 6.5h16M8 12h12M8 17.5h12M4 12h.01M4 17.5h.01',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z',
  open: 'M14 4h6v6M20 4l-8.5 8.5M18 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5',
  refresh: 'M20 11a8 8 0 1 0-2.4 6.6M20 4.5V11h-6.5',
  signOut: 'M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h9',
  link: 'M9 15l6-6M10.5 6.5l1.5-1.5a4.2 4.2 0 0 1 6 6l-1.5 1.5M13.5 17.5 12 19a4.2 4.2 0 0 1-6-6l1.5-1.5',
  rename: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  textStyle: 'm4 18 5-12 5 12M5.8 14h6.4M16 18l2.5-6 2.5 6',
  undo: 'M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3',
  text: 'M6 6h12M12 6v13',
  heading: 'M7 5v14M17 5v14M7 12h10',
  todo: 'M6.5 4.5h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2ZM8.5 12l2.5 2.5 4.5-5',
  bullets: 'M9 7h11M9 12h11M9 17h11M5 7h.01M5 12h.01M5 17h.01',
  numbers: 'M10 7h10M10 12h10M10 17h10M5 5.5V9M4 15h2l-2 3h2',
  callout: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 11.5v4.5M12 8h.01',
  quote: 'M5 6v12M9 8h10M9 12h10M9 16h6',
  toggle: 'm7 6 5 6-5 6M14 12h6',
  table: 'M4 5.5h16v13H4zM4 10h16M4 14.5h16M10 5.5v13',
  chart: 'M5 20V11M12 20V5M19 20v-6',
  code: 'm8 7-5 5 5 5M16 7l5 5-5 5',
  divider: 'M4 12h16',
  image: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4L15 13l5 5M15.5 9h.01',
  video: 'M4 6h11v12H4zM15 10.5l5-3v9l-5-3',
  audio: 'M12 4v11M8.5 8v4M15.5 8v4M5 11v4a7 7 0 0 0 14 0v-4M12 20v1',
  file: 'M19 11.5 12 18.5a4.5 4.5 0 0 1-6.4-6.4l7.5-7.5a3 3 0 0 1 4.3 4.3l-7.5 7.4a1.5 1.5 0 0 1-2.1-2.1l6.7-6.7',
  embed: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM10.5 9l4 3-4 3z',
  bookmark: 'M7 4.5h10v15l-5-3.5-5 3.5z',
  bold: 'M8 5h5a3.5 3.5 0 0 1 0 7H8zM8 12h6a3.5 3.5 0 0 1 0 7H8z',
  italic: 'M10 5h7M7 19h7M14 5l-4 14',
  underline: 'M7 5v6a5 5 0 0 0 10 0V5M6 20h12',
  strike: 'M4 12h16M16.5 7.5C16 6 14.3 5 12 5 9.5 5 7.5 6.2 7.5 8.3M7.5 16c.5 2 2.3 3 4.5 3 2.8 0 4.8-1.3 4.8-3.5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
} as const;

export type NotesIconName = keyof typeof PATHS;

export default function NotesIcon({ n, s = 17, label }: { n: NotesIconName; s?: number; label?: string }) {
  return (
    <svg
      className="sn-i" data-dots={n === 'more' || undefined} width={s} height={s} viewBox="0 0 24 24"
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
    >
      <path d={PATHS[n]} />
    </svg>
  );
}
