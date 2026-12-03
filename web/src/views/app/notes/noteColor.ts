const NOTE_COLORS = ['#7acb5e', '#f5a623', '#b18cf2', '#6aa8ff', '#f07f9b', '#43c6b8'];

/** Stable accent per page, used for the dot in lists and beside the title. */
export function noteColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return NOTE_COLORS[hash % NOTE_COLORS.length];
}

export function initials(value: string | null | undefined): string {
  const parts = (value || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
  const result = parts.map((part) => part[0]?.toUpperCase() ?? '').join('');
  return result || 'S';
}

export const noteShortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
