-- Drying step (PLAN_DRYING_STEP.md): one new order status.
--
--   in_drying   washed, being dried (tumble dryer or hung up). Entered from
--               in_cleaning; goes on to in_ironing or ready_for_delivery.
--
-- The new enum value is not used in this file (Postgres does not allow a new
-- enum value to be used in the transaction that adds it). The column is a
-- plain timestamp, stamped by updateOrderStatusGuarded on entry.

ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'in_drying' AFTER 'in_cleaning';

ALTER TABLE public.orders
  ADD COLUMN in_drying_at timestamptz;
