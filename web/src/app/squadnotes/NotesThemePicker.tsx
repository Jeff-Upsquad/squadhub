'use client';

import { useThemeStore } from '@/stores/themeStore';

type Choice = 'system' | 'light' | 'dark';

const OPTIONS: { value: Choice; label: string; icon: React.ReactNode }[] = [
  {
    value: 'system',
    label: 'System appearance',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4.5" width="18" height="12" rx="1.6" />
        <path d="M9 20h6M12 16.5V20" />
      </svg>
    ),
  },
  {
    value: 'light',
    label: 'Light appearance',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" />
      </svg>
    ),
  },
  {
    value: 'dark',
    label: 'Dark appearance',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 14.5A8 8 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />
      </svg>
    ),
  },
];

// Three-way appearance switch for the standalone notes app. It writes the
// shared SquadHub preference, so "System" keeps following the OS setting.
export default function NotesThemePicker({ className = '' }: { className?: string }) {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const active: Choice | null =
    theme === 'auto' ? 'system' : theme === 'light' || theme === 'dark' ? theme : null;

  return (
    <div className={`sn-theme${className ? ` ${className}` : ''}`} role="group" aria-label="Appearance">
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          className="sn-theme__btn"
          title={option.label}
          aria-label={option.label}
          aria-pressed={active === option.value}
          onClick={() => setTheme(option.value === 'system' ? 'auto' : option.value)}
        >
          {option.icon}
        </button>
      ))}
    </div>
  );
}
