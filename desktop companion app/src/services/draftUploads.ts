import { useAuthStore } from '../stores/authStore';
import { attachDraftFile, discardDraftFile, uploadDraftFile, type UploadStage } from './api';

/** A file on its way to storage before its task has been added. */
export interface DraftUpload {
  file: File;
  /** The stored file's key; rejects when the upload failed. */
  done: Promise<string>;
  failed: boolean;
  discarded: boolean;
}

// Keys not yet attached to a task. Kept on disk so a file whose draft was cut
// short (the app quit, or a delete failed offline) is deleted on the next run.
const PENDING = 'squadhub-draft-files';
const pendingKeys = (): string[] => {
  try {
    const keys = JSON.parse(localStorage.getItem(PENDING) || '[]');
    return Array.isArray(keys) ? keys : [];
  } catch {
    return [];
  }
};
const savePending = (keys: string[]) => localStorage.setItem(PENDING, JSON.stringify(keys));
// This run's own files, which the sweep must leave alone.
const inUse = new Set<string>();
const forget = (key: string) => {
  inUse.delete(key);
  savePending(pendingKeys().filter((k) => k !== key));
};

async function remove(key: string): Promise<void> {
  try {
    await discardDraftFile(key);
    forget(key);
  } catch {
    /* still listed; the next run tries again */
  }
}

export function startDraftUpload(file: File, onStage?: (s: UploadStage) => void): DraftUpload {
  let key: string | null = null;
  const upload: DraftUpload = { file, failed: false, discarded: false, done: Promise.resolve('') };
  upload.done = uploadDraftFile(file, (k) => {
    if (upload.discarded) return false;
    key = k;
    inUse.add(k);
    savePending([...pendingKeys(), k]);
    return true;
  }, onStage);
  upload.done.catch(() => {
    upload.failed = true;
    if (key) void remove(key);
  });
  return upload;
}

export async function attachUpload(taskId: string, upload: DraftUpload): Promise<void> {
  const key = await upload.done;
  await attachDraftFile(taskId, key, upload.file);
  forget(key);
}

/** Delete the file, once it has landed if it is still on its way. */
export function discardUpload(upload: DraftUpload): void {
  if (upload.discarded) return;
  upload.discarded = true;
  // A failed upload has already cleaned up after itself.
  upload.done.then(remove, () => {});
}

/** Delete what earlier runs left behind. */
export function sweepDraftUploads(): void {
  const { userId } = useAuthStore.getState();
  if (!userId) return;
  for (const key of pendingKeys()) if (!inUse.has(key) && key.includes(`/${userId}/`)) void remove(key);
}
