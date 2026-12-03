import { Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import ToggleView from '../nodeviews/ToggleView';

export const ToggleSection = Node.create({
  name: 'toggleSection',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      title: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-title') ?? '',
        renderHTML: ({ title }) => ({ 'data-title': title }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-note-toggle]', contentElement: '[data-toggle-content]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-note-toggle': '' },
      ['div', {}, node.attrs.title || 'Toggle section'],
      ['div', { 'data-toggle-content': '' }, 0]];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleView);
  },
});
