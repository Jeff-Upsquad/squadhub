'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useEditorState } from '@tiptap/react';
import { useNote, useNoteShares } from '@/hooks/useNotes';
import { useWorkspaceMembers } from '@/hooks/useWorkspaceMembers';
import { useAuthStore } from '@/stores/authStore';
import { jumpToHeading, readHeadings, type NoteHeading } from '@/views/app/notes/components/EditorOutline';
import NoteEditor, { type NoteEditorHandle } from '@/views/app/notes/NoteEditor';
import type { Note, NoteTextSize, NoteTreeItem } from '@/views/app/notes/types';
import { useNotePage } from '@/views/app/notes/useNotePage';
import '@/views/app/notes/notes.css';
import NotesIcon, { type NotesIconName } from './NotesIcon';
import { NotesPopover, NotesSheet } from './NotesLayers';
import NotesToolbar from './NotesToolbar';
import { editedLine, joinNames, titleOf, type NotesIndex } from './notesList';
import type { NoteActions } from './useNoteActions';

const SIZES: { value: NoteTextSize; label: string }[] = [
  { value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' },
];

interface NoteViewProps {
  index: NotesIndex;
  actions: NoteActions;
  /** Goes to a folder's pages, or to all notes. */
  onPlace: (folderId: string | null) => void;
  /** Set on a phone, where the note fills the screen and this leaves it. */
  onBack?: () => void;
  /** The list is not on screen, so there is room for the headings beside the page. */
  wide?: boolean;
  full?: boolean;
  onToggleFull?: () => void;
  /** Controls before the page's location, for panes that are hidden. */
  lead?: ReactNode;
  pages: NoteTreeItem[];
}

export default function NotesNote({ noteId, ...props }: NoteViewProps & { noteId: string }) {
  const { data: note, isLoading, refetch } = useNote(noteId);
  if (note) return <NoteView note={note} {...props} />;
  return (
    <div className="sn-note">
      <div className="sn-bar">
        {props.onBack ? <BackButton label="Notes" onClick={props.onBack} /> : props.lead}
      </div>
      <div className="sn-gate">
        {isLoading ? <p role="status">Loading</p> : (
          <>
            <p role="alert">This note can’t be opened. It may have been deleted, or it isn’t shared with you.</p>
            <button type="button" className="sn-pill" onClick={() => void refetch()}>Try again</button>
          </>
        )}
      </div>
    </div>
  );
}

function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="sn-back" onClick={onClick}><NotesIcon n="back" s={22} /><span>{label}</span></button>;
}

/** Ids of the pages this one links to in its text. */
function linkedPages(content: unknown): Set<string> {
  const ids = new Set<string>();
  const walk = (node: unknown) => {
    const { type, attrs, content: inner } = (node ?? {}) as { type?: string; attrs?: { pageId?: string }; content?: unknown[] };
    if (type === 'pageLink' && attrs?.pageId) ids.add(attrs.pageId);
    if (Array.isArray(inner)) inner.forEach(walk);
  };
  walk(content);
  return ids;
}

function NoteView({ note, index, pages, actions, onPlace, onBack, wide = false, full = false, onToggleFull, lead }: NoteViewProps & { note: Note }) {
  const phone = !!onBack;
  const page = useNotePage(note);
  const { title, editable, isOwner, apply } = page;
  const userId = useAuthStore((state) => state.user?.id);
  const { data: members = [] } = useWorkspaceMembers(note.workspace_id);
  const [sheet, setSheet] = useState<'menu' | null>(null);
  const [handle, setHandle] = useState<NoteEditorHandle | null>(null);
  const editor = handle?.editor ?? null;
  const headings = useEditorState({ editor, selector: ({ editor: current }) => (current ? readHeadings(current) : []) }) ?? [];
  const coverInput = useRef<HTMLInputElement>(null);
  const pickCover = () => coverInput.current?.click();

  const visibility = page.crumbs[page.crumbs.length - 1]?.visibility ?? note.visibility;
  const shared = visibility === 'shared';
  // Only the owner may see who a page is shared with.
  const { data: sharing } = useNoteShares(isOwner && shared ? note.id : null);
  const nameOf = (id: string | null) => (id === userId ? 'you' : members.find((member) => member.id === id)?.display_name ?? null);
  const owner = nameOf(note.owner_id);
  const audience = isOwner
    ? shared ? `Shared${sharing?.shares.length ? ` with ${joinNames(sharing.shares.map((share) => share.label))}` : ''}` : 'Only you'
    : owner ? `${shared ? 'Shared by' : 'Only'} ${owner}` : 'Shared with you';
  const edited = editedLine(note.updated_at, nameOf(note.last_edited_by ?? note.created_by));

  const folder = index.folderOf(note.id);
  const parents = page.crumbs.slice(0, -1);
  const parent = parents[parents.length - 1];
  const cover = note.banner === false ? null : note.cover_url;
  const inside = useMemo(() => {
    if (!phone) return [];
    const linked = linkedPages(note.content);
    return pages.filter((item) => item.parent_id === note.id && !linked.has(item.id));
  }, [phone, note.content, note.id, pages]);

  const jump = (heading: NoteHeading) => { if (editor) jumpToHeading(editor, heading.position); };
  const coverItems: { label: string; icon: NotesIconName; run: () => void }[] = !editable ? [] : cover
    ? [{ label: 'Change cover', icon: 'image', run: pickCover }, { label: 'Remove cover', icon: 'close', run: () => apply({ cover_url: null }) }]
    : [{ label: 'Add cover', icon: 'image', run: pickCover }];
  const sizes = (
    <div className="sn-segs" role="group" aria-label="Text size">
      {SIZES.map(({ value, label }) => (
        <button key={value} type="button" className="sn-seg" aria-pressed={note.text_size === value} onClick={() => apply({ text_size: value })}>{label}</button>
      ))}
    </div>
  );
  const status = !editable ? <span className="sn-saved">View only</span>
    : page.saveStatus === 'error' ? <button type="button" className="sn-saved sn-red" onClick={page.retrySave}>Not saved. Try again</button>
    : <span className="sn-saved" role="status">{page.saveStatus === 'saved' && <NotesIcon n="check" s={14} />}{page.saveStatus === 'saved' ? 'Saved' : 'Saving'}</span>;

  return (
    <div className="sn-note">
      {phone ? (
        <header className="sn-bar">
          <BackButton label={parent ? titleOf(parent) : folder?.label ?? 'Notes'} onClick={onBack} />
          {(page.saveStatus === 'error' || !editable) && status}
          <div className="sn-bar__pair">
            {isOwner && <button type="button" className="sn-ib" aria-label="Share" onClick={() => actions.share(note)}><NotesIcon n="shared" s={20} /></button>}
            <button type="button" className="sn-ib" aria-label="Page menu" onClick={() => setSheet('menu')}><NotesIcon n="more" s={20} /></button>
          </div>
        </header>
      ) : (
        <div className="sn-bar">
          {lead}
          <nav className="sn-crumbs" aria-label="Where this note is">
            {/* A page that works as a folder is its own first step. */}
            {folder?.id !== note.id && !parents.some(({ id }) => id === folder?.id) && (
              <><button type="button" onClick={() => onPlace(folder?.id ?? null)}>{folder?.label ?? 'All notes'}</button><span aria-hidden="true">/</span></>
            )}
            {parents.map((item) => [
              <button key={item.id} type="button" onClick={() => actions.open(item.id)}>{titleOf(item)}</button>,
              <span key={`${item.id}-sep`} aria-hidden="true">/</span>,
            ])}
            <span className="sn-crumbs__here">{title || 'Untitled'}</span>
          </nav>
          {status}
          {isOwner && <button type="button" className="sn-share" onClick={() => actions.share(note)}>Share</button>}
          {headings.length > 0 && (
            <span className="sn-outline-button" data-wide={wide || undefined}>
              <NotesPopover
                label="On this page" width={210} align="right"
                trigger={(props) => <button type="button" className="sn-ib" title="On this page" aria-label="On this page" {...props}><NotesIcon n="outline" /></button>}
              >
                {(close) => (
                  <>
                    <div className="sn-pop__label">On this page</div>
                    {headings.map((heading) => (
                      <button key={heading.position} type="button" className="sn-mi" style={{ paddingLeft: 10 + Math.max(0, heading.level - 2) * 12 }} onClick={() => { close(); jump(heading); }}>
                        <span className="sn-mi__label">{heading.text}</span>
                      </button>
                    ))}
                  </>
                )}
              </NotesPopover>
            </span>
          )}
          <NotesPopover
            label="Page menu" width={236} align="right"
            trigger={(props) => <button type="button" className="sn-ib" title="Page menu" aria-label="Page menu" {...props}><NotesIcon n="more" s={18} /></button>}
          >
            {(close) => (
              <>
                <button type="button" className="sn-mi" onClick={() => { close(); void page.copyLink(); }}>Copy link</button>
                {editable && <button type="button" className="sn-mi" onClick={() => { close(); actions.addInside(note.id); }}>Add a page inside</button>}
                {coverItems.map(({ label, run }) => <button key={label} type="button" className="sn-mi" onClick={() => { close(); run(); }}>{label}</button>)}
                {editable && (
                  <>
                    <div className="sn-pop__label">Text size</div>
                    {sizes}
                    <button type="button" className="sn-mi" aria-pressed={note.full_width} onClick={() => apply({ full_width: !note.full_width })}>
                      Full width<small>{note.full_width ? 'On' : 'Off'}</small>
                    </button>
                  </>
                )}
                <button type="button" className="sn-mi" onClick={() => { close(); onToggleFull?.(); }}>{full ? 'Exit full screen' : 'Full screen'}</button>
              </>
            )}
          </NotesPopover>
        </div>
      )}

      <div className="sn-note__body">
        <div className="sn-note__scroll sn-scroll">
          {cover && (
            <div className="sn-cover">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cover} alt="" />
            </div>
          )}
          <article className="sn-page" data-size={note.text_size} data-full={note.full_width || undefined}>
            <TitleField
              value={title} editable={editable} onChange={page.onTitle}
              onEnter={() => editor?.chain().focus('start').run()}
            />
            <p className="sn-byline"><span>{edited}</span><span aria-hidden="true">·</span><span>{audience}</span></p>
            <NoteEditor
              noteId={note.id} initialContent={note.content} editable={editable} workspaceId={note.workspace_id}
              save={page.saveContent} outlineSlot={null} onReady={setHandle}
              placeholder={phone ? 'Write something' : 'Write, or type / to add something'}
            />
            {handle && editable && <WriteHere handle={handle} label={phone ? 'Write something' : 'Write, or type / to add something'} />}
            {inside.length > 0 && (
              <section className="sn-inside">
                <h2>Pages inside</h2>
                {inside.map((item) => (
                  <button key={item.id} type="button" className="sn-nv" onClick={() => actions.open(item.id)}><NotesIcon n="note" s={18} /><span className="sn-nv__label">{titleOf(item)}</span></button>
                ))}
              </section>
            )}
          </article>
        </div>
        {!phone && wide && headings.length > 0 && (
          <nav className="sn-outline sn-scroll" aria-label="On this page">
            <h2>On this page</h2>
            {headings.map((heading) => (
              <button key={heading.position} type="button" style={{ paddingLeft: Math.max(0, heading.level - 2) * 12 }} onClick={() => jump(heading)}>{heading.text}</button>
            ))}
          </nav>
        )}
      </div>

      {phone && handle && editable && <NotesToolbar handle={handle} />}
      {page.linkStatus && <div className="sn-toast" role="status">{page.linkStatus}</div>}
      {sheet === 'menu' && (
        <NotesSheet title="Page" onClose={() => setSheet(null)}>
          <div className="sn-card">
            <SheetItem icon="link" onClick={() => { setSheet(null); void page.copyLink(); }}>Copy link</SheetItem>
            {isOwner && <SheetItem icon="shared" onClick={() => { setSheet(null); actions.share(note); }}>Share</SheetItem>}
            {editable && <SheetItem icon="note" onClick={() => { setSheet(null); actions.addInside(note.id); }}>Add a page inside</SheetItem>}
            {coverItems.map(({ label, icon, run }) => <SheetItem key={label} icon={icon} onClick={() => { setSheet(null); run(); }}>{label}</SheetItem>)}
          </div>
          {editable && (
            <>
              <section className="sn-card sn-card--segs"><h2>Text size</h2>{sizes}</section>
              <div className="sn-card">
                <SheetItem icon="rename" onClick={() => { setSheet(null); void actions.rename({ id: note.id, title }); }}>Rename</SheetItem>
                <SheetItem icon="trash" red onClick={() => { setSheet(null); void actions.trash({ id: note.id, title }); }}>Move to Trash</SheetItem>
              </div>
            </>
          )}
        </NotesSheet>
      )}
      <input
        ref={coverInput} type="file" accept="image/*" hidden
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void page.uploadCover(file); }}
      />
    </div>
  );
}

export function SheetItem({ icon, red = false, note, onClick, children }: { icon: NotesIconName; red?: boolean; note?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={red ? 'sn-r sn-r--menu sn-red' : 'sn-r sn-r--menu'} onClick={onClick}>
      <NotesIcon n={icon} s={20} /><span className="sn-r__label">{children}</span>{note && <small>{note}</small>}
    </button>
  );
}

/** The page name. Long names wrap, so it is a text area that grows. */
function TitleField({ value, editable, onChange, onEnter }: { value: string; editable: boolean; onChange: (value: string) => void; onEnter: () => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const fit = useCallback(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = '0';
    box.style.height = `${box.scrollHeight}px`;
  }, []);
  useLayoutEffect(fit, [fit, value]);
  useEffect(() => {
    const parent = field.current?.parentElement;
    if (!parent) return;
    let width = 0;
    const watch = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width !== width) { width = entry.contentRect.width; fit(); }
    });
    watch.observe(parent);
    void document.fonts?.ready.then(fit);
    return () => watch.disconnect();
  }, [fit]);
  return (
    <h1 className="sn-title">
      <textarea
        ref={field} rows={1} value={value} placeholder="Untitled" aria-label="Note title" readOnly={!editable}
        onFocus={(event) => { if (value === 'Untitled') event.target.select(); }}
        onChange={(event) => onChange(event.target.value.replace(/\n+/g, ' '))}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); onEnter(); } }}
      />
    </h1>
  );
}

/** The line after the last block that says where to keep writing. */
function WriteHere({ handle: { editor }, label }: { handle: NoteEditorHandle; label: string }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const { doc, selection } = current.state;
      const last = doc.lastChild;
      const blank = last?.type.name === 'paragraph' && last.content.size === 0;
      return { blank, here: blank && selection.anchor >= doc.content.size - 1 };
    },
  });
  // The empty last line shows the same words itself while the caret is on it.
  if (state.here) return null;
  return (
    <button
      type="button" className="sn-write" data-over={state.blank || undefined} tabIndex={-1}
      onClick={() => {
        if (!state.blank) editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'paragraph' });
        editor.commands.focus('end');
      }}
    >{label}</button>
  );
}
