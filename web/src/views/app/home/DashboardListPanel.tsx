import { HomeDateCard } from './homeMove';
import { HomeSnoozed, HomeUpcoming, useHomeUpcoming } from './HomeUpcoming';
import { useEffect, useMemo, useState } from 'react';
import { usePMStore } from '../../../stores/pmStore';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import type { MyTasksSummary } from '../../../hooks/useMyTasksSummary';
import { homeCardTasks } from '../../../lib/homeCards';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { HomeDayHero } from './HomeTaskRow';
import HomeSlider, { GroupMenu, SliderEmpty, SliderLoading, TileList } from './HomeSlider';

const TAB_LABELS: Record<'today' | 'overdue' | 'tomorrow' | 'all', string> = {
  today: 'Today',
  overdue: 'Overdue',
  tomorrow: 'Tomorrow',
  all: 'All tasks',
};

const EMPTY_COPY: Record<'today' | 'overdue' | 'tomorrow' | 'all', string> = {
  today: 'Nothing scheduled for today',
  overdue: 'All clear',
  tomorrow: 'Tomorrow is wide open',
  all: 'No tasks assigned to you',
};

const EMPTY_SUB: Record<'today' | 'overdue' | 'tomorrow' | 'all', string> = {
  today: 'Tasks scheduled or due today land here.',
  overdue: 'Anything past its due date shows up here.',
  tomorrow: 'Tasks due tomorrow land here.',
  all: 'Every open task assigned to you lives here.',
};

export default function DashboardListPanel({ data, isLoading }: MyTasksSummary) {
  const openTab = usePMStore((s) => s.activeDashboardTab);
  const { shown: activeDashboardTab, closing } = useSlidePresence(openTab);
  const setActiveDashboardTab = usePMStore((s) => s.setActiveDashboardTab);
  const groupByScope = usePMStore((s) => s.groupByScope);
  const setScopedGroupBy = usePMStore((s) => s.setScopedGroupBy);
  const setActiveSpace = usePMStore((s) => s.setActiveSpace);
  const setActiveSpacePage = usePMStore((s) => s.setActiveSpacePage);
  const setActiveList = usePMStore((s) => s.setActiveList);
  const setActiveFolder = usePMStore((s) => s.setActiveFolder);

  // Open a grouped container in PM; closing this panel first. Setting the active
  // id triggers MainLayout's nav effects to switch to that list/folder/space.
  const openContainer = (c: { type: 'list' | 'folder' | 'space'; id: string }) => {
    setActiveDashboardTab(null);
    if (c.type === 'list') setActiveList(c.id);
    else if (c.type === 'folder') setActiveFolder(c.id);
    else { setActiveSpace(c.id); setActiveSpacePage(c.id); }
  };

  const todayListGroupBy = usePMStore((s) => s.todayListGroupBy);
  const dashScopeKey = activeDashboardTab ? `dashboard:${activeDashboardTab}` : '';
  const groupBy = (dashScopeKey && groupByScope[dashScopeKey]) || todayListGroupBy || 'none';

  useEffect(() => {
    if (!openTab) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      // A task opened from the slider sits on top; it closes first.
      const st = usePMStore.getState();
      if (st.peekTaskId || st.activeTaskId || st.groupRunPanel) return;
      e.preventDefault();
      if (e.repeat) return;
      setActiveDashboardTab(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openTab, setActiveDashboardTab]);

  const tasks = useMemo(() => {
    return activeDashboardTab ? homeCardTasks(data, activeDashboardTab) : [];
  }, [data, activeDashboardTab]);

  // Bucket context under the title — a date for day buckets,
  // a plain-words scope for the rest.
  const eyebrow = useMemo(() => {
    if (!activeDashboardTab) return '';
    const fmt = (d: Date) =>
      d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    const now = new Date();
    if (activeDashboardTab === 'today') return fmt(now);
    if (activeDashboardTab === 'tomorrow') {
      const t = new Date(now);
      t.setDate(t.getDate() + 1);
      return fmt(t);
    }
    if (activeDashboardTab === 'overdue') return 'Before today';
    return 'Everything open';
  }, [activeDashboardTab]);

  const { active, upcoming, snoozed } = useHomeUpcoming(tasks);
  // One-line shape of the bucket: count, urgent count, oldest overdue age.
  const summary = useMemo(() => {
    if (!activeDashboardTab || isLoading || tasks.length === 0) return null;
    const urgent = active.filter((t) => (t as any).priority === 'urgent').length;
    let oldest = 0;
    if (activeDashboardTab === 'overdue') {
      const todayMid = new Date();
      todayMid.setHours(0, 0, 0, 0);
      for (const t of active) {
        // Overdue bucket is due-date only (work-date overdue lives in the
        // separate Work Overdue card), so age comes from due_date.
        if (!t.due_date) continue;
        const d = new Date(t.due_date);
        d.setHours(0, 0, 0, 0);
        if (d.getTime() >= todayMid.getTime()) continue;
        const days = Math.round((todayMid.getTime() - d.getTime()) / 86_400_000);
        if (days > oldest) oldest = days;
      }
    }
    return { count: active.length, urgent, oldest };
  }, [activeDashboardTab, isLoading, tasks.length, active]);

  // Today puts one task first: the one being timed (or last timed while the
  // slider was open), else the first urgent one, else the first on the list.
  const isMobile = useIsMobile();
  const setActiveTask = usePMStore((s) => s.setActiveTask);
  const setPeekTask = usePMStore((s) => s.setPeekTask);
  const timedId = usePMStore((s) => s.timers[0]?.taskId ?? null);
  const [lastTimedId, setLastTimedId] = useState<string | null>(null);
  useEffect(() => { if (timedId) setLastTimedId(timedId); }, [timedId]);
  const hero = activeDashboardTab === 'today'
    ? active.find((t) => t.id === timedId) ?? active.find((t) => t.id === lastTimedId) ?? active.find((t) => t.priority === 'urgent') ?? active[0]
    : undefined;
  const rest = useMemo(() => (hero ? active.filter((t) => t.id !== hero.id) : active), [active, hero]);

  if (!activeDashboardTab) return null;

  const close = () => setActiveDashboardTab(null);
  const menu = <GroupMenu value={groupBy} onChange={(next) => setScopedGroupBy(dashScopeKey, next)} />;
  const sub = summary
    ? `${eyebrow} · ${summary.count} ${upcoming.length || snoozed.length ? 'active' : summary.count === 1 ? 'task' : 'tasks'}${summary.oldest > 0 ? ` · oldest ${summary.oldest}d` : ''}`
    : eyebrow;

  return (
    <HomeDateCard.Provider value={activeDashboardTab === 'all' ? null : activeDashboardTab}>
      <HomeSlider key={activeDashboardTab} title={TAB_LABELS[activeDashboardTab]} sub={sub} alert={summary?.urgent ? `${summary.urgent} urgent` : undefined}
        actions={!hero && tasks.length > 0 && menu} closing={closing} onClose={close}>
        {isLoading ? <SliderLoading /> : tasks.length === 0 ? (
          <SliderEmpty title={EMPTY_COPY[activeDashboardTab]} sub={EMPTY_SUB[activeDashboardTab]} />
        ) : (
          <>
            {hero && <HomeDayHero key={hero.id} task={hero} moves="today" onOpen={() => (isMobile ? setActiveTask(hero.id) : setPeekTask(hero.id))} />}
            {hero && rest.length > 0 && (
              <div className="dy-after"><h3>After that</h3><span className="t-num">{rest.length}</span>{menu}</div>
            )}
            {rest.length > 0 && <TileList tasks={rest} groupBy={groupBy} onOpenContainer={openContainer} />}
            <HomeUpcoming count={upcoming.length}>
              <TileList tasks={upcoming} groupBy={groupBy} onOpenContainer={openContainer} />
            </HomeUpcoming>
            <HomeSnoozed tasks={snoozed} />
          </>
        )}
      </HomeSlider>
    </HomeDateCard.Provider>
  );
}
