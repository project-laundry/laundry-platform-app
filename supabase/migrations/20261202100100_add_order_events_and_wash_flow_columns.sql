-- Wash flow (PLAN_WASH_FLOW.md): the columns of the new order statuses and
-- the order feed.
--
-- 1) orders: one timestamp per new status (stamped by updateOrderStatusGuarded
--    on entry, latest entry wins) and returned_unwashed.
-- 2) order_events: every status change and every decision on an order. Service
--    role only (createAdminClient): RLS on with no policies, and no grants to
--    anon or authenticated.
-- 3) A trigger writes one status_changed event for every new order and every
--    status change, so no code path can forget it. Application code never
--    writes status_changed itself.
-- 4) Backfill: one status_changed event per set timestamp of every existing
--    order, so the feed is complete for orders created before this migration.

ALTER TABLE public.orders
  ADD COLUMN awaiting_price_approval_at timestamptz,
  ADD COLUMN price_declined_at timestamptz,
  ADD COLUMN ready_to_wash_at timestamptz,
  ADD COLUMN in_ironing_at timestamptz,
  ADD COLUMN returned_unwashed boolean NOT NULL DEFAULT false;

CREATE TABLE public.order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  type text NOT NULL,
  actor_role text NOT NULL,
  actor_user_id uuid,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_events_actor_role_check
    CHECK (actor_role IN ('customer', 'cleaner', 'admin', 'system'))
);

CREATE INDEX order_events_order_id_created_at_idx ON public.order_events (order_id, created_at);

ALTER TABLE public.order_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.order_events FROM anon, authenticated;

-- Backfill before the trigger exists (it reads orders and writes order_events
-- only, so the order of the two does not matter for correctness).
INSERT INTO public.order_events (order_id, type, actor_role, data, created_at)
SELECT
  o.id,
  'status_changed',
  'system',
  jsonb_build_object('from', e.from_status, 'to', e.to_status),
  e.at
FROM public.orders o
CROSS JOIN LATERAL (
  VALUES
    (NULL::text, 'pending_assignment', o.created_at),
    ('pending_assignment', 'pickup_scheduled', o.assigned_at),
    (NULL::text, 'picked_up', o.picked_up_at),
    (NULL::text, 'in_cleaning', o.in_cleaning_at),
    (NULL::text, 'ready_for_delivery', o.ready_for_delivery_at),
    (NULL::text, 'out_for_delivery', o.out_for_delivery_at),
    (NULL::text, 'completed', o.completed_at),
    (NULL::text, 'cancelled', o.cancelled_at)
) AS e(from_status, to_status, at)
WHERE e.at IS NOT NULL;

CREATE FUNCTION public.log_order_status_change() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.order_events (order_id, type, actor_role, data)
    VALUES (
      NEW.id,
      'status_changed',
      'system',
      jsonb_build_object('from', NULL::text, 'to', NEW.status::text)
    );
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.order_events (order_id, type, actor_role, data)
    VALUES (
      NEW.id,
      'status_changed',
      'system',
      jsonb_build_object('from', OLD.status::text, 'to', NEW.status::text)
    );
  END IF;
  RETURN NULL;
END;
$$;

-- Trigger functions are not an API (same hardening as
-- 20261122140000_harden_grants_and_trigger_functions.sql).
REVOKE ALL ON FUNCTION public.log_order_status_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_order_status_change() TO service_role, supabase_auth_admin;

CREATE TRIGGER log_order_status_change
  AFTER INSERT OR UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.log_order_status_change();
