'use client';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { LMS_SHARE_USER_TYPES } from '@squadhub/shared';
import api from '../../../services/api';
import { showToast } from '../../../components/Toast';
import { flag, QAvatar, QIcon, QSegments } from '../../../components/qx';
import QWindow, { QWindowHead } from '../../../components/qx/QWindow';
import { Prop, QDay, QPick } from '../../../components/qx/WindowFields';

type Lesson = { id: string; title: string; blocks?: any[] };
interface Props {
  itemId: string;
  itemTitle: string;
  itemKind: string;
  itemTrack: string;
  lessons: Lesson[];
  initialLessonId?: string | null;
  onClose: () => void;
}

type Scope = 'item' | 'lesson' | 'section';
type PrincipalType = 'user' | 'role' | 'user_type';
type Principal = { type: PrincipalType; id: string; label: string; sub?: string; color?: string };
type Heading = { anchor: string; label: string; level: number; index: number };

function slugifyHeading(text: string, i: number) {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 48);
  return `sec-${i}-${base || 'section'}`;
}
function textOf(node: any): string {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (Array.isArray(node.content)) return node.content.map(textOf).join('');
  return '';
}
function extractHeadings(blocks: any[] | undefined): Heading[] {
  const out: Heading[] = [];
  let i = 0;
  const ordered = (blocks || []).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const walk = (nodes: any[]) => {
    for (const n of nodes || []) {
      if (n?.type === 'heading') {
        const text = textOf(n).trim();
        if (text) {
          out.push({ anchor: slugifyHeading(text, i), label: text, level: n.attrs?.level || 1, index: i });
          i += 1;
        }
      } else if (Array.isArray(n?.content)) {
        walk(n.content);
      }
    }
  };
  for (const b of ordered) {
    if (b.type !== 'text' || !b.text_content) continue;
    walk(b.text_content.content || []);
  }
  return out;
}

function todayLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function SendTaskModal({ itemId, itemTitle, itemKind, itemTrack, lessons, initialLessonId, onClose }: Props) {
  const qc = useQueryClient();
  const isCourse = itemKind === 'course';

  const [scope, setScope] = useState<Scope>(initialLessonId ? 'lesson' : 'item');
  const [lessonId, setLessonId] = useState<string>(initialLessonId || lessons[0]?.id || '');
  const [sectionAnchor, setSectionAnchor] = useState<string>('');
  const [dueDate, setDueDate] = useState<string>(todayLocal());
  const [autoResend, setAutoResend] = useState(false);
  const [principals, setPrincipals] = useState<Principal[]>([]);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'people' | 'roles' | 'user_types'>('people');
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);

  const activeLesson = lessons.find((l) => l.id === lessonId) || lessons[0];
  const headings = useMemo(() => extractHeadings(activeLesson?.blocks), [activeLesson]);
  const activeHeading = headings.find((h) => h.anchor === sectionAnchor) || null;

  const kindWord = itemTrack === 'knowledge' ? 'Knowledge Doc' : itemTrack === 'sop' ? 'SOP' : isCourse ? 'Course' : 'Post';

  const derivedTitle = useMemo(() => {
    if (scope === 'item') return itemTitle;
    if (scope === 'lesson') return activeLesson?.title || itemTitle;
    return activeHeading?.label || activeLesson?.title || itemTitle;
  }, [scope, itemTitle, activeLesson, activeHeading]);
  const effectiveTitle = titleTouched ? title : derivedTitle;

  // Prefill recipients from the item's current shares (users, roles, user types).
  const { data: shares } = useQuery({
    queryKey: ['lms-collab-send-shares', itemId],
    queryFn: async () => (await api.get(`/lms/collab/items/${itemId}/shares`)).data.data as any[],
  });
  useEffect(() => {
    if (!shares || principals.length) return;
    const mapped = shares.map((s) => {
      if (s.principal_type === 'user_type') {
        return {
          type: 'user_type' as PrincipalType,
          id: s.user_type || s.principal_id,
          label: s.user_type ? (LMS_SHARE_USER_TYPES.find((t) => t.value === s.user_type)?.label || s.user_type) : 'User type',
          sub: 'User type',
          color: LMS_SHARE_USER_TYPES.find((t) => t.value === s.user_type)?.color,
        };
      }
      return {
        type: s.principal_type as PrincipalType,
        id: s.principal_id,
        label: s.principal_type === 'user' ? (s.user?.display_name || s.user?.email || 'Unknown') : (s.role?.name || 'Role'),
        sub: s.principal_type === 'user' ? s.user?.email ?? undefined : 'Role',
        color: s.principal_type === 'role' ? s.role?.color ?? undefined : undefined,
      };
    });
    if (mapped.length) setPrincipals(mapped);
  }, [shares, principals.length]);

  const { data: usersRes, isFetching: findingUsers } = useQuery({
    queryKey: ['lms-collab-send-users', q],
    queryFn: () => api.get(`/lms/collab/principals/users?q=${encodeURIComponent(q)}`).then((r) => r.data),
    enabled: tab === 'people',
  });
  const users: { id: string; display_name: string | null; email: string | null }[] = usersRes?.data || [];

  const { data: rolesRes } = useQuery({
    queryKey: ['lms-collab-send-roles'],
    queryFn: () => api.get('/lms/collab/principals/roles').then((r) => r.data),
    enabled: tab === 'roles',
  });
  const roles: { id: string; name: string; color: string | null }[] = rolesRes?.data || [];

  const takenIds = useMemo(() => new Set(principals.map((p) => `${p.type}:${p.id}`)), [principals]);
  function add(p: Principal) {
    setPrincipals((prev) => (prev.some((x) => x.type === p.type && x.id === p.id) ? prev : [...prev, p]));
  }
  function remove(i: number) {
    setPrincipals((prev) => prev.filter((_, idx) => idx !== i));
  }

  const send = useMutation({
    mutationFn: () =>
      api.post(`/lms/collab/items/${itemId}/task-sends`, {
        scope,
        lesson_id: scope === 'item' ? null : lessonId,
        section: scope === 'section' && activeHeading
          ? { anchor: activeHeading.anchor, label: activeHeading.label, index: activeHeading.index }
          : null,
        title: effectiveTitle.trim(),
        due_date: dueDate ? new Date(dueDate).toISOString() : null,
        auto_resend: autoResend,
        principals: principals.map((p) => ({ type: p.type, id: p.id })),
      }),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ['lms-collab-send-shares', itemId] });
      showToast(`Sent as a task to ${res?.data?.data?.recipientCount ?? 0} ${res?.data?.data?.recipientCount === 1 ? 'person' : 'people'}.`, 'success');
      onClose();
    },
    onError: (e: any) => showToast(e?.response?.data?.error || 'Failed to send', 'error'),
  });

  const canSend =
    principals.length > 0 &&
    effectiveTitle.trim().length > 0 &&
    (scope === 'item' || !!lessonId) &&
    (scope !== 'section' || !!activeHeading);

  const word = isCourse ? 'lesson' : 'page';
  const Word = isCourse ? 'Lesson' : 'Page';
  const foundUsers = users.filter((u) => !takenIds.has(`user:${u.id}`)).slice(0, 20);
  const groups: Principal[] = tab === 'roles'
    ? roles.map((r) => ({ type: 'role', id: r.id, label: r.name, sub: 'Role', color: r.color || undefined }))
    : LMS_SHARE_USER_TYPES.map((t) => ({ type: 'user_type', id: t.value, label: t.label, sub: 'User type', color: t.color }));
  const openGroups = groups.filter((g) => !takenIds.has(`${g.type}:${g.id}`));

  return (
    <QWindow label="Send as task" width={560} onClose={onClose} locked={send.isPending}>
      <QWindowHead title="Send as task" onClose={() => { if (!send.isPending) onClose(); }} />
      <div className="gw-l2" style={{ marginTop: 0 }}>What to send</div>
      <QSegments<Scope> label="What to send" value={scope} onChange={setScope}
        options={[{ key: 'item', label: `Whole ${kindWord === 'SOP' ? 'SOP' : kindWord.toLowerCase()}` }, { key: 'lesson', label: Word }, { key: 'section', label: 'Section' }]} />
      <div className="gw-ps" style={{ gridTemplateColumns: 'minmax(0,1fr)', marginTop: 12 }}>
        {scope !== 'item' && (
          <Prop label={Word}>
            <QPick label={Word} value={lessonId || null} placeholder={`Choose a ${word}`} options={lessons.map((l) => ({ key: l.id, label: l.title || 'Untitled' }))}
              onChange={(id) => { setLessonId(id); setSectionAnchor(''); }} />
          </Prop>
        )}
        {scope === 'section' && headings.length > 0 && (
          <Prop label="Section">
            <QPick label="Section" value={sectionAnchor || null} placeholder="Choose a section"
              options={headings.map((h) => ({ key: h.anchor, label: `${'\u2003'.repeat(Math.max(0, h.level - 1))}${h.label}` }))} onChange={setSectionAnchor} />
          </Prop>
        )}
        <Prop label="Task title"><input type="text" aria-label="Task title" value={effectiveTitle} onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }} /></Prop>
        <Prop label="Due date">
          <div className="gw-dt">
            <QDay label="Due date" placeholder="No due date" value={dueDate || null} onChange={(day) => setDueDate(day || '')} />
            {dueDate && <button type="button" className="ic xs" title="Clear due date" aria-label="Clear due date" onClick={() => setDueDate('')}><QIcon n="close" s={13} w={2.2} /></button>}
          </div>
        </Prop>
        <Prop label="Auto-resend">
          <button type="button" className="gw-tog" role="switch" aria-checked={autoResend} aria-label="Auto-resend when this content is updated" data-on={flag(autoResend)} onClick={() => setAutoResend((v) => !v)} />
          <span style={{ marginLeft: 12, color: 'var(--dim)' }}>When this content is updated</span>
        </Prop>
      </div>
      {scope === 'section' && headings.length === 0 && (
        <p className="gw-e" role="alert">No headings found on this {word}. Add a heading to send a section, or send the whole {word}.</p>
      )}

      <div className="gw-l2">Send to</div>
      <QSegments label="Send to" value={tab} onChange={setTab}
        options={[{ key: 'people', label: 'People' }, { key: 'roles', label: 'Roles' }, { key: 'user_types', label: 'User types' }]} />
      {tab === 'people' ? (
        <div className="mw" style={{ display: 'block', marginTop: 10 }}>
          <label className="gw-in"><QIcon n="search" s={16} w={2} />
            <input type="text" aria-label="Search people" placeholder="Search people by name or email" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && foundUsers[0] && q && !findingUsers) { const u = foundUsers[0]; add({ type: 'user', id: u.id, label: u.display_name || u.email || 'Unknown', sub: u.email || undefined }); setQ(''); } }} />
          </label>
          {q && (
            <div className="mn l gw-mx" style={{ width: '100%' }}>
              {foundUsers.map((u) => {
                const label = u.display_name || u.email || 'Unknown';
                return (
                  <button key={u.id} type="button" className="mi" title={u.email || undefined} onClick={() => { add({ type: 'user', id: u.id, label, sub: u.email || undefined }); setQ(''); }}>
                    <QAvatar small name={label} seed={u.id} /><span className="el" style={{ flex: 1 }}>{label}</span><QIcon n="plus" s={15} w={2} />
                  </button>
                );
              })}
              {!foundUsers.length && <p className="gw-no">{findingUsers ? 'Searching…' : 'No people found'}</p>}
            </div>
          )}
        </div>
      ) : (
        <div className="gw-add">
          {openGroups.map((g) => (
            <button key={g.id} type="button" className="pi i" title={`Add ${g.label}`} onClick={() => add(g)}><u style={{ background: g.color || '#9CA3AF' }} />{g.label}<QIcon n="plus" s={14} w={2} /></button>
          ))}
          {!openGroups.length && <p className="gw-no">{groups.length ? 'All added' : 'No roles'}</p>}
        </div>
      )}
      {principals.length > 0 && (
        <div className="gw-li" style={{ marginTop: 8, maxHeight: 190 }}>
          {principals.map((p, i) => (
            <div key={`${p.type}:${p.id}`} className="gw-i" style={{ minHeight: 50 }}>
              {p.type === 'user' ? <QAvatar small name={p.label} seed={p.id} /> : <u style={{ margin: '0 8px', background: p.color || '#6B7280' }} />}
              <div><b className="el">{p.label}</b></div>
              {p.sub && <small>{p.sub}</small>}
              <button type="button" className="ic sm" title="Remove" aria-label={`Remove ${p.label}`} onClick={() => remove(i)}><QIcon n="close" s={14} w={2} /></button>
            </div>
          ))}
        </div>
      )}
      <footer className="gw-f">
        <span style={{ maxWidth: 300, lineHeight: '18px' }}>Roles &amp; user types cover their current &amp; future members.</span>
        <button type="button" className="pi" disabled={send.isPending} onClick={onClose}>Cancel</button>
        <button type="button" className="pi k" disabled={!canSend || send.isPending} onClick={() => send.mutate()}>{send.isPending ? 'Sending…' : 'Send'}</button>
      </footer>
    </QWindow>
  );
}
