-- The website and collector sign in as solar_app, which cannot change tables or erase history.
\set ON_ERROR_STOP on
\getenv app_password APP_DB_PASSWORD
BEGIN;
CREATE ROLE solar_app LOGIN PASSWORD :'app_password';
GRANT SELECT ON ALL TABLES IN SCHEMA public TO solar_app;
GRANT INSERT ON users, areas, devices, readings, commands, api_usage, faults, repair_orders, energy_daily, alarm_events, device_settings, unknown_reports TO solar_app;
GRANT UPDATE ON users, areas, devices, faults, repair_orders, repair_rules, energy_daily, device_settings TO solar_app;
GRANT UPDATE (status, vendor_code, vendor_message, result, sent_at, finished_at) ON commands TO solar_app;
GRANT DELETE ON api_usage TO solar_app;   -- rows older than a day are no longer needed
GRANT INSERT, UPDATE, DELETE ON sessions TO solar_app;   -- sign-in and sign-out
GRANT INSERT, UPDATE, DELETE ON parameter_sets TO solar_app;
COMMIT;
