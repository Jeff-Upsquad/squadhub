// One task thread, oldest first: comments, voice notes and the change history.

export type TaskFeedEntry<C, V, A> = { id: string; at: string; comment?: C; audio?: V; activity?: A };

type ActivityLike = { id: string; event_type: string; new_value: unknown; created_at: string };

export function buildTaskFeed<
  C extends { id: string; created_at: string },
  V extends { id: string; uploaded_at: string; file_name: string },
  A extends ActivityLike,
>(comments: C[], voiceNotes: V[], activity: A[]): TaskFeedEntry<C, V, A>[] {
  // The history repeats every comment, and logs a voice note as an attachment.
  // Both already show in full, so their history lines are left out.
  const voiceNames = new Set(voiceNotes.map((v) => v.file_name));
  const changes = activity.filter((a) => a.event_type !== 'comment'
    && !(a.event_type === 'attachment_added' && voiceNames.has((a.new_value as { name?: string } | null)?.name ?? '')));
  return [
    ...changes.map((a) => ({ id: a.id, at: a.created_at, activity: a })),
    ...comments.map((c) => ({ id: c.id, at: c.created_at, comment: c })),
    ...voiceNotes.map((v) => ({ id: v.id, at: v.uploaded_at, audio: v })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
