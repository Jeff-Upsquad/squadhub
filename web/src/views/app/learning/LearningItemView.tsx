'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LmsAccessLevel } from '@squadhub/shared';
import { useLmsItem, useStartAssignment, useCompleteLesson, useOpenSopTasks, useOpenKnowledgeTasks, type OpenSopTask } from '../../../hooks/useLms';
import { useUpdateTask } from '../../../hooks/useTasks';
import { useStartEditDraft } from '../../../hooks/useLmsCollab';
import BlockRenderer from './blocks/BlockRenderer';
import DocumentChanges from './DocumentChanges';
import LmsEditor from './LmsEditor';
import LmsCommentsPanel from './LmsCommentsPanel';
import SopEnforcementEditor from '../../../components/sop/SopEnforcementEditor';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useLearningStore } from '../../../stores/learningStore';
import ResourcePage from './ResourcePage';
import { childrenOf, firstLesson, parentsOf, type AssignmentFull, type ItemFull, type Lesson } from './lessonTree';

const RANK: Record<LmsAccessLevel, number> = { viewer: 1, commenter: 2, contributor: 3, admin: 4 };
const can = (a: LmsAccessLevel | undefined, min: LmsAccessLevel) => !!a && RANK[a] >= RANK[min];

// Reader for an open Resources item. This component owns what is open, the edit
// handover and the deep links; ResourcePage draws it on a wide screen, and the
// markup below draws it on a phone.

export default function LearningItemView({
  itemId,
  initialLessonId,
  initialSectionAnchor,
  editRequest,
  onBack,
}: {
  itemId: string;
  initialLessonId?: string | null;
  initialSectionAnchor?: string | null;
  editRequest?: number;
  onBack: () => void;
}) {
  const { data, isLoading, refetch } = useLmsItem(itemId);
  const start = useStartAssignment();
  const completeTask = useUpdateTask(null);
  const { data: openSopTasks } = useOpenSopTasks();
  const { data: openKnowledgeTasks } = useOpenKnowledgeTasks();
  const startEdit = useStartEditDraft();
  const isMobile = useIsMobile();
  const setStoreLesson = useLearningStore((s) => s.setActiveLesson);
  const setStoreEditing = useLearningStore((s) => s.setEditing);
  const [activeLessonId, setActiveLessonId] = useState<string | null>(initialLessonId ?? null);
  const [editing, setEditing] = useState<{ draftItemId: string; isClone: boolean; lessonId?: string | null } | null>(null);
  const [showComments, setShowComments] = useState(false);
  const [showEnforcement, setShowEnforcement] = useState(false);
  const [submittedNote, setSubmittedNote] = useState(false);
  const contentRef = useRef<HTMLElement>(null);
  const pendingSectionRef = useRef<string | null>(initialSectionAnchor ?? null);
  const handledEditRequest = useRef<number | undefined>(undefined);

  // Mark in_progress on first open (if still not_started)
  useEffect(() => {
    if (data?.assignment && data.assignment.status === 'not_started') {
      start.mutate(data.assignment.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.assignment?.id]);

  const item = data?.item as ItemFull | undefined;
  const assignment = (data?.assignment as AssignmentFull) ?? null;
  const isCourse = item?.kind === 'course';
  const isSop = item?.track === 'sop';
  const isKnowledge = item?.track === 'knowledge';
  const hasPageTree = isSop || isKnowledge;
  const lessons = useMemo(() => item?.lessons || [], [item]);
  const completedSet = useMemo(() => new Set(assignment?.completed_lesson_ids || []), [assignment]);
  const itemTasks = useMemo(
    () => ((isKnowledge ? openKnowledgeTasks : openSopTasks) || []).filter((task) => task.item_id === itemId),
    [isKnowledge, openKnowledgeTasks, openSopTasks, itemId],
  );
  const taskCountByLesson = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of itemTasks) {
      if (task.lesson_id) counts.set(task.lesson_id, (counts.get(task.lesson_id) || 0) + 1);
    }
    return counts;
  }, [itemTasks]);
  const activeTasks = useMemo(
    () => itemTasks.filter((task) => task.scope === 'item' || (!!activeLessonId && task.lesson_id === activeLessonId)),
    [itemTasks, activeLessonId],
  );

  // Deep-link target (from a search result) wins once, when it arrives.
  useEffect(() => {
    if (initialLessonId) setActiveLessonId(initialLessonId);
    if (initialSectionAnchor) pendingSectionRef.current = initialSectionAnchor;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLessonId, initialSectionAnchor]);

  // Default selection: course → first incomplete; SOP → first top-level page.
  useEffect(() => {
    if (lessons.some((lesson) => lesson.id === activeLessonId) || !lessons.length) return;
    const first = item && (isCourse || hasPageTree) ? firstLesson(item, completedSet) : undefined;
    if (first) setActiveLessonId(first.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCourse, hasPageTree, lessons, activeLessonId]);

  useEffect(() => {
    const root = contentRef.current;
    const anchor = pendingSectionRef.current;
    if (!root || !anchor) {
      if (root) root.scrollTo({ top: 0 });
      return;
    }
    pendingSectionRef.current = null;
    // The heading exists only after the active lesson's content renders.
    const tryJump = (attempt = 0) => {
      const el = document.getElementById(anchor);
      if (el) {
        const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 16;
        root.scrollTo({ top, behavior: 'smooth' });
        return;
      }
      if (attempt < 10) requestAnimationFrame(() => tryJump(attempt + 1));
    };
    tryJump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLessonId]);

  // The side list highlights the open page, and steps aside for the editor.
  useEffect(() => {
    if (activeLessonId) setStoreLesson(activeLessonId);
  }, [activeLessonId, setStoreLesson]);
  const isEditing = !!editing;
  useEffect(() => {
    setStoreEditing(isEditing);
    return () => setStoreEditing(false);
  }, [isEditing, setStoreEditing]);

  const access = item?.my_access;

  // A link may request editing, but the server's access result decides whether
  // it can open the live editor. Its endpoints enforce the same permission.
  useEffect(() => {
    if (!editRequest || handledEditRequest.current === editRequest || access !== 'admin' || !item) return;
    handledEditRequest.current = editRequest;
    setEditing({ draftItemId: item.id, isClone: false, lessonId: initialLessonId });
  }, [editRequest, access, item, initialLessonId]);

  async function onEdit() {
    if (!item) return;
    const res = await startEdit.mutateAsync(item.id);
    setEditing({ draftItemId: res.draft_item_id, isClone: res.is_clone, lessonId: res.is_clone ? null : activeLessonId });
  }

  if (isLoading || !item) {
    return <div className="flex h-full items-center justify-center text-sm text-[var(--sh-ink-3)]">Loading…</div>;
  }

  if (editing) {
    return (
      <LmsEditor
        key={`${editing.draftItemId}:${editRequest ?? 0}`}
        draftItemId={editing.draftItemId}
        initialLessonId={editing.lessonId}
        isClone={editing.isClone}
        onExit={() => { setEditing(null); refetch(); }}
        onSubmitted={() => { setEditing(null); setSubmittedNote(true); refetch(); }}
      />
    );
  }

  const activeLesson = lessons.find((l) => l.id === activeLessonId) || null;

  if (!isMobile) {
    return (
      <ResourcePage
        item={item}
        assignment={assignment}
        lesson={activeLesson}
        completed={completedSet}
        tasks={activeTasks}
        completing={completeTask.isPending}
        submitted={submittedNote}
        opening={startEdit.isPending}
        contentRef={contentRef}
        onPick={setActiveLessonId}
        onBack={onBack}
        onEdit={() => void onEdit()}
        onCompleteTask={(taskId) => completeTask.mutate({ id: taskId, status: 'done' })}
        onDismissSubmitted={() => setSubmittedNote(false)}
      />
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top bar */}
      <div className="flex min-h-[52px] items-center gap-2 border-b border-[var(--sh-hair)] bg-[var(--surface)] px-4 py-2.5 md:px-5">
        <button
          onClick={onBack}
          title="Back to Resources"
          aria-label="Back to Resources"
          className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[6px] text-[var(--sh-ink-3)] transition hover:bg-[var(--sh-hair-3)] hover:text-[var(--sh-ink)]"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </button>
        {item.icon && <span className="text-[15px] leading-none">{item.icon}</span>}
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-semibold text-[var(--sh-ink)]">{item.title}</span>
          <span className="hidden text-[10.5px] text-[var(--sh-ink-3)] sm:block">{isKnowledge ? 'Knowledge doc' : isSop ? 'Standard operating procedure' : isCourse ? 'Learning course' : 'Resource'}</span>
        </span>
        <span className="ml-auto flex items-center gap-2">
          {assignment && isCourse && (
            <>
              <span className="text-[11px] text-[var(--sh-ink-3)]">{assignment.progress_percent}%</span>
              <div className="h-1 w-24 overflow-hidden rounded-full bg-[var(--sh-hair)]">
                <div className={`h-full ${assignment.status === 'completed' ? 'bg-emerald-500' : 'bg-[var(--sh-ink)]'}`} style={{ width: `${assignment.progress_percent}%` }} />
              </div>
            </>
          )}
          {can(access, 'commenter') && (
            <button onClick={() => { setShowEnforcement(false); setShowComments(true); }} className="rounded-[6px] border border-[var(--sh-hair)] bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)]">
              Comments
            </button>
          )}
          {isSop && access === 'admin' && (
            <button onClick={() => { setShowComments(false); setShowEnforcement(true); }} className="rounded-[6px] border border-[var(--sh-hair)] bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)]">
              Enforcement
            </button>
          )}
          {can(access, 'contributor') && (
            <button onClick={onEdit} disabled={startEdit.isPending} className="rounded-[6px] bg-[var(--sh-ink)] px-3 py-1 text-[12px] font-semibold text-[var(--sidebar)] hover:opacity-90 disabled:opacity-60">
              {startEdit.isPending ? 'Opening…' : access === 'admin' ? 'Edit' : 'Suggest edit'}
            </button>
          )}
        </span>
      </div>

      {submittedNote && (
        <div className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-[12.5px] text-emerald-900">
          <span>✓ Submitted for review. An admin will approve it before it goes live.</span>
          <button onClick={() => setSubmittedNote(false)} className="ml-auto text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}

      {(isSop || isKnowledge) && activeTasks.length > 0 && (
        <SopTaskBar
          tasks={activeTasks}
          knowledge={isKnowledge}
          completing={completeTask.isPending}
          onComplete={(taskId) => completeTask.mutate({ id: taskId, status: 'done' })}
        />
      )}

      {hasPageTree && lessons.length > 0 && (
        <div className="flex items-center gap-2 border-b border-[var(--sh-hair)] bg-[var(--sidebar)] px-3 py-2 md:hidden">
          <label className="sr-only" htmlFor="mobile-sop-page">Page</label>
          <select
            id="mobile-sop-page"
            value={activeLessonId || ''}
            onChange={(e) => setActiveLessonId(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[var(--sh-hair)] bg-[var(--surface)] px-3 py-2 text-[13px] font-medium text-[var(--sh-ink)] outline-none focus:border-[var(--sh-ink-3)]"
          >
            {lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
          </select>
          {(taskCountByLesson.get(activeLessonId || '') || 0) > 0 && (
            <TaskCountBadge count={taskCountByLesson.get(activeLessonId || '') || 0} />
          )}
        </div>
      )}

      <main ref={contentRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[var(--surface)] scroll-smooth">
        {hasPageTree ? (
          <SopBody item={item} lessons={lessons} activeLesson={activeLesson} onPick={setActiveLessonId} />
        ) : isCourse ? (
          <CourseBody item={item} assignment={assignment} lessons={lessons} completedSet={completedSet} activeLessonId={activeLessonId} setActiveLessonId={setActiveLessonId} />
        ) : (
          <PostBody item={item} assignment={assignment} />
        )}
        {access === 'admin' && activeLesson && <div className="mx-auto max-w-4xl px-6 pb-10">
          <DocumentChanges key={item.id} itemId={item.id} lessonId={activeLesson.id} revision={item} />
        </div>}
      </main>

      {showComments && can(access, 'commenter') && (
        <div className="fixed inset-0 z-40 flex justify-end" onClick={() => setShowComments(false)}>
          <div className="absolute inset-0 bg-black/20" />
          <div className="relative z-10 h-full w-[340px] max-w-[85vw] border-l border-[var(--sh-hair)] bg-[var(--surface)] shadow-xl" onClick={(e) => e.stopPropagation()}>
            <LmsCommentsPanel itemId={item.id} access={access!} />
          </div>
        </div>
      )}

      {showEnforcement && isSop && access === 'admin' && (
        <div className="fixed inset-0 z-40 flex justify-end" onClick={() => setShowEnforcement(false)}>
          <div className="absolute inset-0 bg-black/20" />
          <div className="relative z-10 h-full w-[400px] max-w-[85vw] border-l border-[var(--sh-hair)] bg-[var(--surface)] shadow-xl" onClick={(e) => e.stopPropagation()}>
            <SopEnforcementEditor
              itemId={item.id}
              lessons={lessons}
              initialLessonId={activeLessonId}
              onClose={() => setShowEnforcement(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function SopTaskBar({ tasks, knowledge, completing, onComplete }: {
  tasks: OpenSopTask[];
  knowledge: boolean;
  completing: boolean;
  onComplete: (taskId: string) => void;
}) {
  const task = tasks[0];
  const due = task.due_date
    ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(task.due_date))
    : null;
  return (
    <div className="flex min-h-[48px] items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 md:px-5" role="status">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700">
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-semibold text-amber-950">{task.title}</span>
        <span className="block text-[10.5px] text-amber-800/75">
          Assigned task{due ? ` · Due ${due}` : ''}{tasks.length > 1 ? ` · ${tasks.length - 1} more open` : ''}
        </span>
      </span>
      <button
        type="button"
        disabled={completing}
        onClick={() => onComplete(task.task_id)}
        className="shrink-0 rounded-[7px] bg-amber-900 px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-amber-950 disabled:cursor-wait disabled:opacity-60"
      >
        {completing ? 'Completing…' : knowledge ? 'Mark reviewed' : 'Mark complete'}
      </button>
    </div>
  );
}

function TaskCountBadge({ count }: { count: number }) {
  return (
    <span className="grid h-[17px] min-w-[17px] shrink-0 place-items-center rounded-full bg-[var(--sh-badge-alert,#dc4c3e)] px-1 text-[9.5px] font-semibold leading-none text-white" aria-label={`${count} open ${count === 1 ? 'task' : 'tasks'}`}>
      {count}
    </span>
  );
}

/* SOP — page body (middle) */
function SopBody({ item, lessons, activeLesson, onPick }: {
  item: ItemFull; lessons: Lesson[]; activeLesson: Lesson | null; onPick: (id: string) => void;
}) {
  if (!activeLesson) {
    return <div className="flex h-full items-center justify-center text-sm text-[var(--sh-ink-3)]">This document has no published pages yet.</div>;
  }
  const crumbs = parentsOf(lessons, activeLesson.id);
  const children = childrenOf(lessons, activeLesson.id);

  return (
    <article className="mx-auto w-full max-w-[880px] px-5 py-8 sm:px-8 md:py-10 xl:px-10">
      {(crumbs.length > 0) && (
        <nav className="mb-3 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--sh-ink-3)]">
          {crumbs.map((c) => (
            <span key={c.id} className="flex items-center gap-1.5">
              <button onClick={() => onPick(c.id)} className="hover:text-[var(--sh-ink)]">{c.title}</button>
              <span>›</span>
            </span>
          ))}
          <span className="text-[var(--sh-ink-2)]">{activeLesson.title}</span>
        </nav>
      )}
      <header className="mb-8 border-b border-[var(--sh-hair)] pb-7">
        {activeLesson.icon && <div className="mb-3 text-[36px] leading-none" aria-hidden="true">{activeLesson.icon}</div>}
        <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--sh-ink-3)]">{item.track === 'knowledge' ? 'Knowledge page' : 'SOP page'}</p>
        <h1 className="serif text-[34px] font-bold leading-[1.15] text-[var(--sh-ink)] sm:text-[40px]" style={{ fontFamily: 'var(--font-serif, Plus Jakarta Sans, sans-serif)', letterSpacing: '-0.025em' }}>
          {activeLesson.title}
        </h1>
        {activeLesson.summary && <p className="mt-3 max-w-2xl text-[15px] leading-7 text-[var(--sh-ink-2)]">{activeLesson.summary}</p>}
      </header>

      <div className="space-y-6">
        {activeLesson.blocks?.map((block: any) => (
          <BlockRenderer key={block.id} block={block} assignmentId={null} />
        ))}
        {(!activeLesson.blocks || activeLesson.blocks.length === 0) && (
          <p className="text-[13px] text-[var(--sh-ink-3)]">This page has no content yet.</p>
        )}
      </div>

      {children.length > 0 && (
        <div className="mt-8 border-t border-[var(--sh-hair)] pt-5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--sh-ink-3)]">Sub-pages</p>
          <div className="space-y-1.5">
            {children.map((c) => {
              const grand = lessons.filter((l) => l.parent_lesson_id === c.id).length;
              return (
                <button key={c.id} onClick={() => onPick(c.id)} className="flex w-full items-center gap-2.5 rounded-[10px] border border-[var(--sh-hair)] bg-[var(--surface)] px-3 py-2.5 text-left hover:border-[var(--sh-ink-3)]">
                  <span className="text-[17px] leading-none">{c.icon || '📄'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium text-[var(--sh-ink)]">{c.title}</span>
                    <span className="block text-[11px] text-[var(--sh-ink-3)]">{grand ? `${grand} sub-page${grand > 1 ? 's' : ''}` : 'Page'}</span>
                  </span>
                  <span className="text-[var(--sh-ink-3)]">›</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </article>
  );
}

/* ================================================================== */
/* Course (one lesson at a time)                                       */
/* ================================================================== */

function CourseBody({
  item, assignment, lessons, completedSet, activeLessonId, setActiveLessonId,
}: {
  item: ItemFull; assignment: AssignmentFull; lessons: Lesson[]; completedSet: Set<string>;
  activeLessonId: string | null; setActiveLessonId: (id: string) => void;
}) {
  const complete = useCompleteLesson();
  const activeLesson = lessons.find((l) => l.id === activeLessonId) || lessons[0];
  const activeIndex = lessons.findIndex((l) => l.id === activeLesson?.id);
  const isActiveCompleted = activeLesson ? completedSet.has(activeLesson.id) : false;

  async function onMarkLessonComplete() {
    if (!assignment || !activeLesson || complete.isPending) return;
    await complete.mutateAsync({ assignmentId: assignment.id, lessonId: activeLesson.id });
    const next = lessons.find((l, i) => i > activeIndex && !completedSet.has(l.id));
    if (next) setActiveLessonId(next.id);
  }

  if (!activeLesson) {
    return <div className="flex h-full items-center justify-center text-sm text-[var(--sh-ink-3)]">No lessons in this course.</div>;
  }

  return (
    <article className="mx-auto w-full max-w-3xl px-6 py-8">
      <header className="mb-6">
        <p className="text-[12px] font-medium uppercase tracking-wider text-[var(--sh-ink-3)]">
          Lesson {activeIndex + 1} of {lessons.length}
        </p>
        <h1 className="mt-1 serif text-[32px] leading-tight text-[var(--sh-ink)]" style={{ fontFamily: 'var(--font-serif, Plus Jakarta Sans, sans-serif)', letterSpacing: '-0.01em' }}>
          {activeLesson.title}
        </h1>
        {activeLesson.summary && <p className="mt-2 text-[14px] text-[var(--sh-ink-2)]">{activeLesson.summary}</p>}
      </header>

      <div className="space-y-4">
        {activeLesson.blocks?.map((block: any) => (
          <BlockRenderer key={block.id} block={block} assignmentId={assignment?.id ?? null} />
        ))}
        {(!activeLesson.blocks || activeLesson.blocks.length === 0) && (
          <p className="text-center text-sm text-[var(--sh-ink-3)]">This lesson has no content yet.</p>
        )}
      </div>

      {assignment && (
        <div className="mt-10 flex items-center justify-between gap-3 border-t border-[var(--sh-hair)] pt-6">
          <button onClick={() => { const prev = lessons[activeIndex - 1]; if (prev) setActiveLessonId(prev.id); }} disabled={activeIndex === 0}
            className="rounded-md border border-[var(--sh-hair)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)] disabled:opacity-30">← Previous</button>
          {isActiveCompleted ? (
            <div className="flex items-center gap-2 text-sm text-emerald-700">
              <span className="grid h-5 w-5 place-items-center rounded-full bg-emerald-500 text-[10px] text-white">✓</span>
              Lesson completed
            </div>
          ) : (
            <button onClick={onMarkLessonComplete} disabled={complete.isPending}
              className="rounded-md bg-[var(--sh-ink)] px-5 py-2 text-sm font-semibold text-[var(--sidebar)] hover:opacity-90 disabled:opacity-60">
              {complete.isPending ? 'Saving…' : 'Mark lesson complete'}
            </button>
          )}
          <button onClick={() => { const next = lessons[activeIndex + 1]; if (next) setActiveLessonId(next.id); }} disabled={activeIndex >= lessons.length - 1}
            className="rounded-md border border-[var(--sh-hair)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)] disabled:opacity-30">Next →</button>
        </div>
      )}
    </article>
  );
}

/* ================================================================== */
/* Post / single-page                                                  */
/* ================================================================== */

function PostBody({ item, assignment }: { item: ItemFull; assignment: AssignmentFull }) {
  const lesson = item.lessons[0];
  const complete = useCompleteLesson();
  const isCompleted = assignment?.status === 'completed';

  async function onMarkComplete() {
    if (!assignment || !lesson || complete.isPending) return;
    await complete.mutateAsync({ assignmentId: assignment.id, lessonId: lesson.id });
  }

  return (
    <article className="mx-auto w-full max-w-3xl px-6 py-10">
      <header className="mb-8">
        {item.category && (
          <span className="mb-3 inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--sh-ink-3)]">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.category.color }} />
            {item.category.name}
          </span>
        )}
        <h1 className="serif text-[40px] leading-[1.1] text-[var(--sh-ink)]" style={{ fontFamily: 'var(--font-serif, Plus Jakarta Sans, sans-serif)', letterSpacing: '-0.02em' }}>
          {item.title}
        </h1>
        {item.summary && <p className="mt-3 text-[15px] leading-relaxed text-[var(--sh-ink-2)]">{item.summary}</p>}
        {item.published_at && (
          <p className="mt-3 text-[12px] text-[var(--sh-ink-3)]">
            Published {new Date(item.published_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}
          </p>
        )}
        {item.cover_image_url && (
          <div className="mt-6 overflow-hidden rounded-xl border border-[var(--sh-hair)]">
            <img src={item.cover_image_url} alt="" className="w-full" />
          </div>
        )}
      </header>

      <div className="space-y-4">
        {lesson?.blocks?.map((block: any) => (
          <BlockRenderer key={block.id} block={block} assignmentId={assignment?.id ?? null} />
        ))}
        {(!lesson || (lesson.blocks?.length ?? 0) === 0) && (
          <p className="text-center text-sm text-[var(--sh-ink-3)]">No content yet.</p>
        )}
      </div>

      {assignment && lesson && (
        <div className="mt-10 border-t border-[var(--sh-hair)] pt-6">
          {isCompleted ? (
            <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-500 text-white text-xs">✓</span>
              <span className="font-medium">Completed</span>
              {assignment.completed_at && <span className="text-[12px] text-emerald-600">on {new Date(assignment.completed_at).toLocaleDateString()}</span>}
            </div>
          ) : (
            <button onClick={onMarkComplete} disabled={complete.isPending}
              className="rounded-lg bg-[var(--sh-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--sidebar)] hover:opacity-90 disabled:opacity-60">
              {complete.isPending ? 'Saving…' : 'Mark as complete'}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
