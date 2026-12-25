-- Upgrade: a list of IMEIs whose reports are not kept, and the three unknown lamps in it.
-- Their waiting reports are deleted. Safe to run again.
-- docker compose exec -T postgres psql -U solar_owner -d solar < postgres/upgrade/2026-12-26_ignored_imeis.sql
\set ON_ERROR_STOP on
BEGIN;

-- IMEIs whose reports are not kept while no lamp has them. A lamp in the list is always saved.
CREATE TABLE IF NOT EXISTS ignored_imeis (
    imei     text PRIMARY KEY CHECK (imei ~ '^[0-9]{15}$'),
    added_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON ignored_imeis TO solar_app;

CREATE OR REPLACE FUNCTION save_mqtt_reading(p_imei text, p_at timestamptz, d jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE dev int;
BEGIN
    SELECT id INTO dev FROM devices WHERE imei = p_imei;
    IF dev IS NULL THEN
        INSERT INTO unknown_reports (imei, reported_at, data) SELECT p_imei, p_at, d
         WHERE NOT EXISTS (SELECT FROM ignored_imeis WHERE imei = p_imei) ON CONFLICT DO NOTHING;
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

INSERT INTO ignored_imeis (imei)
SELECT i FROM unnest(ARRAY['864865083327800', '864865083329673', '867920075008640']) i
 WHERE NOT EXISTS (SELECT FROM devices WHERE imei = i)
ON CONFLICT DO NOTHING;
DELETE FROM unknown_reports WHERE imei IN ('864865083327800', '864865083329673', '867920075008640');

COMMIT;
