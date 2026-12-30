import { useEffect, useRef, useState } from 'react';
import ChatIcon from './ChatIcon';

interface Props {
  onCancel: () => void;
  onComplete: (blob: Blob, durationMs: number) => void;
}

// Hold-to-record voice notes. Renders an inline strip that replaces the
// composer text input while active. Releasing the mic button while >300ms
// have elapsed commits the recording. Pressing Escape cancels.
//
// Lightweight waveform is rendered by sampling the analyser node at ~30Hz.
export default function VoiceRecorder({ onCancel, onComplete }: Props) {
  const [elapsed, setElapsed] = useState(0); // seconds
  const [samples, setSamples] = useState<number[]>([]); // 0..1 amplitude
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        // Set up analyser for waveform
        const AC = window.AudioContext || (window as typeof window & { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AC();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        analyserRef.current = analyser;

        // Start MediaRecorder
        const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : (MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '');
        const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
        rec.start(100);
        recorderRef.current = rec;
        startedAtRef.current = performance.now();

        // Sampling loop
        const buf = new Uint8Array(analyser.frequencyBinCount);
        let lastTick = 0;
        const tick = (now: number) => {
          if (cancelled || !analyserRef.current) return;
          analyser.getByteTimeDomainData(buf);
          // RMS amplitude (0..1)
          let sum = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / buf.length);
          if (now - lastTick > 80) {
            lastTick = now;
            setSamples((cur) => [...cur.slice(-39), Math.min(1, rms * 3)]);
            setElapsed(Math.floor((performance.now() - startedAtRef.current) / 1000));
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch (err) {
        console.error('Mic access denied:', err);
        alert('Microphone access denied. Allow mic permission and try again.');
        onCancel();
      }
    })();

    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStop = () => {
    const rec = recorderRef.current;
    if (!rec) return onCancel();
    const durationMs = performance.now() - startedAtRef.current;
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
      if (durationMs < 300) {
        onCancel();
        return;
      }
      onComplete(blob, Math.round(durationMs));
    };
    rec.stop();
  };

  const handleCancel = () => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
    onCancel();
  };

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className="sqc-rec">
      <button type="button" className="sqc-iconbtn" onClick={handleCancel} title="Cancel recording" aria-label="Cancel recording">
        <ChatIcon name="close" stroke={2} />
      </button>
      <span className="sqc-rec__dot" />
      <span className="sqc-rec__time">{fmt(elapsed)}</span>
      <div className="sqc-rec__bars" aria-hidden>
        {samples.map((s, i) => (
          <i key={i} style={{ height: `${Math.max(4, s * 24)}px` }} />
        ))}
      </div>
      <button type="button" onClick={handleStop} className="sqc-solidbtn">
        Send
      </button>
    </div>
  );
}
