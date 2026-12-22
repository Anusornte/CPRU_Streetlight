-- The serial number becomes every lamp's identity. Safe to run again.
-- New databases get this from init/001_schema.sql and init/003_app_role.sql already.
--   docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-23_serial.sql
-- Lamps without a serial (added by MQTT from their IMEI) are taken out of devices. Their readings are kept
-- in unknown_reports and come back when a lamp with that IMEI is added. Stops if one of them has commands,
-- settings or repair orders, so nothing of the audit log is lost.
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS unknown_reports (
    imei        text NOT NULL CHECK (imei ~ '^[0-9]{15}$'),
    reported_at timestamptz NOT NULL,
    data        jsonb NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (imei, reported_at)
);
GRANT SELECT, INSERT ON unknown_reports TO solar_app;

DO $$
DECLARE names text;
BEGIN
    SELECT string_agg(d.name, ', ') INTO names FROM devices d WHERE d.serial IS NULL AND (
        EXISTS (SELECT FROM commands c WHERE c.device_id = d.id) OR
        EXISTS (SELECT FROM device_settings s WHERE s.device_id = d.id) OR
        EXISTS (SELECT FROM repair_orders o WHERE o.device_id = d.id) OR
        EXISTS (SELECT FROM faults f WHERE f.device_id = d.id AND f.repair_order_id IS NOT NULL));
    IF names IS NOT NULL THEN
        RAISE EXCEPTION 'lamps without a serial have commands, settings or repairs: %. Give them a serial first.', names;
    END IF;
END $$;

-- Their readings wait in unknown_reports, in the form save_mqtt_reading takes.
INSERT INTO unknown_reports (imei, reported_at, data)
SELECT d.imei, r.reported_at,
       (to_jsonb(r) - 'device_id' - 'reported_at') || jsonb_build_object('signal_strength', d.signal_strength)
FROM devices d JOIN readings r ON r.device_id = d.id
WHERE d.serial IS NULL AND d.imei IS NOT NULL
ON CONFLICT DO NOTHING;

DELETE FROM energy_daily WHERE device_id IN (SELECT id FROM devices WHERE serial IS NULL);
DELETE FROM api_usage    WHERE device_id IN (SELECT id FROM devices WHERE serial IS NULL);
DELETE FROM faults       WHERE device_id IN (SELECT id FROM devices WHERE serial IS NULL);
DELETE FROM readings     WHERE device_id IN (SELECT id FROM devices WHERE serial IS NULL);
DELETE FROM devices      WHERE serial IS NULL;
ALTER TABLE devices ALTER COLUMN serial SET NOT NULL;

CREATE OR REPLACE FUNCTION save_mqtt_reading(p_imei text, p_at timestamptz, d jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE dev int;
BEGIN
    SELECT id INTO dev FROM devices WHERE imei = p_imei;
    IF dev IS NULL THEN
        INSERT INTO unknown_reports (imei, reported_at, data) VALUES (p_imei, p_at, d) ON CONFLICT DO NOTHING;
        RETURN false;
    END IF;
    UPDATE devices SET
        source          = 'mqtt',
        signal_strength = CASE WHEN last_report_at > p_at THEN signal_strength ELSE (d->>'signal_strength')::int END,
        last_report_at  = greatest(last_report_at, p_at),
        is_online       = greatest(last_report_at, p_at) > now() - interval '65 minutes',
        last_checked_at = now()
    WHERE id = dev;
    INSERT INTO readings SELECT (jsonb_populate_record(NULL::readings,
        d || jsonb_build_object('device_id', dev, 'reported_at', p_at))).*
    ON CONFLICT DO NOTHING;
    RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION claim_unknown_reports() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
    IF NEW.imei IS NULL OR (TG_OP = 'UPDATE' AND NEW.imei IS NOT DISTINCT FROM OLD.imei) THEN
        RETURN NULL;
    END IF;
    WITH u AS (DELETE FROM unknown_reports WHERE imei = NEW.imei RETURNING imei, reported_at, data)
    SELECT count(save_mqtt_reading(u.imei, u.reported_at, u.data)) INTO n FROM u;
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS claim_unknown_reports ON devices;
CREATE TRIGGER claim_unknown_reports AFTER INSERT OR UPDATE OF imei ON devices
    FOR EACH ROW EXECUTE FUNCTION claim_unknown_reports();
COMMIT;
