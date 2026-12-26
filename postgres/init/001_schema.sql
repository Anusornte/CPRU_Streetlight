-- CPRU solar street light database, PostgreSQL 17. Copied from SolarStreetLink (WebApp/database), see ../../POSTGRES_SETUP.md
\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE users (
    id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          text NOT NULL DEFAULT '' CHECK (length(name) <= 60),  -- shown on the website
    email         text NOT NULL CHECK (email = lower(email) AND email LIKE '%_@_%'),  -- signs in with this
    password_hash text NOT NULL CHECK (password_hash LIKE '$%'),   -- scrypt from the website, never a plain password
    -- admin: everything; operator: control lights and change their settings; viewer: monitor only
    role          text NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'operator', 'viewer')),
    language      text NOT NULL DEFAULT 'th' CHECK (language IN ('th', 'en')),
    theme         text NOT NULL DEFAULT 'auto' CHECK (theme IN ('light', 'dark', 'auto')),
    active        boolean NOT NULL DEFAULT true,                   -- false: cannot sign in
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz,                                     -- last change to name, email, role or active
    password_changed_at timestamptz,
    last_login_at timestamptz,
    deleted_at    timestamptz,                                     -- deleted on the website: hidden, so the history keeps the name
    CONSTRAINT users_deleted_check CHECK (deleted_at IS NULL OR (NOT active AND role <> 'admin'))
);
CREATE UNIQUE INDEX users_email_key ON users (email) WHERE deleted_at IS NULL;   -- a deleted account's email can be used again

-- Website sign-ins. The browser keeps the token in a cookie; only its SHA-256 is stored here.
CREATE TABLE sessions (
    token_hash   text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    user_id      int NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    user_agent   text CHECK (length(user_agent) <= 300)
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expires ON sessions (expires_at);

CREATE TABLE areas (
    id   int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE
);

CREATE TABLE devices (
    id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    serial          text NOT NULL UNIQUE CHECK (serial ~ '^[A-Za-z0-9]{32}$'),  -- the lamp's identity (Chaiyaphumi.md)
    imei            text UNIQUE CHECK (imei ~ '^[0-9]{15}$'),
    qr_code         text CHECK (qr_code ~ '^[0-9]{4}$'),            -- label on the pole; not unique (1765 is on two lights)
    name            text NOT NULL,
    source          text NOT NULL DEFAULT 'vendor' CHECK (source IN ('vendor', 'mqtt')),  -- where its readings come from
    area_id         int REFERENCES areas,
    latitude        double precision CHECK (latitude BETWEEN -90 AND 90),      -- ours, never the vendor's
    longitude       double precision CHECK (longitude BETWEEN -180 AND 180),
    map_url         text GENERATED ALWAYS AS                       -- Map link, always follows latitude/longitude
                        ('https://www.google.com/maps?q=' || latitude::text || ',' || longitude::text) STORED,
    note            text,                                          -- free text from the website
    edited_at       timestamptz,                                   -- last change from the website
    -- Current connection state. It lives here because an offline light repeats its old
    -- timestamp, so it never produces a new row in readings.
    is_online       boolean,
    signal_strength int,
    last_report_at  timestamptz,                                   -- the light's own time
    last_checked_at timestamptz,                                   -- when we last asked the vendor
    created_at      timestamptz NOT NULL DEFAULT now(),
    removed_at      timestamptz,                                   -- history is kept; clear this to add it again
    CHECK (num_nonnulls(serial, imei) > 0),                        -- the vendor uses the serial, MQTT the IMEI (serial is required anyway)
    CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE UNIQUE INDEX devices_active_name ON devices (lower(name)) WHERE removed_at IS NULL;
CREATE INDEX devices_area ON devices (area_id);
CREATE INDEX devices_qr_code ON devices (qr_code);

-- One row per report. Vendor names in comments where ours differ.
CREATE TABLE readings (
    device_id          int NOT NULL REFERENCES devices,
    reported_at        timestamptz NOT NULL,                       -- timestamp (Unix ms)
    is_lighting        boolean,
    battery_percent    int,
    battery_voltage    real,
    battery_current_ma real,                                       -- battery_circuit
    battery_power      real,
    led_voltage        real,
    led_current_ma     real,                                       -- led_circuit
    led_power          real,
    solar_voltage      real,                                       -- solar_panel_voltage
    solar_current_ma   real,                                       -- solar_panel_circuit
    solar_power        real,                                       -- solar_panel_power
    outer_temperature  int,
    inner_temperature  int,
    charge_capacity    real,                                       -- unit and reset time not confirmed yet
    discharge_capacity real,
    run_day            int,
    controller_status  int,                                        -- MQTT only, register 411
    warning_flags      int,                                        -- MQTT only, register 412
    PRIMARY KEY (device_id, reported_at)
);
CREATE INDEX readings_time ON readings (reported_at);

-- MQTT reports from an IMEI that no lamp has. A lamp needs a serial, so these are not added by themselves:
-- they wait here, and move to readings when a lamp with that IMEI is added (trigger claim_unknown_reports).
CREATE TABLE unknown_reports (
    imei        text NOT NULL CHECK (imei ~ '^[0-9]{15}$'),
    reported_at timestamptz NOT NULL,
    data        jsonb NOT NULL,                                    -- as given to save_mqtt_reading
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (imei, reported_at)
);

-- IMEIs whose reports are not kept while no lamp has them. A lamp in the list is always saved.
CREATE TABLE ignored_imeis (
    imei     text PRIMARY KEY CHECK (imei ~ '^[0-9]{15}$'),
    added_at timestamptz NOT NULL DEFAULT now()
);

-- Every action sent to a light. Also the audit log, so the app cannot delete rows.
CREATE TABLE commands (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id      int NOT NULL REFERENCES devices,
    user_id        int REFERENCES users,                           -- empty = the system itself
    action         text NOT NULL CHECK (action IN
                       ('on', 'off', 'dim', 'auto', 'refresh', 'refresh_params', 'set_params', 'add', 'remove')),
    params         jsonb NOT NULL DEFAULT '{}',                    -- values sent, without the access token
    status         text NOT NULL DEFAULT 'pending' CHECK (status IN
                       ('pending', 'sent', 'confirmed', 'not_confirmed', 'failed')),
    vendor_code    int,                                            -- 1001 = issued, not yet confirmed
    vendor_message text,
    result         jsonb,                                          -- what the lamp answered (Node-RED)
    created_at     timestamptz NOT NULL DEFAULT now(),
    sent_at        timestamptz,
    finished_at    timestamptz,
    CHECK (action <> 'dim' OR coalesce((params->>'power')::int BETWEEN 0 AND 100, false))
);
CREATE INDEX commands_open ON commands (created_at) WHERE status IN ('pending', 'sent');

-- Alerts from the Node-RED Monitor tab: lamp offline or back online, warning raised or cleared.
CREATE TABLE alarm_events (
    id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    imei   text NOT NULL CHECK (imei ~ '^[0-9]{15}$'),             -- by IMEI, so an alert never waits for its device row
    at     timestamptz NOT NULL,
    event  text NOT NULL CHECK (event IN ('offline', 'online', 'warning', 'cleared')),
    detail text
);
CREATE INDEX alarm_events_imei ON alarm_events (imei, at DESC);
CREATE INDEX alarm_events_at ON alarm_events (at);

CREATE INDEX commands_pending ON commands (id) WHERE status = 'pending';
CREATE INDEX commands_device ON commands (device_id, id DESC);

-- The last settings read from each lamp's controller (G7 registers 200-231), so the website can show and change them.
CREATE TABLE device_settings (
    device_id int PRIMARY KEY REFERENCES devices,
    registers int[] NOT NULL CHECK (array_length(registers, 1) = 32),
    read_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE api_usage (
    device_id int NOT NULL REFERENCES devices,
    endpoint  text NOT NULL,
    called_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_usage_lookup ON api_usage (device_id, endpoint, called_at);

-- One open order per area. A light without an area gets its own order.
CREATE TABLE repair_orders (
    id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,    -- shown as RO-001
    area_id       int REFERENCES areas,
    device_id     int REFERENCES devices,
    level         int NOT NULL CHECK (level BETWEEN 1 AND 3),
    status        text NOT NULL DEFAULT 'order' CHECK (status IN ('order', 'checkin', 'repair', 'accept', 'done')),
    team          text,
    due_at        timestamptz NOT NULL,
    alerted_level int NOT NULL DEFAULT 0,                          -- highest level the team was told about
    opened_at     timestamptz NOT NULL DEFAULT now(),
    closed_at     timestamptz,
    updated_by    int REFERENCES users,                            -- empty = the system itself
    CHECK (num_nonnulls(area_id, device_id) = 1)
);
CREATE UNIQUE INDEX repair_orders_open_area ON repair_orders (area_id) WHERE status <> 'done';
CREATE UNIQUE INDEX repair_orders_open_device ON repair_orders (device_id) WHERE status <> 'done';

CREATE TABLE faults (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id       int NOT NULL REFERENCES devices,
    reason          text NOT NULL CHECK (reason IN ('offline', 'lamp')),   -- lamp = online but dark
    detected_at     timestamptz NOT NULL DEFAULT now(),
    cleared_at      timestamptz CHECK (cleared_at >= detected_at),
    repair_order_id int REFERENCES repair_orders
);
CREATE UNIQUE INDEX faults_open ON faults (device_id, reason) WHERE cleared_at IS NULL;
CREATE INDEX faults_order ON faults (repair_order_id);

-- Filled by the trigger below.
CREATE TABLE repair_order_events (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    repair_order_id int NOT NULL REFERENCES repair_orders,
    at              timestamptz NOT NULL DEFAULT now(),
    user_id         int REFERENCES users,
    level           int NOT NULL,
    status          text NOT NULL,
    team            text,
    due_at          timestamptz NOT NULL
);
CREATE INDEX repair_order_events_order ON repair_order_events (repair_order_id, at);

-- The conditions of the three levels, set by an admin on the Repairs page.
CREATE TABLE repair_rules (
    id          int PRIMARY KEY DEFAULT 1 CHECK (id = 1),          -- always one row
    level2_from int NOT NULL DEFAULT 3 CHECK (level2_from >= 2),   -- faulty lights in an area; fewer = level 1
    level3_from int NOT NULL DEFAULT 6 CHECK (level3_from <= 1000),
    days1       int NOT NULL DEFAULT 30 CHECK (days1 BETWEEN 1 AND 365),
    days2       int NOT NULL DEFAULT 15 CHECK (days2 BETWEEN 1 AND 365),
    days3       int NOT NULL DEFAULT 5  CHECK (days3 BETWEEN 1 AND 365),
    working1    boolean NOT NULL DEFAULT true,                     -- count working days only (Monday to Friday)
    working2    boolean NOT NULL DEFAULT false,
    working3    boolean NOT NULL DEFAULT false,
    color1      text CONSTRAINT repair_rules_color1_check CHECK (color1 ~ '^#[0-9a-f]{6}$'),   -- background of the level on the website; NULL = standard
    color2      text CONSTRAINT repair_rules_color2_check CHECK (color2 ~ '^#[0-9a-f]{6}$'),
    color3      text CONSTRAINT repair_rules_color3_check CHECK (color3 ~ '^#[0-9a-f]{6}$'),
    updated_at  timestamptz,
    updated_by  int REFERENCES users,
    CHECK (level3_from > level2_from)
);
INSERT INTO repair_rules DEFAULT VALUES;

-- Lighting parameters saved by name on the Settings page, to load and send again.
CREATE TABLE parameter_sets (
    id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name       text NOT NULL CONSTRAINT parameter_sets_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 60),
    settings   jsonb NOT NULL CONSTRAINT parameter_sets_settings_check CHECK (jsonb_typeof(settings) = 'object'),   -- only the values that were filled in
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by int REFERENCES users
);
CREATE UNIQUE INDEX parameter_sets_name ON parameter_sets (lower(name));

-- ─── Repair order rules ──────────────────────────────────────────────────────
CREATE FUNCTION repair_order_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'done' THEN
        RAISE EXCEPTION 'repair order % is closed', OLD.id;
    END IF;
    NEW.level := greatest(OLD.level, NEW.level);                   -- a level never drops
    IF NEW.level > OLD.level THEN
        NEW.due_at := least(OLD.due_at, NEW.due_at);               -- and can only bring the date forward
    END IF;
    IF NEW.status = 'done' THEN
        IF EXISTS (SELECT FROM faults WHERE repair_order_id = NEW.id AND cleared_at IS NULL) THEN
            RAISE EXCEPTION 'repair order % still has faulty lights', NEW.id;
        END IF;
        NEW.closed_at := now();
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER repair_order_rules BEFORE UPDATE ON repair_orders
    FOR EACH ROW EXECUTE FUNCTION repair_order_rules();

CREATE FUNCTION repair_order_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' OR (OLD.level, OLD.status, OLD.team, OLD.due_at)
            IS DISTINCT FROM (NEW.level, NEW.status, NEW.team, NEW.due_at) THEN
        INSERT INTO repair_order_events (repair_order_id, user_id, level, status, team, due_at)
        VALUES (NEW.id, NEW.updated_by, NEW.level, NEW.status, NEW.team, NEW.due_at);
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER repair_order_log AFTER INSERT OR UPDATE ON repair_orders
    FOR EACH ROW EXECUTE FUNCTION repair_order_log();

-- ─── For the collector ───────────────────────────────────────────────────────
-- Ask before every vendor call. Returns false when the limit is reached: do not call.
-- The vendor allows 100 per 24 h, per light, per endpoint.
CREATE FUNCTION try_use_api(p_device int, p_endpoint text, p_limit int DEFAULT 100)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(p_device, hashtext(p_endpoint));  -- two calls at once count correctly
    IF (SELECT count(*) FROM api_usage WHERE device_id = p_device AND endpoint = p_endpoint
            AND called_at > clock_timestamp() - interval '24 hours') >= p_limit THEN
        RETURN false;
    END IF;
    INSERT INTO api_usage VALUES (p_device, p_endpoint, clock_timestamp());
    RETURN true;
END $$;

-- Saves the "data" object of /deviceStatus. Returns true when it was a new reading.
-- The vendor's coordinates are ignored on purpose.
CREATE FUNCTION save_reading(d jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
    dev int;
    ts  timestamptz := to_timestamp(nullif((d->>'timestamp')::numeric, 0) / 1000.0);
BEGIN
    UPDATE devices SET
        is_online       = (d->>'is_online')::numeric::int = 1,
        signal_strength = (d->>'signal_strength')::numeric::int,
        last_report_at  = greatest(last_report_at, ts),
        last_checked_at = now()
    WHERE serial = d->>'serial' RETURNING id INTO dev;
    IF dev IS NULL THEN
        RAISE EXCEPTION 'unknown serial %', d->>'serial';
    END IF;
    IF ts IS NULL THEN RETURN false; END IF;                       -- never reported yet
    INSERT INTO readings VALUES (dev, ts,
        (d->>'is_lighting')::numeric::int = 1, (d->>'battery_percent')::numeric::int,
        (d->>'battery_voltage')::real, (d->>'battery_circuit')::real, (d->>'battery_power')::real,
        (d->>'led_voltage')::real, (d->>'led_circuit')::real, (d->>'led_power')::real,
        (d->>'solar_panel_voltage')::real, (d->>'solar_panel_circuit')::real, (d->>'solar_panel_power')::real,
        (d->>'outer_temperature')::numeric::int, (d->>'inner_temperature')::numeric::int,
        (d->>'charge_capacity')::real, (d->>'discharge_capacity')::real, (d->>'run_day')::numeric::int)
    ON CONFLICT DO NOTHING;
    RETURN FOUND;
END $$;

-- Saves one decoded MQTT report. A report from an IMEI that no lamp has waits in unknown_reports.
-- The names in d are the column names of readings. Returns true when it was a new reading.
CREATE FUNCTION save_mqtt_reading(p_imei text, p_at timestamptz, d jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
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

-- When a lamp gets an IMEI (added, or IMEI changed), its waiting reports move to readings.
CREATE FUNCTION claim_unknown_reports() RETURNS trigger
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
CREATE TRIGGER claim_unknown_reports AFTER INSERT OR UPDATE OF imei ON devices
    FOR EACH ROW EXECUTE FUNCTION claim_unknown_reports();

-- ─── For the website ─────────────────────────────────────────────────────────
-- Dashboard, device list, map and device details: every active light with its latest reading.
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

-- Energy per light and Thai calendar day, worked out from power, because the vendor's
-- capacity fields are not confirmed. Each reading counts until the next one, at most 1 hour.
CREATE FUNCTION daily_energy(p_from date, p_to date)
RETURNS TABLE (device_id int, day date, solar_wh double precision, led_wh double precision, readings bigint)
LANGUAGE sql STABLE AS $$
    SELECT r.device_id, (r.reported_at AT TIME ZONE 'Asia/Bangkok')::date,
           sum(r.solar_power * r.hours), sum(r.led_power * r.hours), count(*)
    FROM (SELECT x.device_id, x.reported_at, x.solar_power, x.led_power,
                 least(1, extract(epoch FROM coalesce(lead(x.reported_at) OVER
                     (PARTITION BY x.device_id ORDER BY x.reported_at), now()) - x.reported_at) / 3600) AS hours
          FROM readings x
          WHERE x.reported_at >= p_from::timestamp AT TIME ZONE 'Asia/Bangkok'
            -- one extra hour, so the last reading of the period sees the one after it
            AND x.reported_at < (p_to + 1)::timestamp AT TIME ZONE 'Asia/Bangkok' + interval '1 hour') r
    WHERE r.reported_at < (p_to + 1)::timestamp AT TIME ZONE 'Asia/Bangkok'
    GROUP BY 1, 2
$$;

-- Saved daily totals, because a year of readings takes about 10 seconds to add up.
CREATE TABLE energy_daily (
    device_id int NOT NULL REFERENCES devices,
    day       date NOT NULL,                                       -- Thai calendar day
    solar_wh  double precision,
    led_wh    double precision,
    readings  bigint NOT NULL,
    PRIMARY KEY (device_id, day)
);
CREATE INDEX energy_daily_day ON energy_daily (day);

-- Run after each collection for yesterday and today. Safe to repeat.
CREATE FUNCTION save_daily_energy(p_from date, p_to date) RETURNS void LANGUAGE sql AS $$
    INSERT INTO energy_daily SELECT * FROM daily_energy(p_from, p_to)
    ON CONFLICT (device_id, day) DO UPDATE
    SET solar_wh = excluded.solar_wh, led_wh = excluded.led_wh, readings = excluded.readings
$$;

COMMIT;
