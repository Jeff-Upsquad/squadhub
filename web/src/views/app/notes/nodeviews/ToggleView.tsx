'use client';

import { useState } from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';

export default function ToggleView({ node, editor, updateAttributes }: NodeViewProps) {
  const [open, setOpen] = useState(true);
  const title = node.attrs.title as string;

  return (
    <NodeViewWrapper className="sh-note-toggle">
      <div className="sh-note-toggle__header" contentEditable={false}>
        <button type="button" aria-expanded={open} aria-label={open ? 'Collapse section' : 'Expand section'} onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="sh-note-toggle__chev" data-open={open}>
            <path d="m9 6 6 6-6 6" />
          </svg>
        </button>
        {editor.isEditable
          ? <input aria-label="Section title" placeholder="Toggle section" value={title} onChange={(event) => updateAttributes({ title: event.target.value })} />
          : <span>{title || 'Toggle section'}</span>}
      </div>
      <div hidden={!open}><NodeViewContent className="sh-note-toggle__body" /></div>
    </NodeViewWrapper>
  );
}
