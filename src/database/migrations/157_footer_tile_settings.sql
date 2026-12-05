-- 157_footer_tile_settings.sql
-- Dashboard-controlled centre tile of the mobile bottom navigation
-- (formerly the hard-coded "READY TO COOK" button). Single GLOBAL row.
CREATE TABLE IF NOT EXISTS footer_tile_settings (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  enabled          BOOLEAN NOT NULL DEFAULT TRUE,
  label            TEXT NOT NULL DEFAULT 'READY TO COOK',
  image_url        TEXT NULL,
  background_color TEXT NOT NULL DEFAULT '#C32D2E',
  target_type      TEXT NOT NULL DEFAULT 'tab'
                   CHECK (target_type IN ('category','tab','product','url')),
  target_id        TEXT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by       UUID NULL REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_footer_tile_settings_singleton
  ON footer_tile_settings ((1));

INSERT INTO footer_tile_settings (enabled, label)
SELECT TRUE, 'READY TO COOK'
WHERE NOT EXISTS (SELECT 1 FROM footer_tile_settings);
