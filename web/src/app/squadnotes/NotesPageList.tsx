'use client';

import type { ReactNode, RefObject } from 'react';
import type { NoteTreeItem } from '@/views/app/notes/types';
import NotesIcon from './NotesIcon';
import { NotesPopover } from './NotesLayers';
import NotesTrash from './NotesTrash';
import { SORT_LABEL, shortTime, titleOf, type NoteGroup, type NoteRow, type NotesMode, type NotesSort } from './notesList';
import type { NoteActions } from './useNoteActions';

function PageRow({ row: { note, depth }, active, canMove, actions }: { row: NoteRow; active: boolean; canMove: boolean; actions: NoteActions }) {
  const name = titleOf(note);
  const top = depth === 0;
  return (
    <div className="sn-row" data-active={active || undefined}>
      <button
        type="button" className="sn-row__open" aria-current={active || undefined}
        style={top ? undefined : { padding: `6px 10px 6px ${10 + Math.min(depth, 6) * 16}px` }} onClick={() => actions.open(note.id)}
      >
        <span className="sn-row__line">
          <span className="sn-row__title" data-inside={!top || undefined}>{name}</span>
          {top && note.visibility === 'shared' && <NotesIcon n="shared" s={14} label="Shared" />}
        </span>
        {top && <span className="sn-row__meta"><span>{shortTime(note.updated_at)}</span>&nbsp; {note.snippet?.trim() || 'Empty note'}</span>}
      </button>
      <div className="sn-row__acts">
        <button type="button" className="sn-ib" title="Add a page inside" aria-label={`Add a page inside ${name}`} onClick={() => actions.addInside(note.id)}><NotesIcon n="plus" s={14} /></button>
        <NotesPopover
          label={name} width={200} align="right"
          trigger={(props) => <button type="button" className="sn-ib" title="More" aria-label={`Options for ${name}`} {...props}><NotesIcon n="more" s={14} /></button>}
        >
          {(close) => {
            const item = (label: string, run: (note: NoteTreeItem) => void, red = false) => (
              <button type="button" className={red ? 'sn-mi sn-red' : 'sn-mi'} onClick={() => { close(); run(note); }}>{label}</button>
            );
            return (
              <>
                {actions.isMine(note) && item('Share', actions.share)}
                {item('Rename', actions.rename)}
                {canMove && item('Move to a collection', actions.move)}
                {item('Move to Trash', actions.trash, true)}
              </>
            );
          }}
        </NotesPopover>
      </div>
    </div>
  );
}

export default function NotesPageList({
  workspaceId, title, mode, groups, loading, failed, query, onQuery, sort, onSort, activeId, canMove, actions, onNewNote, onRetry, onHide, searchRef, lead,
}: {
  workspaceId: string;
  title: string;
  mode: NotesMode;
  groups: NoteGroup[];
  loading: boolean;
  failed: boolean;
  query: string;
  onQuery: (value: string) => void;
  sort: NotesSort;
  onSort: (value: NotesSort) => void;
  activeId: string | null;
  canMove: (note: NoteTreeItem) => boolean;
  actions: NoteActions;
  onNewNote: () => void;
  onRetry: () => void;
  onHide: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
  /** Controls before the title, used while the sidebar is hidden. */
  lead?: ReactNode;
}) {
  return (
    <section className="sn-list" aria-label="Notes list">
      <div className="sn-list__head">
        <div className="sn-list__title">
          {lead}
          <h2 title={title}>{title}</h2>
          {mode !== 'trash' && (
            <button type="button" className="sn-sort" aria-label={`Sorted by ${SORT_LABEL[sort]}. Change sort`} onClick={() => onSort(sort === 'updated' ? 'title' : 'updated')}>
              {SORT_LABEL[sort]}<NotesIcon n="sort" s={13} />
            </button>
          )}
          <button type="button" className="sn-ib" title="Hide notes list" aria-label="Hide notes list" onClick={onHide}><NotesIcon n="hideList" s={16} /></button>
        </div>
        <label className="sn-find">
          <NotesIcon n="search" s={16} />
          <input
            ref={searchRef} type="text" value={query} aria-label="Search notes" placeholder={mode === 'trash' ? 'Search Trash' : 'Search notes'}
            onChange={(event) => onQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') onQuery(''); }}
          />
          <kbd>⌘K</kbd>
        </label>
      </div>
      <div className="sn-list__rows sn-scroll">
        {mode === 'trash' ? <NotesTrash workspaceId={workspaceId} query={query} />
          : loading ? <p className="sn-none" role="status">Loading notes</p>
          : failed ? <p className="sn-none" role="alert">Couldn’t load your notes. <button type="button" onClick={onRetry}>Try again</button></p>
          : !groups.length && (
            <p className="sn-none">
              {query.trim() ? 'No notes match your search.' : <>No notes here yet. <button type="button" onClick={onNewNote}>Create a note</button></>}
            </p>
          )}
        {groups.map((group) => (
          <div key={group.label}>
            <h3>{group.label}</h3>
            {group.rows.map((row) => <PageRow key={row.note.id} row={row} active={activeId === row.note.id} canMove={canMove(row.note)} actions={actions} />)}
          </div>
        ))}
      </div>
    </section>
  );
}
