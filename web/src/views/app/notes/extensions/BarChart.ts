import { Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import BarChartView from '../nodeviews/BarChartView';

export const BarChart = Node.create({
  name: 'barChart',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      data: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-values') ?? '',
        renderHTML: ({ data }) => ({ 'data-values': data }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-note-chart]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['figure', { ...HTMLAttributes, 'data-note-chart': '' }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BarChartView);
  },
});
