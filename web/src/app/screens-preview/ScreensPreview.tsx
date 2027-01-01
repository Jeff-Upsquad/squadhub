'use client';

import { useEffect, useState, type ReactNode } from 'react';
import InboxView from '../../views/app/InboxView';
import DayPlannerView from '../../views/app/DayPlannerView';
import RoutinesView from '../../views/app/RoutinesView';
import MyTasksView from '../../views/app/MyTasksView';
import GoalsView from '../../views/app/goals/GoalsView';
import GoalCreateDialog from '../../views/app/goals/GoalCreateDialog';
import GoalDetail from '../../views/app/goals/GoalDetail';
import { useGoalsUI } from '../../views/app/goals/goalsStore';
import InboxSlider from '../../components/InboxSlider';
import TasksPreviewPanel from '../../components/TasksPreviewPanel';
import CalendarRailPreview from '../../views/app/calendar/CalendarRailPreview';
import TimeActivityPanel, { TimeOverviewPage } from '../../components/time-activity/TimeActivityPanel';
import TimeSheetPanel from '../../components/TimeSheetPanel';
import CalendarView from '../../views/app/calendar/CalendarView';
import CalendarOuterPalette from '../../views/app/calendar/CalendarOuterPalette';
import NotesShell from '../../views/app/notes/NotesShell';
import NotesSidebar from '../../views/app/notes/NotesSidebar';
import AppsHome from '../../views/app/apps/AppsHome';
import AppsSidebar from '../../views/app/apps/AppsSidebar';
import LearningShell from '../../views/app/learning/LearningShell';
import LearningSidebar from '../../views/app/learning/LearningSidebar';
import GlobalTaskDetailPanel from '../../views/app/home/GlobalTaskDetailPanel';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { useIsMobile } from '../../hooks/useIsMobile';
import { usePMStore } from '../../stores/pmStore';
import { useAuthStore } from '../../stores/authStore';
import { installPreviewApi } from '../day-planner-preview/mockApi';
import { notifications, PEOPLE, threadFor } from './inboxData';
import * as time from './timeData';
import * as rail from './railData';
import { AskHost } from '../../components/qx/ask';
import ToastContainer from '../../components/Toast';
import { WINDOWS, windowReply } from './WindowsPreview';
import { activeBlock, goalsData, listViews, personalTasks, routines, workBlocks } from './screensData';

// Every redesigned screen with sample data and no sign-in, for checking it
// against the design: /screens-preview?s=inbox&theme=light. Development only.
const noop = () => {};
const NewGoal = () => (useGoalsUI((g) => g.create) ? <GoalCreateDialog /> : null);
const SCREENS: Record<string, () => ReactNode> = {
  inbox: () => <InboxView />,
  day: () => <DayPlannerView />,
  routines: () => <RoutinesView />,
  tasks: () => <MyTasksView />,
  goals: () => <><GoalsScreen /><NewGoal /></>,
  'rail-inbox': () => <><DayPlannerView /><InboxSlider onClose={noop} /></>,
  'rail-tasks': () => <><DayPlannerView /><TasksPreviewPanel onClose={noop} onOpenSection={noop} /></>,
  'rail-cal': () => <><MyTasksView /><CalendarRailPreview onClose={noop} onOpenSection={noop} onOpenPlanner={noop} /></>,
  docs: () => <NotesShell />,
  cal: () => <CalendarView />,
  apps: () => <AppsHome onOpenApp={noop} />,
  res: () => <LearningShell />,
  time: () => <TimeOverviewPage workspaceId="w" context="teammates" />,
  'time-panel': () => <><MyTasksView /><TimeActivityPanel workspaceId="w" context="teammates" onClose={noop} onOpenInTab={noop} /></>,
  'rail-time': () => <><MyTasksView /><TimeSheetPanel onClose={noop} /></>,
  ...WINDOWS,
};
// The list beside a module's page, where it has one.
const SIDES: Record<string, () => ReactNode> = {
  docs: () => <NotesSidebar />,
  cal: () => <CalendarOuterPalette />,
  apps: () => <AppsSidebar activeView="hub" onOpenApp={noop} onShowAll={noop} canGoBack canGoForward={false} onNavBack={noop} onNavForward={noop} onCloseSidebar={noop} />,
  res: () => <LearningSidebar />,
};

function GoalsScreen() {
  const { openGoalId, page } = useGoalsUI();
  return <><GoalsView />{openGoalId && <GoalDetail goalId={openGoalId} page={page} />}</>;
}

const members = Object.values(PEOPLE).map((user) => ({ user_id: user.id, role: 'member', users: user, user }));

export default function ScreensPreview({ screen, dark }: { screen: string; dark: boolean }) {
  const [ready, setReady] = useState(false);
  const isMobile = useIsMobile();
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    installPreviewApi([], {
      respond(method, path, body, _tasks, query) {
        const reply = windowReply(screen, method, path, query);
        if (reply !== undefined) return reply;
        if (method === 'get' && path === '/notifications') return notifications;
        const read = path.match(/^\/notifications\/([^/]+)\/read$/);
        if (read) { const n = notifications.find((x) => x.id === read[1]); if (n) n.is_read = true; return {}; }
        if (path === '/notifications/mark-all-read') { notifications.forEach((n) => { n.is_read = true; }); return {}; }
        if (method === 'patch' && time.applyEdit(path, body)) return {};
        if (method === 'get') {
          if (path === '/timer/sessions') return time.timerSessions;
          if (path === '/timer/stats') return time.timeStats;
          if (path === '/pm/tasks/my-time-entries') return time.timeEntries;
          if (path === '/notes') return rail.notesTree;
          if (path === '/notes/trash') return [];
          if (/^\/notes\/[^/]+\/shares$/.test(path)) return rail.noteShares;
          if (/^\/notes\/n\w+$/.test(path)) return rail.noteById(path.slice(7));
          if (path === '/mini-apps/my') return rail.miniApps;
          if (path === '/admin/cards/attention') return { total: 4, parts: ['4 new'] };
          if (path === '/app-favorites') return rail.appFavorites;
          if (/^\/crm-teamchat\/\w+\/unread$/.test(path)) return { total: 2, by_channel: {} };
          if (path === '/lms/my-items') return rail.myLearning;
          if (path === '/lms/shared-with-me') return rail.sharedWithMe;
          if (path === '/lms/my-open-sop-tasks') return rail.openSopTasks;
          if (path === '/lms/search') return rail.searchHits;
          if (/^\/lms\/items\/[^/]+$/.test(path)) return rail.resourceById(path.slice(11));
          if (/^\/lms\/collab\/items\/[^/]+\/comments$/.test(path)) return rail.resourceComments;
          if (path === '/pm/work-blocks') return workBlocks;
          if (path === '/pm/work-blocks/active') return activeBlock;
          if (path === '/pm/routines') return routines;
          if (path === '/pm/goals') return goalsData;
          if (path === '/pm/lists/l-personal') return { id: 'l-personal', name: 'My Tasks', space_id: 'sp-personal', folder_id: null, my_access_level: 'manager' };
          if (path === '/pm/spaces/sp-personal') return { id: 'sp-personal', name: 'My Tasks', lists: [{ id: 'l-personal', name: 'My Tasks' }], folders: [], my_access_level: 'manager' };
          if (path === '/pm/lists/l-personal/views') return listViews;
          if (path === '/pm/tasks' && query.get('list_id') === 'l-personal') return personalTasks;
          if (/^\/workspaces\/[^/]+\/members$/.test(path)) return members;
        }
        const thread = path.match(/^\/messages\/([^/]+)\/thread$/);
        if (thread) return threadFor(thread[1]);
        return undefined;
      },
    });
    useAuthStore.setState({ user: PEOPLE.me as any });
    useWorkspaceStore.setState({
      channels: [{ id: 'c-design', name: 'design' }] as any,
      dmConversations: [{ id: 'd-rahul', name: 'Rahul' }, { id: 'd-anu', name: 'Anu' }] as any,
    });
    if (screen === 'rail-time') usePMStore.setState({ timers: time.runningTimers(), timerSegmentStart: Date.now() });
    setReady(true);
  }, [dark, screen]);
  if (!ready) return null;
  const Screen = SCREENS[screen];
  const Side = SIDES[screen];
  return (
    <div className="bg-canvas text-foreground" style={{ height: '100dvh', display: 'flex' }}>
      {Side ? (
        <aside style={{ flex: 'none', width: 240, margin: '12px 0 12px 82px', overflow: 'hidden', borderRadius: 22 }} className="sh-mod-side max-md:hidden"><Side /></aside>
      ) : (
        <aside className="max-md:hidden" style={{ flex: 'none', width: 322, padding: 16, fontSize: 13 }}>
          {Object.keys(SCREENS).map((k) => <a key={k} href={`?s=${k}&theme=${dark ? 'dark' : 'light'}`} style={{ display: 'block', padding: '4px 0', opacity: k === screen ? 1 : 0.5 }}>{k}</a>)}
        </aside>
      )}
      <div className={isMobile ? 'sh-pane msh-pane' : 'sh-pane my-3 ml-2 mr-3'} style={{ flex: 1, minWidth: 0, overflow: 'hidden', position: 'relative' }}>
        {Screen ? <Screen /> : 'Unknown screen'}
      </div>
      <GlobalTaskDetailPanel />
      <AskHost />
      <ToastContainer />
    </div>
  );
}
