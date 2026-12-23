-- Brings a database made before 2026-12-22 up to date for the website. Safe to run again.
-- New databases get this from init/001_schema.sql already.
--   docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-22_website.sql
--   adds note and edited_at, removes photo (the File Name column of Chaiyaphumi.md is not stored)
\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS note text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS edited_at timestamptz;
DROP VIEW IF EXISTS device_status;
ALTER TABLE devices DROP COLUMN IF EXISTS photo;
CREATE VIEW device_status AS
SELECT d.id, d.name, d.serial, d.imei, d.qr_code, d.source, a.name AS area, d.latitude, d.longitude, d.map_url,
       COALESCE(d.is_online AND d.last_report_at > now() - interval '65 minutes', false) AS is_online,
       d.signal_strength, d.last_report_at, d.last_checked_at,
       (SELECT array_agg(f.reason ORDER BY f.reason) FROM faults f
         WHERE f.device_id = d.id AND f.cleared_at IS NULL) AS faults,
       r.is_lighting, r.battery_percent, r.battery_voltage, r.battery_current_ma, r.battery_power,
       r.led_voltage, r.led_current_ma, r.led_power, r.solar_voltage, r.solar_current_ma, r.solar_power,
       r.outer_temperature, r.inner_temperature, r.charge_capacity, r.discharge_capacity, r.run_day,
       r.controller_status, r.warning_flags,
       d.note, d.edited_at
FROM devices d
LEFT JOIN areas a ON a.id = d.area_id
LEFT JOIN LATERAL (SELECT * FROM readings WHERE device_id = d.id ORDER BY reported_at DESC LIMIT 1) r ON true
WHERE d.removed_at IS NULL;
GRANT SELECT ON device_status TO solar_app;
COMMIT;
