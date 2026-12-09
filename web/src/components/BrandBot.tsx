'use client';

import { useEffect, useRef, useState } from 'react';

// ---- Animated brand bot — idles through moods, blinks, smiles on hover ----
// The same face marks the product in the left rail's brand tile. `size`
// scales the squircle (rail: 40, sidebar: 30) while the face keeps its
// 30×30 drawing coordinates.
type Mood = 'neutral' | 'happy' | 'wink' | 'surprised';
const MOODS: Mood[] = ['neutral', 'happy', 'wink', 'surprised'];
const MOOD_LABEL: Record<Mood, string> = { neutral: 'Ready', happy: 'Happy', wink: 'Wink', surprised: 'Surprised' };
const MOOD_TRANSFORM: Record<Mood, string> = { neutral: 'none', happy: 'translateY(-1px)', wink: 'rotate(-6deg)', surprised: 'scale(1.06)' };

export default function BrandBot({
  size = 30,
  className = '',
  title,
}: {
  size?: number;
  className?: string;
  /** Tooltip override — the rail's brand tile reads "SquadHub". */
  title?: string;
}) {
  const [moodIdx, setMoodIdx] = useState(0);
  const [blink, setBlink] = useState(false);
  const [hover, setHover] = useState(false);
  const hoverRef = useRef(false);
  hoverRef.current = hover;

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const moodTimer = setInterval(() => { if (!hoverRef.current) setMoodIdx((m) => (m + 1) % MOODS.length); }, 2600);
    let blinkOff: ReturnType<typeof setTimeout> | undefined;
    const blinkTimer = setInterval(() => {
      setBlink(true);
      blinkOff = setTimeout(() => setBlink(false), 140);
    }, 3700);
    return () => { clearInterval(moodTimer); clearInterval(blinkTimer); clearTimeout(blinkOff); };
  }, []);

  const mood: Mood = hover ? 'happy' : MOODS[moodIdx];
  const st = { stroke: '#fff', strokeWidth: 2, strokeLinecap: 'round' as const, fill: 'none' };
  const openEye = (x: number) => blink
    ? <rect key={`e${x}`} x={x - 1.5} y={12.5} width={3} height={1.2} rx={0.6} fill="#fff" />
    : <rect key={`e${x}`} x={x - 1.5} y={10.5} width={3} height={5} rx={1.5} fill="#fff" />;

  let parts: React.ReactNode;
  if (mood === 'happy') {
    parts = <>
      <path d="M9 14 Q11 10.8 13 14" {...st} />
      <path d="M17 14 Q19 10.8 21 14" {...st} />
      <path d="M10.5 18 Q15 23.5 19.5 18 Z" fill="#fff" />
    </>;
  } else if (mood === 'wink') {
    parts = <>
      <path d="M9 13 Q11 15.2 13 13" {...st} />
      {openEye(19)}
      <path d="M11 19 Q15 22.5 19 19" {...st} />
    </>;
  } else if (mood === 'surprised') {
    parts = <>
      <circle cx={11} cy={13} r={blink ? 0.8 : 2.2} fill="#fff" />
      <circle cx={19} cy={13} r={blink ? 0.8 : 2.2} fill="#fff" />
      <circle cx={15} cy={20} r={1.8} {...st} strokeWidth={1.8} />
    </>;
  } else {
    parts = <>
      {openEye(11)}
      {openEye(19)}
      <path d="M11.5 19.5 Q15 21.8 18.5 19.5" {...st} />
    </>;
  }

  return (
    <span
      title={title ?? MOOD_LABEL[mood]}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={`sb-brand-bot grid shrink-0 place-items-center ${className}`}
      style={{ width: size, height: size, borderRadius: size >= 36 ? 13 : 10, transform: MOOD_TRANSFORM[mood] }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 30 30">{parts}</svg>
    </span>
  );
}
