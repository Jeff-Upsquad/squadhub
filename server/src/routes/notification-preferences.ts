import { Router, Request, Response } from 'express';
import { z } from 'zod';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_LEVELS,
  type ConversationNotificationOverrides,
  type ConversationNotificationSettings,
  type NotificationDefaults,
} from '@squadhub/shared';
import { supabaseAdmin } from '../supabase';
import { requireAuth } from '../middleware/auth';
import { checkResourceAccess } from '../middleware/permissions';
import { isDmParticipant } from '../utils/dmAccess';

// Reads and saves preferences only. They are enforced by the database trigger
// apply_notification_preferences (20261223100000_notification_preferences.sql).
const router = Router();
router.use(requireAuth);

const DEFAULT_COLS = 'channel_level, dm_level, thread_replies, mobile_push, desktop_push, silenced_categories';
const OVERRIDE_COLS = 'level, thread_replies, mobile_push, desktop_push';

const level = z.enum(NOTIFICATION_LEVELS);
const defaultsSchema = z
  .object({
    channel_level: level,
    dm_level: level,
    thread_replies: z.boolean(),
    mobile_push: z.boolean(),
    desktop_push: z.boolean(),
    silenced_categories: z.array(z.enum(NOTIFICATION_CATEGORIES)),
  })
  .partial()
  .strict();
const overridesSchema = z
  .object({
    level: level.nullable(),
    thread_replies: z.boolean().nullable(),
    mobile_push: z.boolean().nullable(),
    desktop_push: z.boolean().nullable(),
  })
  .partial()
  .strict();
const conversationSchema = z.object({ kind: z.enum(['channel', 'dm']), id: z.string().uuid() });
type Conversation = z.infer<typeof conversationSchema>;

const NO_OVERRIDES: ConversationNotificationOverrides = {
  level: null,
  thread_replies: null,
  mobile_push: null,
  desktop_push: null,
};
const keyColumn = (kind: Conversation['kind']) => (kind === 'dm' ? 'dm_conversation_id' : 'channel_id');

async function loadDefaults(userId: string): Promise<NotificationDefaults> {
  const { data, error } = await supabaseAdmin
    .from('notification_defaults')
    .select(DEFAULT_COLS)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return (data as NotificationDefaults | null) ?? DEFAULT_NOTIFICATION_PREFERENCES;
}

async function loadOverrides(userId: string, conv: Conversation): Promise<ConversationNotificationOverrides> {
  const { data, error } = await supabaseAdmin
    .from('notification_conversation_settings')
    .select(OVERRIDE_COLS)
    .eq('user_id', userId)
    .eq(keyColumn(conv.kind), conv.id)
    .maybeSingle();
  if (error) throw error;
  return (data as ConversationNotificationOverrides | null) ?? NO_OVERRIDES;
}

function resolve(
  conv: Conversation,
  defaults: NotificationDefaults,
  o: ConversationNotificationOverrides,
): ConversationNotificationSettings {
  return {
    ...conv,
    customized: Object.values(o).some((v) => v !== null),
    effective: {
      level: o.level ?? (conv.kind === 'dm' ? defaults.dm_level : defaults.channel_level),
      thread_replies: o.thread_replies ?? defaults.thread_replies,
      mobile_push: o.mobile_push ?? defaults.mobile_push,
      desktop_push: o.desktop_push ?? defaults.desktop_push,
    },
  };
}

async function hasAccess(userId: string, conv: Conversation): Promise<boolean> {
  return conv.kind === 'dm'
    ? isDmParticipant(userId, conv.id)
    : Boolean(await checkResourceAccess(userId, 'channel', conv.id));
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ success: false, error: err.errors[0].message });
        return;
      }
      console.error('[notification-preferences]', err);
      res.status(500).json({ success: false, error: 'Could not load or save notification settings' });
    }
  };
}

// GET /notifications/preferences — the user's defaults.
router.get('/', handle(async (req, res) => {
  res.json({ success: true, data: await loadDefaults(req.userId!) });
}));

// PUT /notifications/preferences — partial update of the defaults.
router.put('/', handle(async (req, res) => {
  const patch = defaultsSchema.parse(req.body);
  const { data, error } = await supabaseAdmin
    .from('notification_defaults')
    .upsert({ user_id: req.userId!, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select(DEFAULT_COLS)
    .single();
  if (error) throw error;
  res.json({ success: true, data });
}));

// GET|PUT|DELETE /notifications/preferences/:kind/:id — one channel or DM.
router.use('/:kind/:id', async (req, res, next) => {
  const parsed = conversationSchema.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Unknown conversation' });
    return;
  }
  try {
    if (await hasAccess(req.userId!, parsed.data)) {
      next();
      return;
    }
    res.status(403).json({ success: false, error: 'You do not have access to this conversation' });
  } catch (err) {
    console.error('[notification-preferences] access check', err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.get('/:kind/:id', handle(async (req, res) => {
  const conv = conversationSchema.parse(req.params);
  const [defaults, overrides] = await Promise.all([loadDefaults(req.userId!), loadOverrides(req.userId!, conv)]);
  res.json({ success: true, data: resolve(conv, defaults, overrides) });
}));

router.put('/:kind/:id', handle(async (req, res) => {
  const conv = conversationSchema.parse(req.params);
  const patch = overridesSchema.parse(req.body);
  const column = keyColumn(conv.kind);
  const { data, error } = await supabaseAdmin
    .from('notification_conversation_settings')
    .upsert(
      { user_id: req.userId!, [column]: conv.id, ...patch, updated_at: new Date().toISOString() },
      { onConflict: `user_id,${column}` },
    )
    .select(OVERRIDE_COLS)
    .single();
  if (error) throw error;
  const defaults = await loadDefaults(req.userId!);
  res.json({ success: true, data: resolve(conv, defaults, data as ConversationNotificationOverrides) });
}));

// Back to the user's defaults.
router.delete('/:kind/:id', handle(async (req, res) => {
  const conv = conversationSchema.parse(req.params);
  const { error } = await supabaseAdmin
    .from('notification_conversation_settings')
    .delete()
    .eq('user_id', req.userId!)
    .eq(keyColumn(conv.kind), conv.id);
  if (error) throw error;
  res.json({ success: true, data: resolve(conv, await loadDefaults(req.userId!), NO_OVERRIDES) });
}));

export default router;
