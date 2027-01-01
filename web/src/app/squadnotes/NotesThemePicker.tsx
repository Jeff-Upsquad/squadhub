'use client';

import { useThemeStore } from '@/stores/themeStore';

const OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'System' },
] as const;

// Writes the shared SquadHub preference, so "System" keeps following the
// device setting here too.
export default function NotesThemePicker() {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  return (
    <div className="sn-segs" role="group" aria-label="Appearance">
      {OPTIONS.map(({ value, label }) => (
        <button key={value} type="button" className="sn-seg" aria-pressed={theme === value} onClick={() => setTheme(value)}>
          {label}
        </button>
      ))}
    </div>
  );
}
