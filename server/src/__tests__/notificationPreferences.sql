-- Behaviour test for 20261223100000_notification_preferences.sql.
-- Run against an EMPTY scratch database, never a real one:
--   createdb notif_test && psql -v ON_ERROR_STOP=1 -d notif_test -f server/src/__tests__/notificationPreferences.sql
-- (run from the repo root; it loads the real migrations with \i)
\set QUIET on
DO $$ BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN RAISE EXCEPTION 'Refusing to run: not an empty database'; END IF;
END $$;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I', r); END IF;
  END LOOP;
END $$;
CREATE TABLE users (id uuid PRIMARY KEY, display_name text);
CREATE TABLE channels (id uuid PRIMARY KEY, name text, created_by uuid, channel_kind text NOT NULL DEFAULT 'standard');
CREATE TABLE dm_conversations (id uuid PRIMARY KEY);
CREATE TABLE dm_participants (conversation_id uuid, user_id uuid);
CREATE TABLE resource_memberships (resource_type text, resource_id uuid, user_id uuid);
CREATE TABLE web_push_subscriptions (id uuid);
CREATE TABLE messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), channel_id uuid, dm_conversation_id uuid,
  sender_id uuid, content text, mentions uuid[], parent_message_id uuid);
CREATE TABLE notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, type text NOT NULL,
  reference_id uuid, reference_type text, actor_id uuid, title text, body text, metadata jsonb DEFAULT '{}', is_read boolean DEFAULT false,
  CONSTRAINT notifications_type_check CHECK (type IN ('message_mention','thread_reply','dm_received','task_updated','task_reminder','sop_flag')));
\i supabase/migrations/102_dm_received_notifications.sql
\i supabase/migrations/20260912000000_mention_all.sql
\i supabase/migrations/20261223100000_notification_preferences.sql
-- Must be safe to run twice.
\i supabase/migrations/20261223100000_notification_preferences.sql

INSERT INTO users VALUES ('00000000-0000-0000-0000-00000000000a','Asha'), ('00000000-0000-0000-0000-00000000000b','Ben'), ('00000000-0000-0000-0000-00000000000c','Cy');
INSERT INTO channels VALUES ('00000000-0000-0000-0000-0000000000c1','general','00000000-0000-0000-0000-00000000000a','standard'),
                            ('00000000-0000-0000-0000-0000000000c2','support','00000000-0000-0000-0000-00000000000a','support');
INSERT INTO resource_memberships SELECT 'channel', c.id, u.id FROM channels c, users u;
INSERT INTO dm_conversations VALUES ('00000000-0000-0000-0000-0000000000d1');
INSERT INTO dm_participants SELECT '00000000-0000-0000-0000-0000000000d1', id FROM users WHERE display_name <> 'Cy';

-- What Ben gets when Asha does something, as "type/mobile/desktop".
CREATE FUNCTION ben(OUT got text) LANGUAGE plpgsql AS $$ BEGIN
  SELECT coalesce(string_agg(type || '/' || push_mobile || '/' || push_desktop, ',' ORDER BY type), 'none') INTO got
    FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000b';
  DELETE FROM notifications;
END $$;
CREATE FUNCTION expect(label text, want text) RETURNS void LANGUAGE plpgsql AS $$ DECLARE got text := ben(); BEGIN
  IF got <> want THEN RAISE EXCEPTION 'FAIL %: wanted %, got %', label, want, got; END IF;
  RAISE NOTICE 'ok - %', label;
END $$;
CREATE FUNCTION say(ch text, dm text DEFAULT NULL, ment text DEFAULT NULL, everyone boolean DEFAULT false, parent uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO messages (channel_id, dm_conversation_id, sender_id, content, mentions, mention_all, parent_message_id)
  VALUES (('00000000-0000-0000-0000-0000000000' || ch)::uuid, ('00000000-0000-0000-0000-0000000000' || dm)::uuid,
          '00000000-0000-0000-0000-00000000000a', 'hi',
          CASE WHEN ment IS NULL THEN '{}' ELSE ARRAY[('00000000-0000-0000-0000-00000000000' || ment)::uuid] END, everyone, parent)
  RETURNING id $$;
CREATE FUNCTION conv(lvl text, thr boolean DEFAULT NULL, mob boolean DEFAULT NULL, desk boolean DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO notification_conversation_settings (user_id, channel_id, level, thread_replies, mobile_push, desktop_push)
  VALUES ('00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-0000000000c1', lvl, thr, mob, desk)
  ON CONFLICT (user_id, channel_id) DO UPDATE SET level = excluded.level, thread_replies = excluded.thread_replies,
    mobile_push = excluded.mobile_push, desktop_push = excluded.desktop_push $$;
-- A thread Ben started, so he follows it.
INSERT INTO messages (id, channel_id, sender_id, content) VALUES ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-00000000000b','root');
DELETE FROM notifications;
\set thread '''00000000-0000-0000-0000-0000000000f1'''
\o /dev/null
-- No preferences: unchanged behaviour.
SELECT say('c1'); SELECT expect('default: plain post is silent', 'none');
SELECT say('c1', ment => 'b'); SELECT expect('default: @you', 'message_mention/true/true');
SELECT say('c1', everyone => true); SELECT expect('default: @all', 'message_mention/true/true');
SELECT say('c1', parent => :thread); SELECT expect('default: followed thread', 'thread_reply/true/true');
SELECT say(NULL, 'd1'); SELECT expect('default: DM', 'dm_received/true/true');
-- All new posts.
SELECT conv('all'); SELECT say('c1'); SELECT expect('all: plain post', 'channel_message/true/true');
SELECT say('c1', ment => 'b'); SELECT expect('all: a mention is not doubled', 'message_mention/true/true');
SELECT say('c1', everyone => true); SELECT expect('all: @all is not doubled', 'message_mention/true/true');
SELECT say('c1', parent => :thread); SELECT expect('all: a thread reply is not doubled', 'thread_reply/true/true');
-- Just mentions, without threads.
SELECT conv('mentions', false); SELECT say('c1', parent => :thread); SELECT expect('mentions: threads off', 'none');
SELECT say('c1', everyone => true); SELECT expect('mentions: @all', 'message_mention/true/true');
-- Mute.
SELECT conv('mute'); SELECT say('c1'); SELECT expect('mute: plain post', 'none');
SELECT say('c1', everyone => true); SELECT expect('mute: @all dropped', 'none');
SELECT say('c1', parent => :thread); SELECT expect('mute: thread dropped', 'none');
SELECT say('c1', ment => 'b'); SELECT expect('mute: a personal mention gets through', 'message_mention/true/true');
-- The screenshot: just mentions, mobile off.
SELECT conv('mentions', mob => false); SELECT say('c1', ment => 'b'); SELECT expect('mobile off: inbox + desktop only', 'message_mention/false/true');
SELECT say(NULL, 'd1'); SELECT expect('mobile off is per channel', 'dm_received/true/true');
-- Defaults, and overriding them back on.
INSERT INTO notification_defaults (user_id, channel_level, dm_level, mobile_push, silenced_categories)
VALUES ('00000000-0000-0000-0000-00000000000b', 'all', 'mute', false, '{tasks}');
SELECT conv(NULL, mob => true); SELECT say('c1'); SELECT expect('inherits default level, overrides device', 'channel_message/true/true');
SELECT say(NULL, 'd1'); SELECT expect('DMs muted by default', 'none');
SELECT say('c2'); SELECT expect('support tickets never fan out', 'none');
INSERT INTO notifications (user_id, type) VALUES ('00000000-0000-0000-0000-00000000000b','task_updated'); SELECT expect('silenced category stays in inbox', 'task_updated/false/false');
INSERT INTO notifications (user_id, type) VALUES ('00000000-0000-0000-0000-00000000000b','task_reminder'); SELECT expect('reminders are their own category', 'task_reminder/false/true');
INSERT INTO notifications (user_id, type) VALUES ('00000000-0000-0000-0000-00000000000b','sop_flag'); SELECT expect('SOP flags are always kept', 'sop_flag/false/true');
\o
\echo ALL PASSED
