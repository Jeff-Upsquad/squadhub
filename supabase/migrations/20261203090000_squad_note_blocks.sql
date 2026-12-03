-- Keep the Tiptap document for existing API consumers while exposing ordered,
-- independently addressable top-level blocks inside the database.
CREATE TABLE public.squad_note_blocks (
  note_id uuid NOT NULL REFERENCES public.squad_notes(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  content jsonb NOT NULL,
  PRIMARY KEY (note_id, id)
);

CREATE INDEX squad_note_blocks_note_position_idx
  ON public.squad_note_blocks (note_id, position);

ALTER TABLE public.squad_note_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.squad_note_blocks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.squad_note_blocks TO service_role;

CREATE FUNCTION public.assign_squad_note_block_ids() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  blocks jsonb;
BEGIN
  IF jsonb_typeof(NEW.content -> 'content') IS DISTINCT FROM 'array' THEN
    RETURN NEW;
  END IF;

  WITH nodes AS (
    SELECT node, ordinal, lower(node #>> '{attrs,blockId}') AS candidate
    FROM jsonb_array_elements(NEW.content -> 'content') WITH ORDINALITY AS items(node, ordinal)
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY candidate ORDER BY ordinal) AS occurrence
    FROM nodes
  )
  SELECT jsonb_agg(
    CASE WHEN jsonb_typeof(node) = 'object' AND jsonb_typeof(node -> 'type') = 'string'
      THEN jsonb_set(node, '{attrs}',
        CASE WHEN jsonb_typeof(node -> 'attrs') = 'object' THEN node -> 'attrs' ELSE '{}'::jsonb END
        || jsonb_build_object('blockId',
          CASE WHEN occurrence = 1 AND candidate ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN candidate ELSE gen_random_uuid()::text END))
      ELSE node
    END ORDER BY ordinal)
  INTO blocks
  FROM ranked;

  NEW.content := jsonb_set(NEW.content, '{content}', coalesce(blocks, '[]'::jsonb));
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_squad_note_blocks() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  WITH blocks AS MATERIALIZED (
    SELECT (node #>> '{attrs,blockId}')::uuid AS id, (ordinal - 1)::integer AS position, node
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(NEW.content -> 'content') = 'array'
        THEN NEW.content -> 'content' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS items(node, ordinal)
    WHERE jsonb_typeof(node) = 'object' AND jsonb_typeof(node -> 'type') = 'string'
  ), removed AS (
    DELETE FROM public.squad_note_blocks AS stored
    WHERE stored.note_id = NEW.id
      AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocks.id = stored.id)
  )
  INSERT INTO public.squad_note_blocks AS stored (note_id, id, position, content)
  SELECT NEW.id, id, position, node FROM blocks
  ON CONFLICT (note_id, id) DO UPDATE
    SET position = EXCLUDED.position, content = EXCLUDED.content
    WHERE (stored.position, stored.content) IS DISTINCT FROM (EXCLUDED.position, EXCLUDED.content);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_squad_note_block_ids() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sync_squad_note_blocks() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_squad_notes_assign_block_ids
  BEFORE INSERT OR UPDATE OF content ON public.squad_notes
  FOR EACH ROW EXECUTE FUNCTION public.assign_squad_note_block_ids();

CREATE TRIGGER trg_squad_notes_sync_blocks
  AFTER INSERT OR UPDATE OF content ON public.squad_notes
  FOR EACH ROW EXECUTE FUNCTION public.sync_squad_note_blocks();

-- Backfill existing notes, including trash, without changing their edit timestamps.
ALTER TABLE public.squad_notes DISABLE TRIGGER trg_squad_notes_updated_at;
UPDATE public.squad_notes SET content = content
WHERE CASE WHEN jsonb_typeof(content -> 'content') = 'array'
  THEN jsonb_array_length(content -> 'content') > 0 ELSE false END;
ALTER TABLE public.squad_notes ENABLE TRIGGER trg_squad_notes_updated_at;
