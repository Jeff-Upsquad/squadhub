'use client';

/**
 * Notification management — a channel/DM screen plus the user's defaults.
 * One dialog for every surface: centred on desktop, full-screen on phones.
 */

import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { NotificationCategory, NotificationLevel } from '@squadhub/shared';
import {
  useConversationNotifications,
  useNotificationDefaults,
  useUpdateConversationNotifications,
  useUpdateNotificationDefaults,
} from '../hooks/useNotificationPreferences';
import { useNotificationSettingsStore, type NotificationSettingsTarget } from '../stores/notificationSettingsStore';
import type { ChatKind } from '../stores/workspaceStore';
import BrowserNotificationsToggle from './BrowserNotificationsToggle';

const BELL = 'M18 8.6a6 6 0 1 0-12 0c0 6.4-2.4 8.2-2.4 8.2h16.8S18 15 18 8.6M13.7 20.4a2 2 0 0 1-3.4 0';
const PATHS = {
  bell: BELL,
  ring: `${BELL}M2.5 7.5A7 7 0 0 1 5 3M21.5 7.5A7 7 0 0 0 19 3`,
  mute: `${BELL}M4 21 20 3`,
  phone: 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2',
  desktop: 'M4 4.5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM9 20.5h6M12 16.5v4',
  thread: 'M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.6A7.5 7.5 0 1 1 20 11.5zM9 10h6M9 13h4',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  reset: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.5',
};

function Icon({ path, className = 'h-5 w-5' }: { path: keyof typeof PATHS; className?: string }) {
  return (
    <svg aria-hidden className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[path]} />
    </svg>
  );
}

const LEVELS: Record<ChatKind, { value: NotificationLevel; icon: keyof typeof PATHS; label: string; hint: string }[]> = {
  channel: [
    { value: 'all', icon: 'ring', label: 'All new posts', hint: 'Messages and threads you follow' },
    { value: 'mentions', icon: 'bell', label: 'Just mentions', hint: '@you and @all' },
    { value: 'mute', icon: 'mute', label: 'Mute conversation', hint: 'Only get notified if someone @mentions you personally' },
  ],
  // DMs have no @all, so "just mentions" and "mute" would be the same thing.
  dm: [
    { value: 'all', icon: 'ring', label: 'All messages', hint: 'Every message in the conversation' },
    { value: 'mute', icon: 'mute', label: 'Mute conversation', hint: 'Only get notified if someone @mentions you personally' },
  ],
};

const CATEGORIES: { value: NotificationCategory; label: string; hint: string }[] = [
  { value: 'tasks', label: 'Tasks', hint: 'Assignments, updates, comments and due dates' },
  { value: 'reminders', label: 'Reminders', hint: 'Reminders you set on tasks' },
  { value: 'meetings', label: 'Meetings', hint: 'Invites, changes and cancellations' },
  { value: 'learning', label: 'Resources', hint: 'Shared docs, assignments and reviews' },
  { value: 'support', label: 'Support', hint: 'Ticket replies and assignments' },
];

const rowClass =
  'flex w-full items-center gap-4 px-5 py-3 text-left transition hover:bg-[var(--sh-hair-3)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--sh-ink)]';

function RowText({ label, hint }: { label: string; hint?: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-[14.5px] text-[var(--foreground)]">{label}</span>
      {hint && <span className="mt-0.5 block text-[12.5px] leading-snug text-[var(--foreground-dim)]">{hint}</span>}
    </span>
  );
}

function SwitchRow({ icon, label, hint, on, onChange }: {
  icon?: keyof typeof PATHS; label: string; hint?: string; on: boolean; onChange: (on: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={on} className={rowClass} onClick={() => onChange(!on)}>
      {icon && <Icon path={icon} />}
      <RowText label={label} hint={hint} />
      <span
        aria-hidden
        className={`relative h-6 w-11 shrink-0 rounded-full border-2 transition ${
          on ? 'border-[var(--sh-ink)] bg-[var(--sh-ink)]' : 'border-[var(--foreground-dim)]'
        }`}
      >
        <span
          className={`absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full transition-all ${
            on ? 'left-[22px] bg-[var(--surface)]' : 'left-[3px] bg-[var(--foreground-dim)]'
          }`}
        />
      </span>
    </button>
  );
}

function LevelPicker({ kind, value, onChange, label }: {
  kind: ChatKind; value: NotificationLevel; onChange: (l: NotificationLevel) => void; label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label}>
      {LEVELS[kind].map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} className={rowClass} onClick={() => !on && onChange(o.value)}>
            <Icon path={o.icon} />
            <RowText label={o.label} hint={o.hint} />
            <span
              aria-hidden
              className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${on ? 'border-[var(--sh-ink)]' : 'border-[var(--foreground-dim)]'}`}
            >
              {on && <span className="h-2.5 w-2.5 rounded-full bg-[var(--sh-ink)]" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="border-b border-[var(--sh-hair)] py-3 last:border-b-0">
      <div className="px-5 pb-1 pt-1">
        <h3 className="text-[13.5px] font-bold text-[var(--foreground)]">{title}</h3>
        {hint && <p className="mt-0.5 text-[12.5px] text-[var(--foreground-dim)]">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Status({ error, onRetry }: { error: boolean; onRetry: () => void }) {
  return (
    <div className="px-5 py-10 text-center text-[13px] text-[var(--foreground-dim)]" role={error ? 'alert' : 'status'}>
      {error ? (
        <>
          Couldn&apos;t load your notification settings.{' '}
          <button type="button" className="font-semibold underline" onClick={onRetry}>Try again</button>
        </>
      ) : (
        'Loading…'
      )}
    </div>
  );
}

function DeviceSwitches({ mobile, desktop, onChange }: {
  mobile: boolean; desktop: boolean; onChange: (patch: { mobile_push?: boolean; desktop_push?: boolean }) => void;
}) {
  return (
    <>
      <SwitchRow icon="phone" label="Mobile notifications" on={mobile} onChange={(v) => onChange({ mobile_push: v })} />
      <SwitchRow icon="desktop" label="Desktop notifications" on={desktop} onChange={(v) => onChange({ desktop_push: v })} />
    </>
  );
}

function ConversationSettings({ target }: { target: NonNullable<NotificationSettingsTarget> }) {
  const open = useNotificationSettingsStore((s) => s.open);
  const { data, isError, refetch } = useConversationNotifications(target.kind, target.id);
  const update = useUpdateConversationNotifications(target.kind, target.id);
  if (!data) return <Status error={isError} onRetry={() => void refetch()} />;
  const { effective } = data;
  return (
    <>
      {data.customized && (
        <p
          className="mx-5 mt-4 rounded-xl px-4 py-3 text-[13px] leading-snug text-[var(--foreground)]"
          style={{ background: 'color-mix(in srgb, #1d9bd1 14%, var(--surface))' }}
        >
          You&apos;ve customized notifications for this {target.kind === 'dm' ? 'conversation' : 'channel'}, so things may look
          different from your default settings.
        </p>
      )}
      <Section title="How to notify you" hint="Choose if you want to get push notifications.">
        <DeviceSwitches mobile={effective.mobile_push} desktop={effective.desktop_push} onChange={(p) => update.mutate(p)} />
      </Section>
      <Section title="Let you know about">
        <LevelPicker label="Let you know about" kind={target.kind} value={effective.level} onChange={(level) => update.mutate({ level })} />
        {target.kind === 'channel' && effective.level === 'mentions' && (
          <SwitchRow
            icon="thread"
            label="Include thread replies"
            hint="Replies in threads you follow"
            on={effective.thread_replies}
            onChange={(thread_replies) => update.mutate({ thread_replies })}
          />
        )}
      </Section>
      <Section title="More">
        {data.customized && (
          <button type="button" className={rowClass} onClick={() => update.mutate(null)}>
            <Icon path="reset" />
            <RowText label="Use my defaults" hint="Remove the custom settings above" />
          </button>
        )}
        <button type="button" className={rowClass} onClick={() => open(null)}>
          <Icon path="sliders" />
          <RowText label="Advanced options" hint="Customize your defaults" />
        </button>
      </Section>
    </>
  );
}

function DefaultSettings() {
  const { data, isError, refetch } = useNotificationDefaults();
  const update = useUpdateNotificationDefaults();
  if (!data) return <Status error={isError} onRetry={() => void refetch()} />;
  return (
    <>
      <Section title="How to notify you" hint="Applies everywhere, unless a conversation has its own settings.">
        <DeviceSwitches mobile={data.mobile_push} desktop={data.desktop_push} onChange={(p) => update.mutate(p)} />
      </Section>
      <Section title="Channels">
        <LevelPicker label="Channels" kind="channel" value={data.channel_level} onChange={(channel_level) => update.mutate({ channel_level })} />
        {data.channel_level === 'mentions' && (
          <SwitchRow
            icon="thread"
            label="Include thread replies"
            hint="Replies in threads you follow"
            on={data.thread_replies}
            onChange={(thread_replies) => update.mutate({ thread_replies })}
          />
        )}
      </Section>
      <Section title="Direct messages">
        <LevelPicker label="Direct messages" kind="dm" value={data.dm_level} onChange={(dm_level) => update.mutate({ dm_level })} />
      </Section>
      <Section title="Alert me about" hint="Turned off, these still arrive in your inbox, silently.">
        {CATEGORIES.map((c) => (
          <SwitchRow
            key={c.value}
            label={c.label}
            hint={c.hint}
            on={!data.silenced_categories.includes(c.value)}
            onChange={(on) =>
              update.mutate({
                silenced_categories: on
                  ? data.silenced_categories.filter((x) => x !== c.value)
                  : [...data.silenced_categories, c.value],
              })
            }
          />
        ))}
      </Section>
      <Section title="This browser" hint="Your browser also needs permission to show alerts here.">
        <div className="px-2">
          <BrowserNotificationsToggle />
        </div>
      </Section>
    </>
  );
}

export default function NotificationSettingsHost() {
  const { isOpen, target, close } = useNotificationSettingsStore();

  useEffect(() => {
    if (!isOpen) return;
    // Capture phase, so Escape closes this and not the panel underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, close]);

  if (!isOpen) return null;
  const title = target ? (target.kind === 'dm' ? 'Conversation notifications' : 'Channel notifications') : 'Notifications';

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/30 md:p-6" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex h-full w-full flex-col overflow-hidden bg-[var(--surface)] text-[var(--foreground)] shadow-2xl md:h-auto md:max-h-[86vh] md:max-w-[480px] md:rounded-2xl md:border md:border-[var(--sh-hair)]"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center gap-3 border-b border-[var(--sh-hair)] px-5 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-bold">{title}</h2>
            {target && (
              <p className="truncate text-[12.5px] text-[var(--foreground-dim)]">
                {target.kind === 'channel' ? '# ' : ''}
                {target.title}
              </p>
            )}
          </div>
          <button type="button" autoFocus aria-label="Close" onClick={close} className="grid h-9 w-9 place-items-center rounded-full hover:bg-[var(--sh-hair-3)]">
            <svg aria-hidden className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          {target ? <ConversationSettings key={`${target.kind}:${target.id}`} target={target} /> : <DefaultSettings />}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Bell for a conversation header. */
export function ConversationNotificationsButton({ kind, id, title, className }: {
  kind: ChatKind; id: string; title: string; className: string;
}) {
  const open = useNotificationSettingsStore((s) => s.open);
  return (
    <button type="button" className={className} title="Notifications" aria-label="Notification settings" onClick={() => open({ kind, id, title })}>
      <Icon path="bell" className="h-[18px] w-[18px]" />
    </button>
  );
}
