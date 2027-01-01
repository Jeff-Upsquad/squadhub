'use client';
import { useEffect, useMemo, useState } from 'react';
import { useWorkspaceStore } from '../../../stores/workspaceStore';
import { useNotesStore } from '../../../stores/notesStore';
import {
  useNotesTree,
  useCreateNote,
  useDeleteNote,
  useUpdateNote,
  useNotesTrash,
  useRestoreNote,
} from '../../../hooks/useNotes';
import { flag, QIcon, useDismiss } from '../../../components/qx';
import QDialog from '../../../components/qx/QDialog';
import type { NoteTreeItem } from './types';
import ShareModal from './ShareModal';
import '../../../styles/screens/rail.css';
import '../../../styles/screens/docs.css';
import { askConfirm } from '../../../components/qx/ask';

/** Share, rename and delete, opened under the page's own row. */
function RowMenu({ onShare, onRename, onDelete }: {
  onShare: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="zmn" role="menu">
      <button type="button" role="menuitem" className="mi" onClick={onShare}><span>Share</span></button>
      <button type="button" role="menuitem" className="mi" onClick={onRename}><span>Rename</span></button>
      <button type="button" role="menuitem" className="mi r" onClick={onDelete}><span>Delete</span></button>
    </div>
  );
}

function RenameInput({ title, onDone }: { title: string; onDone: (next: string | null) => void }) {
  const [value, setValue] = useState(title);
  return (
    <input
      autoFocus aria-label="Page name" value={value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onDone(value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onDone(value);
        else if (e.key === 'Escape') { e.stopPropagation(); onDone(null); }
      }}
    />
  );
}

function NoteRow({
  note,
  childrenOf,
  depth,
}: {
  note: NoteTreeItem;
  childrenOf: (parentId: string) => NoteTreeItem[];
  depth: number;
}) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const activeNoteId = useNotesStore((s) => s.activeNoteId);
  const setActiveNote = useNotesStore((s) => s.setActiveNote);
  const pushRecent = useNotesStore((s) => s.pushRecent);
  const expandedIds = useNotesStore((s) => s.expandedIds);
  const toggleExpanded = useNotesStore((s) => s.toggleExpanded);
  const setExpanded = useNotesStore((s) => s.setExpanded);

  const create = useCreateNote(workspaceId);
  const del = useDeleteNote(workspaceId);
  const update = useUpdateNote(workspaceId);

  const [menuOpen, setMenuOpen] = useState(false);
  const rowRef = useDismiss(menuOpen, () => setMenuOpen(false));
  const [renaming, setRenaming] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const kids = childrenOf(note.id);
  const open = expandedIds.has(note.id);
  const isActive = activeNoteId === note.id;

  const openNote = () => {
    setMenuOpen(false);
    setActiveNote(note.id);
    pushRecent(note.id);
  };

  const addChild = () => {
    create.mutate(
      { parent_id: note.id, title: 'Untitled' },
      {
        onSuccess: (child) => {
          setExpanded(note.id, true);
          setActiveNote(child.id);
          pushRecent(child.id);
        },
      },
    );
  };

  const finishRename = (next: string | null) => {
    setRenaming(false);
    const title = next?.trim();
    if (title && title !== note.title) update.mutate({ id: note.id, patch: { title } });
  };

  return (
    <>
      <div ref={rowRef}>
      <div className="nr" data-on={flag(isActive)} style={{ paddingLeft: depth * 15 }}>
        <button
          type="button" className="cv" data-h={flag(!kids.length)} aria-expanded={open}
          aria-label={open ? 'Hide pages inside' : 'Show pages inside'}
          onClick={() => toggleExpanded(note.id)}
        >
          <QIcon n="caret" s={12} />
        </button>
        {renaming ? <RenameInput title={note.title} onDone={finishRename} /> : (
          <>
            <button type="button" className="nm" onClick={openNote} aria-current={isActive ? 'page' : undefined}>
              <span>{note.icon || '📄'}</span>
              <span className="el">{note.title || 'Untitled'}</span>
              {note.visibility === 'shared' && <QIcon n="people" s={14} />}
            </button>
            <span className="ht1">
              <button type="button" className="ic xs" title="Add a page inside" aria-label="Add a page inside" onClick={addChild}><QIcon n="plus" s={14} w={2} /></button>
              <button
                type="button" className="ic xs" title="More" aria-label="More" aria-haspopup="menu" aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <QIcon n="dots" s={14} />
              </button>
            </span>
          </>
        )}
      </div>
      {menuOpen && (
        <RowMenu
          onShare={() => { setMenuOpen(false); setShareOpen(true); }}
          onRename={() => { setMenuOpen(false); setRenaming(true); }}
          onDelete={async () => {
            setMenuOpen(false);
            if (await askConfirm({ title: `Delete “${note.title || 'Untitled'}” and its sub-pages?`, body: 'You can restore it from Trash.' })) {
              del.mutate(note.id);
              if (isActive) setActiveNote(null);
            }
          }}
        />
      )}
      </div>

      {open && kids.map((k) => <NoteRow key={k.id} note={k} childrenOf={childrenOf} depth={depth + 1} />)}

      {shareOpen && workspaceId && (
        <ShareModal noteId={note.id} noteTitle={note.title} workspaceId={workspaceId} onClose={() => setShareOpen(false)} />
      )}
    </>
  );
}

function TrashDialog({ workspaceId, onClose }: { workspaceId: string | undefined; onClose: () => void }) {
  const { data: trash, isLoading } = useNotesTrash(workspaceId);
  const restore = useRestoreNote(workspaceId);
  return (
    <QDialog title="Trash" look="qx-docs" onClose={onClose}>
      {isLoading && <div className="zn" style={{ padding: 30 }}>Loading…</div>}
      {!isLoading && !trash?.length && <div className="zn" style={{ padding: 30 }}>Trash is empty</div>}
      {trash?.map((t) => (
        <div key={t.id} className="pr2">
          <span>{t.icon || '📄'}</span>
          <span className="el">{t.title || 'Untitled'}</span>
          <button type="button" className="pi" style={{ height: 34 }} onClick={() => restore.mutate(t.id)}>Restore</button>
        </div>
      ))}
    </QDialog>
  );
}

/** The list of pages in the module sidebar, also shown while the Docs icon is hovered. */
export default function NotesSidebar() {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id);
  const { data: items, isLoading } = useNotesTree(workspaceId);
  const { data: trash } = useNotesTrash(workspaceId);
  const activeNoteId = useNotesStore((s) => s.activeNoteId);
  const create = useCreateNote(workspaceId);
  const setActiveNote = useNotesStore((s) => s.setActiveNote);
  const pushRecent = useNotesStore((s) => s.pushRecent);
  const setExpanded = useNotesStore((s) => s.setExpanded);
  const [trashOpen, setTrashOpen] = useState(false);

  // Opening a page reveals its sub-pages (and its ancestors) in the list.
  useEffect(() => {
    if (!activeNoteId) return;
    const byId = new Map((items || []).map((item) => [item.id, item]));
    const chain: string[] = [];
    let current = byId.get(activeNoteId);
    while (current) {
      chain.push(current.id);
      current = current.parent_id ? byId.get(current.parent_id) : undefined;
    }
    for (const id of chain) setExpanded(id, true);
  }, [activeNoteId, items, setExpanded]);

  const { roots, childrenOf } = useMemo(() => {
    const list = items || [];
    const byParent = new Map<string | null, NoteTreeItem[]>();
    for (const n of list) {
      const key = n.parent_id;
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key)!.push(n);
    }
    for (const arr of byParent.values()) arr.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    return {
      roots: byParent.get(null) || [],
      childrenOf: (parentId: string) => byParent.get(parentId) || [],
    };
  }, [items]);

  const newPage = () => {
    create.mutate(
      { title: 'Untitled' },
      {
        onSuccess: (note) => {
          setActiveNote(note.id);
          pushRecent(note.id);
        },
      },
    );
  };

  return (
    <div className="qx qx-rail qx-docs side-list">
      <nav className="zs" aria-label="Docs">
        <div className="zsh">
          <h2>Docs{!!items?.length && <i>{items.length}</i>}</h2>
          <button type="button" className="ic sm" title="New page" aria-label="New page" onClick={newPage} disabled={create.isPending}><QIcon n="plus" s={17} w={1.9} /></button>
        </div>
        <div className="zsb">
          {isLoading && <div className="zn" style={{ padding: '40px 10px' }}>Loading…</div>}
          {!isLoading && roots.length === 0 && (
            <div className="zn" style={{ padding: '40px 10px' }}>
              <b>No pages yet</b>
              <button type="button" className="pi k" style={{ marginTop: 10 }} onClick={newPage} disabled={create.isPending}>Create your first page</button>
            </div>
          )}
          {roots.map((n) => <NoteRow key={n.id} note={n} childrenOf={childrenOf} depth={0} />)}
        </div>
        <div className="sbf">
          <button type="button" onClick={() => setTrashOpen(true)}><QIcon n="trash" s={15} /><span style={{ textAlign: 'left' }}>Trash</span><span>{trash?.length || ''}</span></button>
        </div>
      </nav>
      {trashOpen && <TrashDialog workspaceId={workspaceId} onClose={() => setTrashOpen(false)} />}
    </div>
  );
}
