'use client';

import { useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/core';

export default function EditorOutline({ editor }: { editor: Editor }) {
  const headings = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const items: { position: number; level: number; text: string }[] = [];
      current.state.doc.descendants((node, position) => {
        if (node.type.name === 'heading' && node.textContent.trim()) {
          items.push({ position, level: node.attrs.level, text: node.textContent });
        }
      });
      return items;
    },
  });

  if (!headings.length) return null;

  return (
    <details className="sh-note-outline">
      <summary>Page outline</summary>
      <nav aria-label="Page outline">
        {headings.map(({ position, level, text }) => (
          <button key={position} type="button" style={{ paddingInlineStart: (level - 1) * 14 + 8 }}
            onClick={() => {
              const target = editor.view.nodeDOM(position);
              if (!(target instanceof HTMLElement)) return;
              for (let ancestor = target.parentElement; ancestor; ancestor = ancestor.parentElement) {
                if (ancestor.hidden && ancestor.parentElement?.classList.contains('sh-note-toggle')) {
                  ancestor.parentElement.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
                }
                if (ancestor === editor.view.dom) break;
              }
              requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
            }}>{text}</button>
        ))}
      </nav>
    </details>
  );
}
