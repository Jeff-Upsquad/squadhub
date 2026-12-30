import { useReminderAlerts } from '../components/ReminderAlerts';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';

const ADMIN_APP_URL = process.env.NEXT_PUBLIC_ADMIN_URL || (process.env.NODE_ENV === 'production' ? '/admin' : 'http://localhost:3001');
import { useWorkspaceStore, type ChatKind } from '../stores/workspaceStore';
import { useAuthStore } from '../stores/authStore';
import { useWorkUnlockWatch } from '../hooks/useWorkUnlockWatch';
import { usePMStore } from '../stores/pmStore';
import { useCompanionTimerSync } from '../hooks/useCompanionTimerSync';
import { useCompanionTaskTimers } from '../hooks/useCompanionTaskTimers';
import { useTimerAutoSave } from '../hooks/useTimerAutoSave';
import { loadViewPreferences } from '../stores/viewPreferencesSync';
import { isWorkLocked } from '@squadhub/shared';
import type { Workspace, Channel } from '@squadhub/shared';
import { connectSocket, disconnectSocket, getSocket } from '../services/socket';
import { syncHomeTaskCompletion } from '../hooks/useTasks';
import { usePresenceStore } from '../stores/presenceStore';
import ChatPanel from '../views/app/chat/ChatPanel';
import HuddleDock from '../views/app/huddles/HuddleDock';
import HuddleHeaderButton from '../views/app/huddles/HuddleHeaderButton';
import SupportChannelView from '../views/app/support/SupportChannelView';
import SupportAdminPage from '../views/app/support-admin/SupportAdminPage';
import { useSupportOverview } from '../hooks/useSupport';
import ChatSearch from '../views/app/chat/ChatSearch';
import CreateChannelModal from '../views/app/chat/CreateChannelModal';
import GlobalCreateTaskModal from '../views/app/pm/GlobalCreateTaskModal';
import ConvertToTaskModal from '../views/app/pm/ConvertToTaskModal';
import { DEEP_LINK_EVENT, useDeepLinkStore } from '../lib/deepLinks';
import type { SavedDraft } from '../stores/draftTaskStore';
import ToastContainer from '../components/Toast';
import { useWorkBlockNotifier } from '../hooks/useWorkBlockNotifier';
import DraftTasksWidget from '../components/DraftTasksWidget';
import GlobalQuickCreateFab from '../components/GlobalQuickCreateFab';
import ListPage from '../views/app/pm/ListPage';
import FolderPage from '../views/app/pm/FolderPage';
import SpacePage from '../views/app/pm/SpacePage';
import HomeSidebar from '../views/app/HomeSidebar';
import SearchPalette from '../views/app/SearchPalette';
import SettingsSlider from '../components/SettingsSlider';
import CheckInWidget from '../views/app/checkin/CheckInWidget';
import CheckInsPage from '../views/app/check-ins/CheckInsPage';
import CandidatesPage from '../views/app/candidates/CandidatesPage';
import PartnerPaymentsPage from '../views/app/partner-payments/PartnerPaymentsPage';
import CrmTeamChatView from '../views/app/teamchat/CrmTeamChatView';
import ShcrmTeamChatEmbedView from '../views/app/teamchat/ShcrmTeamChatEmbedView';
import MeetingsView from '../views/app/meetings/MeetingsView';
import GlobalMeetingPanel from '../views/app/meetings/GlobalMeetingPanel';
import ExternalTabPane from '../components/ExternalTabPane';
import NotesShell from '../views/app/notes/NotesShell';
import { readNoteLink } from '../views/app/notes/noteLink';
import { useNotesStore } from '../stores/notesStore';
import { useHasMiniApp } from '../hooks/useMiniApps';
import { useDms } from '../hooks/useDms';
import TimeManagementPage from '../views/app/time-management/TimeManagementPage';
import SalesLeadsPage from '../views/app/sales/SalesLeadsPage';
import LeadsPage from '../views/app/leads/LeadsPage';
import ThemeToggle from '../components/ThemeToggle';
import RailTimer from './RailTimer';
import BrandBot from '../components/BrandBot';
import ActiveTimerTiles from '../components/ActiveTimer';
import TimerConflictDialog from '../components/TimerConflictDialog';
import TimerLimitWatcher from '../components/TimerLimitWatcher';
import TimerModeDialog from '../components/TimerModeDialog';
import TimeSheetPanel from '../components/TimeSheetPanel';
import ClientDashboard from '../views/app/client/ClientDashboard';
import PartnerCashBook from '../views/app/partner/PartnerCashBook';
import PartnerOpportunities from '../views/app/partner/PartnerOpportunities';
import PartnerWorkLockedPage from '../views/app/partner/PartnerWorkLockedPage';
import ClientCashBook from '../views/app/client/ClientCashBook';
import ClientSubscriptionCards from '../views/app/client/ClientSubscriptionCards';
import ClientJobCards from '../views/app/client/ClientJobCards';
import ClientDesignDashboard from '../views/app/pm/client-design/ClientDesignDashboard';
import Home from '../views/app/home/Home';
import GoalsView from '../views/app/goals/GoalsView';
import { GoalsHost } from '../views/app/goals/GoalIntegration';
import { useGoalsUI } from '../views/app/goals/goalsStore';
import GlobalTaskDetailPanel from '../views/app/home/GlobalTaskDetailPanel';
import GlobalTaskPeekPanel from '../views/app/home/GlobalTaskPeekPanel';
import ChatSidePanel from '../views/app/chat/ChatSidePanel';
import ChannelContainerLink from '../views/app/chat/ChannelContainerLink';
import GroupRunDetailPanel from '../views/app/pm/GroupRunDetailPanel';
import EmergencyBanner from '../views/app/pm/EmergencyBanner';
import InboxView from '../views/app/InboxView';
import InboxSlider from '../components/InboxSlider';
import TasksPreviewPanel from '../components/TasksPreviewPanel';
import MyTasksView from '../views/app/MyTasksView';
import DayPlannerView from '../views/app/DayPlannerView';
import CalendarView from '../views/app/calendar/CalendarView';
import RoutinesView from '../views/app/RoutinesView';
import LearningShell from '../views/app/learning/LearningShell';
import LearningSidebar from '../views/app/learning/LearningSidebar';
import ClipsView from '../views/app/clips/ClipsView';
import AppsSidebar from '../views/app/apps/AppsSidebar';
import NotesSidebar from '../views/app/notes/NotesSidebar';
import CalendarOuterPalette from '../views/app/calendar/CalendarOuterPalette';
import CalendarRailPreview from '../views/app/calendar/CalendarRailPreview';
import { useLearningStore } from '../stores/learningStore';
import { launchApp, type AppDef } from '../config/apps';
import { useUserType, useIsPartner } from '../hooks/useUserType';
import { useNavHistory } from '../hooks/useNavHistory';
import { useUnreadCount } from '../hooks/useUnreadCount';
import { useAppBadge } from '../hooks/useAppBadge';
import { useNotificationFreshness } from '../hooks/useNotificationFreshness';
import { useBrowserNotifications } from '../hooks/useBrowserNotifications';
import BrowserNotificationsToggle from '../components/BrowserNotificationsToggle';
import { ConversationNotificationsButton } from '../components/NotificationSettings';
import { useNotificationSettingsStore } from '../stores/notificationSettingsStore';
import { useIsMobile } from '../hooks/useIsMobile';
import FeatureTipOverlay from '../components/FeatureTipOverlay';
import { usePendingTips } from '../hooks/usePendingTips';
import { useOpenSopTasks } from '../hooks/useLms';
import { featureTipStore } from '../stores/featureTipStore';
import TabBar from '../components/TabBar';
import MobileShell from '../mobile/MobileShell';
import NewDmModal from '../views/app/chat/NewDmModal';
import { useTabsStore } from '../stores/tabsStore';
import { canonicalKey, buildHomeSnapshot, type TabSnapshot } from '../lib/tabSnapshots';

// ---- Types ----
export type ActiveSection = 'home' | 'cal' | 'docs' | 'teams' | 'apps' | 'learning' | 'more';
export type HomeView = 'search' | 'hub' | 'chat' | 'tasks' | 'inbox' | 'my-tasks' | 'goals' | 'checkin' | 'checkin-partners' | 'check-ins' | 'candidates' | 'time-management' | 'sales-leads' | 'leads' | 'support-admin' | 'cashbook' | 'opportunities' | 'subscription-cards' | 'job-cards' | 'day-planner' | 'routines' | 'clips' | 'meetings' | 'partner-payments' | 'teamchat-crm' | 'teamchat-shcrm';
type RailPreviewKey = 'home' | 'inbox' | 'tasks' | 'docs' | 'cal' | 'apps' | 'learning' | 'more';

const RAIL_PREVIEW_TARGETS: Record<RailPreviewKey, { section: ActiveSection; homeView?: HomeView }> = {
  home: { section: 'home', homeView: 'hub' },
  inbox: { section: 'home', homeView: 'inbox' },
  tasks: { section: 'home', homeView: 'my-tasks' },
  docs: { section: 'docs' },
  cal: { section: 'cal' },
  apps: { section: 'apps' },
  learning: { section: 'learning' },
  more: { section: 'more' },
};

// One entry in the in-app navigation history: everything needed to bring the
// user back to a view. Views switch via local state rather than URLs, so the
// browser's history can't drive the sidebar back/forward buttons.
type NavSnapshot = {
  section: ActiveSection;
  homeView: HomeView;
  channelId: string | null;
  channelKind: ChatKind;
  spaceId: string | null;
  listId: string | null;
  folderId: string | null;
  spacePageId: string | null;
  designFolderId: string | null;
  externalUrl?: string | null;
  externalTitle?: string | null;
  searchQuery?: string;
};

// ---- Rail icons — soft-solid set (filled glyphs, 18×18) -------------------
// Confident filled silhouettes; interior detail (envelope flap, checkmark,
// fold, header, hourglass) is *cut* back out using stroke="var(--ic-cut)".
// `--ic-cut` is driven by the rail CSS to match whatever sits behind the icon
// — the rail bg when resting, the hover wash on hover, the pill when active —
// so the cut always reads as clean negative space. fill = currentColor, so
// the glyph is muted ink at rest and full ink (in the pill) when active.
const ICON = {
  home: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <path d="M11.05 4.05a1.45 1.45 0 0 1 1.9 0l6.4 5.34c.32.27.5.66.5 1.08v8.05A1.7 1.7 0 0 1 18.15 20.2H15.5v-4.55a3.5 3.5 0 0 0-7 0v4.55H5.85A1.7 1.7 0 0 1 4.15 18.5v-8.03c0-.42.18-.81.5-1.08z" />
    </svg>
  ),
  inbox: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <path d="M5.8 4.4h12.4a2 2 0 0 1 2 2v11.2a2 2 0 0 1-2 2H5.8a2 2 0 0 1-2-2V6.4a2 2 0 0 1 2-2z" />
      <path d="M4.6 7.4l6.6 4.7a1.4 1.4 0 0 0 1.6 0l6.6-4.7" fill="none" stroke="var(--ic-cut)" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  tasks: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <path d="M8.4 3.8h7.2a4.6 4.6 0 0 1 4.6 4.6v7.2a4.6 4.6 0 0 1-4.6 4.6H8.4a4.6 4.6 0 0 1-4.6-4.6V8.4a4.6 4.6 0 0 1 4.6-4.6z" />
      <path d="m8.4 12.1 2.5 2.5 4.7-5.2" fill="none" stroke="var(--ic-cut)" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  docs: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <path d="M7.4 4.2h5.74a1 1 0 0 1 .71.3l4.06 4.06a1 1 0 0 1 .29.7v9.34A2.2 2.2 0 0 1 16 20.8H7.4A2.2 2.2 0 0 1 5.2 18.6V6.4A2.2 2.2 0 0 1 7.4 4.2z" />
      <path d="M13.3 4.5v3.2a1.4 1.4 0 0 0 1.4 1.4h3.2" fill="none" stroke="var(--ic-cut)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.7 13.4h6.6M8.7 16.4h4.4" fill="none" stroke="var(--ic-cut)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  cal: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <rect x="4" y="5.4" width="16" height="14.6" rx="3" />
      <path d="M8.5 3.3v3.2M15.5 3.3v3.2" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" />
      <path d="M4.4 9.7h15.2" fill="none" stroke="var(--ic-cut)" strokeWidth={1.6} strokeLinecap="round" />
      <g fill="var(--ic-cut)">
        <circle cx="8.7" cy="13.7" r="1" /><circle cx="12" cy="13.7" r="1" /><circle cx="15.3" cy="13.7" r="1" />
        <circle cx="8.7" cy="16.8" r="1" /><circle cx="12" cy="16.8" r="1" />
      </g>
    </svg>
  ),
  apps: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <circle cx="6" cy="6" r="1.7" /><circle cx="12" cy="6" r="1.7" /><circle cx="18" cy="6" r="1.7" />
      <circle cx="6" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="18" cy="12" r="1.7" />
      <circle cx="6" cy="18" r="1.7" /><circle cx="12" cy="18" r="1.7" /><circle cx="18" cy="18" r="1.7" />
    </svg>
  ),
  learning: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <path d="M12 5.4 2.5 9.3 12 13.2l9.5-3.9z" />
      <path d="M6.9 11.7v2.9c0 1.2 2.28 2.2 5.1 2.2s5.1-1 5.1-2.2v-2.9" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21.5 9.6v3.7" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
      <circle cx="21.5" cy="14" r="1.05" />
    </svg>
  ),
  timesheet: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <path d="M8 5 16 5 12 11.2 16 19 8 19 12 11.2Z" />
      <path d="M6.6 3.9h10.8M6.6 20.1h10.8" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" />
    </svg>
  ),
  more: (
    <svg className="h-[16px] w-[16px]" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <circle cx="5.5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="18.5" cy="12" r="1.5" />
    </svg>
  ),
} as const;

const SECTION_TITLES: Record<ActiveSection, string> = {
  home: 'My Home',
  cal: 'Calendar',
  docs: 'Documents',
  teams: 'Teams',
  apps: 'Apps',
  learning: 'Resources',
  more: 'More',
};

// Single rail button — used in both nav groups
function RailBtn({
  icon,
  label,
  active,
  badge,
  badgeAlert = false,
  badgePulse = false,
  anchorKey,
  onClick,
  onPreviewEnter,
  onPreviewLeave,
  previewing = false,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  badge?: number;
  /** Render the badge red (a notification arrived recently). */
  badgeAlert?: boolean;
  /** Play the expanding pulse ring (a notification just arrived). */
  badgePulse?: boolean;
  /** Stable key so a Feature Tip coachmark can anchor to this rail button. */
  anchorKey?: string;
  onClick: () => void;
  onPreviewEnter?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPreviewLeave?: () => void;
  previewing?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      title={label}
      data-tip-anchor={anchorKey}
      data-active={active}
      data-previewing={previewing || undefined}
      className="sh-rail-item"
      onPointerEnter={onPreviewEnter}
      onPointerLeave={onPreviewLeave}
    >
      <span className="sh-rail-ic">
        {icon}
        {badge != null && badge > 0 && (
          <span className="absolute -top-[3px] -right-[3px] grid place-items-center">
            {badgeAlert && badgePulse && (
              <span
                aria-hidden
                className="sh-badge-ping absolute inset-0 rounded-full"
                style={{ background: 'var(--sh-badge-alert)' }}
              />
            )}
            <span
              className={`relative grid min-w-[14px] h-[14px] place-items-center rounded-full text-[8px] font-bold px-[3px] leading-none ${
                badgeAlert ? 'text-white' : 'text-[var(--rail-badge-text,var(--sidebar))]'
              }`}
              style={{ background: badgeAlert ? 'var(--sh-badge-alert)' : 'var(--rail-badge, var(--sh-ink))', boxShadow: '0 0 0 2px var(--rail-badge-ring, transparent)' }}
            >
              {badge}
            </span>
          </span>
        )}
      </span>
      <span className="sh-rail-lb">{label}</span>
    </button>
  );
}

export default function MainLayout() {
  const { currentWorkspace, activeChannelId, activeChannelKind, dmConversations, setWorkspace, setChannels, setActiveChannel, setDmConversations } = useWorkspaceStore();
  const user = useAuthStore((s) => s.user);
  useCompanionTimerSync(user?.id);
  useCompanionTaskTimers(user?.id, currentWorkspace?.id);
  useTimerAutoSave(user?.id);
  const logout = useAuthStore((s) => s.logout);
  const pmReset = usePMStore((s) => s.reset);
  // The special Support help-desk channel renders the ticket UI, not chat.
  const { data: supportOverview } = useSupportOverview(currentWorkspace?.id ?? null);
  const supportChannelId = supportOverview?.channel.id ?? null;
  const supportUnread = supportOverview?.unread ?? 0;
  const activeSpaceId = usePMStore((s) => s.activeSpaceId);
  const activeListId = usePMStore((s) => s.activeListId);
  const activeFolderId = usePMStore((s) => s.activeFolderId);
  const activeSpacePageId = usePMStore((s) => s.activeSpacePageId);
  const activeDesignFolderId = usePMStore((s) => s.activeDesignFolderId);
  // A list/board view shows its own floating "New task" button; when it does,
  // the global top-bar "+" hides so the two create affordances don't overlap.
  const newTaskFabVisible = usePMStore((s) => s.newTaskFabVisible);
  // The full tab list + active id drive the multi-pane content area: every open
  // tab is rendered from its OWN snapshot and kept mounted, so switching tabs
  // preserves each one's state (scroll, inputs, media) instead of remounting.
  const tabs = useTabsStore((s) => s.tabs);
  const activeTabId = useTabsStore((s) => s.activeTabId);
  // Tabs are lazy-mounted: a tab's pane is created the first time it becomes
  // active, then kept alive until the tab is closed. This set tracks which tabs
  // have been opened (so we don't eagerly mount every persisted tab on load).
  const [mountedTabIds, setMountedTabIds] = useState<Set<string>>(() => {
    const id = useTabsStore.getState().activeTabId;
    return new Set(id ? [id] : []);
  });
  useEffect(() => {
    setMountedTabIds((prev) => {
      const valid = new Set(tabs.map((t) => t.id));
      const next = new Set<string>();
      for (const id of prev) if (valid.has(id)) next.add(id); // drop closed tabs
      if (activeTabId && valid.has(activeTabId)) next.add(activeTabId);
      if (next.size === prev.size) {
        let same = true;
        for (const id of next) if (!prev.has(id)) { same = false; break; }
        if (same) return prev; // no change — avoid a needless re-render
      }
      return next;
    });
  }, [tabs, activeTabId]);
  const userType = useUserType();
  const isPartner = useIsPartner();
  // Partner with no work yet: Discover is theirs, Work is locked until their
  // first assignment (server: utils/workAccess.ts).
  const workLocked = isWorkLocked(user);
  // Poll the profile while locked so an assignment opens Work without a re-login.
  useWorkUnlockWatch(workLocked);
  // SquadNotes is a gated mini app — the Documents rail icon only shows for
  // granted users (admins are granted via Access Control, like Check-Ins).
  const hasNotes = useHasMiniApp('squad-notes');
  // Restore the last view from the persisted PM store (MainLayout only mounts
  // after pmStore hydration — see useHasHydrated — so getState() is the saved
  // value, not the default). This keeps a full-page refresh on the view the
  // user was on instead of bouncing to My Home / a stale list.
  const [activeSection, setActiveSection] = useState<ActiveSection>(
    () => (usePMStore.getState().lastActiveSection as ActiveSection) || 'home',
  );
  const [homeView, setHomeView] = useState<HomeView>(
    () => (usePMStore.getState().lastHomeView as HomeView) || 'hub',
  );
  const [searchQuery, setSearchQuery] = useState(() => {
    const { tabs, activeTabId } = useTabsStore.getState();
    return tabs.find((tab) => tab.id === activeTabId)?.snapshot.searchQuery ?? '';
  });
  const isHomeHub = activeSection === 'home' && homeView === 'hub';
  // External web page embedded in the active tab (e.g. a meeting link). Part of
  // the live view so the tab strip's live-mirror round-trips it; cleared by any
  // normal navigation (see the effect below applySnapshot). Seeded from the
  // persisted active tab so a reload with an external tab focused doesn't get
  // overwritten by the live-mirror (mirrors how section/homeView restore above).
  const [externalUrl, setExternalUrl] = useState<string | null>(() => {
    const st = useTabsStore.getState();
    return st.tabs.find((t) => t.id === st.activeTabId)?.snapshot.externalUrl ?? null;
  });
  const [externalTitle, setExternalTitle] = useState<string | null>(() => {
    const st = useTabsStore.getState();
    return st.tabs.find((t) => t.id === st.activeTabId)?.snapshot.externalTitle ?? null;
  });
  // Restore the last-open conversation from the persisted active tab. The
  // workspace store keeps the channel selection in memory only, so without
  // this a full-page refresh inside a chat falls through to the channels[0]
  // default once the list loads (mirrors the externalUrl/externalTitle seeding
  // above). Scoped to the tab strip's own workspace — a strip belonging to a
  // different workspace is ignored here and reset by the seed effect below.
  // Runs before the channels query resolves, so the auto-select fallback never
  // fires; a ?open_channel= deep link still wins because that handler runs on
  // mount regardless of this guard.
  useEffect(() => {
    const wsId = currentWorkspace?.id;
    if (!wsId || useWorkspaceStore.getState().activeChannelId) return;
    const st = useTabsStore.getState();
    if (st.workspaceId != null && st.workspaceId !== wsId) return;
    const snap = st.tabs.find((t) => t.id === st.activeTabId)?.snapshot;
    if (!snap || snap.externalUrl) return;
    if (snap.section === 'home' && snap.homeView === 'chat' && snap.channelId) {
      setActiveChannel(snap.channelId, snap.channelKind);
    }
  }, [currentWorkspace?.id, setActiveChannel]);
  // Live presence set for the chat header dot (hooks can't run inside the
  // header IIFE below, so subscribe here).
  const onlineUserIds = usePresenceStore((s) => s.onlineUserIds);
  const { data: unreadData } = useUnreadCount();
  const unreadCount = unreadData ?? 0;
  const { data: openSopTasks } = useOpenSopTasks();
  const openSopTaskCount = openSopTasks?.length ?? 0;
  // Mirror Inbox unread onto the installed-PWA Dock/taskbar icon badge.
  useAppBadge(unreadCount);
  // Drive the notification badge's red/pulse states from changes in the count.
  const { alert: inboxAlert, pulse: inboxPulse } = useNotificationFreshness(unreadData);
  useBrowserNotifications(currentWorkspace?.id);
  useReminderAlerts(currentWorkspace?.id);
  // Schedule in-app toasts for upcoming work-block windows today.
  useWorkBlockNotifier();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [railPreview, setRailPreview] = useState<RailPreviewKey | null>(null);
  const [railPreviewAnchorY, setRailPreviewAnchorY] = useState(42);
  const railPreviewOpenTimer = useRef<number | null>(null);
  const railPreviewCloseTimer = useRef<number | null>(null);

  const cancelRailPreviewTimers = useCallback(() => {
    if (railPreviewOpenTimer.current != null) window.clearTimeout(railPreviewOpenTimer.current);
    if (railPreviewCloseTimer.current != null) window.clearTimeout(railPreviewCloseTimer.current);
    railPreviewOpenTimer.current = null;
    railPreviewCloseTimer.current = null;
  }, []);

  const openRailPreviewSoon = useCallback((key: RailPreviewKey, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const anchorY = rect.top + rect.height / 2 - 8;
    cancelRailPreviewTimers();
    railPreviewOpenTimer.current = window.setTimeout(() => {
      setRailPreviewAnchorY(anchorY);
      setRailPreview(key);
      railPreviewOpenTimer.current = null;
    }, 130);
  }, [cancelRailPreviewTimers]);

  const closeRailPreviewSoon = useCallback(() => {
    if (railPreviewOpenTimer.current != null) window.clearTimeout(railPreviewOpenTimer.current);
    railPreviewOpenTimer.current = null;
    if (railPreviewCloseTimer.current != null) window.clearTimeout(railPreviewCloseTimer.current);
    railPreviewCloseTimer.current = window.setTimeout(() => {
      setRailPreview(null);
      railPreviewCloseTimer.current = null;
    }, 240);
  }, []);

  const keepRailPreviewOpen = useCallback(() => {
    if (railPreviewCloseTimer.current != null) window.clearTimeout(railPreviewCloseTimer.current);
    railPreviewCloseTimer.current = null;
  }, []);

  const closeRailPreviewNow = useCallback(() => {
    cancelRailPreviewTimers();
    setRailPreview(null);
  }, [cancelRailPreviewTimers]);

  useEffect(() => () => cancelRailPreviewTimers(), [cancelRailPreviewTimers]);

  // Module sidebar width — shortened default (240px), user-resizable by
  // dragging the right edge. Persisted per browser; clamped 220–420.
  const SIDEBAR_W_KEY = 'sh-sidebar-width';
  const SIDEBAR_W_DEFAULT = 240;
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_W_DEFAULT);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const sidebarResize = useRef<{ startX: number; startW: number } | null>(null);
  // Load the persisted width after mount — lazy-init from localStorage would
  // diverge from the server render and trip hydration.
  useEffect(() => {
    const stored = Number(window.localStorage.getItem(SIDEBAR_W_KEY));
    if (Number.isFinite(stored) && stored >= 220 && stored <= 420) setSidebarWidth(stored);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const beginSidebarResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    sidebarResize.current = { startX: e.clientX, startW: sidebarWidth };
    setResizingSidebar(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.classList.add('sb-resizing');
  };
  const moveSidebarResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = sidebarResize.current;
    if (!st) return;
    setSidebarWidth(Math.min(420, Math.max(220, st.startW + e.clientX - st.startX)));
  };
  const endSidebarResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sidebarResize.current) return;
    sidebarResize.current = null;
    setResizingSidebar(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
    document.body.classList.remove('sb-resizing');
    window.localStorage.setItem(SIDEBAR_W_KEY, String(sidebarWidth));
  };
  const resetSidebarWidth = () => {
    setSidebarWidth(SIDEBAR_W_DEFAULT);
    window.localStorage.setItem(SIDEBAR_W_KEY, String(SIDEBAR_W_DEFAULT));
  };
  const isMobile = useIsMobile();
  const learningActiveItemId = useLearningStore((s) => s.activeItemId);
  const setLearningActiveItem = useLearningStore((s) => s.setActiveItem);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  // Mobile shell's "New message" row — the desktop sidebar opens this modal
  // from its own DM section.
  const [showNewDm, setShowNewDm] = useState(false);
  const [showChannelSettings, setShowChannelSettings] = useState(false);
  const [showCreateTaskModal, setShowCreateTaskModal] = useState(false);
  const [createTaskStatus, setCreateTaskStatus] = useState<string | null>(null);
  const [resumingDraft, setResumingDraft] = useState<SavedDraft | null>(null);
  // Embedded views (e.g. the My Tasks section header) open the global create
  // modal via `window.dispatchEvent(new CustomEvent('sh:open-create-task'))`
  // since the modal state lives here, not in the view.
  useEffect(() => {
    // Optional `detail.status` starts the task in that status (stage "+").
    const open = (e: Event) => {
      setCreateTaskStatus(((e as CustomEvent).detail?.status as string | undefined) || null);
      setShowCreateTaskModal(true);
    };
    window.addEventListener('sh:open-create-task', open);
    return () => window.removeEventListener('sh:open-create-task', open);
  }, []);
  const [timesheetOpen, setTimesheetOpen] = useState(false);
  const [timesheetAnchor, setTimesheetAnchor] = useState<DOMRect | null>(null);
  const [inboxSliderOpen, setInboxSliderOpen] = useState(false);
  // Both quick-views are hover-only (click navigates to the section), so no
  // pin state. They share one screen slot and are mutually exclusive.
  // Tasks quick-view — hover-only (click navigates to the section), so no pin
  // state. Shares the inbox panel's screen slot; the two are mutually exclusive.
  const [tasksPreviewOpen, setTasksPreviewOpen] = useState(false);
  const tasksHoverOpenTimer = useRef<number | null>(null);
  const tasksHoverCloseTimer = useRef<number | null>(null);

  const cancelTasksHoverTimers = useCallback(() => {
    if (tasksHoverOpenTimer.current != null) window.clearTimeout(tasksHoverOpenTimer.current);
    if (tasksHoverCloseTimer.current != null) window.clearTimeout(tasksHoverCloseTimer.current);
    tasksHoverOpenTimer.current = null;
    tasksHoverCloseTimer.current = null;
  }, []);

  const closeTasksPreview = useCallback(() => {
    cancelTasksHoverTimers();
    setTasksPreviewOpen(false);
  }, [cancelTasksHoverTimers]);

  // Calendar quick-view — same hover-only floating card as inbox/tasks.
  const [calPreviewOpen, setCalPreviewOpen] = useState(false);
  const calHoverOpenTimer = useRef<number | null>(null);
  const calHoverCloseTimer = useRef<number | null>(null);

  const cancelCalHoverTimers = useCallback(() => {
    if (calHoverOpenTimer.current != null) window.clearTimeout(calHoverOpenTimer.current);
    if (calHoverCloseTimer.current != null) window.clearTimeout(calHoverCloseTimer.current);
    calHoverOpenTimer.current = null;
    calHoverCloseTimer.current = null;
  }, []);

  const closeCalPreview = useCallback(() => {
    cancelCalHoverTimers();
    setCalPreviewOpen(false);
  }, [cancelCalHoverTimers]);

  useEffect(() => () => cancelCalHoverTimers(), [cancelCalHoverTimers]);

  const inboxHoverOpenTimer = useRef<number | null>(null);
  const inboxHoverCloseTimer = useRef<number | null>(null);

  const cancelInboxHoverTimers = useCallback(() => {
    if (inboxHoverOpenTimer.current != null) window.clearTimeout(inboxHoverOpenTimer.current);
    if (inboxHoverCloseTimer.current != null) window.clearTimeout(inboxHoverCloseTimer.current);
    inboxHoverOpenTimer.current = null;
    inboxHoverCloseTimer.current = null;
  }, []);

  const closeInboxFully = useCallback(() => {
    cancelInboxHoverTimers();
    setInboxSliderOpen(false);
  }, [cancelInboxHoverTimers]);

  const openInboxOnHover = useCallback(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (inboxHoverCloseTimer.current != null) window.clearTimeout(inboxHoverCloseTimer.current);
    inboxHoverCloseTimer.current = null;
    if (inboxHoverOpenTimer.current != null) return;
    inboxHoverOpenTimer.current = window.setTimeout(() => {
      closeRailPreviewNow();
      closeTasksPreview();
      closeCalPreview();
      setInboxSliderOpen(true);
      inboxHoverOpenTimer.current = null;
    }, 180);
  }, [closeRailPreviewNow, closeTasksPreview]);

  const scheduleInboxHoverClose = useCallback(() => {
    if (inboxHoverOpenTimer.current != null) window.clearTimeout(inboxHoverOpenTimer.current);
    inboxHoverOpenTimer.current = null;
    if (inboxHoverCloseTimer.current != null) window.clearTimeout(inboxHoverCloseTimer.current);
    inboxHoverCloseTimer.current = window.setTimeout(() => {
      setInboxSliderOpen(false);
      inboxHoverCloseTimer.current = null;
    }, 260);
  }, []);

  const keepInboxHoverOpen = useCallback(() => {
    if (inboxHoverOpenTimer.current != null) window.clearTimeout(inboxHoverOpenTimer.current);
    inboxHoverOpenTimer.current = null;
    if (inboxHoverCloseTimer.current != null) window.clearTimeout(inboxHoverCloseTimer.current);
    inboxHoverCloseTimer.current = null;
  }, []);

  useEffect(() => () => cancelInboxHoverTimers(), [cancelInboxHoverTimers]);

  const openTasksOnHover = useCallback(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (tasksHoverCloseTimer.current != null) window.clearTimeout(tasksHoverCloseTimer.current);
    tasksHoverCloseTimer.current = null;
    if (tasksHoverOpenTimer.current != null) return;
    tasksHoverOpenTimer.current = window.setTimeout(() => {
      closeRailPreviewNow();
      closeInboxFully();
      closeCalPreview();
      setTasksPreviewOpen(true);
      tasksHoverOpenTimer.current = null;
    }, 180);
  }, [closeRailPreviewNow, closeInboxFully]);

  const scheduleTasksHoverClose = useCallback(() => {
    if (tasksHoverOpenTimer.current != null) window.clearTimeout(tasksHoverOpenTimer.current);
    tasksHoverOpenTimer.current = null;
    if (tasksHoverCloseTimer.current != null) window.clearTimeout(tasksHoverCloseTimer.current);
    tasksHoverCloseTimer.current = window.setTimeout(() => {
      setTasksPreviewOpen(false);
      tasksHoverCloseTimer.current = null;
    }, 260);
  }, []);

  const keepTasksHoverOpen = useCallback(() => {
    if (tasksHoverOpenTimer.current != null) window.clearTimeout(tasksHoverOpenTimer.current);
    tasksHoverOpenTimer.current = null;
    if (tasksHoverCloseTimer.current != null) window.clearTimeout(tasksHoverCloseTimer.current);
    tasksHoverCloseTimer.current = null;
  }, []);

  useEffect(() => () => cancelTasksHoverTimers(), [cancelTasksHoverTimers]);

  const openCalOnHover = useCallback(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (calHoverCloseTimer.current != null) window.clearTimeout(calHoverCloseTimer.current);
    calHoverCloseTimer.current = null;
    if (calHoverOpenTimer.current != null) return;
    calHoverOpenTimer.current = window.setTimeout(() => {
      closeRailPreviewNow();
      closeInboxFully();
      closeTasksPreview();
      setCalPreviewOpen(true);
      calHoverOpenTimer.current = null;
    }, 180);
  }, [closeRailPreviewNow, closeInboxFully, closeTasksPreview]);

  const scheduleCalHoverClose = useCallback(() => {
    if (calHoverOpenTimer.current != null) window.clearTimeout(calHoverOpenTimer.current);
    calHoverOpenTimer.current = null;
    if (calHoverCloseTimer.current != null) window.clearTimeout(calHoverCloseTimer.current);
    calHoverCloseTimer.current = window.setTimeout(() => {
      setCalPreviewOpen(false);
      calHoverCloseTimer.current = null;
    }, 260);
  }, []);

  const keepCalHoverOpen = useCallback(() => {
    if (calHoverOpenTimer.current != null) window.clearTimeout(calHoverOpenTimer.current);
    calHoverOpenTimer.current = null;
    if (calHoverCloseTimer.current != null) window.clearTimeout(calHoverCloseTimer.current);
    calHoverCloseTimer.current = null;
  }, []);

  useEffect(() => () => cancelCalHoverTimers(), [cancelCalHoverTimers]);

  const goToCalSection = useCallback(() => {
    closeRailPreviewNow();
    closeInboxFully();
    closeTasksPreview();
    closeCalPreview();
    setMobileDrawerOpen(false);
    setActiveSection('cal');
  }, [closeRailPreviewNow, closeInboxFully, closeTasksPreview]);

  const goToPlannerSection = useCallback(() => {
    closeRailPreviewNow();
    closeInboxFully();
    closeTasksPreview();
    closeCalPreview();
    setMobileDrawerOpen(false);
    setActiveSection('home');
    setHomeView('day-planner');
  }, [closeRailPreviewNow, closeInboxFully, closeTasksPreview]);

  const goToMyTasksSection = useCallback(() => {
    closeRailPreviewNow();
    closeInboxFully();
    closeTasksPreview();
    closeCalPreview();
    setMobileDrawerOpen(false);
    setActiveSection('home');
    setHomeView('my-tasks');
  }, [closeRailPreviewNow, closeInboxFully, closeTasksPreview]);

  const goToInboxSection = useCallback(() => {
    closeRailPreviewNow();
    closeInboxFully();
    closeTasksPreview();
    closeCalPreview();
    setMobileDrawerOpen(false);
    setActiveSection('home');
    setHomeView('inbox');
  }, [closeRailPreviewNow, closeInboxFully, closeTasksPreview]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!profileOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [profileOpen]);

  useEffect(() => { loadViewPreferences(); }, []);

  // Lock body scroll while the mobile drawer is open so the underlying
  // page doesn't move behind the overlay.
  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [mobileDrawerOpen]);

  // Global keyboard shortcuts:
  //   ⌘K / Ctrl+K -> open workspace search palette
  //   ⌘N / Ctrl+N -> open the New Task creation panel
  //   /           -> focus the view's top-right search input (when not already typing)
  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if ((target as HTMLElement).isContentEditable) return true;
      return false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      // ⌘N (Mac) / Ctrl+N (Windows/Linux) opens the New Task panel. Ignore when
      // a chord modifier is also held (e.g. ⌘⇧N = incognito) so we don't hijack
      // those. Note: most browsers reserve ⌘N/Ctrl+N for "new window" and won't
      // let the page cancel it — this fires in standalone/PWA & desktop webview
      // contexts where the browser doesn't grab the combo first.
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === 'n' || e.key === 'N')
      ) {
        e.preventDefault();
        const contextualCreateButton = document.querySelector<HTMLButtonElement>(
          '[data-shortcut-new-design-task="true"]',
        );
        if (contextualCreateButton) {
          contextualCreateButton.click();
          return;
        }
        setShowCreateTaskModal(true);
        return;
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget(e.target)) {
        const input = document.querySelector<HTMLInputElement>('[data-view-search="true"]');
        if (input) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // True for the commit produced by a nav-history restore: the auto-switch
  // effects below must not fight the exact view being restored (e.g. forcing
  // 'tasks' when the snapshot being applied is the inbox with a list still
  // selected). Cleared by an effect declared after the nav-history wiring.
  // Initialized true so the same effects also stand down on the very first
  // mount — otherwise a persisted activeListId (etc.) would auto-switch to
  // 'tasks' and clobber the homeView we just restored from the PM store.
  const navRestoringRef = useRef(true);

  // Auto-switch to the home/tasks view when a list is selected. The section is
  // forced to 'home' too so selecting from a non-home surface (e.g. the global
  // task panel's breadcrumb opened over Calendar/Apps) actually lands on the list.
  useEffect(() => {
    if (navRestoringRef.current) return;
    if (activeListId) { setActiveSection('home'); setHomeView('tasks'); setMobileDrawerOpen(false); }
  }, [activeListId]);

  // Auto-switch to the home/tasks view when a folder is selected
  useEffect(() => {
    if (navRestoringRef.current) return;
    if (activeFolderId) { setActiveSection('home'); setHomeView('tasks'); setMobileDrawerOpen(false); }
  }, [activeFolderId]);

  // Auto-switch to the home/tasks view when a space is opened (space page)
  useEffect(() => {
    if (navRestoringRef.current) return;
    if (activeSpacePageId) { setActiveSection('home'); setHomeView('tasks'); setMobileDrawerOpen(false); }
  }, [activeSpacePageId]);

  // Auto-switch to tasks view when a client opens a design folder
  useEffect(() => {
    if (navRestoringRef.current) return;
    if (activeDesignFolderId) { setHomeView('tasks'); setMobileDrawerOpen(false); }
  }, [activeDesignFolderId]);

  // Persist the current view so a full-page refresh restores it (paired with
  // the lazy initial state above and the first-mount guard on navRestoringRef).
  useEffect(() => {
    usePMStore.getState().setLastView(activeSection, homeView);
  }, [activeSection, homeView]);

  // Fetch workspaces
  const { data: workspacesRes, isLoading: workspacesLoading, isError: workspacesError, refetch: retryWorkspaces } = useQuery({
    queryKey: ['workspaces'],
    queryFn: ({ signal }) => api.get('/workspaces', { signal, timeout: 15_000 }).then((r) => r.data),
    retry: false,
  });

  const workspaces: (Workspace & { my_role?: string })[] = useMemo(() => workspacesRes?.data || [], [workspacesRes]);

  // Auto-select first workspace on first load, and re-sync whenever the
  // React Query refetch surfaces a changed my_role for the active workspace
  // (e.g. an admin edited the role mid-session). Without this, the Zustand
  // store freezes on its initial value and users have to hard-refresh to
  // pick up role changes.
  useEffect(() => {
    if (workspaces.length === 0) return;
    const next = currentWorkspace
      ? (workspaces.find((w) => w.id === currentWorkspace.id) ?? workspaces[0])
      : workspaces[0];
    if (
      !currentWorkspace ||
      currentWorkspace.id !== next.id ||
      currentWorkspace.my_role !== next.my_role
    ) {
      setWorkspace(next);
    }
  }, [workspaces, currentWorkspace, setWorkspace]);

  // Fetch channels for current workspace
  const { data: channelsRes } = useQuery({
    queryKey: ['channels', currentWorkspace?.id],
    queryFn: () => api.get(`/channels?workspace_id=${currentWorkspace!.id}`).then((r) => r.data),
    enabled: !!currentWorkspace,
  });

  const channels: Channel[] = useMemo(() => channelsRes?.data || [], [channelsRes]);

  // DM conversations for the current workspace. This lives here rather than in
  // HomeSidebar because the sidebar isn't rendered on mobile — without it the
  // phone shell's "Direct messages" list is always empty and renderChat can't
  // resolve a DM's title. HomeSidebar keeps its own copy; same query key, so
  // React Query dedupes and the store lands on the same array either way.
  const { data: dmsData } = useDms(currentWorkspace?.id ?? null);
  useEffect(() => {
    if (dmsData) setDmConversations(dmsData);
  }, [dmsData, setDmConversations]);

  // Update store when channels change. Auto-selects the first channel only
  // when nothing is active — including when a restored selection points at a
  // conversation that no longer exists (deleted / access revoked since last
  // session). DMs are validated once the DM list has loaded.
  useEffect(() => {
    if (channels.length > 0) {
      setChannels(channels);
      const stale =
        !activeChannelId ||
        (activeChannelKind === 'channel' && !channels.some((c) => c.id === activeChannelId)) ||
        (activeChannelKind === 'dm' &&
          !!dmsData &&
          !dmsData.some((d) => d.id === activeChannelId));
      if (stale) {
        setActiveChannel(channels[0].id);
      }
    }
  }, [channels, activeChannelId, activeChannelKind, dmsData, setChannels, setActiveChannel]);

  const queryClient = useQueryClient();

  // Connect socket when workspace loads
  useEffect(() => {
    if (currentWorkspace) {
      const socket = connectSocket();
      const onCompletionChanged = (change: { taskId: string; completed: boolean }) => {
        void syncHomeTaskCompletion(queryClient, change);
      };
      const refreshHome = () => { void queryClient.invalidateQueries({ queryKey: ['my-tasks'] }); };
      socket.emit('join_workspace', currentWorkspace.id);
      socket.on('home_task_completion_changed', onCompletionChanged);
      socket.on('connect', refreshHome);
      return () => {
        socket.off('home_task_completion_changed', onCompletionChanged);
        socket.off('connect', refreshHome);
        disconnectSocket();
      };
    }
  }, [currentWorkspace?.id, queryClient]);

  // ---- Feature Tips (admin-triggered coachmarks / announcements) ----
  // Guide a tip's target_view by driving the same nav state apps use.
  const navigateToView = (v: HomeView) => {
    setActiveSection('home');
    setHomeView(v);
    setMobileDrawerOpen(false);
  };
  // A tip step targets either a HomeView or the special 'apps' module (the rail's
  // grid icon, whose side menu hosts the star/pin control).
  const navigateToTipTarget = (target: string) => {
    if (target === 'apps') {
      setActiveSection('apps');
      setMobileDrawerOpen(false);
      return;
    }
    navigateToView(target as HomeView);
  };
  const { data: pendingTips } = usePendingTips(!!currentWorkspace);
  useEffect(() => {
    featureTipStore.setQueue(pendingTips ?? []);
  }, [pendingTips]);
  // "Show me" / tour auto-nav → the overlay asks, we navigate.
  useEffect(() => featureTipStore.subscribeNav((view) => navigateToTipTarget(view)), []);
  // Re-check pending tips when the user changes screens (so a coachmark anchored
  // to a freshly-entered view shows without waiting for the next poll).
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ['feature-tips', 'pending'] });
  }, [activeSection, homeView, queryClient]);
  // A trigger broadcasts this content-free event — re-fetch immediately.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onChanged = () => queryClient.invalidateQueries({ queryKey: ['feature-tips', 'pending'] });
    socket.on('feature_tips_changed', onChanged);
    return () => { socket.off('feature_tips_changed', onChanged); };
  }, [currentWorkspace, queryClient]);

  const openInboxNotification = (notificationId: string) => {
    setActiveSection('home');
    setHomeView('inbox');
    setInboxSliderOpen(false);
    window.__pendingInboxNotificationId = notificationId;
  };

  // Goals surfaces outside this component (Home's goals panel, a standalone
  // goal tab's "Back to Goals") ask for the Goals page through the goals store.
  const goalsViewRequest = useGoalsUI((s) => s.goalsViewRequest);
  const goalOverlayOpen = useGoalsUI((s) => !!(s.openGoalId || s.create || s.pickForTaskId || s.connectSource));
  const [appliedGoalsViewRequest, setAppliedGoalsViewRequest] = useState(0);
  useEffect(() => {
    if (!goalsViewRequest) return;
    setActiveSection('home');
    setHomeView('goals');
    setAppliedGoalsViewRequest(goalsViewRequest);
  }, [goalsViewRequest]);

  useEffect(() => {
    if (!hasNotes) return;
    const url = new URL(window.location.href);
    const noteId = readNoteLink(url.search, 'open_note');
    if (!noteId) return;
    useNotesStore.getState().setActiveNote(noteId);
    setActiveSection('docs');
    setMobileDrawerOpen(false);
    url.searchParams.delete('open_note');
    window.history.replaceState(window.history.state, '', url);
  }, [hasNotes]);

  // Deep link handler — desktop companion / browser notification clicks, plus
  // in-app links (e.g. a converted task's "Open original" link), which arrive
  // via DEEP_LINK_EVENT instead of a page load.
  useEffect(() => {
    const handle = (params: URLSearchParams) => {
      const openTask = params.get('open_task');
      const openChannel = params.get('open_channel');
      const openInbox = params.get('open_inbox');
      const openMessage = params.get('open_message');
      const openResource = params.get('open_resource');
      const openGoal = params.get('open_goal');
      const conv = params.get('conv');
      if (openGoal) {
        useGoalsUI.getState().openGoal(openGoal);
      } else if (openResource) {
        useLearningStore.getState().setLearningTarget({
          itemId: openResource,
          lessonId: params.get('resource_page'),
          edit: params.get('edit_resource') === '1',
        });
        setActiveSection('learning');
        setMobileDrawerOpen(false);
      } else if (openInbox) {
        openInboxNotification(openInbox);
      } else if (openMessage && conv) {
        const kind: ChatKind = params.get('kind') === 'dm' ? 'dm' : 'channel';
        setActiveSection('home');
        setActiveChannel(conv, kind);
        setHomeView('chat');
        useWorkspaceStore.getState().requestMessageJump({
          conversationId: conv,
          kind,
          messageId: openMessage,
          parentId: params.get('parent'),
        });
      } else if (openTask) {
        useDeepLinkStore.getState().setPendingComment(params.get('comment'));
        usePMStore.getState().setActiveTask(openTask);
      } else if (openChannel) {
        setActiveChannel(openChannel);
        setHomeView('chat');
      } else {
        return false;
      }
      return true;
    };
    if (handle(new URLSearchParams(window.location.search))) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    const onDeepLink = (e: Event) => {
      const href = (e as CustomEvent<{ href: string }>).detail?.href;
      if (href) handle(new URL(href, window.location.origin).searchParams);
    };
    window.addEventListener(DEEP_LINK_EVENT, onDeepLink);
    return () => window.removeEventListener(DEEP_LINK_EVENT, onDeepLink);
  }, [setActiveChannel]);

  useEffect(() => {
    const onOpenInbox = (e: Event) => {
      const id = (e as CustomEvent<{ notificationId: string }>).detail.notificationId;
      if (id) openInboxNotification(id);
    };
    window.addEventListener('squadhub:open-inbox', onOpenInbox);
    return () => window.removeEventListener('squadhub:open-inbox', onOpenInbox);
  }, []);

  // Handlers for HomeSidebar
  const handleSelectChannel = (channelId: string) => {
    setActiveChannel(channelId, 'channel');
    setHomeView('chat');
    setMobileDrawerOpen(false);
  };
  const handleSelectDm = (dmId: string) => {
    setActiveChannel(dmId, 'dm');
    setHomeView('chat');
    setMobileDrawerOpen(false);
  };

  const handleOpenSpaces = () => {
    setHomeView('tasks');
  };

  // Launch an app from the home sidebar's pinned-apps section — switches to the
  // home section and opens the app's view. Link-out apps (SquadBooks) hand off
  // with an SSO token instead.
  const handleLaunchApp = (app: AppDef) => {
    void launchApp(app, {
      workspace: currentWorkspace,
      openView: (v) => {
        setActiveSection('home');
        setHomeView(v);
        setMobileDrawerOpen(false);
      },
    });
  };

  // Open an app from the Apps module's sidebar — stays in the Apps section so
  // the app list remains visible to switch between apps. Link-out apps hand off
  // with an SSO token and leave the current view untouched.
  const handleOpenAppInModule = (app: AppDef) => {
    void launchApp(app, {
      workspace: currentWorkspace,
      openView: (v) => {
        setHomeView(v);
        setMobileDrawerOpen(false);
      },
    });
  };

  // ---- In-app navigation history (sidebar back/forward buttons) ----
  // Page identity: which fields matter depends on the view, so background
  // changes (e.g. default channel auto-selecting while on a tasks view)
  // don't record entries.
  const navKey =
    externalUrl
      ? `ext:${externalUrl}`
      : activeSection !== 'home'
      ? `section:${activeSection}`
      : homeView === 'chat'
        ? `chat:${activeChannelKind}:${activeChannelId ?? ''}`
        : homeView === 'tasks'
          ? `tasks:${activeSpaceId ?? ''}:${activeFolderId ?? ''}:${activeListId ?? ''}:${activeSpacePageId ?? ''}:${activeDesignFolderId ?? ''}`
          : homeView === 'search' ? `search:${searchQuery}` : `home:${homeView}`;
  const navSnapshot = useMemo<NavSnapshot>(
    () => ({
      section: activeSection,
      homeView,
      channelId: activeChannelId,
      channelKind: activeChannelKind,
      spaceId: activeSpaceId,
      listId: activeListId,
      folderId: activeFolderId,
      spacePageId: activeSpacePageId,
      designFolderId: activeDesignFolderId,
      externalUrl,
      externalTitle,
      searchQuery: homeView === 'search' ? searchQuery : undefined,
    }),
    [activeSection, homeView, activeChannelId, activeChannelKind, activeSpaceId, activeListId, activeFolderId, activeSpacePageId, activeDesignFolderId, externalUrl, externalTitle, searchQuery],
  );

  // Apply a saved snapshot to the live view — shared by the sidebar back/forward
  // history and the top tab strip (both restore a NavSnapshot). Setters used here
  // are stable (useState/zustand actions), so this is safe to memoize.
  //
  // The main content area renders from the tab strip's snapshots (not the live
  // view), and the live-mirror below deliberately skips writes during a restore
  // — so a history restore must ALSO sync the active tab here. Otherwise the
  // sidebar follows back/forward while the content panel stays stale.
  const applySnapshot = useCallback((s: NavSnapshot) => {
    setExternalUrl(s.externalUrl ?? null);
    setExternalTitle(s.externalTitle ?? null);
    setActiveSection(s.section);
    setHomeView(s.homeView);
    setSearchQuery(s.searchQuery ?? '');
    // External tabs carry a benign home/hub base — no channel/pm state to restore.
    if (s.externalUrl) {
      setMobileDrawerOpen(false);
    } else if (s.section === 'home' && s.homeView === 'chat') {
      setActiveChannel(s.channelId, s.channelKind);
    } else if (s.section === 'home' && s.homeView === 'tasks') {
      // Raw setState: the individual pm setters clear sibling selections,
      // which would fight the exact state being restored.
      usePMStore.setState({
        activeSpaceId: s.spaceId,
        activeListId: s.listId,
        activeFolderId: s.folderId,
        activeSpacePageId: s.spacePageId,
        activeDesignFolderId: s.designFolderId,
        contextListId: s.listId,
        selectedTasks: [],
      });
    } else {
      setMobileDrawerOpen(false);
    }
    // Keep the content panel in sync: the destination may already be open in
    // another tab (focus it, Chrome-like) or else replace the active tab's
    // snapshot in place. No-op when this restore came FROM that tab itself
    // (tab switch), where the snapshot already matches.
    const tabSnap = s as TabSnapshot;
    const key = canonicalKey(tabSnap);
    const st = useTabsStore.getState();
    const activeTab = st.tabs.find((t) => t.id === st.activeTabId) ?? null;
    if (activeTab && canonicalKey(activeTab.snapshot) === key) {
      if (JSON.stringify(activeTab.snapshot) !== JSON.stringify(tabSnap)) {
        useTabsStore.setState((prev) => ({
          tabs: prev.tabs.map((t) => (t.id === activeTab.id ? { ...t, snapshot: tabSnap } : t)),
        }));
      }
    } else {
      const existing = st.tabs.find((t) => canonicalKey(t.snapshot) === key);
      if (existing) {
        useTabsStore.setState((prev) => ({
          tabs: prev.tabs.map((t) => (t.id === existing.id ? { ...t, snapshot: tabSnap } : t)),
          activeTabId: existing.id,
        }));
        setMountedTabIds((prev) => {
          if (prev.has(existing.id)) return prev;
          const next = new Set(prev);
          next.add(existing.id);
          return next;
        });
      } else if (st.activeTabId) {
        const activeId = st.activeTabId;
        useTabsStore.setState((prev) => ({
          tabs: prev.tabs.map((t) => (t.id === activeId ? { ...t, snapshot: tabSnap } : t)),
        }));
      }
    }
    setMobileDrawerOpen(false);
  }, [setActiveChannel]);

  // Navigate from a linked channel back to its PM container (the reverse of the
  // container header's "Chat" button). Raw setState mirrors applySnapshot so the
  // per-id setters don't clear the selection we're restoring.
  const openLinkedContainer = useCallback((type: 'space' | 'folder' | 'list', id: string) => {
    setActiveSection('home');
    setHomeView('tasks');
    usePMStore.setState({
      activeSpaceId: null,
      activeListId: type === 'list' ? id : null,
      activeFolderId: type === 'folder' ? id : null,
      activeSpacePageId: type === 'space' ? id : null,
      activeDesignFolderId: null,
      contextListId: type === 'list' ? id : null,
      selectedTasks: [],
    });
    setMobileDrawerOpen(false);
  }, []);

  // Identity of the live view for the tab strip (mini-apps keyed per-app, unlike
  // navKey). Kept in refs so the once-mounted tab subscriber reads current values.
  const tabKey = useMemo(() => canonicalKey(navSnapshot), [navSnapshot]);
  const navSnapshotRef = useRef(navSnapshot);
  navSnapshotRef.current = navSnapshot;
  const liveKeyRef = useRef(tabKey);
  liveKeyRef.current = tabKey;

  // Live-mirror: keep the active tab in sync with the live view. Declared before
  // useNavHistory's recorder and the trailing navRestoringRef reset so it runs
  // with the guard still set during a restore (refresh-only, never create/focus).
  useEffect(() => {
    useTabsStore.getState().onNavigate(navSnapshot, tabKey, navRestoringRef.current);
  }, [navSnapshot, tabKey]);

  // Any genuine navigation to an INTERNAL destination drops the embedded external
  // page from the active tab. Declared before the navRestoringRef reset below so
  // it sees the guard still set during a tab restore and leaves the URL intact.
  const internalNavIdentity =
    `${activeSection}|${homeView}|${activeChannelId ?? ''}|${activeChannelKind}|` +
    `${activeSpaceId ?? ''}|${activeListId ?? ''}|${activeFolderId ?? ''}|${activeSpacePageId ?? ''}|${activeDesignFolderId ?? ''}`;
  useEffect(() => {
    if (navRestoringRef.current) return;
    setExternalUrl(null);
    setExternalTitle(null);
  }, [internalNavIdentity]);

  const nav = useNavHistory<NavSnapshot>({
    snapshot: navSnapshot,
    key: navKey,
    resetKey: currentWorkspace?.id,
    restoringRef: navRestoringRef,
    onRestore: applySnapshot,
  });
  // Declared after the auto-switch effects and the recorder inside
  // useNavHistory, so it runs last in the restore commit and closes the
  // window navRestoringRef opens.
  useEffect(() => {
    navRestoringRef.current = false;
  });

  // Restore a tab's snapshot into the live view when the active tab changes
  // (tab click, close, new-tab). The store fires this synchronously inside the
  // triggering click's call stack, so the navRestoringRef guard behaves exactly
  // like the back/forward restore above. Skipped when the live view already
  // matches (e.g. onNavigate just focused an existing tab) to avoid redundant work.
  useEffect(() => {
    return useTabsStore.subscribe((state, prev) => {
      if (state.activeTabId === prev.activeTabId) return;
      const tab = state.tabs.find((t) => t.id === state.activeTabId);
      if (!tab) return;
      if (canonicalKey(tab.snapshot) === liveKeyRef.current) return;
      navRestoringRef.current = true;
      applySnapshot(tab.snapshot);
    });
  }, [applySnapshot]);

  // Seed the tab strip on first load; reset it on a genuine workspace switch
  // (list/folder/channel ids are workspace-scoped — mirrors nav-history's reset).
  useEffect(() => {
    if (!currentWorkspace) return;
    const st = useTabsStore.getState();
    if (st.workspaceId != null && st.workspaceId !== currentWorkspace.id) {
      st.resetForWorkspace(currentWorkspace.id, buildHomeSnapshot('hub'));
    } else {
      st.ensureSeed(navSnapshotRef.current, currentWorkspace.id);
    }
  }, [currentWorkspace?.id]);

  // A task or resource row elsewhere fired "open this resource". Switch the live
  // view to the Resources module so LearningShell can pick up the target.
  useEffect(() => {
    const onOpenResource = () => {
      setActiveSection('learning');
      setMobileDrawerOpen(false);
    };
    window.addEventListener('squadhub:open-resource', onOpenResource);
    return () => window.removeEventListener('squadhub:open-resource', onOpenResource);
  }, [setActiveSection]);

  // Loading state
  if (workspacesLoading) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-surface">
        <p className="text-sm text-foreground-dim">Loading...</p>
      </div>
    );
  }

  if (workspacesError && !workspacesRes) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-surface">
        <div className="text-center" role="alert">
          <h2 className="text-lg font-semibold text-foreground">Couldn't load your workspace</h2>
          <p className="mt-2 text-sm text-foreground-muted">The connection may be temporarily unavailable. Please try again.</p>
          <button type="button" onClick={() => void retryWorkspaces()} className="mt-4 rounded-lg bg-foreground px-4 py-2 text-sm text-surface">
            Retry
          </button>
        </div>
      </div>
    );
  }

  // A pre-work partner whose workspace membership didn't land (it's best-effort
  // at sign-in) would otherwise hit the "workspace is being set up" wall below
  // and never reach Discover, which is the only thing they came for.
  if (workLocked && (!workspacesRes || workspaces.length === 0)) {
    return (
      <>
        <PartnerWorkLockedPage
          user={user ?? null}
          channels={channels}
          dms={dmConversations}
          supportChannelId={supportChannelId}
          supportUnread={supportUnread}
          onLogout={logout}
        />
        <ToastContainer />
      </>
    );
  }

  // No workspaces
  if (!workspacesRes || workspaces.length === 0) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-surface">
        <div className="text-center">
          <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold text-foreground">Welcome to SquadHub</h2>
          <p className="mt-2 text-sm text-foreground-muted">Your workspace is being set up. Please refresh in a moment.</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 rounded-md bg-foreground px-4 py-2 text-sm font-medium text-surface transition hover:opacity-80"
          >
            Refresh
          </button>
        </div>
      </div>
    );
  }

  // The mobile top-bar "+" creates a SquadHub task. Hide it where the current
  // surface already owns the create affordance, so it doesn't stack a
  // redundant button on top of theirs:
  //   • list/board views — creation lives in the global bottom-right FAB
  //     (flag kept so mobile stays hidden; mobile uses MobileCreateSheet)
  //   • embedded standalone apps (Squad Clips, Daily Check-In, Time Management,
  //     Sales Leads) — each renders its own header/actions; the global "+" was
  //     overlapping e.g. Squad Clips' "New recording ▾" dropdown chevron.
  const EMBEDDED_APP_VIEWS: HomeView[] = ['clips', 'checkin', 'checkin-partners', 'check-ins', 'candidates', 'time-management', 'sales-leads', 'support-admin', 'partner-payments', 'teamchat-crm', 'teamchat-shcrm'];
  // Day Planner gets the create button as a bottom-right floating FAB instead of
  // the top-right "+", which otherwise collides with the calendar's header.
  const onDayPlanner = activeSection === 'home' && homeView === 'day-planner';
  // Calendar owns its own header nav (prev/next + view switch) on the top-right,
  // so suppress the global "+" the same way Day Planner does. It's the dedicated
  // 'cal' rail section (full-width, no module sidebar).
  const onCalendar = activeSection === 'cal';
  const hideGlobalCreateBtn =
    newTaskFabVisible || activeSection === 'apps' || EMBEDDED_APP_VIEWS.includes(homeView) || onDayPlanner || onCalendar;

  // ---- Per-tab pane rendering ----------------------------------------------
  // Each open tab is rendered from its OWN snapshot rather than the single
  // global "live view", so every tab keeps its own mounted component tree (and
  // therefore its scroll position, in-progress input and media playback — e.g.
  // a Squad Clip resumes instead of restarting). Only the active tab is shown;
  // the rest are kept mounted but display:none. Navigation/mutations still flow
  // through the global stores, which always mirror the active tab.
  const renderChat = (snap: TabSnapshot, active = true) => {
    const channelId = snap.channelId;
    const kind = snap.channelKind;
    const isDm = kind === 'dm';
    const channel = channels.find((c) => c.id === channelId);
    const activeDm = isDm ? dmConversations.find((d) => d.id === channelId) : null;
    const meId = user?.id;
    const otherParticipants = (activeDm?.participants || []).filter((p) => p.id !== meId);
    const dmTitle = isDm
      ? (otherParticipants.length === 0
          ? 'Note to self'
          : otherParticipants.length === 1
            ? otherParticipants[0].display_name
            : `${otherParticipants[0].display_name} +${otherParticipants.length - 1}`)
      : null;
    const headerName = isDm ? dmTitle : channel?.name;
    const memberCount = isDm ? (activeDm?.participants?.length || 0) : null;
    // For a note-to-self DM there are no "others" — show the user's own avatar.
    const firstOther = otherParticipants[0] || activeDm?.participants?.[0];
    const dmOnline = !!firstOther && onlineUserIds.has(firstOther.id);
    const avatarGradient = (id: string) => {
      let h = 0;
      for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
      return `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 65% 45%))`;
    };
    return (
      // min-h-0 is load-bearing: without it this flex child's automatic
      // minimum is its content height, so a long conversation overflows
      // the viewport and clips the composer instead of scrolling.
      <div className="squadhub-chat flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
        {channelId && (
          <div className="sqc-header">
            <div className="sqc-header__title" title={isDm ? 'Conversation' : 'Channel details'}>
              {isDm ? (
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-[6px] text-[11px] font-bold text-white"
                  style={{ background: firstOther?.avatar_url ? undefined : avatarGradient(firstOther?.id || 'x') }}
                >
                  {firstOther?.avatar_url ? (
                    <img src={firstOther.avatar_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    (firstOther?.display_name?.[0] || '?').toUpperCase()
                  )}
                </span>
              ) : (
                <span className="text-[18px] font-black leading-none text-[var(--sh-text-2)]">#</span>
              )}
              <span>{headerName}</span>
              {isDm && otherParticipants.length === 1 && (
                <span
                  className={`sqc-presence${dmOnline ? ' is-online' : ''}`}
                  title={dmOnline ? 'Active' : 'Away'}
                />
              )}
              <svg className="h-3.5 w-3.5 text-[var(--sh-text-2)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </div>
            {!isDm && channel?.description && (
              <button type="button" className="sqc-header__topic" title="Set channel topic">
                {channel.description}
              </button>
            )}
            <div className="sqc-header__actions">
              <HuddleHeaderButton channelId={channelId} kind={kind} />
              <ChatSearch channelId={channelId} kind={kind} />
              {isDm && memberCount != null && memberCount > 0 && (
                <span className="sqc-pill" title={`${memberCount} ${memberCount === 1 ? 'member' : 'members'}`}>
                  <span className="sqc-pill__avatars">
                    {(activeDm?.participants || []).slice(0, 3).map((p) => (
                      <span
                        key={p.id}
                        style={{ background: p.avatar_url ? undefined : avatarGradient(p.id) }}
                        className="overflow-hidden"
                      >
                        {p.avatar_url ? (
                          <img src={p.avatar_url} alt="" className="h-full w-full object-cover" />
                        ) : (
                          (p.display_name?.[0] || '?').toUpperCase()
                        )}
                      </span>
                    ))}
                  </span>
                  <span>{memberCount}</span>
                </span>
              )}
              {!isDm && <ChannelContainerLink channel={channel} onOpen={openLinkedContainer} />}
              <ConversationNotificationsButton
                kind={isDm ? 'dm' : 'channel'}
                id={channelId}
                title={headerName || 'Conversation'}
                className="sqc-pill text-[var(--sh-text-2)]"
              />
              <button
                type="button"
                onClick={() => setShowChannelSettings(!showChannelSettings)}
                className={`sqc-pill ${showChannelSettings ? 'bg-[var(--sh-bg-hover)]' : ''}`}
                title="Settings"
              >
                <svg className="h-4 w-4 text-[var(--sh-text-2)]" fill="none" stroke="currentColor" strokeWidth={1.6} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.75a.75.75 0 110-1.5.75.75 0 010 1.5zm0 6a.75.75 0 110-1.5.75.75 0 010 1.5zm0 6a.75.75 0 110-1.5.75.75 0 010 1.5z" />
                </svg>
              </button>
            </div>
          </div>
        )}
        <div className="flex flex-1 overflow-hidden">
          {channelId ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              <ChatPanel channelId={channelId} kind={kind} active={active} />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-foreground-dim">
              Select a channel to start chatting
            </div>
          )}
          {showChannelSettings && channelId && (() => {
            const ch = channels.find((c) => c.id === channelId);
            return ch ? (
              <SettingsSlider
                type="channel"
                id={ch.id}
                name={ch.name}
                description={ch.description}
                onClose={() => setShowChannelSettings(false)}
                onDeleted={() => {
                  setShowChannelSettings(false);
                  setActiveChannel(null);
                }}
              />
            ) : null;
          })()}
        </div>
      </div>
    );
  };

  const renderPane = (snap: TabSnapshot, active = true) => {
    const { section, homeView: hv } = snap;
    if (snap.externalUrl) return <ExternalTabPane url={snap.externalUrl} title={snap.externalTitle} />;
    if (section === 'learning') return <LearningShell key="learning" />;
    if (section === 'docs') return <NotesShell />;
    if (section === 'cal') return <CalendarView />;
    if (section === 'apps') {
      // Apps module — render the app opened from the Apps sidebar, or an empty
      // state. App views reuse the same components as the home section.
      if (hv === 'checkin') return <CheckInWidget title="Daily Check-In Teammates" context="teammates" />;
      if (hv === 'checkin-partners') return <CheckInWidget title="Daily Check-In Partners" context="partners" />;
      if (hv === 'check-ins') return <CheckInsPage />;
      if (hv === 'candidates') return <CandidatesPage />;
      if (hv === 'partner-payments') return <PartnerPaymentsPage />;
      if (hv === 'teamchat-crm') return <CrmTeamChatView source="crm" />;
      if (hv === 'teamchat-shcrm') return <ShcrmTeamChatEmbedView />;
      if (hv === 'time-management') return <TimeManagementPage />;
      if (hv === 'sales-leads') return <SalesLeadsPage />;
      if (hv === 'leads') return <LeadsPage />;
      if (hv === 'support-admin') return <SupportAdminPage />;
      if (hv === 'clips') return <ClipsView />;
      if (hv === 'meetings') return <MeetingsView />;
      if (hv === 'cashbook' && isPartner) return <PartnerCashBook />;
      if (hv === 'cashbook' && (userType === 'client' || userType === 'client_staff')) return <ClientCashBook />;
      return (
        <div className="sh-view flex flex-1 flex-col items-center justify-center">
          <div className="mb-4 opacity-20 text-[var(--sh-ink-3)]">{ICON.apps}</div>
          <h3 className="sh-section-title text-[var(--sh-ink)]">Apps</h3>
          <p className="mt-1 text-[12.5px] text-[var(--sh-ink-3)]">Select an app from the list to open it here</p>
        </div>
      );
    }
    if (section !== 'home') {
      // teams / more — placeholder sections.
      return (
        <div className="sh-view flex flex-1 flex-col items-center justify-center">
          <div className="mb-4 opacity-20 text-[var(--sh-ink-3)]">{ICON[section as keyof typeof ICON]}</div>
          <h3 className="sh-section-title text-[var(--sh-ink)]">{SECTION_TITLES[section]}</h3>
          <p className="mt-1 text-[12.5px] text-[var(--sh-ink-3)]">Coming soon</p>
        </div>
      );
    }
    // Home section views.
    if (hv === 'search' && currentWorkspace) return (
      <SearchPalette key={snap.searchQuery} workspaceId={currentWorkspace.id} initialQuery={snap.searchQuery ?? ''} active={active} />
    );
    if (hv === 'inbox') return <InboxView setHomeView={setHomeView} />;
    if (hv === 'my-tasks') return <MyTasksView />;
    if (hv === 'goals') return <GoalsView />;
    if (hv === 'day-planner') return <DayPlannerView />;
    if (hv === 'routines') return <RoutinesView />;
    if (hv === 'chat') {
      if (snap.channelId && snap.channelId === supportChannelId) {
        return <SupportChannelView workspaceId={currentWorkspace?.id ?? null} />;
      }
      return renderChat(snap, active);
    }
    if (hv === 'tasks') {
      if (snap.designFolderId) return <ClientDesignDashboard folderId={snap.designFolderId} />;
      if (snap.folderId && !snap.listId) return <FolderPage folderId={snap.folderId} />;
      if (snap.spacePageId && !snap.listId && !snap.folderId) return <SpacePage spacePageId={snap.spacePageId} />;
      return <ListPage listId={snap.listId ?? undefined} spaceId={snap.spaceId ?? undefined} active={active} />;
    }
    if (hv === 'checkin') return <CheckInWidget title="Daily Check-In Teammates" context="teammates" />;
    if (hv === 'checkin-partners') return <CheckInWidget title="Daily Check-In Partners" context="partners" />;
    if (hv === 'check-ins') return <CheckInsPage />;
    if (hv === 'candidates') return <CandidatesPage />;
    if (hv === 'partner-payments') return <PartnerPaymentsPage />;
    if (hv === 'teamchat-crm') return <CrmTeamChatView source="crm" />;
    if (hv === 'teamchat-shcrm') return <ShcrmTeamChatEmbedView />;
    if (hv === 'time-management') return <TimeManagementPage />;
    if (hv === 'sales-leads') return <SalesLeadsPage />;
    if (hv === 'leads') return <LeadsPage />;
    if (hv === 'support-admin') return <SupportAdminPage />;
    if (hv === 'clips') return <ClipsView />;
    if (hv === 'meetings') return <MeetingsView />;
    if (hv === 'hub' && (userType === 'client' || userType === 'client_staff')) return <ClientDashboard />;
    if (hv === 'cashbook' && isPartner) return <PartnerCashBook />;
    if (hv === 'cashbook' && (userType === 'client' || userType === 'client_staff')) return <ClientCashBook />;
    if (hv === 'subscription-cards' && (userType === 'client' || userType === 'client_staff')) return <ClientSubscriptionCards />;
    if (hv === 'job-cards' && (userType === 'client' || userType === 'client_staff')) return <ClientJobCards />;
    if (hv === 'opportunities' && isPartner) return <PartnerOpportunities />;
    return <Home onOpenInbox={() => { setActiveSection('home'); setHomeView('inbox'); }} />;
  };

  const renderModuleSidebar = (section: ActiveSection, sidebarView: HomeView) => {
    if (!currentWorkspace) return null;
    if (section === 'apps') {
      return (
        <AppsSidebar
          activeView={sidebarView}
          onOpenApp={handleOpenAppInModule}
          canGoBack={nav.canGoBack}
          canGoForward={nav.canGoForward}
          onNavBack={nav.goBack}
          onNavForward={nav.goForward}
          onCloseSidebar={() => setSidebarOpen(false)}
        />
      );
    }
    if (section === 'learning') {
      return <LearningSidebar activeItemId={learningActiveItemId} onSelectItem={(id) => setLearningActiveItem(id, null, null)} />;
    }
    if (section === 'docs') return <NotesSidebar />;
    if (section === 'cal') return <CalendarOuterPalette />;
    return (
      <HomeSidebar
        workspaceId={currentWorkspace.id}
        channels={channels}
        activeChannelId={activeChannelId}
        homeView={sidebarView}
        inboxAlert={inboxAlert}
        inboxPulse={inboxPulse}
        canGoBack={nav.canGoBack}
        canGoForward={nav.canGoForward}
        onNavBack={nav.goBack}
        onNavForward={nav.goForward}
        onChangeView={(v) => { setActiveSection('home'); setHomeView(v); setMobileDrawerOpen(false); }}
        onSelectChannel={handleSelectChannel}
        onSelectDm={handleSelectDm}
        onCreateChannel={() => setShowCreateChannel(true)}
        onOpenSpaces={handleOpenSpaces}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenApps={() => { setActiveSection('apps'); setMobileDrawerOpen(false); }}
        onLaunchApp={handleLaunchApp}
        onCloseSidebar={() => setSidebarOpen(false)}
      />
    );
  };

  // ---- Mobile browser view ------------------------------------------------
  // Below the md breakpoint the desktop chrome (icon rail + module sidebar +
  // tab strip) is replaced wholesale by the phone shell, which mirrors the
  // SquadHub Android apps: carbon header, white sheet, and role-specific bottom
  // navigation (five tabs for partners, four for clients). It hosts the *same*
  // panes via renderPane, so features stay in one
  // place. Global overlays stay mounted as siblings — they're position:fixed
  // and several (task detail, toasts, tips) must float above the shell.
  if (isMobile) {
    return (
      <>
        <MobileShell
          user={user ?? null}
          workspaceId={currentWorkspace?.id}
          channels={channels}
          dms={dmConversations}
          inboxUnread={unreadCount}
          supportChannelId={supportChannelId}
          supportUnread={supportUnread}
          renderPane={() => renderPane(navSnapshot)}
          setActiveSection={setActiveSection}
          setHomeView={setHomeView}
          setActiveChannel={setActiveChannel}
          onOpenSearch={() => setSearchOpen(true)}
          onNewDm={() => setShowNewDm(true)}
          onLogout={logout}
          // Emergencies + running timers share one in-flow strip (no tab bar
          // on mobile, so timers always live here).
          banner={<EmergencyBanner after={<ActiveTimerTiles />} />}
          homeBanner={<EmergencyBanner />}
        />

        <TimerConflictDialog />
        <TimerLimitWatcher />
        <TimerModeDialog />
        <GlobalTaskDetailPanel />
        <GoalsHost />
        <ChatSidePanel />
        <GroupRunDetailPanel />
        <GlobalMeetingPanel />
      <HuddleDock />
        <ToastContainer />
        {/* No <FeatureTipOverlay /> here on purpose: the admin-authored tips are
            anchored to desktop chrome (rail, sidebar, tab strip) that doesn't
            exist on a phone, so they'd spotlight nothing. The shell runs its own
            MobileTour instead. Nor <GlobalCreateTaskModal /> / <DraftTasksWidget />
            — creation on mobile goes through MobileCreateSheet, which doesn't
            produce drafts. */}

        {showNewDm && currentWorkspace && (
          <NewDmModal workspaceId={currentWorkspace.id} onClose={() => setShowNewDm(false)} />
        )}
        {searchOpen && currentWorkspace && (
          <SearchPalette
            workspaceId={currentWorkspace.id}
            onClose={() => setSearchOpen(false)}
            setHomeView={(v) => { setActiveSection('home'); setHomeView(v); }}
          />
        )}
      </>
    );
  }

  // ---- Pre-work partner (Discover only) ----------------------------------
  // A talent who signed in before their first assignment has no work at all,
  // and the desktop chrome below is entirely work: rail, module sidebar, tab
  // strip. Swap the whole thing for the locked page + Discover feed. (The phone
  // shell above handles this itself, with its Work | Discover switcher.)
  if (workLocked) {
    return (
      <>
        <PartnerWorkLockedPage
          user={user ?? null}
          channels={channels}
          dms={dmConversations}
          supportChannelId={supportChannelId}
          supportUnread={supportUnread}
          onLogout={logout}
        />
        <ToastContainer />
      </>
    );
  }

  const railPreviewTarget = railPreview ? RAIL_PREVIEW_TARGETS[railPreview] : null;

  const commitRailPreview = () => {
    if (!railPreviewTarget) return;
    setExternalUrl(null);
    setExternalTitle(null);
    setActiveSection(railPreviewTarget.section);
    if (railPreviewTarget.homeView) setHomeView(railPreviewTarget.homeView);
    setSidebarOpen(true);
    // Let the clicked preview item run its own handler before the flyout is
    // removed. That way selecting a nested channel/document remains reliable.
    window.setTimeout(closeRailPreviewNow, 0);
  };

  return (
    <div className="flex h-[100dvh] bg-canvas text-foreground">
      {/* Mobile top bar — only renders below md breakpoint. */}
      <div className="fixed inset-x-0 top-0 z-[60] flex h-12 items-center justify-between border-b border-[var(--sh-hair)] bg-[var(--icon-bar)] px-3 md:hidden">
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          aria-label="Open menu"
          className="grid h-9 w-9 place-items-center rounded-[8px] text-[var(--sh-ink)] hover:bg-[var(--sh-hair-3)]"
        >
          <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-[8px] bg-[var(--sh-ink)] text-[var(--sidebar)]" style={{ fontFamily: 'var(--font-serif, Plus Jakarta Sans, sans-serif)', fontSize: 18, letterSpacing: '-0.02em' }}>S</div>
          <span className="text-[13px] font-medium text-[var(--sh-ink)] truncate max-w-[140px]">
            {activeSection === 'home' ? SECTION_TITLES.home : SECTION_TITLES[activeSection]}
          </span>
        </div>
        {/* Kept rendered (but hidden) when the current surface owns the create
            affordance, so the title stays centered in this justify-between bar. */}
        <button
          type="button"
          onClick={() => setShowCreateTaskModal(true)}
          aria-label="Create new task"
          data-tip-anchor="action.new-task"
          aria-hidden={hideGlobalCreateBtn}
          tabIndex={hideGlobalCreateBtn ? -1 : undefined}
          className={`grid h-9 w-9 place-items-center rounded-[8px] text-[var(--sh-ink)] hover:bg-[var(--sh-hair-3)] ${hideGlobalCreateBtn ? 'invisible pointer-events-none' : ''}`}
        >
          <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>

      {/* Mobile drawer backdrop */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/40 md:hidden"
          onClick={() => setMobileDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Drawer container — wraps icon rail + module sidebar. On desktop this
          is a static flex row; on mobile it slides in/out as an overlay. */}
      <aside
        className={`fixed inset-y-0 left-0 z-[81] flex transition-transform duration-200 ease-in-out md:relative md:z-auto md:transition-none ${
          mobileDrawerOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
      {/* Far-left rail — a floating black dock (CoolDock language): brand tile
          on top, then the nav tiles. Sits on the warm canvas with a gap on
          every side rather than butting against the window edge. */}
      <div className="sh-rail-bar flex w-[64px] shrink-0 flex-col items-center gap-0.5 px-[6px] pt-[10px] pb-[10px] relative z-[3] my-3 ml-3 mr-[6px]">
        {/* Brand tile — the animated SquadHub bot that used to sit beside the
            sidebar wordmark. */}
        <div className="sh-rail-brand-bot">
          <BrandBot size={40} title="SquadHub" />
        </div>
        {/* Main nav: Home / Inbox / Tasks / Docs / Cal / Apps */}
        <div className="flex w-full flex-col items-center gap-[2px]">
          <RailBtn
            icon={ICON.home}
            label="Home"
            anchorKey="rail.home"
            active={activeSection === 'home' && homeView === 'hub' && !externalUrl}
            previewing={railPreview === 'home'}
            onPreviewEnter={(event) => openRailPreviewSoon('home', event)}
            onPreviewLeave={closeRailPreviewSoon}
            onClick={() => { closeRailPreviewNow(); setExternalUrl(null); setExternalTitle(null); setActiveSection('home'); setHomeView('hub'); }}
          />
          <RailBtn
            icon={ICON.inbox}
            label="Inbox"
            anchorKey="rail.inbox"
            badge={unreadCount > 0 ? unreadCount : undefined}
            badgeAlert={inboxAlert}
            badgePulse={inboxPulse}
            active={(activeSection === 'home' && homeView === 'inbox') || inboxSliderOpen}
            previewing={inboxSliderOpen}
            onPreviewEnter={openInboxOnHover}
            onPreviewLeave={scheduleInboxHoverClose}
            onClick={goToInboxSection}
          />
          <RailBtn
            icon={ICON.tasks}
            label="Tasks"
            anchorKey="rail.tasks"
            active={(activeSection === 'home' && homeView === 'my-tasks') || tasksPreviewOpen}
            previewing={tasksPreviewOpen}
            onPreviewEnter={openTasksOnHover}
            onPreviewLeave={scheduleTasksHoverClose}
            onClick={goToMyTasksSection}
          />
          {hasNotes && (
            <RailBtn
              icon={ICON.docs}
              label="Docs"
              anchorKey="rail.docs"
              active={activeSection === 'docs'}
              previewing={railPreview === 'docs'}
              onPreviewEnter={(event) => openRailPreviewSoon('docs', event)}
              onPreviewLeave={closeRailPreviewSoon}
              onClick={() => { closeRailPreviewNow(); setActiveSection('docs'); }}
            />
          )}
          <RailBtn
            icon={ICON.cal}
            label="Cal"
            anchorKey="rail.cal"
            active={activeSection === 'cal' || calPreviewOpen}
            previewing={calPreviewOpen}
            onPreviewEnter={openCalOnHover}
            onPreviewLeave={scheduleCalHoverClose}
            onClick={goToCalSection}
          />
          <RailBtn
            icon={ICON.apps}
            label="Apps"
            anchorKey="rail.apps"
            active={activeSection === 'apps'}
            previewing={railPreview === 'apps'}
            onPreviewEnter={(event) => openRailPreviewSoon('apps', event)}
            onPreviewLeave={closeRailPreviewSoon}
            onClick={() => { closeRailPreviewNow(); setActiveSection('apps'); }}
          />
          <RailBtn
            icon={ICON.learning}
            label="Res"
            anchorKey="rail.learning"
            badge={openSopTaskCount || undefined}
            active={activeSection === 'learning'}
            previewing={railPreview === 'learning'}
            onPreviewEnter={(event) => openRailPreviewSoon('learning', event)}
            onPreviewLeave={closeRailPreviewSoon}
            onClick={() => { closeRailPreviewNow(); setActiveSection('learning'); }}
          />
          <button
            onClick={(e) => {
              setTimesheetAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
              setTimesheetOpen((v) => !v);
            }}
            title="Time"
            data-tip-anchor="rail.timesheet"
            data-active={timesheetOpen}
            className="sh-rail-item"
          >
            <span className="sh-rail-ic">{ICON.timesheet}</span>
            <span className="sh-rail-lb">Time</span>
          </button>
        </div>

        {/* Divider */}
        <div className="sh-rail-sep" />

        {/* Second nav: More */}
        <div className="flex w-full flex-col items-center gap-[2px]">
          <RailBtn
            icon={ICON.more}
            label="More"
            anchorKey="rail.more"
            active={activeSection === 'more'}
            previewing={railPreview === 'more'}
            onPreviewEnter={(event) => openRailPreviewSoon('more', event)}
            onPreviewLeave={closeRailPreviewSoon}
            onClick={() => { closeRailPreviewNow(); setActiveSection('more'); }}
          />
        </div>

        {/* Spacer */}
        <div className="flex-1" />

        {/* Live timer chip — only while a Work/Break/No-work timer is running.
            Clicking it returns to My Home where the full controls live. */}
        <RailTimer
          onOpen={() => {
            setActiveSection('home');
            setHomeView('hub');
            setMobileDrawerOpen(false);
          }}
        />

        {/* Bottom group: support + theme + avatar with profile popover */}
        <div className="flex w-full flex-col items-center gap-[6px]">
          {supportChannelId && (
            <RailBtn
              icon={
                <svg className="h-[19px] w-[19px]" fill="none" stroke="currentColor" strokeWidth={1.7} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 5.636l-3.536 3.536m0 5.656l3.536 3.536M9.172 9.172L5.636 5.636m3.536 9.192l-3.536 3.536M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-6 0a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              }
              label="Support"
              anchorKey="rail.support"
              badge={supportUnread > 0 ? supportUnread : undefined}
              badgeAlert={supportUnread > 0}
              active={activeSection === 'home' && homeView === 'chat' && activeChannelId === supportChannelId}
              onClick={() => {
                setExternalUrl(null);
                setExternalTitle(null);
                setActiveSection('home');
                setActiveChannel(supportChannelId, 'channel');
                setHomeView('chat');
                setMobileDrawerOpen(false);
              }}
            />
          )}
          <div className="sh-rail-util">
            <ThemeToggle />
            <span className="sh-rail-lb">Theme</span>
          </div>
          <div className="sh-rail-util">
          <div ref={profileRef} className="relative">
            <button
              onClick={() => setProfileOpen((v) => !v)}
              className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#0b0c0c] text-[11px] font-bold relative cursor-pointer"
              style={{ boxShadow: '0 0 0 2px rgba(255,255,255,.14), 0 4px 10px rgba(0,0,0,.35)' }}
              title={user?.display_name || user?.email || 'Me'}
            >
              {(user?.display_name || user?.email || 'ME').split(/[ @]/).slice(0, 2).map((s) => s.charAt(0).toUpperCase()).join('').slice(0, 2) || 'ME'}
              <span className="absolute -right-[1px] -bottom-[1px] h-[11px] w-[11px] rounded-full bg-[#39C66B]" style={{ border: '2px solid #0e1012' }} />
            </button>

            {profileOpen && (
              <div className="sh-float absolute bottom-0 left-[calc(100%+10px)] w-[220px] rounded-lg bg-[var(--surface)] border border-[var(--sh-hair)] shadow-lg z-[90] overflow-hidden">
                <div className="px-3 py-3 border-b border-[var(--sh-hair)]">
                  <p className="text-[13px] font-medium text-[var(--foreground)] truncate">{user?.display_name || 'User'}</p>
                  <p className="text-[11px] text-[var(--foreground-dim)] truncate">{user?.email}</p>
                </div>
                <div className="py-1">
                  <BrowserNotificationsToggle onCloseMenu={() => setProfileOpen(false)} />
                  <button
                    type="button"
                    onClick={() => { setProfileOpen(false); useNotificationSettingsStore.getState().open(null); }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-[var(--foreground)] hover:bg-[var(--sh-hair-3)] transition"
                  >
                    <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                      <path d="M18 8.6a6 6 0 1 0-12 0c0 6.4-2.4 8.2-2.4 8.2h16.8S18 15 18 8.6M13.7 20.4a2 2 0 0 1-3.4 0" />
                    </svg>
                    Notification settings
                  </button>
                  <a
                    href="/download-app"
                    className="flex items-center gap-2 px-3 py-2 text-[13px] text-[var(--foreground)] hover:bg-[var(--sh-hair-3)] transition"
                    onClick={() => setProfileOpen(false)}
                  >
                    <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                      <path d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.07 7.409A2.25 2.25 0 012 5.493V5.25" />
                    </svg>
                    Download Desktop App
                  </a>
                  <button
                    onClick={() => { logout(); pmReset(); setProfileOpen(false); }}
                    className="flex items-center gap-2 px-3 py-2 text-[13px] text-red-500 hover:bg-[var(--sh-hair-3)] transition w-full text-left"
                  >
                    <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                      <path d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3-3h-9m9 0l-3-3m3 3l-3 3" />
                    </svg>
                    Log Out
                  </button>
                </div>
              </div>
            )}
          </div>
            <span className="sh-rail-lb">
              {(user?.display_name || user?.email || 'Me').split(/[ @]/)[0]}
            </span>
          </div>
        </div>
      </div>

      {/* Hover preview — floats over the current sidebar without navigating.
          The delayed close gives the pointer time to cross the small visual
          bridge from the rail into the interactive preview. */}
      {railPreviewTarget && currentWorkspace && (
        <div
          className="sh-rail-preview hidden md:block"
          style={{
            left: 82,
            width: sidebarWidth,
            '--sh-preview-y': `${railPreviewAnchorY}px`,
          } as CSSProperties}
          onPointerEnter={keepRailPreviewOpen}
          onPointerLeave={closeRailPreviewSoon}
          onClickCapture={commitRailPreview}
          role="navigation"
          aria-label={`${SECTION_TITLES[railPreviewTarget.section]} preview`}
        >
          <span className="sh-rail-preview-pointer" aria-hidden="true" />
          <div className="sh-mod-side sh-rail-preview-surface h-full w-full overflow-hidden rounded-[12px]">
            {renderModuleSidebar(railPreviewTarget.section, railPreviewTarget.homeView ?? homeView)}
          </div>
        </div>
      )}

      {/* Module sidebar — shared outer container for all sections so the side
          menu keeps the same width/height when switching (e.g. Home ↔
          Resources ↔ Calendar). An open Resource item hides the catalog sidebar
          to let its own chapter/page nav take over. */}
      {currentWorkspace && !(activeSection === 'learning' && learningActiveItemId) && (
        <div
          className={`sh-mod-side sh-mod-side-animated flex shrink-0 flex-col overflow-hidden relative z-[2] my-3 rounded-[22px] ${
            resizingSidebar ? 'sh-mod-side-resizing' : ''
          }`}
          style={{ boxShadow: 'var(--sh-sidebar-drop)', width: sidebarOpen ? sidebarWidth : 0 }}
          aria-hidden={!sidebarOpen}
          inert={!sidebarOpen}
        >
          <div className="sh-mod-side-content flex h-full shrink-0 flex-col" style={{ width: sidebarWidth }}>
            {renderModuleSidebar(activeSection, homeView)}
          </div>
          {sidebarOpen && !isMobile && (
            <div
              className="sb-resize"
              data-resizing={resizingSidebar}
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize — double-click to reset"
              onPointerDown={beginSidebarResize}
              onPointerMove={moveSidebarResize}
              onPointerUp={endSidebarResize}
              onPointerCancel={endSidebarResize}
              onDoubleClick={resetSidebarWidth}
            />
          )}
        </div>
      )}
      <div className="sh-sidebar-open-slot hidden md:block self-start mt-5 shrink-0" data-open={!sidebarOpen} aria-hidden={sidebarOpen}>
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          tabIndex={sidebarOpen ? -1 : 0}
          className="grid h-8 w-7 place-items-center rounded-[10px] bg-[var(--surface)] text-[var(--sh-ink-3)] hover:text-[var(--sh-ink)] shadow-[inset_1px_1px_1px_0_rgba(255,255,255,.9)]"
          title="Open sidebar"
          aria-label="Open sidebar"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>
      </aside>

      {/* Main content area */}
      <div className="relative flex flex-1 flex-col overflow-hidden bg-transparent pt-12 md:pt-0 md:my-3 md:mr-3 md:ml-[6px]">
        {/* Chrome-style tab strip (desktop only) — each tab is a saved view. */}
        {/* Home shows running timers as tiles after the emergencies; everywhere
            else the primary timer sits in the tab bar with a "+N" dropdown. */}
        <TabBar showTimer={!isHomeHub} />
        {/* The universal top-right "New task" floating "+" was removed per request
            — creation now lives in the small global bottom-right quick-create
            FAB (plus each surface's own header actions). */}
        <EmergencyBanner after={isHomeHub ? <ActiveTimerTiles /> : null} />
        <TimerConflictDialog />
        <TimerLimitWatcher />
        <TimerModeDialog />
        {/* Fallback for the brief window before the tab strip is seeded (a brand
            new user with empty persisted tabs): render the live view from global
            state so the content area is never blank. */}
        {tabs.length === 0 && (
          <div className="sh-pane flex flex-1 flex-col min-h-0 overflow-hidden">
            {renderPane(navSnapshot)}
          </div>
        )}
        {tabs
          .filter((t) => mountedTabIds.has(t.id) || t.id === activeTabId)
          .map((t) => {
            const isActive = t.id === activeTabId;
            // Inactive tabs stay mounted (display:none) so returning to them is
            // instant and their state survives. display:none is set inline because
            // an author `display:flex` class would otherwise beat the [hidden] UA rule.
            return (
              <div
                key={t.id}
                className="sh-pane flex flex-1 flex-col min-h-0 overflow-hidden"
                style={isActive ? undefined : { display: 'none' }}
                aria-hidden={!isActive}
              >
                {renderPane(t.snapshot, isActive)}
              </div>
            );
          })}
      </div>

      {/* Inbox panel — floating feed opened by hovering the rail's inbox button */}
      {inboxSliderOpen && (
        <InboxSlider
          onClose={closeInboxFully}
          onHoverEnter={keepInboxHoverOpen}
          onHoverLeave={scheduleInboxHoverClose}
          pinned={false}
        />
      )}

      {/* Tasks quick-view — floating My Tasks preview opened by hovering the rail's tasks button */}
      {tasksPreviewOpen && (
        <TasksPreviewPanel
          onClose={closeTasksPreview}
          onHoverEnter={keepTasksHoverOpen}
          onHoverLeave={scheduleTasksHoverClose}
          onOpenSection={goToMyTasksSection}
          pinned={false}
        />
      )}

      {/* Calendar quick-view — same floating card as the inbox hover view */}
      {calPreviewOpen && (
        <CalendarRailPreview
          onClose={closeCalPreview}
          onHoverEnter={keepCalHoverOpen}
          onHoverLeave={scheduleCalHoverClose}
          onOpenSection={goToCalSection}
          onOpenPlanner={goToPlannerSection}
          pinned={false}
        />
      )}

      {/* Global task detail panel — opens from any view when activeTaskId is set */}
      <GlobalTaskDetailPanel />
      <GoalsHost />

      {/* Container chat side panel — wide slide-over opened by a list/folder/space
          header's "Chat" button, hosting that container's linked channel. */}
      <ChatSidePanel />

      {/* Grouped-task ("Grouped tasks under …") detail panel — work-block-style
          view opened by clicking a grouped row's name. */}
      <GroupRunDetailPanel />

      {/* Side-by-side peek — opens when a task is clicked inside another
          task's panel (e.g. work-block activity rows). Renders the full
          TaskDetailPanel on the left so the host panel on the right stays
          visible at the same time. Disabled on mobile — its CSS anchors at
          left:360px which goes off-screen, and the side-by-side mental model
          breaks below 768px. */}
      {!isMobile && <GlobalTaskPeekPanel />}

      {/* Time sheet panel — anchored to the rail button */}
      {timesheetOpen && (
        <TimeSheetPanel
          anchorRect={timesheetAnchor}
          onClose={() => setTimesheetOpen(false)}
        />
      )}

      {/* Create channel modal */}
      {showCreateChannel && currentWorkspace && (
        <CreateChannelModal
          workspaceId={currentWorkspace.id}
          onClose={() => setShowCreateChannel(false)}
        />
      )}

      {/* Universal create task modal — opens from the global + button */}
      {showCreateTaskModal && (
        <GlobalCreateTaskModal
          onClose={() => { setShowCreateTaskModal(false); setResumingDraft(null); setCreateTaskStatus(null); }}
          resumeDraft={resumingDraft}
          defaultStatus={createTaskStatus}
          // Only pre-fill list/space when the user is actually viewing a
          // list-context page; otherwise (Home/Inbox/My Tasks/Docs/etc.) the
          // persisted activeListId/contextListId would leak in as a stale default.
          inListContext={activeSection === 'home' && homeView === 'tasks'}
          // In My Tasks the personal list is the sensible default so a task can
          // be created directly inside the section.
          inMyTasks={activeSection === 'home' && homeView === 'my-tasks'}
        />
      )}

      {/* Convert a chat message / thread / task comment into a task */}
      <ConvertToTaskModal />

      {/* Meeting creation slide-over — opened from anywhere via the store */}
      <GlobalMeetingPanel />
        <HuddleDock />

      {/* Floating draft tasks widget */}
      <DraftTasksWidget
        onResumeDraft={(saved) => {
          setResumingDraft(saved);
          setShowCreateTaskModal(true);
        }}
      />

      {/* Small global quick-create FAB — bottom-right above all screens */}
      <GlobalQuickCreateFab onNewTask={() => setShowCreateTaskModal(true)} />

      {/* Toast notifications */}
      <ToastContainer />

      {/* Admin-triggered Feature Tips (coachmarks / "what's new" cards) */}
      <FeatureTipOverlay paused={goalOverlayOpen || homeView === 'goals' || goalsViewRequest !== appliedGoalsViewRequest} />

      {/* Workspace search palette */}
      {searchOpen && currentWorkspace && (
        <SearchPalette
          workspaceId={currentWorkspace.id}
          onClose={() => setSearchOpen(false)}
          onOpenTab={(query) => {
            useTabsStore.getState().openInNewTab({ ...buildHomeSnapshot('search'), searchQuery: query });
            setSearchOpen(false);
          }}
          setHomeView={(v) => { setActiveSection('home'); setHomeView(v); }}
        />
      )}
    </div>
  );
}
