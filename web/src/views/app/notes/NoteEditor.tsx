'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import type { Editor, JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { useQueryClient } from '@tanstack/react-query';
import { EditorView } from '@tiptap/pm/view';
import api from '../../../services/api';
import { openExternalUrl } from '../../../lib/openExternal';
import { useNotesStore } from '../../../stores/notesStore';
import type { NotePatch } from './types';
import { isUrl } from './clip';
import { useNoteUpload } from './useNoteUpload';
import EditorOutline from './components/EditorOutline';
import TableToolbar from './components/TableToolbar';
import { BarChart } from './extensions/BarChart';
import { ToggleSection } from './extensions/ToggleSection';
import { BlockId } from './extensions/BlockId';
import { Callout } from './extensions/Callout';
import { PageLink } from './extensions/PageLink';
import { Bookmark } from './extensions/Bookmark';
import { Embed } from './extensions/Embed';
import { FileAttachment } from './extensions/FileAttachment';
import { SlashCommand } from './extensions/SlashCommand';
import type { SlashAction, SlashRun } from './components/slashItems';
import BubbleToolbar from './components/BubbleToolbar';
import UrlPasteChooser, { type UrlPasteKind } from './components/UrlPasteChooser';
import { askValue } from '../../../components/qx/ask';

const lowlight = createLowlight(common);

interface Props {
  noteId: string;
  initialContent: unknown;
  editable: boolean;
  workspaceId: string | undefined;
  save: (patch: NotePatch) => void;
  /** Shows the headings here, beside the page, instead of above it. */
  outlineSlot?: HTMLElement | null;
  /** Shown on an empty line. */
  placeholder?: string;
  /** Hands out the editor for controls that live outside it. Null once it is gone. */
  onReady?: (handle: NoteEditorHandle | null) => void;
}

/**
 * What a person wrote, without what the editor adds by itself when a page opens:
 * block ids and an empty last line. Saving those would mark the page as edited.
 */
function written(doc: JSONContent): string {
  const blocks = [...(doc.content ?? [])];
  while (blocks.length && blocks[blocks.length - 1].type === 'paragraph' && !blocks[blocks.length - 1].content?.length) blocks.pop();
  return JSON.stringify(blocks, (key, value) => (key === 'blockId' ? undefined : value));
}

export interface NoteEditorHandle {
  editor: Editor;
  /** Runs the actions that need an upload, a new page or a question. */
  run: SlashRun;
}

function acceptFor(action: SlashAction): string {
  if (action === 'image') return 'image/*';
  if (action === 'video') return 'video/*';
  if (action === 'audio') return 'audio/*';
  return '';
}

export default function NoteEditor({ noteId, initialContent, editable, workspaceId, save, outlineSlot, placeholder = "Type '/' for commands…", onReady }: Props) {
  const editedRef = useRef(false);
  const editorRef = useRef<Editor | null>(null);
  const runRef = useRef<SlashRun>(() => {});
  const pasteRef = useRef<(view: EditorView, event: ClipboardEvent) => boolean>(() => false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingCatRef = useRef<SlashAction>('file');
  const [chooser, setChooser] = useState<{ url: string; from: number; to: number; x: number; y: number } | null>(null);

  const { upload } = useNoteUpload(noteId);
  const qc = useQueryClient();
  const setActiveNote = useNotesStore((s) => s.setActiveNote);
  const pushRecent = useNotesStore((s) => s.pushRecent);

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable,
      extensions: [
        StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: false, codeBlock: false }),
        CodeBlockLowlight.configure({ lowlight, enableTabIndentation: true }),
        TableKit.configure({ table: { resizable: true, renderWrapper: true } }),
        ToggleSection,
        BarChart,
        Link.configure({ openOnClick: false, autolink: false, HTMLAttributes: { class: 'sh-note-link' } }),
        Placeholder.configure({
          includeChildren: true,
          placeholder: ({ node }) => (node.type.name === 'heading' ? 'Heading' : placeholder),
        }),
        Highlight.configure({ multicolor: true }),
        Image.configure({ HTMLAttributes: { class: 'sh-note-image' } }),
        TaskList,
        TaskItem.configure({ nested: true }),
        BlockId,
        Callout,
        PageLink,
        Bookmark,
        Embed,
        FileAttachment,
        SlashCommand.configure({ run: (action, ed) => runRef.current(action, ed) }),
      ],
      content: (initialContent as object) || { type: 'doc', content: [] },
      editorProps: {
        attributes: { class: 'sh-note-prose', 'aria-label': 'Note editor' },
        handlePaste: (view, event) => pasteRef.current(view, event as unknown as ClipboardEvent),
        handleDOMEvents: {
          // Open links with the shared external-URL helper (Tauri/native
          // wrappers hand off to the OS browser) and make them work in
          // read-only notes too. Works on editable and non-editable views.
          click: (_view, event) => {
            const target = event.target as Element | null;
            const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null | undefined;
            if (!anchor) return false;
            const href = anchor.getAttribute('href');
            if (!href || href.startsWith('#')) return false;
            event.preventDefault();
            openExternalUrl(anchor.href || href);
            return true;
          },
        },
      },
      onUpdate: ({ editor: ed, transaction }) => {
        const content = ed.getJSON();
        if (!editedRef.current && written(content) === written(transaction.before.toJSON())) return;
        editedRef.current = true;
        save({ content });
      },
    },
    [noteId, editable],
  );

  useEffect(() => { editedRef.current = false; }, [noteId]);

  useEffect(() => {
    editorRef.current = editor;
    if (!editor || !onReady) return;
    onReady({ editor, run: (action, ed) => runRef.current(action, ed) });
    return () => onReady(null);
  }, [editor, onReady]);

  // Slash actions that need React (uploads, sub-page creation, prompts).
  runRef.current = (action, ed) => {
    if (action === 'subpage') {
      api.post('/notes', { parent_id: noteId }).then((r) => {
        const child = r.data.data;
        ed.chain().focus().insertPageLink({ pageId: child.id, title: child.title || 'Untitled', icon: child.icon || null }).run();
        qc.invalidateQueries({ queryKey: ['notes', 'tree', workspaceId] });
        setActiveNote(child.id);
        pushRecent(child.id);
      });
      return;
    }
    if (action === 'embed' || action === 'bookmark') {
      void askValue({ title: action === 'embed' ? 'Embed URL' : 'Bookmark URL', placeholder: action === 'embed' ? 'YouTube, Vimeo, SquadClips…' : 'https://' }).then((url) => {
        if (!url || ed.isDestroyed) return;
        if (action === 'embed') ed.chain().focus().setEmbed({ url }).run();
        else ed.chain().focus().setBookmark({ url }).run();
      });
      return;
    }
    // image / video / audio / file → open the file picker
    pendingCatRef.current = action;
    if (fileInputRef.current) {
      fileInputRef.current.accept = acceptFor(action);
      fileInputRef.current.click();
    }
  };

  const onFilePicked = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const res = await upload(file);
      const ed = editorRef.current;
      if (!res || !ed) return;
      if (res.category === 'image') {
        ed.chain().focus().setImage({ src: res.file_url, alt: res.file_name }).run();
      } else {
        ed.chain().focus().setFileAttachment({
          url: res.file_url,
          name: res.file_name,
          size: res.file_size,
          mime: res.file_mime,
          category: res.category as 'audio' | 'video' | 'file',
        }).run();
      }
    },
    [upload],
  );

  // Bare-URL paste → link, or (on collapsed caret) offer link/bookmark/embed.
  pasteRef.current = (view, event) => {
    const text = event.clipboardData?.getData('text/plain')?.trim();
    if (!text || !isUrl(text)) return false;
    const ed = editorRef.current;
    if (!ed) return false;
    const { empty, from } = view.state.selection;
    if (!empty) {
      ed.chain().focus().extendMarkRange('link').setLink({ href: text }).run();
      return true;
    }
    ed.chain().focus().insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href: text } }] }).run();
    const to = from + text.length;
    const coords = view.coordsAtPos(Math.min(to, view.state.doc.content.size));
    setChooser({ url: text, from, to, x: coords.left, y: coords.bottom + 4 });
    return true;
  };

  // Dismiss the paste chooser on outside click / Escape.
  useEffect(() => {
    if (!chooser) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.sh-url-chooser')) setChooser(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChooser(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [chooser]);

  const onPick = useCallback(
    (kind: UrlPasteKind) => {
      const ed = editorRef.current;
      const c = chooser;
      setChooser(null);
      if (!ed || !c) return;
      if (kind === 'link') return; // already inserted as a link
      const chain = ed.chain().focus().deleteRange({ from: c.from, to: c.to });
      if (kind === 'bookmark') chain.setBookmark({ url: c.url }).run();
      else chain.setEmbed({ url: c.url }).run();
    },
    [chooser],
  );

  return (
    <>
      {editor && (outlineSlot === undefined
        ? <EditorOutline editor={editor} />
        : outlineSlot && createPortal(<EditorOutline editor={editor} aside />, outlineSlot))}
      {editor && editable && <TableToolbar editor={editor} />}
      <EditorContent editor={editor} />
      {editor && editable && <BubbleToolbar editor={editor} />}
      <input ref={fileInputRef} type="file" hidden onChange={onFilePicked} />
      {chooser && <UrlPasteChooser x={chooser.x} y={chooser.y} onPick={onPick} />}
    </>
  );
}
