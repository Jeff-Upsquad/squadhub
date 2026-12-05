CREATE TABLE public.squad_note_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('folder', 'collection')),
  parent_id uuid,
  parent_note_id uuid REFERENCES public.squad_notes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, owner_id, id),
  FOREIGN KEY (workspace_id, owner_id, parent_id)
    REFERENCES public.squad_note_folders(workspace_id, owner_id, id) ON DELETE CASCADE,
  CHECK (parent_id IS NULL OR parent_note_id IS NULL),
  CHECK (kind = 'folder' OR (parent_id IS NULL AND parent_note_id IS NULL))
);

ALTER TABLE public.squad_note_folders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.squad_note_folders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.squad_note_folders TO service_role;

CREATE INDEX squad_note_folders_parent_idx ON public.squad_note_folders(parent_id);
CREATE INDEX squad_note_folders_parent_note_idx ON public.squad_note_folders(parent_note_id);

ALTER TABLE public.squad_notes
  ADD COLUMN folder_id uuid REFERENCES public.squad_note_folders(id) ON DELETE SET NULL,
  ADD CHECK (parent_id IS NULL OR folder_id IS NULL);

CREATE INDEX squad_notes_folder_idx ON public.squad_notes(folder_id) WHERE folder_id IS NOT NULL;
