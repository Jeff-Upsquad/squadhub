import { useEffect, useRef, useState, type ReactNode } from 'react';
import { moveKey } from '../../../lib/topPriorityOrder';

interface Item { key: string; label: string; render: (index: number) => ReactNode }

const DRAG_START_PX = 5;

/**
 * Rows that can be dragged into a new order. A mouse can drag the row itself;
 * touch drags by the grip, so swiping a row still scrolls the page. The grip
 * also takes the up and down arrow keys.
 */
export default function ReorderList({ items, onReorder }: { items: Item[]; onReorder: (keys: string[]) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ key: string; order: string[] } | null>(null);
  const justDragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const keys = items.map((i) => i.key);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const shown = drag
    ? [...drag.order.filter((k) => byKey.has(k)), ...keys.filter((k) => !drag.order.includes(k))].map((k) => byKey.get(k)!)
    : items;
  const canMove = items.length > 1;

  const onPointerDown = (key: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    justDragged.current = false;
    const target = e.target as HTMLElement;
    // Portaled dialogs bubble here through React without being inside the row.
    if (!canMove || e.button !== 0 || !e.currentTarget.contains(target)) return;
    const onGrip = !!target.closest('.op-grip');
    if (!onGrip && (e.pointerType !== 'mouse' || target.closest('button:not(.op-rank), a, input, textarea, .dy-days'))) return;

    stop.current?.();
    const { pointerId, clientY: startY } = e;
    let order = keys;
    let moving = false;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!moving) {
        if (Math.abs(ev.clientY - startY) < DRAG_START_PX) return;
        moving = true;
      }
      ev.preventDefault();
      const rows = [...(root.current?.children ?? [])] as HTMLElement[];
      const above = rows.filter((row) => {
        if (row.dataset.key === key) return false;
        const box = row.getBoundingClientRect();
        return box.top + box.height / 2 < ev.clientY;
      }).length;
      order = moveKey(order, key, above);
      setDrag({ key, order });
    };
    const end = (save: boolean) => {
      stop.current?.();
      if (!moving) return;
      // The browser still sends a click after the drop; it must not open the task.
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 0);
      if (save && order.join() !== keys.join()) onReorder(order);
      setDrag(null);
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === pointerId) end(true); };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) end(false); };
    const esc = (ev: KeyboardEvent) => { if (moving && ev.key === 'Escape') { ev.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', esc, true);
    stop.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', esc, true);
      stop.current = null;
    };
  };

  const onGripKey = (key: string, index: number) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = index + step;
    if (to < 0 || to >= keys.length) return;
    const grip = e.currentTarget;
    onReorder(moveKey(keys, key, to));
    requestAnimationFrame(() => grip.focus());
  };

  return (
    <div ref={root} className="op-order" data-dragging={!!drag || undefined}
      onClickCapture={(e) => { if (justDragged.current) { e.stopPropagation(); e.preventDefault(); } }}>
      {shown.map((item, i) => (
        <div key={item.key} data-key={item.key} className="op-slot" data-moving={drag?.key === item.key || undefined} onPointerDown={onPointerDown(item.key)}>
          {item.render(i)}
          {canMove && (
            <button type="button" className="op-grip" title="Drag to reorder" aria-label={`Reorder ${item.label}. Use the up and down arrow keys.`} onKeyDown={onGripKey(item.key, i)}>
              <span aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
