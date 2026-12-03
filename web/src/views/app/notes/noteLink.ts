export function readNoteLink(search: string, key: string): string | null {
  const noteId = new URLSearchParams(search).get(key);
  return noteId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(noteId) ? noteId : null;
}
