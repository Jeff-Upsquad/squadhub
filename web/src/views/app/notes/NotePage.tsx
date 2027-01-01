'use client';
import { useRef, useState } from 'react';
import { useNotesStore } from '../../../stores/notesStore';
import { useNote } from '../../../hooks/useNotes';
import type { Note, NoteTextSize } from './types';
import NoteEditor from './NoteEditor';
import ShareModal from './ShareModal';
import { noteColor } from './noteColor';
import { useIsMobile } from '../../../hooks/useIsMobile';
import DocPage from './DocPage';
import { useNotePage } from './useNotePage';

// Compact text-size menu for the in-hub notes module on phones.
function StyleMenu({
  size,
  fullWidth,
  onSize,
  onFullWidth,
  onClose,
}: {
  size: NoteTextSize;
  fullWidth: boolean;
  onSize: (s: NoteTextSize) => void;
  onFullWidth: (v: boolean) => void;
  onClose: () => void;
}) {
  return (
    <>
      <div className="fixed inset-0 z-[59]" onClick={onClose} />
      <div className="sh-float absolute right-0 top-9 z-[60] w-52 rounded-lg border border-[var(--sh-hair)] bg-[var(--surface)] p-2 shadow-lg">
        <div className="px-1.5 pb-1 text-[10.5px] font-medium uppercase tracking-wider text-[var(--sh-ink-4)]">Text size</div>
        <div className="mb-2 flex gap-1">
          {(['small', 'normal', 'large'] as NoteTextSize[]).map((s) => (
            <button
              key={s}
              onClick={() => onSize(s)}
              className={`flex-1 rounded-md border px-2 py-1 text-[12px] capitalize transition ${
                size === s
                  ? 'border-[var(--sh-ink-4)] bg-[var(--sh-hair-3)] text-[var(--sh-ink)]'
                  : 'border-[var(--sh-hair)] text-[var(--sh-ink-3)] hover:bg-[var(--sh-hair-3)]'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <button
          onClick={() => onFullWidth(!fullWidth)}
          className="flex w-full items-center justify-between rounded-md px-1.5 py-1.5 text-[12.5px] text-[var(--sh-ink-2)] hover:bg-[var(--sh-hair-3)]"
        >
          <span>Full width</span>
          <span className={`relative h-4 w-7 rounded-full transition ${fullWidth ? 'bg-[var(--sh-ink)]' : 'bg-[var(--sh-hair)]'}`}>
            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${fullWidth ? 'left-3.5' : 'left-0.5'}`} />
          </span>
        </button>
      </div>
    </>
  );
}

function PageInner({ note }: { note: Note }) {
  const setActiveNote = useNotesStore((s) => s.setActiveNote);
  const isMobile = useIsMobile();
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const { title, onTitle, onIcon, editable, isOwner, crumbs, apply, saveContent, uploadCover, copyLink, linkStatus } = useNotePage(note);

  const size = note.text_size;
  const fullWidth = note.full_width;
  const color = noteColor(note.id);

  if (!isMobile) {
    return (
      <DocPage
        note={note} title={title} crumbs={crumbs.slice(0, -1)} editable={editable} status={linkStatus}
        onOpen={setActiveNote} onTitle={onTitle} onIcon={onIcon} onCopyLink={copyLink}
        onSize={(next) => apply({ text_size: next })}
        onFullWidth={(next) => apply({ full_width: next })}
        onUploadCover={uploadCover}
        onRemoveCover={() => apply({ cover_url: null })}
        saveContent={saveContent}
      />
    );
  }

  return (
    <div className={`sh-notes-page ts-${size} ${fullWidth ? 'pw-full' : 'pw-default'}`}>
      {note.cover_url && (
        <div className="sh-notes-cover group">
          <img src={note.cover_url} alt="" />
          {editable && (
            <div className="sh-notes-cover__actions">
              <button onClick={() => coverInputRef.current?.click()}>Change</button>
              <button onClick={() => apply({ cover_url: null })}>Remove</button>
            </div>
          )}
        </div>
      )}

      <div className="sh-notes-page__inner">
        {/* breadcrumbs + page menu */}
        <div className="sh-notes-topbar">
          <div className="sh-notes-crumbs">
            <svg className="sh-notes-topbar__folder" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-10Z" />
            </svg>
            {crumbs.map((c, i) => (
              <span key={c.id} className="sh-notes-crumb">
                {i > 0 && <span className="sh-notes-crumb__sep">/</span>}
                <button onClick={() => setActiveNote(c.id)} className={c.id === note.id ? 'is-current' : ''}>
                  <span>{c.icon || '📄'}</span>
                  <span className="truncate">{c.title || 'Untitled'}</span>
                </button>
              </span>
            ))}
          </div>
          <div className="sh-note-page-actions">
            <button type="button" title="Copy link to this page" onClick={copyLink}>Copy link</button>
            {isOwner && (
              <button type="button" onClick={() => setShareOpen(true)}>Share</button>
            )}
            <div className="relative">
              {editable && <button className="sh-notes-aa" title="Page style" onClick={() => setMenuOpen((v) => !v)}>Aa</button>}
              {editable && menuOpen && (
                <StyleMenu
                  size={size}
                  fullWidth={fullWidth}
                  onSize={(s) => apply({ text_size: s })}
                  onFullWidth={(v) => apply({ full_width: v })}
                  onClose={() => setMenuOpen(false)}
                />
              )}
            </div>
          </div>
        </div>
        <span className="sh-note-link-status" role="status">{linkStatus}</span>

        {/* icon + add-cover affordances */}
        <div className="sh-notes-head-tools">
          <button className="sh-notes-bigicon" onClick={onIcon} disabled={!editable}>{note.icon || '📄'}</button>
          {editable && !note.cover_url && (
            <button className="sh-notes-addcover" onClick={() => coverInputRef.current?.click()}>＋ Add cover</button>
          )}
        </div>

        {/* title */}
        <div className="sh-notes-title-row">
          <span className="sh-notes-title-dot" style={{ background: color }} aria-hidden="true" />
          <input
            className="sh-notes-title"
            aria-label="Page title"
            value={title}
            placeholder="Untitled"
            readOnly={!editable}
            onChange={(e) => onTitle(e.target.value)}
          />
        </div>

        {!editable && <div className="sh-notes-readonly">Read-only · shared with you</div>}

        {/* editor */}
        <NoteEditor
          noteId={note.id}
          initialContent={note.content}
          editable={editable}
          workspaceId={note.workspace_id}
          save={saveContent}
        />
      </div>

      {shareOpen && (
        <ShareModal noteId={note.id} noteTitle={title} workspaceId={note.workspace_id} onClose={() => setShareOpen(false)} />
      )}
      <input ref={coverInputRef} type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void uploadCover(file); }} />
    </div>
  );
}

export default function NotePage({ noteId }: { noteId: string }) {
  const { data: note, isLoading, isError } = useNote(noteId);

  if (isLoading) {
    return <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--sh-ink-4)]">Loading…</div>;
  }
  if (isError || !note) {
    return <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--sh-ink-4)]">This page is unavailable.</div>;
  }
  return <PageInner note={note} />;
}
