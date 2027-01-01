'use client';
import { useCallback, useEffect } from 'react';
import LearningItemView from './LearningItemView';
import LearningOverview from './LearningOverview';
import ResourcesHome from './ResourcesHome';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useLearningStore } from '../../../stores/learningStore';

// Resources module shell: the catalogue page, or the open item. On a wide screen
// the list beside it (LearningSidebar, mounted by MainLayout) switches between
// the catalogue and the open item's own pages.
//
// The search `query` is lifted here so returning from an item lands back on the
// same results.
export default function LearningShell() {
  const isMobile = useIsMobile();
  const activeItemId = useLearningStore((s) => s.activeItemId);
  const activeLessonId = useLearningStore((s) => s.activeLessonId);
  const sectionAnchor = useLearningStore((s) => s.sectionAnchor);
  const query = useLearningStore((s) => s.query);
  const setActiveItem = useLearningStore((s) => s.setActiveItem);
  const setQuery = useLearningStore((s) => s.setQuery);
  const learningTarget = useLearningStore((s) => s.target);

  const open = useCallback(
    (itemId: string, lessonId?: string | null) => {
      setActiveItem(itemId, lessonId ?? null, null);
    },
    [setActiveItem],
  );
  const back = useCallback(() => {
    setActiveItem(null, null, null);
  }, [setActiveItem]);

  // Apply a navigation target fired from outside the Resources module (e.g. a
  // mirrored task's "Open resource" button). The nonce makes re-firing the same
  // target take effect again.
  useEffect(() => {
    if (!learningTarget) return;
    setActiveItem(learningTarget.itemId, learningTarget.lessonId ?? null, learningTarget.sectionAnchor ?? null);
  }, [learningTarget?.nonce, setActiveItem]); // eslint-disable-line react-hooks/exhaustive-deps

  if (activeItemId) {
    return (
      <div className="h-full overflow-hidden bg-surface">
        <LearningItemView
          key={activeItemId}
          itemId={activeItemId}
          editRequest={learningTarget?.itemId === activeItemId && learningTarget.edit ? learningTarget.nonce : undefined}
          initialLessonId={activeLessonId}
          initialSectionAnchor={sectionAnchor}
          onBack={back}
        />
      </div>
    );
  }

  if (!isMobile) return <ResourcesHome query={query} setQuery={setQuery} onSelectItem={open} />;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface">
      <LearningOverview query={query} setQuery={setQuery} onSelectItem={open} />
    </div>
  );
}
