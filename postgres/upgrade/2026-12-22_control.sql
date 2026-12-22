-- Light control from the website: roles admin / operator / viewer, the command queue for Node-RED,
-- and the last settings read from each lamp. Safe to run again.
--   docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-22_control.sql
\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
UPDATE users SET role = 'viewer' WHERE role = 'user';
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'viewer';
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'operator', 'viewer'));

ALTER TABLE commands DROP CONSTRAINT IF EXISTS commands_action_check;
ALTER TABLE commands ADD CONSTRAINT commands_action_check CHECK (action IN
    ('on', 'off', 'dim', 'auto', 'refresh', 'refresh_params', 'set_params', 'add', 'remove'));
ALTER TABLE commands ADD COLUMN IF NOT EXISTS result jsonb;
CREATE INDEX IF NOT EXISTS commands_pending ON commands (id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS commands_device ON commands (device_id, id DESC);

CREATE TABLE IF NOT EXISTS device_settings (
    device_id int PRIMARY KEY REFERENCES devices,
    registers int[] NOT NULL CHECK (array_length(registers, 1) = 32),
    read_at   timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON device_settings TO solar_app;
REVOKE UPDATE ON commands FROM solar_app;
GRANT UPDATE (status, vendor_code, vendor_message, result, sent_at, finished_at) ON commands TO solar_app;
COMMIT;
