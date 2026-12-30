CREATE TABLE public.companion_timer_segment_receipts (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL,
    stopped_at timestamptz NOT NULL,
    entry_id uuid REFERENCES public.task_time_entries(id) ON DELETE SET NULL,
    PRIMARY KEY (user_id, task_id, started_at)
);

ALTER TABLE public.companion_timer_segment_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.companion_timer_segment_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.companion_timer_segment_receipts TO service_role;

CREATE FUNCTION public.close_companion_timer_segment(
    p_user_id uuid, p_task_id uuid, p_started_at timestamptz, p_seconds integer,
    p_skip_summary boolean, p_work_block_run_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    v_workspace_id uuid;
    v_entry_id uuid;
    v_stop timestamptz;
    v_day date;
BEGIN
    IF p_seconds NOT BETWEEN 1 AND 28800 THEN
        RAISE EXCEPTION 'Invalid timer duration';
    END IF;
    v_stop := p_started_at + make_interval(secs => p_seconds);

    INSERT INTO companion_timer_segment_receipts(user_id, task_id, started_at, stopped_at)
    VALUES (p_user_id, p_task_id, p_started_at, v_stop)
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
        SELECT entry_id INTO v_entry_id FROM companion_timer_segment_receipts
        WHERE user_id = p_user_id AND task_id = p_task_id AND started_at = p_started_at;
        RETURN v_entry_id;
    END IF;

    SELECT s.workspace_id INTO STRICT v_workspace_id
    FROM tasks t JOIN lists l ON l.id = t.list_id JOIN spaces s ON s.id = l.space_id
    WHERE t.id = p_task_id;

    INSERT INTO task_time_entries(task_id, user_id, workspace_id, started_at, stopped_at,
        duration_seconds, source, work_block_run_id)
    VALUES (p_task_id, p_user_id, v_workspace_id, p_started_at, v_stop,
        p_seconds, 'timer', p_work_block_run_id)
    RETURNING id INTO v_entry_id;

    UPDATE tasks SET time_tracked = COALESCE(time_tracked, 0) + p_seconds WHERE id = p_task_id;

    IF NOT p_skip_summary THEN
        v_day := (p_started_at AT TIME ZONE 'Asia/Kolkata')::date;
        INSERT INTO daily_time_summaries(user_id, workspace_id, date, context,
            total_work_seconds, session_count, first_start, last_stop)
        VALUES (p_user_id, v_workspace_id, v_day, 'default', p_seconds, 1, v_stop, v_stop)
        ON CONFLICT (user_id, workspace_id, context, date) DO UPDATE
        SET total_work_seconds = daily_time_summaries.total_work_seconds + EXCLUDED.total_work_seconds,
            updated_at = now();
    END IF;

    UPDATE companion_timer_segment_receipts SET entry_id = v_entry_id
    WHERE user_id = p_user_id AND task_id = p_task_id AND started_at = p_started_at;
    RETURN v_entry_id;
END;
$$;

REVOKE ALL ON FUNCTION public.close_companion_timer_segment(uuid, uuid, timestamptz, integer, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_companion_timer_segment(uuid, uuid, timestamptz, integer, boolean, uuid) TO service_role;
