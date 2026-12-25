-- Background colour of each repair level becomes a setting (Repairs page, admin). Safe to run again: saved colours are kept.
-- New databases get this from init/001_schema.sql already.
-- Run this before starting a website version that uses it.
--   docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-26_level_colors.sql
\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE repair_rules                                           -- NULL = standard colour
    ADD COLUMN IF NOT EXISTS color1 text CONSTRAINT repair_rules_color1_check CHECK (color1 ~ '^#[0-9a-f]{6}$'),
    ADD COLUMN IF NOT EXISTS color2 text CONSTRAINT repair_rules_color2_check CHECK (color2 ~ '^#[0-9a-f]{6}$'),
    ADD COLUMN IF NOT EXISTS color3 text CONSTRAINT repair_rules_color3_check CHECK (color3 ~ '^#[0-9a-f]{6}$');
COMMIT;
