-- Checks the database rules. Everything is rolled back, so it is safe on a live database.
\set ON_ERROR_STOP on
\set QUIET on
BEGIN;
CREATE FUNCTION pg_temp.fails(q text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN
        IF SQLERRM LIKE '%' || expected || '%' THEN RETURN; END IF;
        RAISE EXCEPTION 'wrong error for "%": %', q, SQLERRM;
    END;
    RAISE EXCEPTION 'should have failed: %', q;
END $$;
SET LOCAL ROLE solar_app;   -- test with the website's own rights

DO $$
DECLARE
    dev int; dev2 int; ar int; ord int; n int; ok boolean; e record; t0 bigint := 1893456000000;  -- 2030-01-01 07:00 Thai
    s text := 'TESTtestTESTtestTESTtestTESTtest'; msg jsonb;
BEGIN
    INSERT INTO areas (name) VALUES ('test area') RETURNING id INTO ar;
    INSERT INTO devices (serial, name, area_id, latitude, longitude) VALUES (s, 'test 1', ar, 15.9, 102.0) RETURNING id INTO dev;
    INSERT INTO devices (serial, name) VALUES (reverse(s), 'test 2') RETURNING id INTO dev2;
    PERFORM pg_temp.fails(format('INSERT INTO devices (serial, name) VALUES (%L, ''x'')', s), 'devices_serial_key');
    PERFORM pg_temp.fails(format('INSERT INTO devices (serial, name) VALUES (%L, ''TEST 1'')', translate(s, 'T', 'X')), 'devices_active_name');

    -- readings
    msg := jsonb_build_object('serial', s, 'is_online', 1, 'signal_strength', 3, 'is_lighting', 0, 'timestamp', t0,
        'battery_voltage', 3.31, 'battery_circuit', 1200, 'battery_percent', 80.0, 'solar_panel_power', 20, 'led_power', 0,
        'latitude', '24.6', 'longitude', '118.0');
    ASSERT save_reading(msg), 'first reading is new';
    ASSERT NOT save_reading(msg || '{"is_online":0}'), 'a repeat is ignored';
    SELECT * INTO e FROM device_status WHERE id = dev;
    ASSERT NOT e.is_online, 'offline is recorded although the timestamp repeats';
    ASSERT e.latitude = 15.9 AND e.longitude = 102.0, 'vendor coordinates are ignored';
    ASSERT e.battery_current_ma = 1200 AND e.battery_percent = 80 AND e.area = 'test area', 'latest reading';
    ASSERT e.last_report_at = '2030-01-01 07:00+07', 'time';
    ASSERT save_reading(msg || jsonb_build_object('timestamp', t0 + 1800000, 'solar_panel_power', 40));
    ASSERT save_reading(msg || jsonb_build_object('timestamp', t0 + 5 * 3600000, 'solar_panel_power', 100));
    ASSERT save_reading(msg || jsonb_build_object('timestamp', t0 + 5.5 * 3600000, 'solar_panel_power', 0));
    ASSERT save_reading(msg || jsonb_build_object('timestamp', t0 + 16.5 * 3600000, 'solar_panel_power', 10));
    ASSERT save_reading(msg || jsonb_build_object('timestamp', t0 + 17 * 3600000, 'solar_panel_power', 10));
    SELECT * INTO e FROM daily_energy('2030-01-01', '2030-01-01') WHERE device_id = dev;
    ASSERT round(e.solar_wh) = 105 AND e.readings = 5, 'energy: 20x0.5 + 40x1 (gap capped) + 100x0.5 + 10x0.5 to midnight, got ' || e.solar_wh;
    PERFORM save_daily_energy('2030-01-01', '2030-01-01');
    ASSERT save_reading(msg || jsonb_build_object('timestamp', t0 + 6 * 3600000, 'solar_panel_power', 20));
    PERFORM save_daily_energy('2030-01-01', '2030-01-01');
    ASSERT (SELECT round(solar_wh) FROM energy_daily WHERE device_id = dev) = 125, 'saved totals are updated: 105 + 20x1';
    PERFORM pg_temp.fails('SELECT save_reading(''{"serial":"nope"}'')', 'unknown serial');
    ASSERT NOT save_reading(jsonb_build_object('serial', reverse(s), 'is_online', 0, 'timestamp', 0)), 'never reported';
    SELECT count(*) INTO n FROM device_status WHERE id = dev2 AND battery_percent IS NULL;
    ASSERT n = 1, 'a light without readings is still listed';

    -- MQTT lamps: a report from an IMEI that no lamp has waits until a lamp with that IMEI is added
    ASSERT NOT save_mqtt_reading('999999999999999', now() - interval '1 hour', '{"led_power":58.28,"battery_current_ma":-4750,"signal_strength":29,"warning_flags":8}'), 'unknown IMEI: no reading yet';
    ASSERT NOT save_mqtt_reading('999999999999999', now() - interval '3 days', '{"signal_strength":2}');
    ASSERT NOT EXISTS (SELECT FROM devices WHERE imei = '999999999999999'), 'no lamp is added without a serial';
    SELECT count(*) INTO n FROM unknown_reports WHERE imei = '999999999999999'; ASSERT n = 2, 'both reports wait';
    PERFORM pg_temp.fails('INSERT INTO devices (name, imei) VALUES (''no serial'', ''999999999999999'')', 'null value in column "serial"');
    INSERT INTO devices (serial, imei, name) VALUES ('MQTTmqttMQTTmqttMQTTmqttMQTTmqtt', '999999999999999', 'test 3');
    SELECT count(*) INTO n FROM unknown_reports WHERE imei = '999999999999999'; ASSERT n = 0, 'adding the lamp takes its reports';
    SELECT * INTO e FROM device_status WHERE imei = '999999999999999';
    ASSERT e.source = 'mqtt' AND e.is_online AND e.signal_strength = 29, 'the lamp is online, got ' || row_to_json(e);
    ASSERT e.battery_current_ma = -4750 AND e.warning_flags = 8 AND e.battery_percent IS NULL, 'its latest reading';
    SELECT count(*) INTO n FROM readings WHERE device_id = e.id; ASSERT n = 2, 'both reports are readings';
    RESET ROLE;
    INSERT INTO ignored_imeis VALUES ('999999999999998'), ('999999999999999');
    SET LOCAL ROLE solar_app;
    ASSERT NOT save_mqtt_reading('999999999999998', now(), '{"signal_strength":1}')
       AND NOT EXISTS (SELECT FROM unknown_reports WHERE imei = '999999999999998'), 'an ignored IMEI is not kept';
    ASSERT save_mqtt_reading('999999999999999', now() - interval '4 days', '{"signal_strength":2}'), 'a lamp in the list is saved even if ignored';
    RESET ROLE;
    DELETE FROM readings WHERE device_id = e.id AND reported_at < now() - interval '3 days 12 hours';
    SET LOCAL ROLE solar_app;
    ASSERT NOT save_mqtt_reading('999999999999999', now() - interval '1 hour', '{"signal_strength":1}'), 'a repeat is ignored';
    ASSERT save_mqtt_reading('999999999999999', now() - interval '2 days', '{"signal_strength":2}'), 'an older report is kept';
    SELECT * INTO e FROM device_status WHERE imei = '999999999999999';
    ASSERT e.is_online AND e.battery_current_ma = -4750, 'but does not replace the latest one';
    PERFORM pg_temp.fails('INSERT INTO devices (name) VALUES (''no number'')', 'null value in column "serial"');

    -- call limit
    FOR i IN 1..100 LOOP ASSERT try_use_api(dev, 'deviceStatus'), 'call ' || i; END LOOP;
    ASSERT NOT try_use_api(dev, 'deviceStatus'), 'call 101 is refused';
    ASSERT try_use_api(dev, 'adjustLight') AND try_use_api(dev2, 'deviceStatus'), 'limits are separate';
    UPDATE devices SET name = name WHERE id = dev;
    DELETE FROM api_usage WHERE device_id = dev AND endpoint = 'deviceStatus';
    INSERT INTO api_usage SELECT dev, 'deviceStatus', now() - interval '25 hours' FROM generate_series(1, 100);
    ASSERT try_use_api(dev, 'deviceStatus'), 'old calls do not count';

    -- commands
    INSERT INTO commands (device_id, action, params) VALUES (dev, 'dim', '{"power":50}');
    UPDATE commands SET status = 'sent', vendor_code = 1001 WHERE device_id = dev;
    PERFORM pg_temp.fails(format('INSERT INTO commands (device_id, action) VALUES (%s, ''dim'')', dev), 'commands_check');
    PERFORM pg_temp.fails(format('INSERT INTO commands (device_id, action, params) VALUES (%s, ''dim'', ''{"power":101}'')', dev), 'commands_check');
    PERFORM pg_temp.fails('UPDATE commands SET action = ''off''', 'permission denied');
    PERFORM pg_temp.fails('DELETE FROM commands', 'permission denied');
    PERFORM pg_temp.fails('DELETE FROM readings', 'permission denied');
    PERFORM pg_temp.fails('DROP TABLE faults', 'must be owner');

    -- repair orders
    INSERT INTO repair_orders (area_id, level, due_at) VALUES (ar, 1, '2030-03-01') RETURNING id INTO ord;
    INSERT INTO faults (device_id, reason, repair_order_id) VALUES (dev, 'offline', ord);
    PERFORM pg_temp.fails(format('INSERT INTO faults (device_id, reason) VALUES (%s, ''offline'')', dev), 'faults_open');
    PERFORM pg_temp.fails(format('INSERT INTO repair_orders (area_id, level, due_at) VALUES (%s, 1, now())', ar), 'repair_orders_open_area');
    PERFORM pg_temp.fails('INSERT INTO repair_orders (level, due_at) VALUES (1, now())', 'repair_orders_check');
    UPDATE repair_orders SET level = 2, due_at = '2030-04-01' WHERE id = ord;
    SELECT * INTO e FROM repair_orders WHERE id = ord;
    ASSERT e.level = 2 AND e.due_at = '2030-03-01', 'a higher level never moves the date back';
    UPDATE repair_orders SET level = 1 WHERE id = ord;
    UPDATE repair_orders SET level = 3, due_at = '2030-02-01' WHERE id = ord;
    UPDATE repair_orders SET alerted_level = 3 WHERE id = ord;
    SELECT * INTO e FROM repair_orders WHERE id = ord;
    ASSERT e.level = 3 AND e.due_at = '2030-02-01', 'level 3 brings it forward';
    PERFORM pg_temp.fails(format('UPDATE repair_orders SET status = ''done'' WHERE id = %s', ord), 'still has faulty lights');
    UPDATE faults SET cleared_at = now() WHERE device_id = dev;
    UPDATE repair_orders SET status = 'done' WHERE id = ord;
    SELECT count(*) INTO n FROM repair_order_events WHERE repair_order_id = ord;
    ASSERT n = 4, 'history: opened, level 2, level 3, done; got ' || n;
    PERFORM pg_temp.fails(format('UPDATE repair_orders SET status = ''order'' WHERE id = %s', ord), 'is closed');
    INSERT INTO repair_orders (area_id, level, due_at) VALUES (ar, 1, now());
    PERFORM pg_temp.fails('INSERT INTO repair_order_events (repair_order_id, level, status, due_at) VALUES (1, 1, ''x'', now())', 'permission denied');

    -- repair level conditions: one row, levels in order
    SELECT count(*) INTO n FROM repair_rules; ASSERT n = 1, 'one row of repair rules';
    UPDATE repair_rules SET level2_from = 4, level3_from = 8, days1 = 20;
    PERFORM pg_temp.fails('UPDATE repair_rules SET level3_from = level2_from', 'repair_rules_check');
    PERFORM pg_temp.fails('UPDATE repair_rules SET days2 = 0', 'repair_rules_days2_check');
    UPDATE repair_rules SET color1 = '#a1b2c3', color2 = NULL;
    PERFORM pg_temp.fails('UPDATE repair_rules SET color1 = ''red''', 'repair_rules_color1_check');
    PERFORM pg_temp.fails('INSERT INTO repair_rules (id) VALUES (2)', 'permission denied');

    -- users
    PERFORM pg_temp.fails('INSERT INTO users (email, password_hash) VALUES (''a@b.co'', ''plain'')', 'users_password_hash_check');
    PERFORM pg_temp.fails('INSERT INTO users (email, password_hash) VALUES (''A@b.co'', ''$x'')', 'users_email_check');
    INSERT INTO users (email, password_hash) VALUES ('a@b.co', '$argon2id$x');
    PERFORM pg_temp.fails('INSERT INTO users (email, password_hash) VALUES (''a@b.co'', ''$x'')', 'users_email_key');
    PERFORM pg_temp.fails('UPDATE users SET deleted_at = now() WHERE email = ''a@b.co''', 'users_deleted_check');
    PERFORM pg_temp.fails('UPDATE users SET deleted_at = now(), active = false, role = ''admin'' WHERE email = ''a@b.co''', 'users_deleted_check');
    PERFORM pg_temp.fails('DELETE FROM users WHERE email = ''a@b.co''', 'permission denied');
    UPDATE users SET deleted_at = now(), active = false WHERE email = 'a@b.co';
    INSERT INTO users (email, password_hash) VALUES ('a@b.co', '$argon2id$x');   -- the email is free again

    -- removing a light keeps its history
    UPDATE devices SET removed_at = now() WHERE id = dev;
    SELECT count(*) INTO n FROM device_status WHERE id = dev; ASSERT n = 0, 'removed light is hidden';
    SELECT count(*) INTO n FROM readings WHERE device_id = dev; ASSERT n = 7, 'its readings stay';
END $$;
ROLLBACK;
\echo ALL DATABASE CHECKS PASSED
