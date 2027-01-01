'use client';
import { useMemo, type ReactNode } from 'react';
import { useLmsItem, useLmsSearch, useMyLearning, useOpenSopTasks, type LmsSearchHit, type MyLearningEntry } from '../../../hooks/useLms';
import { flag, QIcon } from '../../../components/qx';
import { countTasksBy, groupByCategory, openTasksLabel, Ring } from './resourceKit';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/resources.css';

interface Props {
  query: string;
  setQuery: (q: string) => void;
  onSelectItem: (itemId: string, lessonId?: string | null) => void;
}

/** The Resources page: search, the course to carry on with, then everything else. */
export default function ResourcesHome({ query, setQuery, onSelectItem }: Props) {
  const { data, isLoading } = useMyLearning();
  const { data: openSopTasks } = useOpenSopTasks();
  const search = useLmsSearch(query);
  const taskCount = useMemo(() => countTasksBy(openSopTasks, 'item_id'), [openSopTasks]);
  const q = query.trim();

  const all = data || [];
  const learning = all.filter((a) => a.item.track !== 'sop');
  const current = learning.find((a) => a.status === 'in_progress');
  const courses = learning.filter((a) => a.status !== 'completed' && a !== current);
  const documents = groupByCategory(all.filter((a) => a.item.track === 'sop'));
  const count = (status: string) => learning.filter((a) => a.status === status).length;
  const hits = search.data || [];

  return (
    <div className="qx qx-pane qx-rail qx-res">
      <div className="pn">
        <header className="rh">
          <h1 className="qh">Resources</h1>
          {learning.length > 0 && (
            <div className="stt">
              <div><b>{count('in_progress')}</b><small>In progress</small></div>
              <div><b>{count('not_started')}</b><small>Assigned</small></div>
              <div><b>{count('completed')}</b><small>Completed</small></div>
            </div>
          )}
        </header>
        <div className="rb sc">
          <label className="bs1">
            <QIcon n="search" s={19} w={1.9} />
            <input
              type="text" placeholder="Search courses, systems and procedures" aria-label="Search courses, systems and procedures"
              value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
            />
          </label>
          {q ? (
            <>
              <div className="rc" role="status">{search.isFetching ? 'Searching…' : hits.length > 0 && `${hits.length} ${hits.length === 1 ? 'result' : 'results'} for “${q}”`}</div>
              {hits.map((hit, i) => <SearchRow key={`${hit.item_id}-${hit.lesson_id}-${i}`} hit={hit} q={q} onOpen={() => onSelectItem(hit.item_id, hit.lesson_id)} />)}
              {!search.isFetching && hits.length === 0 && <div className="zn"><b>No matches</b>Try another word.</div>}
            </>
          ) : (
            <>
              {current && <ContinueCard entry={current} onOpen={() => onSelectItem(current.item.id)} />}
              {courses.length > 0 && (
                <section className="rs1">
                  <h2>Courses<i>{courses.length}</i></h2>
                  <div className="rg">
                    {courses.map((c) => (
                      <button key={c.id} type="button" className="gd1" onClick={() => onSelectItem(c.item.id)}>
                        <Ring percent={c.progress_percent} />
                        <div><b className="el">{c.item.title}</b>{c.item.summary && <small className="el">{c.item.summary}</small>}</div>
                        <strong>{c.progress_percent}%</strong>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {documents.map((g) => (
                <section key={g.key} className="rs1">
                  <h2>{g.key === '__none__' && documents.length === 1 ? 'Systems and procedures' : g.name}<i>{g.items.length}</i></h2>
                  <div className="rg">
                    {g.items.map(({ id, item }) => {
                      const tasks = taskCount.get(item.id) || 0;
                      return (
                        <button key={id} type="button" className="gd1" onClick={() => onSelectItem(item.id)}>
                          <div><b className="el">{item.title}</b>{item.summary && <small className="el">{item.summary}</small>}</div>
                          {tasks > 0 && <em>{openTasksLabel(tasks)}</em>}
                          <QIcon n="right" s={16} w={2} />
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
              {isLoading && <div className="zn">Loading…</div>}
              {!isLoading && all.length === 0 && <div className="zn"><b>Nothing here yet</b>Courses, systems and procedures shared with you show up here.</div>}
              {all.length > 0 && !current && courses.length === 0 && documents.length === 0 && (
                <div className="zn"><b>You are all caught up</b>Search above to go back to anything shared with you.</div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ContinueCard({ entry, onOpen }: { entry: MyLearningEntry; onOpen: () => void }) {
  // Only the item itself knows how many lessons there are.
  const { data } = useLmsItem(entry.item.id);
  const lessons = data?.item.lessons || [];
  const done = data?.assignment?.completed_lesson_ids.length ?? 0;
  return (
    <article className="zw ctn">
      <div>
        <p>Carry on where you stopped</p>
        <h2>{entry.item.title}</h2>
        <div className="pgb">{lessons.map((l, i) => <i key={l.id} data-d={flag(i < done)} />)}</div>
      </div>
      <strong>{entry.progress_percent}<small>%</small></strong>
      <button type="button" className="pi k" onClick={onOpen}>Continue</button>
    </article>
  );
}

function highlight(text: string, q: string): ReactNode {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

function SearchRow({ hit, q, onOpen }: { hit: LmsSearchHit; q: string; onOpen: () => void }) {
  const kind = hit.match_kind === 'page' ? 'Page' : hit.match_kind === 'text' ? 'In page' : hit.item_track === 'sop' ? 'Document' : 'Course';
  return (
    <button type="button" className="sr1" onClick={onOpen}>
      <div>
        <p>{highlight(hit.title, q)}</p>
        {hit.path.length > 0 && <small>{hit.path.join(' › ')}</small>}
        {hit.snippet && <small>{highlight(hit.snippet, q)}</small>}
      </div>
      <em>{kind}</em>
      <QIcon n="right" s={16} w={2} />
    </button>
  );
}
