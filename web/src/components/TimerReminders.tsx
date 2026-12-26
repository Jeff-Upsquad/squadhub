'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import api from '../services/api';
import { useAuthStore } from '../stores/authStore';

type Reminder = { id: string; kind: 'work' | 'break' | 'daily'; deadline: number | null };

export default function TimerReminders() {
  const signedIn = useAuthStore((state) => !!state.accessToken);
  const userId = useAuthStore((state) => state.user?.id);
  const queryClient = useQueryClient();
  const queryKey = ['timer-reminders', userId];
  const [dismissedId, setDismissedId] = useState<string>();
  const [clock, setClock] = useState(Date.now);
  const [openedId, setOpenedId] = useState<string>();
  const reminders = useQuery({
    queryKey,
    enabled: signedIn && !!userId,
    queryFn: () => api.get<{ data: Reminder[] }>('/timer/reminders').then((response) => response.data.data),
    refetchInterval: 15_000,
  });
  const reply = useMutation({
    mutationFn: async ({ id, keep }: { id: string; keep: boolean }) => {
      try {
        await api.post('/timer/reminders/reply', { id, keep });
      } catch (error) {
        if (!isAxiosError(error) || error.response?.status !== 409) throw error;
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        ...['timer-active', 'timer-stats', 'timer-sessions', 'notifications'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] })),
      ]);
    },
  });

  useEffect(() => {
    if (!userId || !signedIn) return;
    let lastSent = 0;
    let activity = 0;
    const report = () => {
      if (activity <= lastSent || document.visibilityState !== 'visible') return;
      lastSent = Date.now();
      void api.post('/timer/activity').catch(() => {});
    };
    const record = (event: Event) => {
      if (!event.isTrusted || document.visibilityState !== 'visible') return;
      if (event instanceof KeyboardEvent && (event.repeat || event.key === 'Tab')) return;
      activity = Date.now();
      if (activity - lastSent >= 30_000) report();
    };
    document.addEventListener('pointerdown', record, { passive: true });
    document.addEventListener('keydown', record);
    const interval = window.setInterval(report, 30_000);
    return () => {
      document.removeEventListener('pointerdown', record);
      document.removeEventListener('keydown', record);
      window.clearInterval(interval);
    };
  }, [userId, signedIn]);

  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      setDismissedId((previous) => previous === id ? undefined : previous);
      setOpenedId(id);
      void queryClient.invalidateQueries({ queryKey: ['timer-reminders'] });
    };
    window.addEventListener('squadhub:timer-reminder', open);
    return () => window.removeEventListener('squadhub:timer-reminder', open);
  }, [queryClient]);

  const now = Math.max(clock, Date.now());
  const available = reminders.data?.filter((item) =>
    item.id !== dismissedId && (item.deadline === null || item.deadline > now));
  const linkedId = typeof window === 'undefined' ? null
    : new URLSearchParams(window.location.search).get('timer_reminder');
  const reminder = available?.find((item) => item.id === (openedId ?? linkedId)) ?? available?.[0];

  useEffect(() => {
    if (!reminder?.deadline) return;
    const interval = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [reminder?.deadline]);

  if (!signedIn || !reminder) return null;

  const minutes = reminder.deadline === null ? null
    : Math.max(1, Math.ceil((reminder.deadline - now) / 60_000));
  const isBreak = reminder.kind === 'break';
  return (
    <section aria-label="Timer reminder"
      className="sh-float fixed bottom-4 right-4 z-[130] w-[min(360px,calc(100vw-2rem))] rounded-2xl border p-4 shadow-lg"
      style={{ borderColor: 'var(--sh-hair)', background: 'var(--surface)', color: 'var(--sh-ink)' }}>
      <h2 className="font-semibold">{isBreak ? 'Still on a break?' : 'Still working?'}</h2>
      <p className="mt-1 text-sm">
        {minutes === null ? 'You’ve logged 8 hours today.'
          : `Reply within ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} to keep the timer running.`}
      </p>
      {reply.isError && <p role="alert" className="mt-2 text-sm">Couldn’t send your reply. Try again.</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2 text-sm">
        {reminder.kind === 'daily' && (
          <button type="button" className="px-2 py-1.5" onClick={() => setDismissedId(reminder.id)}>Later</button>
        )}
        <button type="button" disabled={reply.isPending} className="rounded-lg border px-2 py-1.5"
          onClick={() => reply.mutate({ id: reminder.id, keep: false })}>Stop timer</button>
        <button type="button" disabled={reply.isPending} className="rounded-lg bg-[#2962FF] px-2 py-1.5 text-white"
          onClick={() => reply.mutate({ id: reminder.id, keep: true })}>
          {isBreak ? 'Continue break' : 'Keep working'}
        </button>
      </div>
    </section>
  );
}
