CREATE TABLE public.companion_timer_transitions (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL,
    stopped_at timestamptz NOT NULL,
    stopped_task_ids uuid[] NOT NULL,
    PRIMARY KEY (user_id, started_at)
);

ALTER TABLE public.companion_timer_transitions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.companion_timer_transitions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.companion_timer_transitions TO service_role;

CREATE FUNCTION public.record_companion_timer_share(
    p_user_id uuid, p_task_id uuid, p_started_at timestamptz, p_seconds integer,
    p_skip_summary boolean, p_work_block_run_id uuid, p_stopped_at timestamptz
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
    v_stop := p_stopped_at;
    IF v_stop <= p_started_at OR p_seconds > round(extract(epoch FROM v_stop - p_started_at)) THEN
        RAISE EXCEPTION 'Invalid timer interval';
    END IF;
    -- Keep browser flushes and detached stops for this same segment serialized.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || '/' ||
        extract(epoch FROM p_started_at)::numeric(24,6)::text, 0));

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

    IF p_work_block_run_id IS NOT NULL THEN
        INSERT INTO work_block_task_times(run_id, task_id, started_at, ended_at, duration_seconds)
        SELECT r.id, p_task_id, p_started_at, v_stop, p_seconds
        FROM work_block_runs r
        WHERE r.id = p_work_block_run_id AND r.user_id = p_user_id AND r.task_id <> p_task_id
          AND NOT EXISTS (
            SELECT 1 FROM work_block_task_times t
            WHERE t.run_id = r.id AND t.task_id = p_task_id AND t.started_at < v_stop
              AND COALESCE(t.ended_at, v_stop) > p_started_at
          );
    END IF;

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

REVOKE ALL ON FUNCTION public.record_companion_timer_share(uuid, uuid, timestamptz, integer, boolean, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_companion_timer_share(uuid, uuid, timestamptz, integer, boolean, uuid, timestamptz) TO service_role;

CREATE FUNCTION public.stop_detached_timer_segment(
    p_user_id uuid, p_started_at timestamptz, p_stopped_at timestamptz,
    p_stopped_task_ids uuid[], p_shares jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    v_share record;
    v_existing companion_timer_transitions%ROWTYPE;
    v_block uuid;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || '/' ||
        extract(epoch FROM p_started_at)::numeric(24,6)::text, 0));

    SELECT * INTO v_existing FROM companion_timer_transitions
    WHERE user_id = p_user_id AND started_at = p_started_at;
    IF FOUND THEN
        RETURN jsonb_build_object('stopped_at', v_existing.stopped_at, 'stopped_task_ids', v_existing.stopped_task_ids);
    END IF;

    IF p_stopped_at <= p_started_at OR cardinality(p_stopped_task_ids) = 0 THEN
        RAISE EXCEPTION 'Invalid detached timer stop';
    END IF;
    IF EXISTS (SELECT FROM companion_timer_segment_receipts
        WHERE user_id = p_user_id AND started_at = p_started_at) THEN
        RAISE EXCEPTION 'Browser already saved this timer segment';
    END IF;

    SELECT id INTO v_block FROM work_block_runs
    WHERE user_id = p_user_id AND started_at < p_stopped_at
      AND (ended_at IS NULL OR ended_at > p_started_at)
    ORDER BY (ended_at IS NULL) DESC, started_at DESC LIMIT 1;

    FOR v_share IN SELECT * FROM jsonb_to_recordset(p_shares)
        AS s(task_id uuid, seconds integer, excluded boolean)
    LOOP
        IF v_share.seconds > 0 THEN
            PERFORM record_companion_timer_share(p_user_id, v_share.task_id, p_started_at,
                v_share.seconds, v_block IS NOT NULL OR v_share.excluded, v_block, p_stopped_at);
        END IF;
    END LOOP;

    UPDATE work_block_task_times t SET ended_at = p_stopped_at,
        duration_seconds = GREATEST(1, floor(extract(epoch FROM p_stopped_at - t.started_at))::integer)
    FROM work_block_runs r
    WHERE r.id = t.run_id AND r.user_id = p_user_id AND t.ended_at IS NULL
      AND t.task_id = ANY(p_stopped_task_ids) AND t.started_at < p_stopped_at;

    UPDATE group_run_task_times t SET ended_at = p_stopped_at,
        duration_seconds = GREATEST(1, floor(extract(epoch FROM p_stopped_at - t.started_at))::integer)
    FROM group_runs r
    WHERE r.id = t.run_id AND r.user_id = p_user_id AND t.ended_at IS NULL
      AND t.task_id = ANY(p_stopped_task_ids) AND t.started_at < p_stopped_at;

    INSERT INTO companion_timer_transitions VALUES (p_user_id, p_started_at, p_stopped_at, p_stopped_task_ids);
    RETURN jsonb_build_object('stopped_at', p_stopped_at, 'stopped_task_ids', p_stopped_task_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.stop_detached_timer_segment(uuid, timestamptz, timestamptz, uuid[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stop_detached_timer_segment(uuid, timestamptz, timestamptz, uuid[], jsonb) TO service_role;
