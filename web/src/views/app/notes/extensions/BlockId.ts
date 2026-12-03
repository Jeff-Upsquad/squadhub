import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

/** Give each top-level block an ID that travels with the editor document. */
export const BlockId = Extension.create({
  name: 'squadNoteBlockId',

  addGlobalAttributes() {
    return [{
      types: ['paragraph', 'heading', 'blockquote', 'codeBlock', 'horizontalRule',
        'bulletList', 'orderedList', 'taskList', 'image', 'callout', 'pageLink',
        'bookmark', 'embed', 'fileAttachment', 'toggleSection', 'table', 'barChart'],
      attributes: { blockId: { default: null, rendered: false } },
    }];
  },

  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction(transactions, _oldState, state) {
        if (!transactions.some(transaction => transaction.docChanged)) return null;

        const seen = new Set<string>();
        const transaction = state.tr;
        state.doc.forEach((node, position) => {
          const blockId = node.attrs.blockId;
          if (blockId === undefined) return;
          if (typeof blockId === 'string' && !seen.has(blockId)) {
            seen.add(blockId);
            return;
          }
          const id = globalThis.crypto.randomUUID();
          seen.add(id);
          transaction.setNodeMarkup(position, undefined, { ...node.attrs, blockId: id });
        });

        return transaction.docChanged ? transaction : null;
      },
    })];
  },
});
