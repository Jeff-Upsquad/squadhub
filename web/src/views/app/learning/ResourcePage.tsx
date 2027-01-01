'use client';
import { useState, type RefObject } from 'react';
import type { LmsAccessLevel } from '@squadhub/shared';
import { useCompleteLesson, type OpenSopTask } from '../../../hooks/useLms';
import SopEnforcementEditor from '../../../components/sop/SopEnforcementEditor';
import { flag, QIcon, QMenu, QMenuItem } from '../../../components/qx';
import BlockRenderer from './blocks/BlockRenderer';
import DocumentChanges from './DocumentChanges';
import ResourceComments from './ResourceComments';
import { childrenOf, parentsOf, type AssignmentFull, type ItemFull, type Lesson } from './lessonTree';
import { usePageOutline } from './usePageOutline';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/resources.css';

interface Props {
  item: ItemFull;
  assignment: AssignmentFull;
  lesson: Lesson | null;
  completed: Set<string>;
  tasks: OpenSopTask[];
  completing: boolean;
  submitted: boolean;
  opening: boolean;
  contentRef: RefObject<HTMLElement | null>;
  onPick: (lessonId: string) => void;
  onBack: () => void;
  onEdit: () => void;
  onCompleteTask: (taskId: string) => void;
  onDismissSubmitted: () => void;
}

/**
 * An open resource on a wide screen: the page in the middle and its headings on
 * the right. The page tree or the lesson list sits in the side list
 * (LearningSidebar).
 */
export default function ResourcePage({
  item, assignment, lesson, completed, tasks, completing, submitted, opening, contentRef,
  onPick, onBack, onEdit, onCompleteTask, onDismissSubmitted,
}: Props) {
  const [side, setSide] = useState<'comments' | 'enforcement' | null>(null);
  const access = item.my_access as LmsAccessLevel | undefined;
  const isAdmin = access === 'admin';
  const isDocument = item.track === 'sop' || item.track === 'knowledge';
  const isCourse = !isDocument && item.kind === 'course';
  const isPost = !isDocument && !isCourse;
  const page = isPost ? item.lessons[0] ?? null : lesson;
  const index = item.lessons.findIndex((l) => l.id === page?.id);
  const inside = isDocument && page ? childrenOf(item.lessons, page.id) : [];
  const { headings, activeId, jumpTo } = usePageOutline(contentRef, page?.id || item.id);
  const task = tasks[0];

  return (
    <div className="qx qx-pane qx-rail qx-res">
      <div className="pn">
        <header className="rt">
          <nav aria-label="Where this page is">
            <button type="button" onClick={onBack}>Resources</button> ›{' '}
            {isDocument && page && parentsOf(item.lessons, page.id).map((p) => (
              <span key={p.id}><button type="button" onClick={() => onPick(p.id)}>{p.title}</button> › </span>
            ))}
            {isCourse ? `Lesson ${index + 1} of ${item.lessons.length}` : <b>{isPost ? item.title : page?.title ?? item.title}</b>}
          </nav>
          {access && access !== 'viewer' && <button type="button" className="pi" onClick={() => setSide(side === 'comments' ? null : 'comments')}>Comments</button>}
          {(isAdmin || access === 'contributor') && (
            <button type="button" className="pi k" disabled={opening} onClick={onEdit}>{opening ? 'Opening…' : isAdmin ? 'Edit' : 'Suggest edit'}</button>
          )}
          {isAdmin && item.track === 'sop' && (
            <QMenu trigger={(props) => <button type="button" className="ic" title="More" aria-label="More" {...props}><QIcon n="dots" s={17} /></button>}>
              {(close) => <QMenuItem onClick={() => { close(); setSide('enforcement'); }}>Enforcement</QMenuItem>}
            </QMenu>
          )}
        </header>

        {submitted && (
          <section className="tkb plain" role="status">
            <div><b>Submitted for review</b><small>An admin approves it before it goes live</small></div>
            <button type="button" className="pi" onClick={onDismissSubmitted}>Dismiss</button>
          </section>
        )}
        {isDocument && task && (
          <section className="zw tkb" role="status">
            <div>
              <b>{task.title}</b>
              <small>
                Your task{task.due_date && `, due ${new Date(task.due_date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                {tasks.length > 1 && `, and ${tasks.length - 1} more open`}
              </small>
            </div>
            <button type="button" className="pi k" disabled={completing} onClick={() => onCompleteTask(task.task_id)}>
              {completing ? 'Saving…' : item.track === 'knowledge' ? 'Mark reviewed' : 'Mark complete'}
            </button>
          </section>
        )}

        <div className="rw">
          <main ref={contentRef} className="rm sc">
            <div className="ri">
              {!page && !isPost ? (
                <div className="zn"><b>Nothing here yet</b>{isCourse ? 'This course has no lessons.' : 'This document has no published pages.'}</div>
              ) : (
                <>
                  {page?.icon && isDocument && <div className="rico" aria-hidden="true">{page.icon}</div>}
                  {isPost && item.category && <p className="rcat"><span className="dot" style={{ background: item.category.color }} />{item.category.name}</p>}
                  <h1 data-no-outline>{isPost ? item.title : page!.title}</h1>
                  {(isPost ? item.summary : page!.summary) && <p className="ld">{isPost ? item.summary : page!.summary}</p>}
                  {isPost && item.published_at && (
                    <p className="rcat">Published {new Date(item.published_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
                  )}
                  {isPost && item.cover_image_url && <img className="rcv" src={item.cover_image_url} alt="" />}
                  <div className="rbl">
                    {page?.blocks?.map((block) => <BlockRenderer key={block.id} block={block} assignmentId={isDocument ? null : assignment?.id ?? null} />)}
                    {!page?.blocks?.length && inside.length === 0 && <p className="ld">This page has no content yet.</p>}
                  </div>
                  {inside.length > 0 && (
                    <>
                      <h2 data-no-outline>Pages inside</h2>
                      {inside.map((p) => (
                        <button key={p.id} type="button" className="pg2" onClick={() => onPick(p.id)}>
                          <span>{p.icon && `${p.icon} `}{p.title}</span><QIcon n="right" s={16} w={2} />
                        </button>
                      ))}
                    </>
                  )}
                </>
              )}
              {isAdmin && page && <DocumentChanges key={item.id} itemId={item.id} lessonId={page.id} revision={item} />}
            </div>
          </main>
          <aside className="ol">
            {headings.length > 0 && (
              <section>
                <h3>On this page</h3>
                {headings.map((h) => (
                  <button key={h.id} type="button" data-on={flag(h.id === activeId)} style={h.level > 2 ? { paddingLeft: 22 } : undefined} onClick={() => jumpTo(h.id)}>{h.text}</button>
                ))}
              </section>
            )}
          </aside>
        </div>

        {assignment && page && !isDocument && (
          <LessonFooter assignment={assignment} lessons={item.lessons} index={index} completed={completed} steps={isCourse} onPick={onPick} />
        )}

        {side === 'comments' && <ResourceComments itemId={item.id} access={access!} onClose={() => setSide(null)} />}
        {side === 'enforcement' && (
          <aside className="cp enf" aria-label="Enforcement">
            <SopEnforcementEditor itemId={item.id} lessons={item.lessons} initialLessonId={page?.id ?? null} onClose={() => setSide(null)} />
          </aside>
        )}
      </div>
    </div>
  );
}

function LessonFooter({ assignment, lessons, index, completed, steps, onPick }: {
  assignment: NonNullable<AssignmentFull>;
  lessons: Lesson[];
  index: number;
  completed: Set<string>;
  /** A course moves between lessons; a post is a single page. */
  steps: boolean;
  onPick: (lessonId: string) => void;
}) {
  const complete = useCompleteLesson();
  const lesson = lessons[index];
  const done = steps ? completed.has(lesson.id) : assignment.status === 'completed';

  const markComplete = async () => {
    await complete.mutateAsync({ assignmentId: assignment.id, lessonId: lesson.id });
    const next = lessons.find((l, i) => i > index && !completed.has(l.id));
    if (steps && next) onPick(next.id);
  };

  return (
    <footer className="nx">
      {steps ? <button type="button" className="pi" disabled={index === 0} onClick={() => onPick(lessons[index - 1].id)}>Previous</button> : <span />}
      {done
        ? <p><QIcon n="check" s={16} w={2.6} />{steps ? 'Lesson completed' : 'Completed'}</p>
        : <button type="button" className="pi k" disabled={complete.isPending} onClick={() => void markComplete()}>{complete.isPending ? 'Saving…' : steps ? 'Mark lesson complete' : 'Mark as complete'}</button>}
      {steps ? <button type="button" className="pi" disabled={index >= lessons.length - 1} onClick={() => onPick(lessons[index + 1].id)}>Next</button> : <span />}
    </footer>
  );
}
