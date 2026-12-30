import type { Task } from '@squadhub/shared';
import { avatarColor, initialOf } from '../pm/taskHelpers';

// Shared glyphs and small pieces for the My Home surfaces.

const line = {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const,
};

export const PlayIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M7 4.6c0-1.2 1.3-1.9 2.3-1.3l11 7.4c.9.6.9 2 0 2.6l-11 7.4c-1 .6-2.3-.1-2.3-1.3z" />
  </svg>
);
export const StopIcon = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <rect x="4" y="4" width="16" height="16" rx="4" />
  </svg>
);
export const CheckIcon = ({ size = 12, width = 3 }: { size?: number; width?: number }) => (
  <svg {...line} width={size} height={size} strokeWidth={width}><path d="m5 12 5 5L20 7" /></svg>
);
export const ClockIcon = ({ size = 17 }: { size?: number }) => (
  <svg {...line} width={size} height={size}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5l3 2" /></svg>
);
export const MoveIcon = ({ size = 17 }: { size?: number }) => (
  <svg {...line} width={size} height={size}>
    <rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4M9 15h6m-2-2 2 2-2 2" />
  </svg>
);
export const CalendarIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...line} width={size} height={size}><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
);
export const ListIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...line} width={size} height={size}><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" /></svg>
);
export const DotsIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" />
  </svg>
);
export const OpenIcon = ({ size = 15 }: { size?: number }) => (
  <svg {...line} width={size} height={size}><path d="M7 17 17 7M8 7h9v9" /></svg>
);
export const ArrowIcon = ({ size = 15 }: { size?: number }) => (
  <svg {...line} width={size} height={size} strokeWidth={2.2}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);
export const WakeIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...line} width={size} height={size}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
);
export const CloseIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...line} width={size} height={size} strokeWidth={2}><path d="M18 6 6 18M6 6l12 12" /></svg>
);
export const BackIcon = ({ size = 23 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
);
export const ChevronIcon = ({ size = 14, down = false, className }: { size?: number; down?: boolean; className?: string }) => (
  <svg {...line} width={size} height={size} strokeWidth={2.2} className={className}><path d={down ? 'm6 9 6 6 6-6' : 'm9 18 6-6-6-6'} /></svg>
);
export const BreakIcon = () => (
  <svg {...line} width={19} height={19}><path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M8.5 3v2.5M12.5 3v2.5" /></svg>
);
export const BlocksIcon = ({ size = 15 }: { size?: number }) => (
  <svg {...line} width={size} height={size} strokeWidth={1.9}><rect x="4" y="4" width="16" height="6.5" rx="2" /><rect x="4" y="13.5" width="10" height="6.5" rx="2" /></svg>
);
export const RepeatIcon = ({ size = 14 }: { size?: number }) => (
  <svg {...line} width={size} height={size} strokeWidth={1.9}><path d="M17 2.5 21 6.5 17 10.5" /><path d="M3 11.5v-1a4 4 0 0 1 4-4h14" /><path d="M7 21.5 3 17.5 7 13.5" /><path d="M21 12.5v1a4 4 0 0 1-4 4H3" /></svg>
);
export const NoWorkIcon = () => (
  <svg {...line} width={19} height={19}><path d="M8.6 4.4c.3-.3.6-.4.9-.4h5A1.5 1.5 0 0 1 16 5.5V7M10.5 7h8A2.5 2.5 0 0 1 21 9.5V17M18 20H5.5A2.5 2.5 0 0 1 3 17.5v-8A2.5 2.5 0 0 1 5 7M3.5 3.5l17 17" /></svg>
);

export function HomeAvatar({ task, size = 24 }: { task: Pick<Task, 'assignees'>; size?: number }) {
  const who = task.assignees?.[0];
  const name = who?.display_name || who?.email;
  return (
    <span
      role="img"
      className="hr-ava"
      data-empty={!who || undefined}
      aria-label={name ? `Assigned to ${name}` : 'Unassigned'}
      title={name || 'Unassigned'}
      style={{ width: size, height: size, fontSize: size < 22 ? 8.5 : 10, ...(who ? { background: avatarColor(who.id || who.email) } : {}) }}
    >
      {who ? initialOf(name) : '–'}
    </span>
  );
}
