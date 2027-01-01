'use client';
import { useState } from 'react';
import type { LmsAccessLevel, LmsItemComment } from '@squadhub/shared';
import { useCommentMutations, useLmsComments } from '../../../hooks/useLmsCollab';
import { flag, QAvatar, QIcon } from '../../../components/qx';

/** Staff-only comments on a resource. Contributors and admins can also resolve and delete. */
export default function ResourceComments({ itemId, access, onClose }: { itemId: string; access: LmsAccessLevel; onClose: () => void }) {
  const { data } = useLmsComments(itemId, true);
  const { post, resolve, remove } = useCommentMutations(itemId);
  const [draft, setDraft] = useState('');
  const canModerate = access === 'contributor' || access === 'admin';
  const comments = data || [];
  const resolved = comments.filter((c) => c.resolved_at);

  const row = (c: LmsItemComment) => (
    <div key={c.id} className="cm" data-r={flag(!!c.resolved_at)}>
      <QAvatar name={c.author?.display_name || 'Unknown'} seed={c.author?.id || c.id} small />
      <div>
        <b>{c.author?.display_name || 'Unknown'}</b><small>{new Date(c.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small>
        <p>{c.body}</p>
        {canModerate && (
          <span className="cma">
            <button type="button" onClick={() => resolve.mutate({ id: c.id, resolved: !c.resolved_at })}>{c.resolved_at ? 'Reopen' : 'Resolve'}</button>
            <button type="button" onClick={() => remove.mutate(c.id)}>Delete</button>
          </span>
        )}
      </div>
    </div>
  );

  return (
    <aside className="cp" aria-label="Comments">
      <header>
        <h2>Comments</h2>
        <button type="button" className="ic" title="Close" aria-label="Close" onClick={onClose}><QIcon n="close" s={16} w={2} /></button>
      </header>
      <div className="sc">
        <p className="cmn">Only staff see these.</p>
        {comments.filter((c) => !c.resolved_at).map(row)}
        {resolved.length > 0 && <h3>Resolved</h3>}
        {resolved.map(row)}
        {data && comments.length === 0 && <div className="zn"><b>No comments yet</b>Start with a question or a note.</div>}
      </div>
      <label>
        <textarea
          rows={1} placeholder="Write a comment and press Enter" aria-label="Write a comment" value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            const body = draft.trim();
            if (!body || post.isPending) return;
            // The words come back if they could not be saved.
            post.mutate(body, { onError: () => setDraft((now) => now || body) });
            setDraft('');
          }}
        />
      </label>
    </aside>
  );
}
