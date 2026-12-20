import type { MyTasksSummary } from '../../../hooks/useMyTasksSummary';
import { useEffect, useState } from 'react';
import { usePMStore } from '../../../stores/pmStore';
import { useSecondaryCards, type SecondaryCardData } from '../../../hooks/useSecondaryCards';
import SecondaryCardPanel from './SecondaryCardPanel';
import { HomeGoalsChip, HomeGoalsPanel, useGoalsInMotion } from '../goals/GoalIntegration';

const icoProps = {
  width: 12,
  height: 12,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  viewBox: '0 0 24 24',
};

const GoArrow = () => (
  <svg className="go" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M7 17 17 7M7 7h10v10" />
  </svg>
);

// Icons (12px, stroke) — one per card type.
const UrgentIcon = () => (
  <svg {...icoProps}><path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>
);
const UnblockedIcon = () => (
  <svg {...icoProps}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.5-2" /></svg>
);
const RecordingIcon = () => (
  <svg {...icoProps}><path d="m22 8-6 4 6 4V8Z" /><rect x="2" y="6" width="14" height="12" rx="2" /></svg>
);
const MeetingIcon = () => (
  <svg {...icoProps}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /><path d="M9 16l2 2 4-4" /></svg>
);
const CallIcon = () => (
  <svg {...icoProps}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z" /></svg>
);
const WorkOverdueIcon = () => (
  <svg {...icoProps}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M8 3v4M16 3v4" /><path d="M12 13v2" /><path d="M12 17h.01" /></svg>
);
// Resource "send as task" cards.
const CourseIcon = () => (
  <svg {...icoProps}><path d="M22 10 12 5 2 10l10 5 10-5Z" /><path d="M6 12v5c0 1 2.7 2.5 6 2.5s6-1.5 6-2.5v-5" /></svg>
);
const SopIcon = () => (
  <svg {...icoProps}><rect x="8" y="3" width="8" height="4" rx="1" /><path d="M16 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2" /><path d="M9 12l1.5 1.5L13 11" /><path d="M9 17h6" /></svg>
);
const PostIcon = () => (
  <svg {...icoProps}><path d="M14 3v4a1 1 0 0 0 1 1h4" /><path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2Z" /><path d="M9 12h6M9 16h6" /></svg>
);
const KnowledgeIcon = () => (
  <svg {...icoProps}><path d="M14 3v4a1 1 0 0 0 1 1h4" /><path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2Z" /><path d="m9 14 2 2 4-4" /></svg>
);

// A card spec resolves a data source (the hook result) to display chrome. To
// add a card, add it to useSecondaryCards and one entry here.
export interface SecondaryCardConfig {
  key: string;
  name: string;
  eyebrow: string;
  icon: React.ReactNode;
  data: SecondaryCardData;
}

// The Home "disappearing cards" row: a second stat-row under the main one. Each
// card appears only once it has at least one qualifying task and the whole row
// stays hidden until something lands in it. Clicking a card opens a slide-in
// list panel (SecondaryCardPanel).
export default function SecondaryCardRow({ unblocked, ...summary }: MyTasksSummary & { unblocked: SecondaryCardData }) {
  const setActiveSecondaryCard = usePMStore((s) => s.setActiveSecondaryCard);
  const activeSecondaryCard = usePMStore((s) => s.activeSecondaryCard);
  const { urgent, recordings, meetings, calls, courses, sops, posts, knowledge, workOverdue } = useSecondaryCards(summary);

  const cards: SecondaryCardConfig[] = [
    { key: 'unblocked', name: 'Unblocked Tasks', eyebrow: 'Needs your review', icon: <UnblockedIcon />, data: unblocked },
    { key: 'urgent', name: 'Urgent', eyebrow: 'Priority: urgent', icon: <UrgentIcon />, data: urgent },
    { key: 'work_overdue', name: 'Work Overdue', eyebrow: 'Work date overdue', icon: <WorkOverdueIcon />, data: workOverdue },
    { key: 'recordings', name: 'Recordings', eyebrow: 'Label: recording', icon: <RecordingIcon />, data: recordings },
    { key: 'meetings', name: 'Meetings', eyebrow: 'Label: meeting', icon: <MeetingIcon />, data: meetings },
    { key: 'calls', name: 'Calls', eyebrow: 'Label: calls', icon: <CallIcon />, data: calls },
    { key: 'courses', name: 'Courses', eyebrow: 'From Resources', icon: <CourseIcon />, data: courses },
    { key: 'sops', name: 'SOPs', eyebrow: 'From Resources', icon: <SopIcon />, data: sops },
    { key: 'posts', name: 'Posts', eyebrow: 'From Resources', icon: <PostIcon />, data: posts },
    { key: 'knowledge', name: 'Knowledge Doc', eyebrow: 'Needs your review', icon: <KnowledgeIcon />, data: knowledge },
  ];

  const visible = cards.filter((c) => c.data.items.length > 0);
  const hasUnblocked = unblocked.items.length > 0;
  useEffect(() => {
    if (activeSecondaryCard === 'unblocked' && !hasUnblocked && !unblocked.isLoading) {
      setActiveSecondaryCard(null);
    }
  }, [activeSecondaryCard, hasUnblocked, unblocked.isLoading, setActiveSecondaryCard]);

  const activeCard = activeSecondaryCard === 'unblocked' && !hasUnblocked
    ? null
    : cards.find((c) => c.key === activeSecondaryCard) || null;
  // Goals join the row while at least one goal has started and isn't done.
  const goalsInMotion = useGoalsInMotion();
  const [goalsOpen, setGoalsOpen] = useState(false);
  const goalsPanel = <HomeGoalsPanel goals={goalsInMotion} open={goalsOpen && goalsInMotion.length > 0} onClose={() => setGoalsOpen(false)} />;

  if (visible.length === 0 && goalsInMotion.length === 0) {
    // Still render the panel so an open card can close cleanly if its last item
    // was just completed; the panel returns null when nothing is active.
    return <><SecondaryCardPanel card={activeCard} />{goalsPanel}</>;
  }

  return (
    <>
      <div className="hm-stats-secondary">
        {visible.map((c) => {
          const items = c.data.items;
          const hasOverdue = items.some((i) => i.overdue);
          return (
            <div
              key={c.key}
              className="hm-stat"
              data-alert={hasOverdue}
              role="button"
              tabIndex={0}
              onClick={() => setActiveSecondaryCard(c.key)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveSecondaryCard(c.key); } }}
            >
              <div className="lbl">
                {c.icon}
                {c.name}
                {hasOverdue && <span className="ping" />}
              </div>
              <div className="val">{items.length}</div>
              <GoArrow />
            </div>
          );
        })}
        <HomeGoalsChip goals={goalsInMotion} onOpen={() => setGoalsOpen(true)} />
      </div>

      <SecondaryCardPanel card={activeCard} />
      {goalsPanel}
    </>
  );
}
