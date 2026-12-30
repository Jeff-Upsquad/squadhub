-- Save both sides of a task relationship or roll back the entire write.
CREATE OR REPLACE FUNCTION public.pm_save_task_relationship(p_tasks jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  updated_count integer;
BEGIN
  IF pg_catalog.jsonb_array_length(p_tasks) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Expected two tasks';
  END IF;

  -- Lock in ID order so overlapping writes take locks in the same order.
  PERFORM task.id
  FROM public.tasks AS task
  JOIN pg_catalog.jsonb_to_recordset(p_tasks) AS snapshot(id uuid) USING (id)
  ORDER BY task.id
  FOR UPDATE OF task;

  UPDATE public.tasks AS task
  SET metadata = snapshot.patch -> 'metadata',
      status = COALESCE(snapshot.patch ->> 'status', task.status)
  FROM pg_catalog.jsonb_to_recordset(p_tasks) AS snapshot(
    id uuid, list_id uuid, status text, metadata jsonb, patch jsonb
  )
  WHERE task.id = snapshot.id
    AND task.list_id = snapshot.list_id
    AND task.status IS NOT DISTINCT FROM snapshot.status
    AND task.metadata IS NOT DISTINCT FROM snapshot.metadata;

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 2 THEN
    RAISE EXCEPTION 'A task changed while linking' USING ERRCODE = '40001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.pm_save_task_relationship(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pm_save_task_relationship(jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
