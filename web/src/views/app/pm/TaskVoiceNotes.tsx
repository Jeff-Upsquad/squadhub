'use client';

import { useEffect, useRef, useState } from 'react';
import type { TaskAttachment } from '@squadhub/shared';
import api from '../../../services/api';
import { useDeleteTaskAttachment } from '../../../hooks/useTaskAttachments';

// A task's voice notes: the player and the recorder. Both the phone and the
// desktop task panel use them.

const AUDIO_SPEEDS = [0.5, 1, 1.5, 2] as const;

export function AudioAttachmentPlayer({
  attachment,
  canEdit,
  taskId,
}: {
  attachment: TaskAttachment;
  canEdit: boolean;
  taskId: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number>(0);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteMut = useDeleteTaskAttachment(taskId);

  useEffect(() => {
    const audio = new Audio(attachment.file_url);
    audioRef.current = audio;
    audio.playbackRate = speed;
    audio.addEventListener('loadedmetadata', () => setDuration(audio.duration));
    audio.addEventListener('ended', () => { setPlaying(false); setProgress(0); });
    return () => { audio.pause(); audio.src = ''; cancelAnimationFrame(rafRef.current); };
  }, [attachment.file_url]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);

  const tick = () => {
    const a = audioRef.current;
    if (a && a.duration) setProgress(a.currentTime / a.duration);
    rafRef.current = requestAnimationFrame(tick);
  };

  const togglePlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause(); setPlaying(false); cancelAnimationFrame(rafRef.current);
    } else {
      a.play(); setPlaying(true); rafRef.current = requestAnimationFrame(tick);
    }
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !a.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * a.duration;
    setProgress(a.currentTime / a.duration);
  };

  const fmtTime = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  const onDelete = async () => {
    setDeleteError(null);
    try {
      await deleteMut.mutateAsync(attachment.id);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } }; message?: string })?.response?.data?.error ||
        (err as { message?: string })?.message ||
        'Delete failed';
      // Inline (not alert()): native dialogs are suppressed in the macOS
      // WKWebView, so errors there must render in-app. Confirm stays open
      // so the user can retry.
      setDeleteError(`Couldn't delete voice note: ${msg}`);
    }
  };

  return (
    <>
    <div className="td-voice-note">
      <button type="button" onClick={togglePlay} className="td-voice-play">
        {playing ? (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21" /></svg>
        )}
      </button>
      <div className="td-voice-track" onClick={seek}>
        <div className="td-voice-track-fill" style={{ width: `${progress * 100}%` }} />
      </div>
      <span className="td-voice-time">{fmtTime(playing ? (audioRef.current?.currentTime || 0) : duration)}</span>
      <button type="button" onClick={() => { const i = AUDIO_SPEEDS.indexOf(speed as typeof AUDIO_SPEEDS[number]); setSpeed(AUDIO_SPEEDS[(i + 1) % AUDIO_SPEEDS.length]); }} className="td-voice-speed">{speed}x</button>
      {canEdit && (confirming ? (
        <>
          <span className="td-del-confirm-label">Delete?</span>
          <button type="button" onClick={() => void onDelete()} disabled={deleteMut.isPending} className="td-del-btn td-del-btn-danger">{deleteMut.isPending ? 'Deleting…' : 'Delete'}</button>
          <button type="button" onClick={() => { setConfirming(false); setDeleteError(null); }} disabled={deleteMut.isPending} className="td-del-btn">Cancel</button>
        </>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} disabled={deleteMut.isPending} className="td-voice-del" title="Delete">×</button>
      ))}
    </div>
    {deleteError && (
      <div role="alert" style={{ fontSize: 12, color: 'oklch(0.55 0.22 25)', padding: '2px 10px 6px' }}>{deleteError}</div>
    )}
    </>
  );
}

type VNRState = 'idle' | 'recording' | 'preview' | 'uploading';

export function VoiceNoteRecorder({ taskId, onUploaded, startRef, hideIdle }: {
  taskId: string;
  onUploaded: () => void;
  /** Lets a toolbar mic button start recording (the composer's voice icon). */
  startRef?: React.MutableRefObject<(() => void) | null>;
  /** Render nothing while idle — the trigger lives elsewhere. */
  hideIdle?: boolean;
}) {
  const [state, setState] = useState<VNRState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const mrRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const mimeRef = useRef('audio/webm');
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number>(0);

  const clearTimer = () => { if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; } };
  const clearPreview = () => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ''; }
    audioRef.current = null;
    cancelAnimationFrame(rafRef.current);
    setPreviewPlaying(false);
    setPreviewProgress(0);
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm',
      });
      chunksRef.current = [];
      mimeRef.current = mr.mimeType;
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearTimer();
        const blob = new Blob(chunksRef.current, { type: mr.mimeType });
        blobRef.current = blob;
        if (blob.size < 500) { setState('idle'); return; }
        const audio = new Audio(URL.createObjectURL(blob));
        audioRef.current = audio;
        audio.addEventListener('ended', () => { setPreviewPlaying(false); setPreviewProgress(0); });
        setState('preview');
      };
      mr.start();
      mrRef.current = mr;
      setElapsed(0);
      const start = Date.now();
      timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 200);
      setState('recording');
    } catch (err) {
      console.error('Mic access denied:', err);
    }
  };

  const stopRecording = () => { mrRef.current?.stop(); };
  if (startRef) startRef.current = state === 'idle' ? startRecording : null;

  const togglePreviewPlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (previewPlaying) {
      a.pause(); setPreviewPlaying(false); cancelAnimationFrame(rafRef.current);
    } else {
      a.play(); setPreviewPlaying(true);
      const tick = () => {
        if (a.duration) setPreviewProgress(a.currentTime / a.duration);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    }
  };

  const discard = () => { clearPreview(); blobRef.current = null; setState('idle'); setElapsed(0); };

  const send = async () => {
    const blob = blobRef.current;
    if (!blob) return;
    clearPreview();
    setState('uploading');
    const ext = mimeRef.current.includes('webm') ? 'webm' : 'ogg';
    const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mimeRef.current });
    try {
      const presignRes = await api.post('/pm/task-attachments/presign', {
        task_id: taskId, filename: file.name, content_type: file.type, file_size: file.size,
      });
      const { upload_url, key } = presignRes.data.data;
      await fetch(upload_url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      await api.post('/pm/task-attachments/confirm', {
        task_id: taskId, object_key: key, file_name: file.name, mime_type: file.type,
      });
      onUploaded();
    } catch (err) {
      console.error('Voice note upload failed:', err);
    }
    blobRef.current = null;
    setState('idle');
    setElapsed(0);
  };

  const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;

  if (state === 'idle') {
    if (hideIdle) return null;
    return (
      <button type="button" onClick={startRecording} className="td-voice-rec-btn" style={{ marginTop: 8 }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="1" width="6" height="12" rx="3" />
          <path d="M19 10v1a7 7 0 01-14 0v-1M12 19v4M8 23h8" />
        </svg>
        Record voice note
      </button>
    );
  }

  if (state === 'recording') {
    return (
      <div className="td-voice-note" style={{ marginTop: 8, background: 'color-mix(in oklch, oklch(0.55 0.22 25) 6%, var(--surface))' }}>
        <span className="td-voice-pulse" />
        <span style={{ color: '#ef4444', fontWeight: 600, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{fmtTime(elapsed)}</span>
        <span style={{ flex: 1, fontSize: 11, color: 'var(--sh-ink-3)' }}>Recording…</span>
        <button type="button" onClick={stopRecording} className="td-voice-speed" style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)' }}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2" /></svg>
          Stop
        </button>
      </div>
    );
  }

  if (state === 'preview') {
    return (
      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="td-voice-note">
          <button type="button" onClick={togglePreviewPlay} className="td-voice-play">
            {previewPlaying ? (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21" /></svg>
            )}
          </button>
          <div className="td-voice-track" onClick={(e) => {
            const a = audioRef.current;
            if (!a || !a.duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            a.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * a.duration;
            setPreviewProgress(a.currentTime / a.duration);
          }}>
            <div className="td-voice-track-fill" style={{ width: `${previewProgress * 100}%` }} />
          </div>
          <span className="td-voice-time">{fmtTime(elapsed)}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <button type="button" onClick={discard} className="td-voice-speed" style={{ color: 'var(--sh-ink-3)' }}>
            Delete
          </button>
          <button type="button" onClick={send} className="td-voice-speed" style={{ background: 'var(--sh-ink)', color: 'var(--surface)', borderColor: 'var(--sh-ink)' }}>
            Send
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="td-voice-note" style={{ marginTop: 8, opacity: 0.6 }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="animate-spin"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg>
      <span style={{ fontSize: 12, color: 'var(--sh-ink-3)' }}>Uploading voice note…</span>
    </div>
  );
}
