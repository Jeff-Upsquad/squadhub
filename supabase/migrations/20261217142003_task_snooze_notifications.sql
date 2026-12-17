ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS snooze_notify_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_snooze_notification_due
  ON public.tasks (snoozed_until, id)
  WHERE snooze_notify_user_id IS NOT NULL;

-- The row lock serializes delivery with rescheduling and manual unsnoozing.
-- Clearing the recipient and creating the inbox row happen in one transaction.
CREATE OR REPLACE FUNCTION public.deliver_due_snooze_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  task record;
  delivered integer := 0;
BEGIN
  FOR task IN
    SELECT t.id, t.title, t.list_id, t.status, t.snoozed_until, t.snooze_notify_user_id
    FROM public.tasks t
    WHERE t.snooze_notify_user_id IS NOT NULL AND t.snoozed_until <= now()
    ORDER BY t.snoozed_until, t.id
    LIMIT 100
    FOR UPDATE OF t SKIP LOCKED
  LOOP
    UPDATE public.tasks SET snooze_notify_user_id = NULL WHERE id = task.id;

    IF lower(coalesce(task.status, '')) NOT IN ('done', 'closed', 'cancelled', 'completed')
      AND EXISTS (
        SELECT 1 FROM public.lists l WHERE l.id = task.list_id AND l.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.space_statuses ss
            WHERE ss.space_id = l.space_id AND lower(ss.name) = lower(task.status)
              AND ss.category IN ('done', 'closed')
          )
      )
    THEN
      INSERT INTO public.notifications (user_id, type, reference_id, reference_type, title, body, metadata)
      VALUES (task.snooze_notify_user_id, 'task_updated', task.id, 'task',
        task.title, 'Snooze ended. This task is back on your list.',
        jsonb_build_object('task_id', task.id, 'list_id', task.list_id, 'snoozed_until', task.snoozed_until));
      delivered := delivered + 1;
    END IF;
  END LOOP;
  RETURN delivered;
END;
$$;

REVOKE ALL ON FUNCTION public.deliver_due_snooze_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deliver_due_snooze_notifications() TO service_role;

NOTIFY pgrst, 'reload schema';
