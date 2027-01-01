'use client';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import { useNotesStore } from '../../../stores/notesStore';
import { useNote, useNotesTree, useNoteAutosave } from '../../../hooks/useNotes';
import { useNoteUpload } from './useNoteUpload';
import type { Note, NoteTreeItem, NoteTextSize, NotePatch } from './types';
import NoteEditor from './NoteEditor';
import ShareModal from './ShareModal';
import { noteColor } from './noteColor';
import { useIsMobile } from '../../../hooks/useIsMobile';
import DocPage from './DocPage';
import { useAuthStore } from '../../../stores/authStore';
import { askValue } from '../../../components/qx/ask';

function useBreadcrumbs(noteId: string): NoteTreeItem[] {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const { data: items } = useNotesTree(workspaceId);
  if (!items) return [];
  const byId = new Map(items.map((n) => [n.id, n]));
  const chain: NoteTreeItem[] = [];
  let cur = byId.get(noteId);
  let guard = 0;
  while (cur && guard < 50) {
    chain.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    guard += 1;
  }
  return chain;
}

function PageMenu({
  bannerOn,
  editable,
  canShare,
  size,
  fullWidth,
  focus,
  onCopyLink,
  onShare,
  onToggleBanner,
  onSize,
  onFullWidth,
  onToggleFocus,
  onClose,
}: {
  bannerOn: boolean;
  editable: boolean;
  canShare: boolean;
  size: NoteTextSize;
  fullWidth: boolean;
  focus: boolean;
  onCopyLink: () => void;
  onShare: () => void;
  onToggleBanner: () => void;
  onSize: (s: NoteTextSize) => void;
  onFullWidth: (v: boolean) => void;
  onToggleFocus: () => void;
  onClose: () => void;
}) {
  const run = (action: () => void) => { onClose(); action(); };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="sn-pagemenu__scrim" onClick={onClose} />
      <div className="sn-pagemenu" role="menu" aria-label="Page menu">
        <button type="button" role="menuitem" onClick={() => run(onCopyLink)}>Copy link</button>
        {canShare && <button type="button" role="menuitem" onClick={() => run(onShare)}>Share…</button>}
        {editable && (
          <>
            <div className="sn-pagemenu__sep" />
            <button type="button" role="menuitem" onClick={() => run(onToggleBanner)}>
              {bannerOn ? 'Remove banner' : 'Add banner'}
            </button>
            <div className="sn-pagemenu__sep" />
            <div className="sn-pagemenu__label">Text size</div>
            <div className="sn-pagemenu__seg" role="group" aria-label="Text size">
              {([['small', 'S'], ['normal', 'N'], ['large', 'L']] as const).map(([value, short]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={size === value}
                  title={value === 'small' ? 'Small text' : value === 'large' ? 'Large text' : 'Normal text'}
                  onClick={() => onSize(value)}
                >{short}</button>
              ))}
            </div>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={fullWidth}
              className="sn-pagemenu__row"
              onClick={() => onFullWidth(!fullWidth)}
            >
              <span>Full width</span>
              <span className="sn-pagemenu__switch" data-on={fullWidth} aria-hidden="true" />
            </button>
          </>
        )}
        <div className="sn-pagemenu__sep" />
        <button type="button" role="menuitem" onClick={() => run(onToggleFocus)}>
          {focus ? 'Exit full screen' : 'Full screen'}
        </button>
      </div>
    </>
  );
}

// Compact text-size menu for the in-hub notes module (the standalone desk
// uses the full page menu above).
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

function PageInner({ note, desk = false, focus = false, onToggleFocus = () => {} }: {
  note: Note;
  desk?: boolean;
  focus?: boolean;
  onToggleFocus?: () => void;
}) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const setActiveNote = useNotesStore((s) => s.setActiveNote);
  const qc = useQueryClient();
  const { save } = useNoteAutosave(note.id);
  const { upload } = useNoteUpload(note.id);
  const crumbs = useBreadcrumbs(note.id);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [linkStatus, setLinkStatus] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [title, setTitle] = useState(note.title);

  const isMobile = useIsMobile();
  const userId = useAuthStore((state) => state.user?.id);
  const editable = note.access !== 'read';

  useEffect(() => setTitle(note.title), [note.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchNoteCache = (partial: Partial<Note>) =>
    qc.setQueryData<Note>(['notes', 'note', note.id], (old) => (old ? { ...old, ...partial } : old));
  const patchTreeCache = (partial: Partial<NoteTreeItem>) =>
    qc.setQueryData<NoteTreeItem[]>(['notes', 'tree', workspaceId], (old) =>
      old?.map((n) => (n.id === note.id ? { ...n, ...partial } : n)),
    );

  const apply = (patch: NotePatch, opts?: { tree?: boolean }) => {
    patchNoteCache(patch as Partial<Note>);
    if (opts?.tree) patchTreeCache(patch as Partial<NoteTreeItem>);
    save(patch);
  };

  const onTitle = (v: string) => {
    setTitle(v);
    apply({ title: v }, { tree: true });
  };

  const onIcon = async () => {
    if (!editable) return;
    const next = await askValue({ title: 'Page icon', value: note.icon || '📄', placeholder: 'An emoji', allowEmpty: true });
    if (next === null) return;
    apply({ icon: next.trim() || null }, { tree: true });
  };

  const onCoverPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const res = await upload(file);
    if (res) apply({ cover_url: res.file_url });
  };

  useEffect(() => {
    if (!linkStatus) return;
    const t = setTimeout(() => setLinkStatus(''), 2200);
    return () => clearTimeout(t);
  }, [linkStatus]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(`/squadnotes?note=${note.id}`, window.location.origin).href);
      setLinkStatus('Link copied');
    } catch {
      setLinkStatus('Couldn’t copy link');
    }
  };

  const size = note.text_size;
  const fullWidth = note.full_width;
  const color = noteColor(note.id);
  const bannerOn = note.banner !== false;
  const titleField = (
    <input
      className="sn-note__title"
      aria-label="Page title"
      value={title}
      placeholder="Untitled"
      readOnly={!editable}
      onChange={(e) => onTitle(e.target.value)}
    />
  );

  if (!desk && !isMobile) {
    return (
      <DocPage
        note={note} title={title} crumbs={crumbs.slice(0, -1)} editable={editable} status={linkStatus}
        onOpen={setActiveNote} onTitle={onTitle} onIcon={onIcon} onCopyLink={copyLink}
        onSize={(next) => apply({ text_size: next })}
        onFullWidth={(next) => apply({ full_width: next })}
        onUploadCover={async (file) => {
          const res = await upload(file);
          if (res) apply({ cover_url: res.file_url });
        }}
        onRemoveCover={() => apply({ cover_url: null })}
        saveContent={(patch) => { patchNoteCache(patch as Partial<Note>); save(patch); }}
      />
    );
  }

  if (desk) {
    const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : null;
    return (
      <div className={`sn-note sh-notes-page ts-${size} ${fullWidth ? 'pw-full' : 'pw-default'}${focus ? ' is-focus' : ''}`}>
        <div className="sn-note__bar">
          <div className="sn-note__bar-left">
            <button
              type="button"
              className="sn-note__back"
              aria-label={focus ? 'Exit full screen' : 'Back to all notes'}
              onClick={() => (focus ? onToggleFocus() : setActiveNote(null))}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
            </button>
            <div className="sn-note__crumbs">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="sn-note__crumb-icon">
                <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-10Z" />
              </svg>
              <button type="button" onClick={() => setActiveNote(parent?.id ?? null)}>
                {parent ? parent.title || 'Untitled' : 'All notes'}
                {!parent && (
                  <svg className="sn-note__crumb-chev" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                )}
              </button>
              <span className="sn-note__crumb-sep">/</span>
              <span className="sn-note__crumb-current">{title || 'Untitled'}</span>
            </div>
          </div>
          <div className="sn-note__bar-actions">
            <button
              type="button"
              className="sn-iconbtn"
              title="Page menu"
              aria-label="Page menu"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="sn-iconbtn__dots">
                <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
              </svg>
            </button>
            {menuOpen && (
              <PageMenu
                bannerOn={bannerOn}
                editable={editable}
                canShare={note.owner_id === userId}
                size={size}
                fullWidth={fullWidth}
                focus={focus}
                onCopyLink={copyLink}
                onShare={() => setShareOpen(true)}
                onToggleBanner={() => apply({ banner: !bannerOn })}
                onSize={(next) => apply({ text_size: next })}
                onFullWidth={(next) => apply({ full_width: next })}
                onToggleFocus={onToggleFocus}
                onClose={() => setMenuOpen(false)}
              />
            )}
          </div>
        </div>

        {bannerOn ? (
          <div className="sn-note__hero" style={{ ['--hero' as string]: color }}>
            {note.cover_url ? (
              <img src={note.cover_url} alt="" className="sn-note__cover" />
            ) : (
              <span className="sn-note__art" aria-hidden="true" />
            )}
            <div className="sn-note__shade" aria-hidden="true" />
            {editable && (
              <div className="sn-note__cover-actions">
                {note.cover_url ? (
                  <>
                    <button type="button" onClick={() => coverInputRef.current?.click()}>Change cover</button>
                    <button type="button" onClick={() => apply({ cover_url: null })}>Remove</button>
                  </>
                ) : (
                  <button type="button" onClick={() => coverInputRef.current?.click()}>Add cover</button>
                )}
              </div>
            )}
            <div className="sn-note__hero-inner">
              <span className="sn-note__dot" style={{ background: color }} aria-hidden="true" />
              {titleField}
            </div>
          </div>
        ) : (
          <div className="sn-note__head">
            <div className="sn-note__head-inner">
              <span className="sn-note__dot" style={{ background: color }} aria-hidden="true" />
              {titleField}
            </div>
          </div>
        )}

        {linkStatus && <span className="sn-note__status" role="status">{linkStatus}</span>}
        {!editable && <div className="sn-note__readonly">Read-only · shared with you</div>}

        <div className="sn-note__body">
          <NoteEditor
            noteId={note.id}
            initialContent={note.content}
            editable={editable}
            workspaceId={workspaceId}
            // Keep the cached note in sync with editor saves so navigating away
            // and back within the session reflects edits (the autosave PATCH alone
            // doesn't update the query cache, which has staleTime: Infinity).
            save={(patch) => { patchNoteCache(patch as Partial<Note>); save(patch); }}
          />
        </div>

        {shareOpen && (
          <ShareModal noteId={note.id} noteTitle={title} workspaceId={note.workspace_id} onClose={() => setShareOpen(false)} />
        )}
        <input ref={coverInputRef} type="file" accept="image/*" hidden onChange={onCoverPicked} />
      </div>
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
            {note.owner_id === userId && (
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
          workspaceId={workspaceId}
          save={(patch) => { patchNoteCache(patch as Partial<Note>); save(patch); }}
        />
      </div>

      {shareOpen && (
        <ShareModal noteId={note.id} noteTitle={title} workspaceId={note.workspace_id} onClose={() => setShareOpen(false)} />
      )}
      <input ref={coverInputRef} type="file" accept="image/*" hidden onChange={onCoverPicked} />
    </div>
  );
}

export default function NotePage({ noteId, desk = false, focus = false, onToggleFocus }: {
  noteId: string;
  desk?: boolean;
  focus?: boolean;
  onToggleFocus?: () => void;
}) {
  const { data: note, isLoading, isError } = useNote(noteId);

  if (isLoading) {
    return <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--sh-ink-4)]">Loading…</div>;
  }
  if (isError || !note) {
    return <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--sh-ink-4)]">This page is unavailable.</div>;
  }
  return <PageInner note={note} desk={desk} focus={focus} onToggleFocus={onToggleFocus} />;
}
