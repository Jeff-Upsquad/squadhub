import type { ReactNode } from 'react';

const ICONS = {
  timer: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M10 2h4" /></>,
  add: <path d="M12 5v14M5 12h14" />,
  tray: <><path d="M3 13l2.5-7.5A2 2 0 0 1 7.4 4h9.2a2 2 0 0 1 1.9 1.5L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M3 13h5l1.5 2.5h5L16 13h5" /></>,
  collapse: <path d="m18 15-6-6-6 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  pause: <path d="M8.5 6v12M15.5 6v12" strokeWidth="4" />,
  play: <path d="m9 5 10 7-10 7z" fill="currentColor" stroke="none" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none" />,
  switch: <path d="M7 4 3.5 7.5 7 11M3.5 7.5H17M17 13l3.5 3.5L17 20M20.5 16.5H7" />,
  external: <path d="M7 17 17 7M9 7h8v8" />,
  bell: <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9M10 20h4" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="4" /><path d="M8 3v4M16 3v4M3.5 10h17" /></>,
  arrow: <path d="M4 12h15M14 7l5 5-5 5" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  logged: <path d="M12 7.5V12l3 2M20.5 12A8.5 8.5 0 1 1 17 5.1M18 2.5V6h-3.5" />,
  label: <><path d="M12.5 3.5h-7a2 2 0 0 0-2 2v7L12 21l9-9z" /><path d="M8 8h.01" /></>,
  goal: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  previous: <path d="m15 6-6 6 6 6" />,
  next: <path d="m9 6 6 6-6 6" />,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="4" /><path d="m4 16.5 4.5-4.5 4 4 2.5-2.5 5 4.5M15 9h.01" /></>,
  file: <path d="M13 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9zM13 3.5v6h6" />,
  list: <><rect x="4" y="4" width="16" height="16" rx="4.5" /><path d="m8.5 12.2 2.4 2.4 4.6-4.8" /></>,
  folder: <path d="M3.5 7A2.5 2.5 0 0 1 6 4.5h3L11 7h7a2.5 2.5 0 0 1 2.5 2.5V17a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17z" />,
} satisfies Record<string, ReactNode>;

export type PanelIconName = keyof typeof ICONS;

export function PanelIcon({ name, size = 16, weight = 2 }: { name: PanelIconName; size?: number; weight?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
