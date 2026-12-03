'use client';

import { useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';

export default function BarChartView({ node, editor, updateAttributes }: NodeViewProps) {
  const [editing, setEditing] = useState(!node.attrs.data);
  const rows: { label: string; value: number }[] = [];
  for (const line of String(node.attrs.data).split('\n')) {
    const separator = line.lastIndexOf(',');
    if (separator === -1) continue;
    const label = line.slice(0, separator).trim();
    const rawValue = line.slice(separator + 1).trim();
    const value = Number(rawValue);
    if (label && rawValue && Number.isFinite(value)) rows.push({ label, value });
  }
  const largest = rows.reduce((max, row) => Math.max(max, Math.abs(row.value)), 1);

  return (
    <NodeViewWrapper className="sh-note-chart" contentEditable={false}>
      <header>
        <strong>Bar chart</strong>
        {editor.isEditable && <button type="button" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit data'}</button>}
      </header>
      {editor.isEditable && editing && (
        <label>
          One label and value per line, separated by a comma
          <textarea rows={4} value={node.attrs.data} onChange={(event) => updateAttributes({ data: event.target.value })} placeholder={'Design, 12\nDevelopment, 24'} />
        </label>
      )}
      {rows.length > 0 && <ul aria-label="Chart values">
        {rows.map(({ label, value }, index) => (
          <li key={index}>
            <span>{label}</span>
            <span className="sh-note-chart__track" aria-hidden="true">
              <span className={value < 0 ? 'is-negative' : undefined} style={{ width: `${Math.abs(value) / largest * 100}%` }} />
            </span>
            <strong>{value}</strong>
          </li>
        ))}
      </ul>}
      {rows.length === 0 && (!editing || !editor.isEditable) && <p>No chart data</p>}
    </NodeViewWrapper>
  );
}
