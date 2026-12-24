-- 159_shop_order_prefix_unique.sql
--
-- Order numbers are FC-<order_prefix>-<date>-<daily sequence of that store>,
-- and orders.order_number is UNIQUE. Stores created after migration 119 never
-- got a prefix, so they all shared the 'STR' fallback: the second such store
-- to take an order on a given day would generate a number that already exists
-- and its checkout would fail. A prefix longer than 3 characters also fails
-- (20-character guard in orders.repository.js).
--
-- Give every store with a blank, over-long or duplicate prefix a free
-- 3-character one. The oldest store keeps a duplicated prefix. Existing order
-- numbers are not touched.

DO $$
DECLARE
  shop RECORD;
  base TEXT;
  candidate TEXT;
  n INTEGER;
BEGIN
  FOR shop IN
    SELECT s.id, s.city, s.name
      FROM shops s
     WHERE COALESCE(s.order_prefix, '') = ''
        OR LENGTH(s.order_prefix) > 3
        OR EXISTS (
             SELECT 1 FROM shops o
              WHERE o.order_prefix = s.order_prefix
                AND (o.created_at, o.id) < (s.created_at, s.id)
           )
     ORDER BY s.created_at, s.id
  LOOP
    base := LEFT(REGEXP_REPLACE(UPPER(COALESCE(shop.city, '') || COALESCE(shop.name, '')), '[^A-Z]', '', 'g') || 'XXX', 3);
    candidate := base;
    n := 1;
    WHILE candidate = 'STR' OR EXISTS (SELECT 1 FROM shops WHERE order_prefix = candidate AND id <> shop.id) LOOP
      n := n + 1;
      candidate := CASE
        WHEN n <= 9 THEN LEFT(base, 2) || n::text
        WHEN n <= 99 THEN LEFT(base, 1) || LPAD(n::text, 2, '0')
        ELSE LPAD(n::text, 3, '0')
      END;
      IF n > 999 THEN RAISE EXCEPTION 'No free order prefix left'; END IF;
    END LOOP;
    UPDATE shops SET order_prefix = candidate WHERE id = shop.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_shops_order_prefix
  ON shops (order_prefix) WHERE order_prefix IS NOT NULL AND order_prefix <> '';
