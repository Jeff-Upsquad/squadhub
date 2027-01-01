'use client';
import { useNotesStore } from '../../../stores/notesStore';
import NotePage from './NotePage';
import { useIsMobile } from '../../../hooks/useIsMobile';
import './notes.css';
import '../../../styles/screens/kit.css';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/docs.css';

export default function NotesShell({ desk = false, focus = false, onToggleFocus }: {
  desk?: boolean;
  focus?: boolean;
  onToggleFocus?: () => void;
}) {
  const activeNoteId = useNotesStore((s) => s.activeNoteId);
  const isMobile = useIsMobile();

  if (desk) {
    return (
      <div className="sn-shell" data-note-open={activeNoteId ? 'true' : undefined}>
        {activeNoteId && (
          <NotePage key={activeNoteId} noteId={activeNoteId} desk focus={focus} onToggleFocus={onToggleFocus} />
        )}
      </div>
    );
  }

  if (!isMobile) {
    return (
      <div className="qx qx-pane qx-rail qx-docs">
        <div className="pn">
          {activeNoteId ? <NotePage key={activeNoteId} noteId={activeNoteId} /> : (
            <div className="zn" style={{ margin: 'auto' }}>
              <b>Pick a page</b>Choose one on the left, or make a new one.
              <p><a className="lk1" href="/squadnotes" target="_blank" rel="noopener noreferrer">Open SquadNotes</a></p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Sidebar is rendered by MainLayout's outer module sidebar (same container as
  // Home/Resources) so width/height stay identical across sections.
  return (
    <div className="flex min-h-0 flex-1" data-note-open={activeNoteId ? 'true' : undefined}>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-surface">
        {activeNoteId ? (
          <>
            {/* Phone: the editor replaces the pages list, so it owns a way
                back. Hidden ≥768px by Tailwind, where the sidebar is visible. */}
            <button
              type="button"
              className="sh-note-back md:hidden"
              onClick={() => useNotesStore.getState().setActiveNote(null)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m15 18-6-6 6-6" />
              </svg>
              All pages
            </button>
            <NotePage key={activeNoteId} noteId={activeNoteId} />
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <div className="mb-3 text-[40px] opacity-30">📝</div>
            <h3 className="serif text-[28px] text-[var(--sh-ink)]" style={{ fontFamily: 'var(--font-serif, Plus Jakarta Sans, sans-serif)' }}>
              SquadNotes
            </h3>
            <p className="mt-1 text-[12.5px] text-[var(--sh-ink-3)]">Select a page on the left, or create a new one.</p>
          </div>
        )}
      </div>
    </div>
  );
}
