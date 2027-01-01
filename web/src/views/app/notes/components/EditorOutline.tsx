'use client';

import { useEffect, useState } from 'react';
import { useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/core';

export interface NoteHeading { position: number; level: number; text: string }

export function readHeadings(editor: Editor): NoteHeading[] {
  const items: NoteHeading[] = [];
  editor.state.doc.descendants((node, position) => {
    if (node.type.name === 'heading' && node.textContent.trim()) {
      items.push({ position, level: node.attrs.level, text: node.textContent });
    }
  });
  return items;
}

/** Scrolls to a heading, opening any closed toggle section around it. */
export function jumpToHeading(editor: Editor, position: number) {
  const target = editor.view.nodeDOM(position);
  if (!(target instanceof HTMLElement)) return;
  for (let ancestor = target.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden && ancestor.parentElement?.classList.contains('sh-note-toggle')) {
      ancestor.parentElement.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    }
    if (ancestor === editor.view.dom) break;
  }
  requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
}

/** The page's headings. `aside` is the plain list beside the page; the default folds away above it. */
export default function EditorOutline({ editor, aside = false }: { editor: Editor; aside?: boolean }) {
  const headings = useEditorState({
    editor,
    selector: ({ editor: current }) => readHeadings(current),
  });

  // In the side list, mark the section being read.
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (!aside) return;
    const scroller = editor.view.dom.closest('.ds');
    if (!scroller) return;
    const update = () => {
      const top = scroller.getBoundingClientRect().top + 90;
      let index = 0;
      headings.forEach((h, i) => {
        const node = editor.view.nodeDOM(h.position);
        if (node instanceof HTMLElement && node.getBoundingClientRect().top <= top) index = i;
      });
      setCurrent(index);
    };
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    return () => scroller.removeEventListener('scroll', update);
  }, [aside, editor, headings]);

  if (!headings.length) return null;

  const jumpTo = (position: number) => jumpToHeading(editor, position);

  if (aside) {
    return (
      <section>
        <h3>On this page</h3>
        {headings.map(({ position, level, text }, i) => (
          <button key={position} type="button" className="el" data-on={i === current ? 'true' : undefined}
            style={{ paddingLeft: 10 + (level - 1) * 10 }} onClick={() => jumpTo(position)}>{text}</button>
        ))}
      </section>
    );
  }

  return (
    <details className="sh-note-outline">
      <summary>Page outline</summary>
      <nav aria-label="Page outline">
        {headings.map(({ position, level, text }) => (
          <button key={position} type="button" style={{ paddingInlineStart: (level - 1) * 14 + 8 }}
            onClick={() => jumpTo(position)}>{text}</button>
        ))}
      </nav>
    </details>
  );
}
