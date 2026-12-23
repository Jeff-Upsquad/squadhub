import { create } from 'zustand';

interface HomeUndo { id: number; text: string; undo: () => void }

// The last reversible move or snooze made on My Home, shown as one "Undo" bar.
export const useHomeUndo = create<{ last: HomeUndo | null }>(() => ({ last: null }));

let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;

export function dismissHomeUndo() {
  clearTimeout(timer);
  useHomeUndo.setState({ last: null });
}

export function offerHomeUndo(text: string, undo: () => void) {
  clearTimeout(timer);
  useHomeUndo.setState({ last: { id: nextId++, text, undo } });
  timer = setTimeout(dismissHomeUndo, 7000);
}
