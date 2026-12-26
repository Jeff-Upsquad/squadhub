ALTER TABLE public.timer_sessions
  ADD COLUMN continuous_start_at timestamptz,
  ADD COLUMN last_timer_activity_at timestamptz,
  ADD COLUMN check_in_id uuid,
  ADD COLUMN check_in_at timestamptz,
  ADD COLUMN daily_reminder_id uuid;

DO $$
DECLARE existing_check text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO existing_check FROM pg_constraint
  WHERE conrelid = 'public.notifications'::regclass AND conname = 'notifications_type_check';
  IF existing_check IS NOT NULL THEN
    ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
    EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK ((%s) OR type = %L)', existing_check, 'timer_reminder');
  END IF;
END $$;

CREATE UNIQUE INDEX timer_daily_reminder_once
  ON public.notifications (user_id, (metadata->>'work_date'))
  WHERE type = 'timer_reminder' AND metadata ? 'work_date';

-- Update the session and its summary in the same transaction. Only the caller
-- that actually closes the session adds its duration.
CREATE FUNCTION public.finish_mode_timer(p_id uuid, p_end timestamptz, p_auto boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  session timer_sessions%ROWTYPE;
  summary_id uuid;
  cap_at timestamptz;
BEGIN
  SELECT * INTO session FROM timer_sessions WHERE id = p_id AND end_time IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  cap_at := coalesce(session.continuous_start_at, session.start_time) + interval '12 hours';
  IF session.check_in_at + interval '10 minutes' <= least(p_end, cap_at) THEN
    p_end := session.check_in_at;
    p_auto := true;
  ELSIF cap_at <= p_end THEN
    p_end := cap_at;
    p_auto := true;
  END IF;

  UPDATE timer_sessions
  SET end_time = greatest(start_time, p_end),
      duration_seconds = round(extract(epoch FROM greatest(start_time, p_end) - start_time)),
      is_auto_stopped = p_auto
  WHERE id = p_id
  RETURNING * INTO session;

  -- Legacy sessions can have a null workspace. Serialize their summary writes
  -- since the existing unique constraint treats null workspaces as distinct.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    concat_ws('/', session.user_id, session.workspace_id, session.context, session.date), 0));
  IF session.workspace_id IS NOT NULL THEN
    INSERT INTO daily_time_summaries (user_id, workspace_id, context, date, first_start)
    VALUES (session.user_id, session.workspace_id, session.context, session.date, session.start_time)
    ON CONFLICT (user_id, workspace_id, context, date) DO NOTHING;
  END IF;

  SELECT id INTO summary_id FROM daily_time_summaries
  WHERE user_id = session.user_id AND workspace_id IS NOT DISTINCT FROM session.workspace_id
    AND context = session.context AND date = session.date
  ORDER BY id LIMIT 1;
  IF summary_id IS NULL THEN
    INSERT INTO daily_time_summaries (user_id, workspace_id, context, date, first_start)
    VALUES (session.user_id, session.workspace_id, session.context, session.date, session.start_time)
    RETURNING id INTO summary_id;
  END IF;

  UPDATE daily_time_summaries
  SET total_work_seconds = total_work_seconds + CASE WHEN session.timer_type = 'work' THEN session.duration_seconds ELSE 0 END,
      total_break_seconds = total_break_seconds + CASE WHEN session.timer_type = 'break' THEN session.duration_seconds ELSE 0 END,
      total_no_work_seconds = total_no_work_seconds + CASE WHEN session.timer_type = 'no_work' THEN session.duration_seconds ELSE 0 END,
      first_start = least(first_start, session.start_time),
      last_stop = greatest(last_stop, session.end_time),
      session_count = session_count + 1,
      updated_at = now()
  WHERE id = summary_id;
  RETURN true;
END $$;

CREATE FUNCTION public.process_mode_timers()
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  session timer_sessions%ROWTYPE;
  checked_at timestamptz := statement_timestamp();
  work_date date := (checked_at AT TIME ZONE 'Asia/Kolkata')::date;
  cap_at timestamptz;
  boundary timestamptz;
  reminder_id uuid;
  work_seconds numeric;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('process_mode_timers')) THEN RETURN; END IF;

  FOR session IN SELECT * FROM timer_sessions WHERE end_time IS NULL ORDER BY id FOR UPDATE LOOP
    cap_at := coalesce(session.continuous_start_at, session.start_time) + interval '12 hours';

    IF session.check_in_at + interval '10 minutes' <= checked_at
        AND session.check_in_at + interval '10 minutes' <= cap_at THEN
      PERFORM finish_mode_timer(session.id, session.check_in_at, true);
      CONTINUE;
    END IF;

    IF session.date < work_date AND session.check_in_at IS NULL THEN
      boundary := (session.date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
      IF cap_at > boundary THEN
        PERFORM finish_mode_timer(session.id, boundary, false);
        INSERT INTO timer_sessions (user_id, workspace_id, context, date, timer_type, start_time,
          continuous_start_at, last_timer_activity_at)
        VALUES (session.user_id, session.workspace_id, session.context, session.date + 1,
          session.timer_type, boundary, coalesce(session.continuous_start_at, session.start_time),
          coalesce(session.last_timer_activity_at, session.start_time))
        RETURNING * INTO session;
      END IF;
    END IF;

    IF cap_at <= checked_at THEN
      PERFORM finish_mode_timer(session.id, cap_at, true);
      CONTINUE;
    END IF;

    IF session.timer_type IN ('work', 'break') AND session.check_in_at IS NULL
        AND coalesce(session.last_timer_activity_at, session.start_time) + interval '1 hour' <= checked_at THEN
      INSERT INTO notifications (user_id, type, reference_id, reference_type, title, body, metadata)
      VALUES (session.user_id, 'timer_reminder', session.id, 'timer',
        CASE WHEN session.timer_type = 'break' THEN 'Still on a break?' ELSE 'Still working?' END,
        'Reply within 10 minutes to keep the timer running.',
        jsonb_build_object('workspace_id', session.workspace_id, 'reply_by', checked_at + interval '10 minutes'))
      RETURNING id INTO reminder_id;
      UPDATE timer_sessions SET check_in_id = reminder_id, check_in_at = checked_at WHERE id = session.id;
    END IF;

    IF session.timer_type <> 'work' OR session.date <> work_date OR EXISTS (
      SELECT 1 FROM notifications WHERE user_id = session.user_id AND type = 'timer_reminder'
        AND metadata->>'work_date' = work_date::text
    ) THEN CONTINUE; END IF;

    -- Count overlapping work sessions across workspaces only once.
    SELECT coalesce(sum(extract(epoch FROM upper(span) - lower(span))), 0) INTO work_seconds
    FROM unnest((
      SELECT range_agg(tstzrange(start_time, greatest(start_time, coalesce(end_time, checked_at)), '[)'))
      FROM timer_sessions WHERE user_id = session.user_id AND date = work_date AND timer_type = 'work'
    )) AS spans(span);
    IF work_seconds >= 28800 THEN
      INSERT INTO notifications (user_id, type, reference_id, reference_type, title, body, metadata)
      VALUES (session.user_id, 'timer_reminder', session.id, 'timer', 'Still working?',
        'You’ve logged 8 hours today.',
        jsonb_build_object('workspace_id', session.workspace_id, 'work_date', work_date))
      ON CONFLICT DO NOTHING RETURNING id INTO reminder_id;
      UPDATE timer_sessions SET daily_reminder_id = reminder_id WHERE id = session.id;
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION public.reply_to_mode_timer(p_user uuid, p_notification uuid, p_keep boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  session timer_sessions%ROWTYPE;
  replied_at timestamptz;
BEGIN
  SELECT * INTO session FROM timer_sessions WHERE user_id = p_user AND end_time IS NULL
    AND (check_in_id = p_notification OR daily_reminder_id = p_notification) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  replied_at := clock_timestamp();
  IF session.check_in_at + interval '10 minutes' <= replied_at
     OR coalesce(session.continuous_start_at, session.start_time) + interval '12 hours' <= replied_at
     OR (session.daily_reminder_id = p_notification
         AND session.date <> (replied_at AT TIME ZONE 'Asia/Kolkata')::date)
  THEN RETURN false; END IF;

  IF p_keep THEN
    -- A daily Keep working response also confirms a pending work check-in.
    UPDATE notifications SET is_read = true
    WHERE id = p_notification OR id = session.check_in_id;
    UPDATE timer_sessions
    SET last_timer_activity_at = replied_at, check_in_id = NULL, check_in_at = NULL,
        daily_reminder_id = CASE WHEN daily_reminder_id = p_notification THEN NULL ELSE daily_reminder_id END
    WHERE id = session.id;
  ELSE
    PERFORM finish_mode_timer(session.id, replied_at, false);
    UPDATE notifications SET is_read = true WHERE id IN (session.check_in_id, session.daily_reminder_id);
  END IF;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.finish_mode_timer(uuid, timestamptz, boolean),
  public.process_mode_timers(), public.reply_to_mode_timer(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_mode_timer(uuid, timestamptz, boolean),
  public.process_mode_timers(), public.reply_to_mode_timer(uuid, uuid, boolean)
  TO service_role;
