-- Saved lamp parameters (Settings page, admin and operator). Safe to run again: saved sets are kept.
-- New databases get this from init/001_schema.sql and init/003_app_role.sql already.
-- Run this before starting a website version that uses it.
--   docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-26_parameter_sets.sql
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS parameter_sets (
    id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name       text NOT NULL CONSTRAINT parameter_sets_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 60),
    settings   jsonb NOT NULL CONSTRAINT parameter_sets_settings_check CHECK (jsonb_typeof(settings) = 'object'),   -- only the values that were filled in
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by int REFERENCES users
);
CREATE UNIQUE INDEX IF NOT EXISTS parameter_sets_name ON parameter_sets (lower(name));
GRANT SELECT, INSERT, UPDATE, DELETE ON parameter_sets TO solar_app;
COMMIT;
