// Local-calendar date helpers. Dates travel as YYYY-MM-DD, which also sorts.
export function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export function todayYmd(): string {
  return ymd(new Date());
}
export function tomorrowYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return ymd(d);
}
/** Upcoming Saturday (today if Saturday). */
export function weekendYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  return ymd(d);
}
/** Next Monday (7 days out if today is Monday). */
export function nextWeekYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return ymd(d);
}
/** A reminder's due date carries a time; reduce it to its local calendar day. */
export function toYmd(value: string | null): string | null {
  return value && value.includes('T') ? ymd(new Date(value)) : value;
}
export function shortDate(s: string): string {
  return new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
export function dateLabel(value: string): string {
  const s = toYmd(value)!;
  if (s === todayYmd()) return 'Today';
  if (s === tomorrowYmd()) return 'Tomorrow';
  return shortDate(s);
}
