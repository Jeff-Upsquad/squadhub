import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { getDailyQuote } from '../../../lib/dailyQuote';

/**
 * Shared hero for every role home: greeting with a muted full-stop, then the
 * date and daily quote on one line. `greetingPrefix` overrides the time-of-day
 * greeting; `aside` slots a widget (e.g. the work timer) into the top-right.
 * `quoted={false}` leaves the quote out (phones have no room for it).
 */
export default function HomeHero({ greetingPrefix, aside, quoted = true }: { greetingPrefix?: string; aside?: ReactNode; quoted?: boolean }) {
  const user = useAuthStore((s) => s.user);

  const { eyebrow, firstName } = useMemo(() => {
    const now = new Date();
    const day = now.toLocaleDateString('en-US', { weekday: 'long' });
    const dt = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const start = new Date(now.getFullYear(), 0, 1);
    const weekNum = Math.ceil((((now.getTime() - start.getTime()) / 86400000) + start.getDay() + 1) / 7);
    const quarter = Math.floor(now.getMonth() / 3) + 1;
    const name = (user?.display_name || user?.email || 'there').split(/[@ ]/)[0];
    return {
      eyebrow: `${day}, ${dt} · Week ${weekNum} · Q${quarter}`,
      firstName: name.charAt(0).toUpperCase() + name.slice(1),
    };
  }, [user]);

  const greeting = useMemo(() => {
    if (greetingPrefix) return greetingPrefix;
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }, [greetingPrefix]);

  const quote = useMemo(() => getDailyQuote(), []);

  return (
    <header className="hh">
      <div className="hh-lede">
        <h1>{greeting}, {firstName}<span aria-hidden="true">.</span></h1>
        {quoted ? <p title={quote}>{eyebrow}<i aria-hidden="true" />{quote}</p> : <p>{eyebrow}</p>}
      </div>
      {aside}
    </header>
  );
}
