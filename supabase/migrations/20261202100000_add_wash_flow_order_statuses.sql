-- Wash flow (PLAN_WASH_FLOW.md): four new order statuses.
--
--   awaiting_price_approval  a price above the customer's estimate waits for the customer
--   price_declined           the customer declined the price with a message
--   ready_to_wash            counted and priced, the wash is not started
--   in_ironing               washed, being ironed
--
-- This file holds ONLY the enum values: Postgres does not allow a new enum
-- value to be used in the transaction that adds it, so everything that
-- builds on them is in the next migration.

ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'awaiting_price_approval' AFTER 'picked_up';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'price_declined' AFTER 'awaiting_price_approval';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'ready_to_wash' AFTER 'price_declined';
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'in_ironing' AFTER 'in_cleaning';
