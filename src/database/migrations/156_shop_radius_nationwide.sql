-- Allow a single store to serve the whole country (FreshCuts runs one global
-- store for now). The old cap of 100 km (and NUMERIC(5,2), max 999.99) made
-- every customer outside Kolkata see "your area is not available".
-- 5000 km covers all of India.
ALTER TABLE shops DROP CONSTRAINT IF EXISTS chk_shops_delivery_radius;
ALTER TABLE shops ALTER COLUMN delivery_radius_km TYPE NUMERIC(7,2);
ALTER TABLE shops ADD CONSTRAINT chk_shops_delivery_radius
  CHECK (delivery_radius_km >= 0.50 AND delivery_radius_km <= 5000.00);
