import type { Notification } from '@squadhub/shared';

export const BROWSER_NOTIF_STORAGE_KEY = 'squadhub-browser-notifications-enabled';

const TYPE_LABELS: Record<string, string> = {
  task_assigned: 'Task Assigned',
  task_updated: 'Task Updated',
  task_completed: 'Task Completed',
  task_commented: 'New Comment',
  task_due_soon: 'Due Soon',
  task_reminder: 'Reminder',
  timer_reminder: 'Timer reminder',
  mention: 'Mention',
  message_mention: 'Mention',
  channel_message: 'New Post',
  thread_reply: 'Thread Reply',
  dm_received: 'Direct Message',
  reaction_added: 'Reaction',
  sop_flag: 'SOP flag',
  sop_strike: 'SOP strike',
};

const recentlyShownIds = new Set<string>();

/** Phone/tablet or computer — picks which "push" preference applies here. */
export function currentDevice(): 'mobile' | 'desktop' {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent;
  // iPadOS Safari reports itself as a Mac; only the touch points give it away.
  const iPad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return iPad || /Mobi|Android|iPhone|iPad/i.test(ua) ? 'mobile' : 'desktop';
}

export function isBrowserNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isBrowserNotificationsEnabled(): boolean {
  try {
    return localStorage.getItem(BROWSER_NOTIF_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setBrowserNotificationsEnabled(enabled: boolean): void {
  localStorage.setItem(BROWSER_NOTIF_STORAGE_KEY, enabled ? 'true' : 'false');
}

export function isDesktopNotificationsReady(): boolean {
  return (
    isBrowserNotificationsSupported() &&
    isBrowserNotificationsEnabled() &&
    Notification.permission === 'granted'
  );
}

/** If the user already allowed notifications in the browser, turn the in-app toggle on. */
export function syncBrowserNotificationPreference(): void {
  if (!isBrowserNotificationsSupported()) return;
  if (Notification.permission === 'granted' && !isBrowserNotificationsEnabled()) {
    setBrowserNotificationsEnabled(true);
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserNotificationsSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission> {
  if (!isBrowserNotificationsSupported()) return 'denied';
  return Notification.requestPermission();
}

function notificationSubtitle(type: string): string {
  return TYPE_LABELS[type] || 'Notification';
}

/** Open inbox and select a notification (SPA navigation + InboxView deep-link). */
export function navigateToInboxNotification(
  notificationId: string,
  workspaceId?: string,
): void {
  window.__pendingInboxNotificationId = notificationId;

  const url = new URL(window.location.href);
  if (workspaceId) {
    url.pathname = `/app/workspace/${workspaceId}`;
  }
  url.searchParams.set('open_inbox', notificationId);
  const next = `${url.pathname}${url.search}`;
  window.history.pushState({}, '', next);

  window.dispatchEvent(
    new CustomEvent('squadhub:open-inbox', { detail: { notificationId } }),
  );
}

export function openTimerReminder(id: string): void {
  window.dispatchEvent(new CustomEvent<string>('squadhub:timer-reminder', { detail: id }));
}

function shouldShowOsNotification(): boolean {
  return isDesktopNotificationsReady();
}

/** Show a native OS notification (deduped by notification id). */
export function showBrowserNotification(n: Pick<Notification, 'id' | 'title' | 'body' | 'type' | 'metadata' | 'push_mobile' | 'push_desktop'>): void {
  if (!shouldShowOsNotification()) return;
  const replyBy = n.metadata?.reply_by;
  if (typeof replyBy === 'string' && Date.parse(replyBy) <= Date.now()) return;
  if ((currentDevice() === 'mobile' ? n.push_mobile : n.push_desktop) === false) return;
  if (recentlyShownIds.has(n.id)) return;
  recentlyShownIds.add(n.id);
  if (recentlyShownIds.size > 100) {
    const oldest = recentlyShownIds.values().next().value;
    if (oldest) recentlyShownIds.delete(oldest);
  }

  const body = n.body || notificationSubtitle(n.type);
  const workspaceId =
    typeof n.metadata?.workspace_id === 'string' ? n.metadata.workspace_id : undefined;

  try {
    const osNotif = new window.Notification(n.title, {
      body,
      tag: n.id,
    });

    osNotif.onclick = () => {
      osNotif.close();
      window.focus();
      if (n.type === 'timer_reminder') openTimerReminder(n.id);
      else navigateToInboxNotification(n.id, workspaceId);
    };
  } catch {
    // Browser blocked — ignore.
  }
}

/** Fire immediately after the user grants permission (confirms macOS/Windows delivery). */
export function showTestBrowserNotification(): void {
  if (!shouldShowOsNotification()) return;
  try {
    const osNotif = new window.Notification('UpSquad', {
      body: 'Desktop notifications are on. New inbox alerts will appear here.',
      tag: 'squadhub-test',
    });
    osNotif.onclick = () => {
      osNotif.close();
      window.focus();
    };
  } catch {
    // ignore
  }
}

/** @deprecated use showBrowserNotification */
export const maybeShowBrowserNotification = showBrowserNotification;
