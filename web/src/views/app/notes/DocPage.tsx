'use client';
import { useRef, useState } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useNoteShares } from '../../../hooks/useNotes';
import { flag, QAvatar, QIcon, QMenu, QMenuItem } from '../../../components/qx';
import type { Note, NotePatch, NoteTextSize, NoteTreeItem } from './types';
import NoteEditor from './NoteEditor';
import ShareModal from './ShareModal';

const SIZES: { value: NoteTextSize; label: string }[] = [
  { value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' },
];

/** One page in the Docs section on a computer. NotePage owns the data and saving. */
export default function DocPage({
  note, title, crumbs, editable, status, onOpen, onTitle, onIcon, onCopyLink, onSize, onFullWidth, onUploadCover, onRemoveCover, saveContent,
}: {
  note: Note;
  title: string;
  /** The pages this one sits inside, outermost first. */
  crumbs: NoteTreeItem[];
  editable: boolean;
  /** Short message shown at the bottom for a moment. */
  status: string;
  onOpen: (id: string) => void;
  onTitle: (title: string) => void;
  onIcon: () => void;
  onCopyLink: () => void;
  onSize: (size: NoteTextSize) => void;
  onFullWidth: (on: boolean) => void;
  onUploadCover: (file: File) => void;
  onRemoveCover: () => void;
  saveContent: (patch: NotePatch) => void;
}) {
  const userId = useAuthStore((s) => s.user?.id);
  const isOwner = note.owner_id === userId;
  // Only the owner may see who a page is shared with.
  const { data: sharing } = useNoteShares(isOwner && note.visibility === 'shared' ? note.id : null);
  const people = sharing?.shares ?? [];
  const [shareOpen, setShareOpen] = useState(false);
  const [outlineSlot, setOutlineSlot] = useState<HTMLElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pickCover = () => fileInput.current?.click();
  const wide = note.full_width;

  return (
    <>
      <header className="dt">
        <nav className="cr" aria-label="Where this page is">
          {crumbs.map((c) => [
            <button key={c.id} type="button" className="el" onClick={() => onOpen(c.id)}>{c.title || 'Untitled'}</button>,
            <span key={`${c.id}-sep`} aria-hidden="true">›</span>,
          ])}
          <span className="el">{title || 'Untitled'}</span>
        </nav>
        {!editable && <span className="ro">View only</span>}
        {isOwner && (
          <button type="button" className="pi" onClick={() => setShareOpen(true)}>
            {people.length > 0 && (
              <span className="avs">{people.slice(0, 3).map((p) => <QAvatar key={p.id} small name={p.label} seed={p.grantee_id} url={p.avatar_url} />)}</span>
            )}
            Share
          </button>
        )}
        <button type="button" className="ic" title="Copy link" aria-label="Copy link" onClick={onCopyLink}><QIcon n="link" s={17} /></button>
        <QMenu trigger={(props) => <button type="button" className="ic" title="Page menu" aria-label="Page menu" {...props}><QIcon n="dots" s={17} /></button>}>
          {(close) => (
            <>
              {editable && (
                <>
                  <div className="mt">Text size</div>
                  <div className="szz" role="group" aria-label="Text size">
                    {SIZES.map((s) => (
                      <button key={s.value} type="button" data-on={flag(note.text_size === s.value)} aria-pressed={note.text_size === s.value} onClick={() => onSize(s.value)}>{s.label}</button>
                    ))}
                  </div>
                  <QMenuItem selected={wide} onClick={() => onFullWidth(!wide)}>Full width</QMenuItem>
                  <QMenuItem onClick={() => { close(); if (note.cover_url) onRemoveCover(); else pickCover(); }}>{note.cover_url ? 'Remove cover' : 'Add cover'}</QMenuItem>
                  <hr />
                </>
              )}
              <a className="mi" href={`/squadnotes?note=${encodeURIComponent(note.id)}`} target="_blank" rel="noopener noreferrer" onClick={close}><span>Open SquadNotes</span><QIcon n="open" s={14} /></a>
              <a className="mi" href={`squadnotes://note/${encodeURIComponent(note.id)}`} onClick={close}><span>Open in Mac app</span><QIcon n="screen" s={15} /></a>
            </>
          )}
        </QMenu>
      </header>

      <div className="dw" data-f={flag(wide)}>
        <article className="ds sc">
          <div className="di">
            {note.cover_url && (
              <div className="cvr">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={note.cover_url} alt="" />
                {editable && (
                  <div>
                    <button type="button" className="pi" onClick={pickCover}>Change</button>
                    <button type="button" className="pi" onClick={onRemoveCover}>Remove</button>
                  </div>
                )}
              </div>
            )}
            <header className="dh">
              <button type="button" title={editable ? 'Change icon' : undefined} aria-label="Change icon" onClick={onIcon} disabled={!editable}>{note.icon || '📄'}</button>
              <h1><input aria-label="Page name" value={title} placeholder="Untitled" readOnly={!editable} onChange={(e) => onTitle(e.target.value)} /></h1>
            </header>
            <div className={`dx ts-${note.text_size}`}>
              <NoteEditor
                noteId={note.id} initialContent={note.content} editable={editable} workspaceId={note.workspace_id}
                save={saveContent} outlineSlot={wide ? undefined : outlineSlot}
              />
            </div>
          </div>
        </article>
        {!wide && (
          <aside className="ol sc">
            <div ref={setOutlineSlot} />
            {people.length > 0 && (
              <section>
                <h3>People</h3>
                {people.map((p) => <div key={p.id} className="pr"><QAvatar small name={p.label} seed={p.grantee_id} url={p.avatar_url} /><span className="el">{p.label}</span></div>)}
              </section>
            )}
          </aside>
        )}
      </div>

      {status && <div className="ts" role="status">{status}</div>}
      {shareOpen && <ShareModal noteId={note.id} noteTitle={title} workspaceId={note.workspace_id} onClose={() => setShareOpen(false)} />}
      <input
        ref={fileInput} type="file" accept="image/*" hidden
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onUploadCover(file); }}
      />
    </>
  );
}
