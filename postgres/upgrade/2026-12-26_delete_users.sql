-- Upgrade: user accounts can be deleted on the website. The row stays hidden, so the history keeps the name,
-- and the email can be used again for a new account. Safe to run again.
-- docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-26_delete_users.sql
\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_deleted_check;
ALTER TABLE users ADD CONSTRAINT users_deleted_check CHECK (deleted_at IS NULL OR (NOT active AND role <> 'admin'));
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (email) WHERE deleted_at IS NULL;
COMMIT;
