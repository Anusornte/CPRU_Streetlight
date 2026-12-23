-- Repair level conditions become settings (Repairs page, admin). Safe to run again: saved settings are kept.
-- New databases get this from init/001_schema.sql and init/003_app_role.sql already.
-- Run this before starting a website version that uses it.
--   docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-23_repair_rules.sql
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS repair_rules (
    id          int PRIMARY KEY DEFAULT 1 CHECK (id = 1),          -- always one row
    level2_from int NOT NULL DEFAULT 3 CHECK (level2_from >= 2),   -- faulty lights in an area; fewer = level 1
    level3_from int NOT NULL DEFAULT 6 CHECK (level3_from <= 1000),
    days1       int NOT NULL DEFAULT 30 CHECK (days1 BETWEEN 1 AND 365),
    days2       int NOT NULL DEFAULT 15 CHECK (days2 BETWEEN 1 AND 365),
    days3       int NOT NULL DEFAULT 5  CHECK (days3 BETWEEN 1 AND 365),
    working1    boolean NOT NULL DEFAULT true,                     -- count working days only (Monday to Friday)
    working2    boolean NOT NULL DEFAULT false,
    working3    boolean NOT NULL DEFAULT false,
    updated_at  timestamptz,
    updated_by  int REFERENCES users,
    CHECK (level3_from > level2_from)
);
INSERT INTO repair_rules DEFAULT VALUES ON CONFLICT DO NOTHING;
GRANT SELECT, UPDATE ON repair_rules TO solar_app;
COMMIT;
