'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import { buildSlashItems } from '@/views/app/notes/components/slashItems';
import type { NoteEditorHandle } from '@/views/app/notes/NoteEditor';
import NotesIcon, { type NotesIconName } from './NotesIcon';
import { NotesSheet } from './NotesLayers';

// The slash menu's blocks, as [its title there, icon, label here].
const ADD: [string, NotesIconName, string][][] = [
  [
    ['Text', 'text', 'Text'], ['Heading 2', 'heading', 'Heading'], ['To-do list', 'todo', 'To-do'], ['Bulleted list', 'bullets', 'Bullets'],
    ['Numbered list', 'numbers', 'Numbers'], ['Callout', 'callout', 'Callout'], ['Quote', 'quote', 'Quote'], ['Toggle section', 'toggle', 'Toggle'],
    ['Table', 'table', 'Table'], ['Bar chart', 'chart', 'Bar chart'], ['Code', 'code', 'Code'], ['Divider', 'divider', 'Divider'],
  ],
  [
    ['Sub-page', 'note', 'Sub-page'], ['Image', 'image', 'Image'], ['Video', 'video', 'Video'], ['Audio', 'audio', 'Audio'],
    ['File', 'file', 'File'], ['Embed', 'embed', 'Embed'], ['Bookmark', 'bookmark', 'Bookmark'],
  ],
];

const STYLES: { label: string; icon: NotesIconName; on: (e: Editor) => boolean; run: (e: Editor) => void }[] = [
  { label: 'Bold', icon: 'bold', on: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { label: 'Italic', icon: 'italic', on: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { label: 'Underline', icon: 'underline', on: (e) => e.isActive('underline'), run: (e) => e.chain().focus().toggleUnderline().run() },
  { label: 'Strike', icon: 'strike', on: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run() },
  { label: 'Title', icon: 'heading', on: (e) => e.isActive('heading', { level: 1 }), run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { label: 'Heading', icon: 'heading', on: (e) => e.isActive('heading', { level: 2 }), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { label: 'Subheading', icon: 'heading', on: (e) => e.isActive('heading', { level: 3 }), run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { label: 'Text', icon: 'text', on: (e) => e.isActive('paragraph'), run: (e) => e.chain().focus().setParagraph().run() },
];

/** Puts the caret on an empty line, making one below the current block if needed. */
function startOnEmptyLine(editor: Editor) {
  const { $from } = editor.state.selection;
  if ($from.depth > 0 && $from.parent.isTextblock && $from.parent.content.size === 0) return;
  const at = $from.depth > 0 ? $from.after(1) : editor.state.doc.content.size;
  editor.chain().insertContentAt(at, { type: 'paragraph' }).setTextSelection(at + 1).run();
}

/** How much of the page the phone's keyboard covers, where the browser does not shrink the page for it. */
function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const read = () => setInset(view.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)));
    read();
    view.addEventListener('resize', read);
    view.addEventListener('scroll', read);
    return () => { view.removeEventListener('resize', read); view.removeEventListener('scroll', read); };
  }, []);
  return inset;
}

/** The phone's bar under an open note. */
export default function NotesToolbar({ handle }: { handle: NoteEditorHandle }) {
  const { editor, run } = handle;
  const [sheet, setSheet] = useState<'add' | 'style' | null>(null);
  const inset = useKeyboardInset();
  // Before the page is touched there is no caret, so things go at the end.
  const touched = useRef(false);
  useEffect(() => {
    touched.current = false;
    const mark = () => { touched.current = true; };
    editor.on('focus', mark);
    return () => { editor.off('focus', mark); };
  }, [editor]);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      todo: e.isActive('taskList'), bullets: e.isActive('bulletList'), undo: e.can().undo(), styles: STYLES.map((style) => style.on(e)),
    }),
  });
  const ready = () => { if (!touched.current) editor.commands.setTextSelection(editor.state.doc.content.size); };
  const blocks = buildSlashItems(run);
  // Pressing a button must not take focus from the page, or the keyboard closes.
  const button = (label: string, icon: NotesIconName, onClick: () => void, on?: boolean, disabled = false) => (
    <button type="button" className="sn-ib" aria-label={label} aria-pressed={on} disabled={disabled} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={onClick}>
      <NotesIcon n={icon} s={20} />
    </button>
  );

  return (
    <>
      <div className="sn-fade sn-fade--card" aria-hidden="true" />
      <div className="sn-toolbar" role="toolbar" aria-label="Editing" style={{ '--sn-keyboard': `${inset}px` } as CSSProperties}>
        <button type="button" className="sn-toolbar__add" aria-label="Add to note" onClick={() => setSheet('add')}><NotesIcon n="plus" s={21} /></button>
        {button('Text style', 'textStyle', () => setSheet('style'))}
        {button('To-do', 'todo', () => { ready(); editor.chain().focus().toggleTaskList().run(); }, state.todo)}
        {button('Bullets', 'bullets', () => { ready(); editor.chain().focus().toggleBulletList().run(); }, state.bullets)}
        {button('Image', 'image', () => { ready(); run('image', editor); })}
        {button('Undo', 'undo', () => editor.chain().focus().undo().run(), undefined, !state.undo)}
      </div>
      {sheet === 'add' && (
        <NotesSheet title="Add to note" onClose={() => setSheet(null)}>
          {ADD.map((group) => (
            <div key={group[0][0]} className="sn-card sn-grid">
              {group.map(([title, icon, label]) => (
                <button key={title} type="button" onClick={() => {
                  ready();
                  startOnEmptyLine(editor);
                  blocks.find((block) => block.title === title)?.run(editor);
                  setSheet(null);
                }}><span className="sn-tile"><NotesIcon n={icon} s={20} /></span>{label}</button>
              ))}
            </div>
          ))}
        </NotesSheet>
      )}
      {sheet === 'style' && (
        <NotesSheet title="Text style" onClose={() => setSheet(null)}>
          <div className="sn-card sn-grid">
            {STYLES.map((style, i) => (
              <button key={style.label} type="button" aria-pressed={state.styles[i]} onClick={() => { ready(); style.run(editor); }}>
                <span className="sn-tile"><NotesIcon n={style.icon} s={20} /></span>{style.label}
              </button>
            ))}
          </div>
        </NotesSheet>
      )}
    </>
  );
}
