'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Task, TaskAttachment } from '@squadhub/shared';
import MentionPicker from '../../../components/MentionPicker';
import { useTaskComments, type TaskActivityEntry } from '../../../hooks/useTasks';
import { linkifyText } from '../../../lib/linkify';
import { buildTaskFeed, type TaskFeedEntry } from '../../../lib/taskFeed';
import { sourceFromComment, useConvertToTaskStore } from '../../../stores/convertToTaskStore';
import { useAuthStore } from '../../../stores/authStore';
import { AudioAttachmentPlayer, VoiceNoteRecorder } from './TaskVoiceNotes';
import { PanelIcon } from './taskPanelUi';
import { avatarColor, initialOf } from './taskPeople';

// The right-hand column of the desktop task panel: comments, voice notes and the
// quieter activity lines in one thread by day, oldest first and opened at the
// newest, with the composer pinned below. On phones the thread is the last card of
// the page, under the same composer.

type Person = { id?: string; display_name?: string | null; email?: string | null };
type TaskComment = NonNullable<ReturnType<typeof useTaskComments>['data']>[number];
type Entry = TaskFeedEntry<TaskComment, TaskAttachment, TaskActivityEntry> & { who?: Person | null };

const nameOf = (p?: Person | null) => p?.display_name || p?.email || '';
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fullStamp = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function dayLabel(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const back = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  if (back === 0) return 'Today';
  if (back === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

export default function TaskPanelComments({
  task, spaceId, canEdit, comments, voiceNotes, highlightId,
  activity, renderActivity,
  text, mentions, onText, onSend, sending, onAttach, onVoiceSaved, phoneTimer,
}: {
  task: Task;
  spaceId?: string | null;
  canEdit: boolean;
  comments: TaskComment[];
  voiceNotes: TaskAttachment[];
  highlightId: string | null;
  activity: TaskActivityEntry[];
  renderActivity: (entry: TaskActivityEntry) => { icon: string; body: ReactNode };
  text: string;
  mentions: string[];
  onText: (text: string, mentions: string[]) => void;
  onSend: () => void;
  sending: boolean;
  onAttach: (files: FileList) => void;
  onVoiceSaved: () => void;
  /** Set (even to nothing) on phones: the thread is then a card in the page and
   *  the composer a bar below it, sharing its row with this timer button. */
  phoneTimer?: ReactNode;
}) {
  const phone = phoneTimer !== undefined;
  const me = useAuthStore((s) => s.user) as Person | null;
  const openConvertToTask = useConvertToTaskStore((s) => s.open);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const startVoiceRef = useRef<(() => void) | null>(null);
  // Phones: the composer is one line until it is touched, then shows its tools.
  const footRef = useRef<HTMLDivElement>(null);
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    if (!phone || !writing) return undefined;
    const away = (e: PointerEvent) => { if (!footRef.current?.contains(e.target as Node)) setWriting(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [phone, writing]);

  const days = useMemo(() => {
    const people = [me, task.creator, ...(task.assignees || []), ...comments.map((c) => c.user)] as (Person | null | undefined)[];
    const entries: Entry[] = buildTaskFeed(comments, voiceNotes, activity).map((e) => ({
      ...e,
      who: e.comment ? e.comment.user as Person | null : e.audio ? people.find((p) => p?.id && p.id === e.audio!.uploaded_by) : null,
    }));
    const groups: { day: string; items: Entry[] }[] = [];
    for (const e of entries) {
      const day = dayLabel(e.at);
      if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
      groups.at(-1)!.items.push(e);
    }
    return groups;
  }, [comments, voiceNotes, activity, me, task.creator, task.assignees]);
  const total = days.reduce((n, g) => n + g.items.length, 0);
  const lastId = days.at(-1)?.items.at(-1)?.id;
  const lastCommentId = days.flatMap((g) => g.items).filter((e) => e.comment).at(-1)?.id;

  // Stay on the newest entry until the reader scrolls up. Only an upward move
  // counts: content arriving below also leaves the box short of its end.
  const atEnd = useRef(true);
  const lastTop = useRef(0);
  useLayoutEffect(() => { atEnd.current = true; setMenuFor(null); }, [task.id]);
  const justSent = useRef(false);
  useLayoutEffect(() => {
    if (phone) {
      // The page is what scrolls: only move it for the reader's own comment.
      const page = footRef.current?.parentElement;
      if (justSent.current && page) page.scrollTop = page.scrollHeight;
      justSent.current = false;
      return;
    }
    if (atEnd.current && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [task.id, total, lastId, phone]);

  const send = () => {
    if (!text.trim() || sending) return;
    atEnd.current = true;
    justSent.current = true;
    onSend();
  };
  const insertMention = () => {
    const el = fieldRef.current?.querySelector('textarea');
    if (!el) return;
    el.focus();
    const needsSpace = el.value.length > 0 && !/\s$/.test(el.value.slice(0, el.selectionStart ?? el.value.length));
    // execCommand keeps React's onChange + the picker's @-detection in the loop.
    document.execCommand('insertText', false, needsSpace ? ' @' : '@');
  };

  const thread = (
    <>
      <div className="tx-sh">
        <h3>{phone ? 'Comments' : 'Comments & activity'}</h3>
        {comments.length > 0 && <span className="tx-n">{phone ? comments.length : `${comments.length} comment${comments.length === 1 ? '' : 's'}`}</span>}
      </div>
      <div
        ref={boxRef}
        className="tx-scr tx-th"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) atEnd.current = true;
          else if (el.scrollTop < lastTop.current) atEnd.current = false;
          lastTop.current = el.scrollTop;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && menuFor) { e.stopPropagation(); setMenuFor(null); }
        }}
      >
        {menuFor && <div className="tx-mb" onClick={() => setMenuFor(null)} />}
        {total === 0 && <p className="tx-none">No comments or activity yet.</p>}
        {days.map((g) => (
          <section key={g.day} className="tx-dg" aria-label={g.day}>
            <h4><span>{g.day}</span></h4>
            {g.items.map((e) => e.activity ? (
              <ActivityLine key={e.id} entry={e.activity} render={renderActivity} />
            ) : (
              <article key={e.id} className="tx-cm" data-comment-id={e.comment ? e.id : undefined} data-linked={highlightId === e.id || undefined}>
                <span className="tx-av" style={{ background: avatarColor(e.who?.id || e.who?.email) }} aria-hidden>{initialOf(nameOf(e.who) || 'Voice')}</span>
                <div className="tx-cm-main">
                  <div className="tx-h">
                    <b>{nameOf(e.who) || 'Voice note'}</b>
                    <span className="t-num" title={fullStamp(e.at)}>{clock(e.at)}</span>
                  </div>
                  {e.comment && <p>{linkifyText(e.comment.content)}</p>}
                  {e.audio && <AudioAttachmentPlayer attachment={e.audio} canEdit={canEdit} taskId={task.id} />}
                </div>
                {e.comment && (
                  <div className="tx-mo" data-open={menuFor === e.id || undefined}>
                    <button type="button" className="tx-ib" aria-label="Comment options" aria-haspopup="menu" aria-expanded={menuFor === e.id} onClick={() => setMenuFor(menuFor === e.id ? null : e.id)}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="12" cy="5" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="12" cy="19" r="1.7" /></svg>
                    </button>
                    {menuFor === e.id && (
                      <div className="tx-mn" role="menu" data-up={(e.id === lastCommentId && total > 1) || undefined}>
                        <button type="button" role="menuitem" onClick={() => { setMenuFor(null); openConvertToTask(sourceFromComment(e.comment!, task, spaceId)); }}>
                          <PanelIcon d="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9 12l2 2 4-4" size={16} weight={1.8} />Convert to task
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            ))}
          </section>
        ))}
      </div>
    </>
  );
  const composer = (
      <div className="tx-foot" ref={footRef} data-writing={(writing || !!text) || undefined}>
        {canEdit && <VoiceNoteRecorder taskId={task.id} onUploaded={() => { atEnd.current = true; onVoiceSaved(); }} startRef={startVoiceRef} hideIdle />}
        <div className="tx-cp" ref={fieldRef} onFocus={phone ? () => setWriting(true) : undefined}>
          <MentionPicker
            value={text}
            mentions={mentions}
            onChange={onText}
            onSubmit={send}
            multiline
            rows={phone ? 1 : 2}
            placeholder={phone ? 'Write a comment' : 'Leave a comment, @ to mention'}
            className="tx-cp-field"
          />
          <div className="tx-r">
            <button type="button" className="tx-ib" title="Mention someone" aria-label="Mention someone" onMouseDown={(e) => e.preventDefault()} onClick={insertMention}>
              <PanelIcon d="M15.6 12a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0zv1.4a2.6 2.6 0 005.2 0V12a8.8 8.8 0 10-3.5 7" size={17} weight={1.8} />
            </button>
            {canEdit && (
              <>
                <button type="button" className="tx-ib" title="Attach file" aria-label="Attach file" onClick={() => fileRef.current?.click()}>
                  <PanelIcon d="M20 11.5l-7.8 7.8a4.6 4.6 0 01-6.5-6.5l8.2-8.2a3 3 0 014.3 4.3l-8.2 8.2a1.5 1.5 0 01-2.1-2.1l7.5-7.5" size={17} weight={1.8} />
                </button>
                <input ref={fileRef} type="file" multiple hidden onChange={(e) => { if (e.target.files?.length) onAttach(e.target.files); e.target.value = ''; }} />
                <button type="button" className="tx-ib" title="Record voice note" aria-label="Record voice note" onClick={() => startVoiceRef.current?.()}>
                  <PanelIcon d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.5 11a6.5 6.5 0 0013 0M12 17.5V21" size={17} weight={1.8} />
                </button>
              </>
            )}
            {!phone && (
              <>
                <small>⌘↵</small>
                <button type="button" className="tx-sd" data-ready={text.trim() ? 'true' : undefined} disabled={!text.trim() || sending} onClick={send}>
                  Send<PanelIcon d="M5 12h14M13 6l6 6-6 6" size={13} weight={2.2} />
                </button>
              </>
            )}
          </div>
        </div>
        {phone && (text.trim() ? (
          <button type="button" className="tx-send" aria-label="Send comment" disabled={sending} onClick={send}><PanelIcon d="M12 19V5M5.5 11.5 12 5l6.5 6.5" size={20} weight={2.2} /></button>
        ) : phoneTimer)}
      </div>
  );

  if (phone) return <><section className="tx-card tx-side" aria-label="Comments and activity">{thread}</section>{composer}</>;
  return <section className="tx-card tx-side" aria-label="Comments and activity">{thread}{composer}</section>;
}

function ActivityLine({ entry, render }: { entry: TaskActivityEntry; render: (entry: TaskActivityEntry) => { icon: string; body: ReactNode } }) {
  const { icon, body } = render(entry);
  return (
    <div className="tx-log">
      <span className="tx-log-ic" aria-hidden>{icon}</span>
      <span className="tx-log-body">{body}</span>
      <span className="t-num" title={fullStamp(entry.created_at)}>{clock(entry.created_at)}</span>
    </div>
  );
}
