// Line icons for the chat surface — one 24px grid, one stroke weight, so the
// header, message toolbar, menus and composer read as a single set.
const PATHS = {
  headset: <><path d="M4 14v-2a8 8 0 0 1 16 0v2" /><path d="M4 14h3v6H5a1 1 0 0 1-1-1zM17 14h3v5a1 1 0 0 1-1 1h-2z" /></>,
  folder: <path d="M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-6l-2-2H5a2 2 0 0 0-2 2z" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></>,
  dots: <g fill="currentColor" stroke="none"><circle cx="12" cy="5" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="12" cy="19" r="1.7" /></g>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.01M15 9.5v.01" /></>,
  reply: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z" />,
  save: <path d="M6 4h12v16l-6-4-6 4z" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  task: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12.2 2.5 2.5 4.5-5" /></>,
  edit: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  flag: <path d="M6 21V4h11l-2 4 2 4H6" />,
  down: <path d="m6 9 6 6 6-6" />,
  left: <path d="m15 6-6 6 6 6" />,
  right: <path d="m9 6 6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  at: <><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></>,
  calendar: <><rect x="4" y="5" width="16" height="16" rx="3" /><path d="M8 3v4M16 3v4M4 10.5h16" /></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  screen: <><rect x="3" y="4" width="18" height="13" rx="2.5" /><path d="M8.5 21h7M12 17v4" /></>,
  send: <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />,
  play: <path fill="currentColor" stroke="none" d="M8 5.4v13.2a1 1 0 0 0 1.52.85l10.5-6.6a1 1 0 0 0 0-1.7L9.52 4.55A1 1 0 0 0 8 5.4z" />,
  pause: <path fill="currentColor" stroke="none" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />,
  file: <path d="M14 3v5h5M6 3h8l5 5v13H6z" />,
};

export type ChatIconName = keyof typeof PATHS;

export default function ChatIcon({
  name,
  size = 17,
  stroke = 1.8,
}: {
  name: ChatIconName;
  size?: number;
  stroke?: number;
}) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name]}
    </svg>
  );
}
