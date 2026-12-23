import { useEffect, useMemo } from 'react';
import { usePMStore } from '../../../stores/pmStore';
import { useSlidePresence } from '../../../hooks/useSlidePresence';
import HomeSlider, { GroupMenu, SliderEmpty, SliderLoading, TileList } from './HomeSlider';
import type { SecondaryCardConfig } from './SecondaryCardRow';

// Slide-in lister opened when a Home "disappearing card" is clicked. Mirrors
// DashboardListPanel. Resource rows use their source-opening action; other
// rows open via the peek slot so the lister stays behind the task detail.
export default function SecondaryCardPanel({ card: openCard }: { card: SecondaryCardConfig | null }) {
  const { shown: card, closing } = useSlidePresence(openCard);
  const setActiveSecondaryCard = usePMStore((s) => s.setActiveSecondaryCard);
  // Group-by is a persisted per-card preference (synced via view-preferences),
  // defaulting to Home's focus list grouping if not explicitly overridden.
  const groupBy = usePMStore((s) => (card ? s.secondaryCardGroupBy[card.key] ?? s.todayListGroupBy ?? 'none' : 'none'));
  const setSecondaryCardGroupBy = usePMStore((s) => s.setSecondaryCardGroupBy);
  const setActiveSpace = usePMStore((s) => s.setActiveSpace);
  const setActiveSpacePage = usePMStore((s) => s.setActiveSpacePage);
  const setActiveList = usePMStore((s) => s.setActiveList);
  const setActiveFolder = usePMStore((s) => s.setActiveFolder);
  const open = !!openCard;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      // Let the task detail (peek or main) close first — otherwise Escape
      // would dismiss both the task and this lister in the same tick.
      const st = usePMStore.getState();
      if (st.peekTaskId || st.activeTaskId || st.groupRunPanel) return;
      setActiveSecondaryCard(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setActiveSecondaryCard]);

  const items = card?.data.items ?? [];
  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const tasks = useMemo(() => items.map((it) => it.task), [items]);

  // Open a grouped container in PM; closing this panel first. Setting the active
  // id triggers MainLayout's nav effects to switch to that list/folder/space.
  const openContainer = (c: { type: 'list' | 'folder' | 'space'; id: string }) => {
    setActiveSecondaryCard(null);
    if (c.type === 'list') setActiveList(c.id);
    else if (c.type === 'folder') setActiveFolder(c.id);
    else { setActiveSpace(c.id); setActiveSpacePage(c.id); }
  };

  // One-line shape of the bucket: count, urgent count, oldest overdue age —
  // same format as DashboardListPanel ("24 tasks · 24 urgent · oldest 142d").
  const summary = useMemo(() => {
    if (!card || card.data.isLoading || tasks.length === 0) return null;
    const urgent = tasks.filter((t) => (t as any).priority === 'urgent').length;
    const todayMid = new Date();
    todayMid.setHours(0, 0, 0, 0);
    let oldest = 0;
    for (const t of tasks) {
      const candidates = [t.due_date, t.work_date, t.start_date].filter(Boolean) as string[];
      if (candidates.length === 0) continue;
      const overdueIso = candidates
        .map((iso) => ({ iso, d: new Date(iso) }))
        .filter(({ d }) => { const dd = new Date(d); dd.setHours(0, 0, 0, 0); return dd.getTime() < todayMid.getTime(); })
        .sort((a, b) => a.d.getTime() - b.d.getTime())[0]?.iso
        ?? (t.due_date || t.work_date || t.start_date) as string;
      const d = new Date(overdueIso);
      d.setHours(0, 0, 0, 0);
      const days = Math.round((todayMid.getTime() - d.getTime()) / 86_400_000);
      if (days > oldest) oldest = days;
    }
    return { count: tasks.length, urgent, oldest };
  }, [card, tasks]);

  if (!card) return null;

  const sub = summary
    ? `${card.eyebrow} · ${summary.count} ${summary.count === 1 ? 'task' : 'tasks'}${summary.oldest > 0 ? ` · oldest ${summary.oldest}d` : ''}`
    : card.eyebrow;

  return (
    <HomeSlider key={card.key} title={card.name} sub={sub} alert={summary?.urgent ? `${summary.urgent} urgent` : undefined}
      actions={tasks.length > 0 && <GroupMenu value={groupBy} onChange={(next) => setSecondaryCardGroupBy(card.key, next)} />}
      closing={closing} onClose={() => setActiveSecondaryCard(null)}>
      {card.data.isLoading ? <SliderLoading /> : tasks.length === 0 ? (
        <SliderEmpty title="Nothing here right now" sub="Tasks appear here as they match this card." />
      ) : (
        <TileList tasks={tasks} groupBy={groupBy} onOpenContainer={openContainer} extras={(t) => ({
          onOpen: itemsById.get(t.id)?.open,
          onAcknowledge: itemsById.get(t.id)?.acknowledge,
          completeInResource: t.source_kind === 'sop' || t.source_kind === 'knowledge',
        })} />
      )}
    </HomeSlider>
  );
}
