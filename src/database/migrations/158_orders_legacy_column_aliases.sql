-- 158_orders_legacy_column_aliases.sql
-- Migration 106 renamed orders.user_id -> customer_id and
-- orders.total_amount -> total_payable, but many dashboard, report,
-- analytics and customer queries still read the old names and fail with
-- "column ... does not exist" (e.g. review publishing, profile stats).
-- Read-only generated aliases make every legacy read work again.
-- Writes must keep using customer_id / total_payable.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS user_id UUID GENERATED ALWAYS AS (customer_id) STORED;
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10,2) GENERATED ALWAYS AS (total_payable) STORED;
CREATE INDEX IF NOT EXISTS idx_orders_user_id_alias ON orders (user_id);
