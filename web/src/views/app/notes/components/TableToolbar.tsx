'use client';

import { useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/core';

export default function TableToolbar({ editor }: { editor: Editor }) {
  const inTable = useEditorState({ editor, selector: ({ editor }) => editor.isActive('table') });
  if (!inTable) return null;

  return (
    <div className="sh-note-table-tools" role="group" aria-label="Table editing">
      <button type="button" onClick={() => editor.chain().focus().addRowAfter().run()}>Add row</button>
      <button type="button" onClick={() => editor.chain().focus().addColumnAfter().run()}>Add column</button>
      <button type="button" onClick={() => editor.chain().focus().deleteRow().run()}>Remove row</button>
      <button type="button" onClick={() => editor.chain().focus().deleteColumn().run()}>Remove column</button>
      <button type="button" onClick={() => editor.chain().focus().deleteTable().run()}>Remove table</button>
    </div>
  );
}
