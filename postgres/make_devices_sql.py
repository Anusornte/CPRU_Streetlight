"""Builds init/002_devices.sql from ../Chaiyaphumi.md.

Run from anywhere:  python postgres/make_devices_sql.py
The area is the lamp name without its trailing number (WaterPark12 -> WaterPark).
The serial number is the lamp's identity: running the SQL again updates lamps that match by serial.
"""
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "Chaiyaphumi.md"
TARGET = HERE / "init" / "002_devices.sql"


def q(v):
    return "NULL" if v is None else "'" + v.replace("'", "''") + "'"


rows = []
for line in SOURCE.read_text(encoding="utf-8").splitlines():
    cells = [c.strip() for c in line.split("|")[1:-1]]
    if len(cells) != 7 or not re.fullmatch(r"-?\d+\.\d+", cells[0] or "0.0") or not cells[6]:
        continue  # header and separator rows
    lat, lon, _map, name, qr, imei, serial = cells
    assert re.fullmatch(r"[A-Za-z0-9]{32}", serial), (name, serial)
    assert re.fullmatch(r"([0-9]{15})?", imei), (name, imei)      # a lamp added on the website can have no IMEI,
    assert re.fullmatch(r"([0-9]{4})?", qr), (name, qr)           # QR code or position yet
    area = re.sub(r"\d+$", "", name)
    rows.append(f"  ({q(serial)}, {q(imei or None)}, {q(qr or None)}, {q(name)}, {q(area)}, "
                + ", ".join(f"{float(v):.6f}" if v else "NULL" for v in (lat, lon)) + ")")

assert rows, "no lamps in " + str(SOURCE)

TARGET.write_text(
    f"-- The {len(rows)} solar lights of Chaiyaphumi.md. Made by ../make_devices_sql.py, do not edit by hand.\n"
    "-- Safe to run again. Lights are found by serial number: a light already in the database gets the\n"
    "-- IMEI, QR code, name, area and coordinates of Chaiyaphumi.md (website edits to these are overwritten).\n"
    "-- A removed light stays removed.\n"
    "\\set ON_ERROR_STOP on\n"
    "BEGIN;\n"
    "CREATE TEMP TABLE import (serial text, imei text, qr_code text, name text, area text, latitude float8, longitude float8) ON COMMIT DROP;\n"
    "INSERT INTO import VALUES\n"
    + ",\n".join(rows) + ";\n"
    "INSERT INTO areas (name) SELECT DISTINCT area FROM import ORDER BY area ON CONFLICT DO NOTHING;\n"
    "INSERT INTO devices (serial, imei, qr_code, name, area_id, latitude, longitude)\n"
    "SELECT i.serial, i.imei, i.qr_code, i.name, a.id, i.latitude, i.longitude\n"
    "FROM import i JOIN areas a ON a.name = i.area ORDER BY i.name\n"
    "ON CONFLICT (serial) DO UPDATE SET imei = excluded.imei, qr_code = excluded.qr_code, name = excluded.name,\n"
    "    area_id = excluded.area_id, latitude = excluded.latitude, longitude = excluded.longitude\n"
    "WHERE (devices.imei, devices.qr_code, devices.name, devices.area_id, devices.latitude, devices.longitude)\n"
    "    IS DISTINCT FROM (excluded.imei, excluded.qr_code, excluded.name, excluded.area_id, excluded.latitude, excluded.longitude);\n"
    "COMMIT;\n",
    encoding="utf-8", newline="\n")
print(f"wrote {len(rows)} lights to {TARGET}")
