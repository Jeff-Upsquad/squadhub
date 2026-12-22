-- Slack-style notification management for every SquadHub app.
--
-- Preferences are enforced here, in the database, because notifications are
-- created by many triggers and server routes. One BEFORE INSERT trigger on
-- `notifications` decides (a) whether the row is wanted at all and (b) whether
-- it may alert phones / desktops. Senders and clients only read the two flags.
--
-- With no saved preferences behaviour is exactly what it was before.

-- ---- Per-user defaults ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_defaults (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  -- all: every new post; mentions: @you and @all; mute: only a personal @you
  channel_level text NOT NULL DEFAULT 'mentions' CHECK (channel_level IN ('all', 'mentions', 'mute')),
  dm_level text NOT NULL DEFAULT 'all' CHECK (dm_level IN ('all', 'mentions', 'mute')),
  -- With 'mentions', also notify about replies in threads the user follows.
  thread_replies boolean NOT NULL DEFAULT true,
  mobile_push boolean NOT NULL DEFAULT true,
  desktop_push boolean NOT NULL DEFAULT true,
  -- Categories that still reach the inbox but never alert a device.
  silenced_categories text[] NOT NULL DEFAULT '{}'
    CHECK (silenced_categories <@ ARRAY['tasks', 'reminders', 'meetings', 'learning', 'support']::text[]),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---- Per-conversation overrides (NULL = follow the default) -------------------
CREATE TABLE IF NOT EXISTS public.notification_conversation_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE CASCADE,
  dm_conversation_id uuid REFERENCES public.dm_conversations(id) ON DELETE CASCADE,
  level text CHECK (level IN ('all', 'mentions', 'mute')),
  thread_replies boolean,
  mobile_push boolean,
  desktop_push boolean,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(channel_id, dm_conversation_id) = 1),
  UNIQUE (user_id, channel_id),
  UNIQUE (user_id, dm_conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_notif_conv_settings_channel
  ON public.notification_conversation_settings (channel_id) WHERE channel_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notif_conv_settings_dm
  ON public.notification_conversation_settings (dm_conversation_id) WHERE dm_conversation_id IS NOT NULL;

ALTER TABLE public.notification_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_conversation_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_defaults, public.notification_conversation_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.notification_defaults, public.notification_conversation_settings TO service_role;

-- ---- Delivery flags -----------------------------------------------------------
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS push_mobile boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS push_desktop boolean NOT NULL DEFAULT true;

-- A browser subscription can live on a phone (PWA) or a computer. Existing rows
-- correct themselves the next time that browser opens SquadHub.
ALTER TABLE public.web_push_subscriptions
  ADD COLUMN IF NOT EXISTS device text NOT NULL DEFAULT 'desktop' CHECK (device IN ('mobile', 'desktop'));

-- ---- New type: a plain channel post ("All new posts") --------------------------
-- Extend whatever list is live instead of restating it, so no type is lost.
DO $$
DECLARE
  def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def
    FROM pg_constraint
   WHERE conrelid = 'public.notifications'::regclass AND conname = 'notifications_type_check';
  IF def IS NOT NULL AND position('''channel_message''' IN def) = 0 THEN
    IF position('ARRAY[' IN def) = 0 THEN
      RAISE EXCEPTION 'Unexpected notifications_type_check definition: %', def;
    END IF;
    def := regexp_replace(def, 'ARRAY\[', 'ARRAY[''channel_message''::text, ');
    ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
    EXECUTE 'ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check ' || def;
  END IF;
END $$;

-- ---- Enforcement ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notification_category(p_type text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_type = 'task_reminder' THEN 'reminders'
    WHEN p_type LIKE 'task\_%' OR p_type = 'mention' THEN 'tasks'
    WHEN p_type LIKE 'meeting\_%' OR p_type LIKE 'group\_meet\_%' THEN 'meetings'
    WHEN p_type LIKE 'lms\_%' THEN 'learning'
    WHEN p_type LIKE 'support\_%' THEN 'support'
  END
$$;

-- SECURITY DEFINER: whichever role inserts a notification, the private
-- preference tables stay unreadable to it.
CREATE OR REPLACE FUNCTION public.apply_notification_preferences()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d public.notification_defaults%ROWTYPE;
  c public.notification_conversation_settings%ROWTYPE;
  is_dm boolean;
  lvl text;
  threads boolean;
BEGIN
  SELECT * INTO d FROM public.notification_defaults WHERE user_id = NEW.user_id;

  -- reference_type 'message' only: legacy Squad Chat ('chat_message') has its
  -- own conversations, which these settings do not cover.
  IF NEW.reference_type = 'message'
     AND NEW.type IN ('message_mention', 'thread_reply', 'dm_received', 'channel_message', 'reaction_added') THEN
    is_dm := NULLIF(NEW.metadata->>'dm_conversation_id', '') IS NOT NULL;
    IF is_dm THEN
      SELECT * INTO c FROM public.notification_conversation_settings s
       WHERE s.user_id = NEW.user_id AND s.dm_conversation_id::text = NEW.metadata->>'dm_conversation_id';
    ELSE
      SELECT * INTO c FROM public.notification_conversation_settings s
       WHERE s.user_id = NEW.user_id AND s.channel_id::text = NEW.metadata->>'channel_id';
    END IF;

    lvl := COALESCE(c.level, CASE WHEN is_dm THEN COALESCE(d.dm_level, 'all')
                                  ELSE COALESCE(d.channel_level, 'mentions') END);
    threads := COALESCE(c.thread_replies, d.thread_replies, true);

    IF lvl = 'mute' AND (NEW.type <> 'message_mention' OR COALESCE(NEW.metadata->>'mention_all', '') = 'true') THEN
      RETURN NULL;
    END IF;
    IF lvl = 'mentions' AND (NEW.type IN ('dm_received', 'channel_message')
                             OR (NEW.type = 'thread_reply' AND NOT threads)) THEN
      RETURN NULL;
    END IF;
  END IF;

  NEW.push_mobile := NEW.push_mobile AND COALESCE(c.mobile_push, d.mobile_push, true);
  NEW.push_desktop := NEW.push_desktop AND COALESCE(c.desktop_push, d.desktop_push, true);
  IF public.notification_category(NEW.type) = ANY (COALESCE(d.silenced_categories, '{}'::text[])) THEN
    NEW.push_mobile := false;
    NEW.push_desktop := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_notification_preferences ON public.notifications;
CREATE TRIGGER trg_apply_notification_preferences
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.apply_notification_preferences();

-- "All new posts": a row for each channel member who opted in. Thread replies
-- are covered by notify_thread_reply, mentions by notify_message_mention.
CREATE OR REPLACE FUNCTION public.notify_channel_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ch_name text;
  ch_kind text;
  sender_name text;
BEGIN
  IF NEW.channel_id IS NULL OR NEW.parent_message_id IS NOT NULL OR COALESCE(NEW.mention_all, false) THEN
    RETURN NEW;
  END IF;

  SELECT ch.name, ch.channel_kind INTO ch_name, ch_kind FROM public.channels ch WHERE ch.id = NEW.channel_id;
  -- Support channel members must never receive each other's tickets.
  IF ch_kind = 'support' THEN
    RETURN NEW;
  END IF;
  SELECT u.display_name INTO sender_name FROM public.users u WHERE u.id = NEW.sender_id;

  INSERT INTO public.notifications (user_id, type, reference_id, reference_type, actor_id, title, body, metadata)
  SELECT m.member_id, 'channel_message', NEW.id, 'message', NEW.sender_id,
         COALESCE(sender_name, 'Someone') || ' posted' || COALESCE(' in #' || ch_name, ''),
         LEFT(COALESCE(NEW.content, ''), 140),
         jsonb_build_object('message_id', NEW.id, 'channel_id', NEW.channel_id)
    FROM (
      SELECT rm.user_id AS member_id FROM public.resource_memberships rm
       WHERE rm.resource_type = 'channel' AND rm.resource_id = NEW.channel_id
      UNION
      SELECT ch.created_by FROM public.channels ch WHERE ch.id = NEW.channel_id
    ) m
    LEFT JOIN public.notification_conversation_settings s ON s.user_id = m.member_id AND s.channel_id = NEW.channel_id
    LEFT JOIN public.notification_defaults d ON d.user_id = m.member_id
   WHERE m.member_id IS NOT NULL
     AND m.member_id IS DISTINCT FROM NEW.sender_id
     AND COALESCE(s.level, d.channel_level, 'mentions') = 'all'
     AND NOT (m.member_id = ANY (COALESCE(NEW.mentions, '{}'::uuid[])));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_channel_message ON public.messages;
CREATE TRIGGER trg_notify_channel_message
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.notify_channel_message();

REVOKE ALL ON FUNCTION public.apply_notification_preferences(), public.notify_channel_message()
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
