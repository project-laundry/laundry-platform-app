-- Damage reports: what the cleaner documents about damaged laundry BEFORE the
-- wash starts — one photo and an optional note per report.
--
-- 1) order_damage_reports: one row per report. The id is made up by the
--    cleaner's browser and is also the file name of the photo. Rows are added
--    and removed only while the order is picked up and not yet being washed
--    (PRE_WASH_STATUSES in src/lib/utils/order-status.ts); the application
--    enforces that.
-- 2) Private storage bucket for the photos (<order id>/<report id>.jpg). No
--    storage policies: only the service role (createAdminClient) reads and
--    writes it.
--
-- The table is service role only: RLS on with no policies, and no grants to
-- anon or authenticated (same as order_events).

CREATE TABLE public.order_damage_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  photo_path text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_damage_reports_note_length CHECK (char_length(note) <= 500)
);

CREATE INDEX order_damage_reports_order_id_created_at_idx
  ON public.order_damage_reports (order_id, created_at);

ALTER TABLE public.order_damage_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.order_damage_reports FROM anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('order-damage-photos', 'order-damage-photos', false, 1048576, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;
