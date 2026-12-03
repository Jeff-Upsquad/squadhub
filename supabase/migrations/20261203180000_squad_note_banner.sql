-- Optional page banner. Existing pages keep the generated hero they already
-- had; pages created after this migration start without one and can add it
-- from the page menu.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'squad_notes' AND column_name = 'banner'
  ) THEN
    ALTER TABLE public.squad_notes
      ADD COLUMN banner BOOLEAN NOT NULL DEFAULT false;
    UPDATE public.squad_notes SET banner = true;
  END IF;
END $$;
