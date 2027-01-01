import { useNotesStore } from '@/stores/notesStore';
import { readNoteLink } from '@/views/app/notes/noteLink';
import { layerOpen } from './NotesLayers';

// Keeps the browser's Back in step with the open note, so Back (and Android's
// back button) goes from a note to the list instead of leaving SquadNotes.
//
// Each history entry carries its trail: what was open at every step from the
// list to here, with LIST standing for the list itself.

const LIST = '';
const KEY = 'squadNotesTrail';

let stepping = false;

const trailHere = (): string[] | null => {
  const trail = window.history.state?.[KEY];
  return Array.isArray(trail) && trail.length ? trail : null;
};

function write(how: 'pushState' | 'replaceState', trail: string[]) {
  const url = new URL(window.location.href);
  const id = trail[trail.length - 1];
  if (id === LIST) url.searchParams.delete('note');
  else url.searchParams.set('note', id);
  // The router's own state has to stay on the entry.
  window.history[how]({ ...window.history.state, [KEY]: trail }, '', url);
}

/** Go up to a parent note, or to the list. Never leaves the note behind it in Back. */
export function stepOut(id: string | null) {
  stepping = true;
  useNotesStore.getState().setActiveNote(id);
  stepping = false;
}

/** Start following the open note. Returns a function that stops. */
export function followNotes() {
  const { getState, subscribe } = useNotesStore;
  let restoring = false;

  const linked = readNoteLink(window.location.search, 'note');
  if (!trailHere()) {
    write('replaceState', [LIST]);
    // Opened from a link: put the list behind the note.
    if (linked) write('pushState', [LIST, linked]);
  }
  getState().setActiveNote(linked);

  const unsubscribe = subscribe((state, previous) => {
    if (restoring || state.activeNoteId === previous.activeNoteId) return;
    const id = state.activeNoteId ?? LIST;
    const trail = trailHere() ?? [LIST];
    const seen = trail.lastIndexOf(id);
    if (seen === trail.length - 1) return;
    if (seen >= 0) window.history.go(seen - trail.length + 1);
    else if (stepping) write('replaceState', [...trail.slice(0, -1), id]);
    else write('pushState', [...trail, id]);
  });

  const onBack = () => {
    const id = readNoteLink(window.location.search, 'note');
    const open = getState().activeNoteId;
    if (id === open) return;
    if (open && layerOpen()) {
      // Back closes what is on top first, and the note stays.
      write('pushState', [...(trailHere() ?? [LIST]), open]);
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return;
    }
    restoring = true;
    getState().setActiveNote(id);
    restoring = false;
  };
  window.addEventListener('popstate', onBack);

  return () => {
    unsubscribe();
    window.removeEventListener('popstate', onBack);
  };
}
