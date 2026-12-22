import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConversationNotificationOverrides,
  ConversationNotificationSettings,
  NotificationDefaults,
} from '@squadhub/shared';
import api from '../services/api';
import { showToast } from '../components/Toast';
import type { ChatKind } from '../stores/workspaceStore';

const ROOT = ['notification-preferences'] as const;
const DEFAULTS_KEY = [...ROOT, 'defaults'];
const URL = '/notifications/preferences';
const SAVE_FAILED = "Couldn't save your notification settings. Please try again.";

export function useNotificationDefaults(enabled = true) {
  return useQuery<NotificationDefaults>({
    queryKey: DEFAULTS_KEY,
    queryFn: async () => (await api.get(URL)).data.data,
    enabled,
  });
}

export function useUpdateNotificationDefaults() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<NotificationDefaults>) => (await api.put(URL, patch)).data.data,
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: DEFAULTS_KEY });
      qc.setQueryData<NotificationDefaults>(DEFAULTS_KEY, (old) => (old ? { ...old, ...patch } : old));
    },
    onError: () => showToast(SAVE_FAILED, 'error'),
    // Conversations inherit from the defaults, so refresh everything.
    onSettled: () => qc.invalidateQueries({ queryKey: ROOT }),
  });
}

export function useConversationNotifications(kind: ChatKind, id: string) {
  return useQuery<ConversationNotificationSettings>({
    queryKey: [...ROOT, kind, id],
    queryFn: async () => (await api.get(`${URL}/${kind}/${id}`)).data.data,
  });
}

/** Save overrides for one conversation; `null` resets it to the defaults. */
export function useUpdateConversationNotifications(kind: ChatKind, id: string) {
  const qc = useQueryClient();
  const key = [...ROOT, kind, id];
  return useMutation({
    mutationFn: async (patch: Partial<ConversationNotificationOverrides> | null) =>
      (patch ? await api.put(`${URL}/${kind}/${id}`, patch) : await api.delete(`${URL}/${kind}/${id}`)).data.data,
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key });
      if (!patch) return;
      qc.setQueryData<ConversationNotificationSettings>(key, (old) =>
        old
          ? { ...old, customized: true, effective: { ...old.effective, ...patch } as ConversationNotificationSettings['effective'] }
          : old,
      );
    },
    onError: () => showToast(SAVE_FAILED, 'error'),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}
