'use client';
import { useEffect, useMemo, useState } from 'react';
import { useLmsItem, useMyLearning, useOpenKnowledgeTasks, useOpenSopTasks, type MyLearningEntry } from '../../../hooks/useLms';
import { useSharedWithMe } from '../../../hooks/useLmsCollab';
import { useLearningStore } from '../../../stores/learningStore';
import { flag, QIcon } from '../../../components/qx';
import { buildTree, parentsOf, searchLessons, type AssignmentFull, type ItemFull, type TreeNode } from './lessonTree';
import { countTasksBy, groupByCategory, Ring, TaskCount } from './resourceKit';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/resources.css';

// The list beside Resources. With nothing open it is the catalogue:
//  - Courses: track 'learning' items still being worked through. A completed
//    course drops out.
//  - Systems and procedures: track 'sop' reference docs, no progress.
//  - Shared with me: items shared directly or via a role, without assignment.
// With an item open it becomes that item's own menu: a document's page tree
// (with a search inside it) or a course's lessons.

const Caret = () => <svg aria-hidden="true" width="11" height="11" viewBox="0 0 18 18" fill="currentColor"><path d="M5 7h8L9 11z" /></svg>;

function SearchField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="rsf">
      <QIcon n="search" s={15} w={2} />
      <input
        type="text" placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); } }}
      />
      {value && <button type="button" className="ic xs" title="Clear search" aria-label="Clear search" onClick={() => onChange('')}><QIcon n="close" s={12} w={2.2} /></button>}
    </label>
  );
}

export default function LearningSidebar() {
  const itemId = useLearningStore((s) => s.activeItemId);
  const { data } = useLmsItem(itemId);
  const item = data?.item as ItemFull | undefined;
  const hasPages = item?.track === 'sop' || item?.track === 'knowledge';
  return (
    <div className="qx qx-rail qx-res side-list">
      <nav className="zs" aria-label="Resources">
        {itemId && item && hasPages ? <DocumentMenu key={itemId} item={item} />
          : itemId && item?.kind === 'course' ? <CourseMenu item={item} assignment={(data?.assignment as AssignmentFull) ?? null} />
            : <Catalogue activeItemId={itemId} />}
      </nav>
    </div>
  );
}

function Catalogue({ activeItemId }: { activeItemId: string | null }) {
  const setActiveItem = useLearningStore((s) => s.setActiveItem);
  const { data: assignments, isLoading } = useMyLearning();
  const { data: openSopTasks } = useOpenSopTasks();
  const { data: shared } = useSharedWithMe();
  const [query, setQuery] = useState('');
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const q = query.trim().toLowerCase();

  const sections = useMemo(() => {
    const all = assignments || [];
    // A shared item that is also assigned shows once, as the assignment: that
    // one carries the progress.
    const assigned = new Set(all.map((a) => a.item.id));
    const sharedOnly = (shared || []).filter((s) => !assigned.has(s.item.id)).map((s) => ({
      id: `shared-${s.item.id}`, item: s.item, status: 'not_started', progress_percent: 0,
    }) as MyLearningEntry);
    const matches = (a: MyLearningEntry) => !q || `${a.item.title} ${a.item.summary || ''}`.toLowerCase().includes(q);
    return [
      { title: 'Courses', entries: all.filter((a) => a.item.track !== 'sop' && a.status !== 'completed') },
      { title: 'Systems and procedures', entries: all.filter((a) => a.item.track === 'sop') },
      { title: 'Shared with me', entries: sharedOnly },
    ].map((s) => ({ title: s.title, groups: groupByCategory(s.entries.filter(matches)) })).filter((s) => s.groups.length > 0);
  }, [assignments, shared, q]);
  const taskCount = useMemo(() => countTasksBy(openSopTasks, 'item_id'), [openSopTasks]);

  return (
    <>
      <div className="zsh"><h2>Resources</h2></div>
      <SearchField value={query} onChange={setQuery} label="Search resources" />
      <div className="zsb">
        {sections.length === 0 && (
          <div className="zn">
            {isLoading ? 'Loading…' : q ? <><b>No matches</b>Try another word.</> : <><b>Nothing here yet</b>Courses and documents shared with you show up here.</>}
          </div>
        )}
        {sections.map(({ title, groups }) => (
          <div key={title}>
            <div className="big">{title}</div>
            {groups.map((g) => {
              const key = `${title}:${g.key}`;
              return (
                <div key={g.key}>
                  {groups.length > 1 && (
                    <button type="button" className="zg" aria-expanded={!shut[key]} onClick={() => setShut((s) => ({ ...s, [key]: !s[key] }))}>
                      <Caret />{g.color && <span className="dot" style={{ background: g.color }} />}{g.name}
                    </button>
                  )}
                  {!shut[key] && g.items.map((entry) => {
                    const { item } = entry;
                    const course = title === 'Courses';
                    return (
                      <button key={entry.id} type="button" className="it" data-on={flag(item.id === activeItemId)} onClick={() => setActiveItem(item.id)}>
                        {course && <Ring percent={entry.progress_percent} />}
                        <div>
                          <b className="el">{item.title}</b>
                          {!course && item.summary && <small className="el">{item.summary}</small>}
                        </div>
                        {course && <strong>{entry.progress_percent}%</strong>}
                        {item.track === 'sop' && <TaskCount n={taskCount.get(item.id) || 0} />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}

function MenuHead({ title }: { title: string }) {
  const setActiveItem = useLearningStore((s) => s.setActiveItem);
  return (
    <div className="zsh bk">
      <button type="button" className="ic sm" title="Back to Resources" aria-label="Back to Resources" onClick={() => setActiveItem(null)}><QIcon n="left" s={16} w={2} /></button>
      <h2 className="el" title={title}>{title}</h2>
    </div>
  );
}

function DocumentMenu({ item }: { item: ItemFull }) {
  const lessonId = useLearningStore((s) => s.activeLessonId);
  const setActiveLesson = useLearningStore((s) => s.setActiveLesson);
  const { data: sopTasks } = useOpenSopTasks();
  const { data: knowledgeTasks } = useOpenKnowledgeTasks();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const { lessons } = item;
  const tree = useMemo(() => buildTree(lessons), [lessons]);
  const tasks = item.track === 'knowledge' ? knowledgeTasks : sopTasks;
  const taskCount = useMemo(() => countTasksBy(tasks?.filter((t) => t.item_id === item.id), 'lesson_id'), [tasks, item.id]);

  // The way to the open page, and the page itself, stay unfolded.
  useEffect(() => {
    if (lessonId) setOpen((prev) => new Set([...prev, lessonId, ...parentsOf(lessons, lessonId).map((p) => p.id)]));
  }, [lessons, lessonId]);

  const q = query.trim().toLowerCase();
  const hits = useMemo(() => (q ? searchLessons(lessons, q) : null), [lessons, q]);

  const rows = (nodes: TreeNode[], depth: number): React.ReactNode => nodes.map(({ lesson, children }) => (
    <div key={lesson.id}>
      <div className="tr1" data-on={flag(lesson.id === lessonId)} style={{ paddingLeft: depth * 15 }}>
        <button
          type="button" className="cv" data-h={flag(children.length === 0)} aria-label={`Pages in ${lesson.title}`} aria-expanded={open.has(lesson.id)}
          onClick={() => setOpen((prev) => { const next = new Set(prev); if (!next.delete(lesson.id)) next.add(lesson.id); return next; })}
        >
          <Caret />
        </button>
        <button type="button" onClick={() => setActiveLesson(lesson.id)}>
          <span className="el">{lesson.icon && `${lesson.icon} `}{lesson.title}</span>
          <TaskCount n={taskCount.get(lesson.id) || 0} />
        </button>
      </div>
      {open.has(lesson.id) && rows(children, depth + 1)}
    </div>
  ));

  return (
    <>
      <MenuHead title={item.title} />
      <SearchField value={query} onChange={setQuery} label="Search in this document" />
      <div className="zsb">
        {!hits && rows(tree, 0)}
        {hits?.length === 0 && <div className="zn"><b>No matches</b>Try another word.</div>}
        {hits?.map(({ lesson, path, snippet }) => (
          <button key={lesson.id} type="button" className="it" onClick={() => { setActiveLesson(lesson.id); setQuery(''); }}>
            <div>
              <b className="el">{lesson.title}</b>
              {path && <small className="el">{path}</small>}
              {snippet && <small>{snippet}</small>}
            </div>
            <TaskCount n={taskCount.get(lesson.id) || 0} />
          </button>
        ))}
      </div>
    </>
  );
}

function CourseMenu({ item, assignment }: { item: ItemFull; assignment: AssignmentFull }) {
  const lessonId = useLearningStore((s) => s.activeLessonId);
  const setActiveLesson = useLearningStore((s) => s.setActiveLesson);
  const done = new Set(assignment?.completed_lesson_ids || []);
  const total = item.lessons.length;
  const count = item.lessons.filter((l) => done.has(l.id)).length;
  return (
    <>
      <MenuHead title={item.title} />
      <div className="cpr">
        <p><span>{count} of {total} {total === 1 ? 'lesson' : 'lessons'}</span><span>{total ? Math.round((count / total) * 100) : 0}%</span></p>
        <div className="pgb">{item.lessons.map((l, i) => <i key={l.id} data-d={flag(i < count)} />)}</div>
      </div>
      <div className="zsb">
        {item.lessons.map((lesson, i) => (
          <button key={lesson.id} type="button" className="ch1" data-on={flag(lesson.id === lessonId)} data-d={flag(done.has(lesson.id))} onClick={() => setActiveLesson(lesson.id)}>
            <span>{done.has(lesson.id) ? <QIcon n="check" s={13} w={3} /> : i + 1}</span>
            <span>{lesson.title}</span>
          </button>
        ))}
      </div>
    </>
  );
}
