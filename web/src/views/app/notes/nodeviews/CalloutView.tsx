import { NodeViewWrapper, NodeViewContent, type NodeViewProps } from '@tiptap/react';
import { askValue } from '../../../../components/qx/ask';

export default function CalloutView({ node, updateAttributes, editor }: NodeViewProps) {
  const emoji = (node.attrs.emoji as string) || '💡';
  return (
    <NodeViewWrapper className="sh-note-callout">
      <button
        type="button"
        contentEditable={false}
        className="sh-note-callout__emoji"
        aria-label="Callout icon"
        data-default={emoji === '💡' || undefined}
        disabled={!editor.isEditable}
        onClick={async () => {
          const next = await askValue({ title: 'Callout icon', value: emoji, placeholder: 'An emoji', allowEmpty: true });
          if (next !== null) updateAttributes({ emoji: next.trim() || '💡' });
        }}
      >
        {emoji}
      </button>
      <NodeViewContent className="sh-note-callout__body" />
    </NodeViewWrapper>
  );
}
