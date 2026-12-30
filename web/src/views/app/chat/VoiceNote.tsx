import { useMemo, useRef, useState } from 'react';
import ChatIcon from './ChatIcon';

function clock(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const BARS = 32;

/** Audio message as a pill: play/pause, a seekable strip of bars, and the time. */
export default function VoiceNote({ src, id, durationMs }: { src: string; id: string; durationMs?: number | null }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [position, setPosition] = useState(0);
  // Browser-recorded webm reports an infinite duration, so the length saved
  // with the message wins and the file's own is only a fallback.
  const [fileDuration, setFileDuration] = useState(0);
  const duration = durationMs ? durationMs / 1000 : fileDuration;

  // Decorative bars, stable per message (no decoded waveform is stored).
  const bars = useMemo(() => {
    let h = 7;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return Array.from({ length: BARS }, () => {
      h = (h * 1103515245 + 12345) >>> 0;
      return 5 + ((h >>> 16) % 18);
    });
  }, [id]);
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;

  const seek = (ratio: number) => {
    const el = audioRef.current;
    if (!el || !duration) return;
    const next = Math.min(1, Math.max(0, ratio)) * duration;
    el.currentTime = next;
    setPosition(next);
  };
  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => setFailed(true));
    else el.pause();
  };

  if (failed) {
    // Unsupported format — hand over to the browser's own player.
    return <audio controls src={src} className="mt-2 h-9 max-w-full" />;
  }

  return (
    <div className="sqc-voice">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setPosition(0);
        }}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) setFileDuration(e.currentTarget.duration);
        }}
        onError={() => setFailed(true)}
      />
      <button type="button" className="sqc-voice__play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        <ChatIcon name={playing ? 'pause' : 'play'} size={15} />
      </button>
      <span
        className="sqc-voice__bars"
        role="slider"
        tabIndex={0}
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(position)}
        aria-valuetext={clock(position)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          seek((e.clientX - r.left) / r.width);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          seek((position + (e.key === 'ArrowRight' ? 5 : -5)) / (duration || 1));
        }}
      >
        {bars.map((height, i) => (
          <i key={i} style={{ height }} data-played={i / BARS < progress} />
        ))}
      </span>
      <span className="sqc-voice__time">{clock(playing || position > 0 ? position : duration)}</span>
    </div>
  );
}
