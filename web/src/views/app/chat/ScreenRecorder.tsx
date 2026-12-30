import { useEffect, useRef, useState } from 'react';
import ChatIcon from './ChatIcon';

interface Props {
  onCancel: () => void;
  onComplete: (blob: Blob, durationMs: number) => void;
}

export default function ScreenRecorder({ onCancel, onComplete }: Props) {
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: 'monitor' } as MediaTrackConstraints,
          audio: true,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        // Stop recording when user clicks browser's "Stop sharing" chip
        stream.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (!cancelled) handleStop();
        });

        const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9'
          : MediaRecorder.isTypeSupported('video/webm')
            ? 'video/webm'
            : '';
        const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
        rec.start(100);
        recorderRef.current = rec;
        startedAtRef.current = performance.now();

        timerRef.current = setInterval(() => {
          setElapsed(Math.floor((performance.now() - startedAtRef.current) / 1000));
        }, 200);
      } catch (err) {
        console.error('Screen capture denied:', err);
        onCancel();
      }
    })();

    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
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
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'video/webm' });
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
      <span className="sqc-rec__label">Recording your screen</span>
      <button type="button" onClick={handleStop} className="sqc-solidbtn">
        Stop &amp; send
      </button>
    </div>
  );
}
