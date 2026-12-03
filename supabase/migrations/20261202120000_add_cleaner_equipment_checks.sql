-- Cleaner equipment control.
--
-- 1) cleaners.has_dryer: asked in onboarding step 3 and editable in settings.
--    Decides whether the equipment check includes the dryer task and photo.
-- 2) cleaners.machine_photo_path: path (in the bucket below) of the photo of
--    the washing machine taken in onboarding step 3. NULL for cleaners who
--    registered before the photo was stored.
-- 3) cleaner_equipment_checks: one row per submitted check (ticked tasks +
--    photo paths). A check is valid for EQUIPMENT_CHECK_INTERVAL_DAYS days
--    (src/lib/config/equipment-check.ts); validity is computed on read, never
--    stored. An admin can reject a check (rejected_at + rejection_reason).
-- 4) cleaner_latest_equipment_checks: the newest check per cleaner.
-- 5) Private storage bucket for the photos. No storage policies: only the
--    service role (createAdminClient) reads and writes it.
--
-- Table and view are service role only: RLS on with no policies, and no
-- grants to anon or authenticated (same as order_evaluations).

ALTER TABLE public.cleaners
  ADD COLUMN has_dryer boolean NOT NULL DEFAULT false,
  ADD COLUMN machine_photo_path text;

COMMENT ON COLUMN public.cleaners.has_dryer IS
  'Whether the cleaner has a tumble dryer. Adds the dryer task and photo to the equipment check.';
COMMENT ON COLUMN public.cleaners.machine_photo_path IS
  'Path in the cleaner-equipment bucket of the washing machine photo from onboarding. NULL for older profiles.';

CREATE TABLE public.cleaner_equipment_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cleaner_id uuid NOT NULL REFERENCES public.cleaners(id) ON DELETE CASCADE,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  had_dryer boolean NOT NULL,
  confirmed_tasks jsonb NOT NULL,
  photos jsonb NOT NULL,
  rejected_at timestamptz,
  rejection_reason text,
  CONSTRAINT cleaner_equipment_checks_rejection_reason_length
    CHECK (char_length(rejection_reason) <= 500),
  CONSTRAINT cleaner_equipment_checks_rejection_pair
    CHECK ((rejected_at IS NULL) = (rejection_reason IS NULL))
);

CREATE INDEX cleaner_equipment_checks_cleaner_submitted_idx
  ON public.cleaner_equipment_checks (cleaner_id, submitted_at DESC);

ALTER TABLE public.cleaner_equipment_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cleaner_equipment_checks FROM anon, authenticated;

CREATE VIEW public.cleaner_latest_equipment_checks
  WITH (security_invoker = true) AS
  SELECT DISTINCT ON (cleaner_id) *
  FROM public.cleaner_equipment_checks
  ORDER BY cleaner_id, submitted_at DESC;

REVOKE ALL ON TABLE public.cleaner_latest_equipment_checks FROM anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('cleaner-equipment', 'cleaner-equipment', false, 1048576, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;
