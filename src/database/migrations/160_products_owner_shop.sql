-- 160_products_owner_shop.sql
--
-- A store can create products of its own. owner_shop_id says which store;
-- NULL (every existing row) is the shared HQ catalogue.
--
-- Customers only ever see what their store lists in shop_products, so the
-- trigger below is the real guarantee: whatever code path tries it (attach,
-- bulk import, a future feature), an owned product cannot be listed by, or
-- moved to, any other store.

ALTER TABLE products ADD COLUMN IF NOT EXISTS owner_shop_id UUID NULL REFERENCES shops(id);

CREATE INDEX IF NOT EXISTS idx_products_owner_shop
  ON products (owner_shop_id) WHERE owner_shop_id IS NOT NULL;

-- Families (pack sizes) are shared HQ groups; an owned product inside one
-- would show up among the sizes offered at other stores.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_owned_no_family') THEN
    ALTER TABLE products ADD CONSTRAINT chk_products_owned_no_family
      CHECK (owner_shop_id IS NULL OR product_family_id IS NULL);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION shop_products_check_owner() RETURNS trigger AS $$
DECLARE
  owner UUID;
BEGIN
  SELECT owner_shop_id INTO owner FROM products WHERE id = NEW.product_id;
  IF owner IS NOT NULL AND owner <> NEW.shop_id THEN
    RAISE EXCEPTION 'This product belongs to another store' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_shop_products_check_owner ON shop_products;
CREATE TRIGGER trg_shop_products_check_owner
  BEFORE INSERT OR UPDATE OF shop_id, product_id ON shop_products
  FOR EACH ROW EXECUTE FUNCTION shop_products_check_owner();
