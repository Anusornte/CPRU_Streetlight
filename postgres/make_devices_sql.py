"""Builds init/002_devices.sql from ../Chaiyaphumi.md.

Run from anywhere:  python postgres/make_devices_sql.py
The area is the lamp name without its trailing number (WaterPark12 -> WaterPark).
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
    if len(cells) != 7 or not re.fullmatch(r"-?\d+\.\d+", cells[0]):
        continue  # header and separator rows
    lat, lon, _map, name, qr, imei, serial = cells
    assert re.fullmatch(r"[A-Za-z0-9]{32}", serial), (name, serial)
    assert re.fullmatch(r"[0-9]{15}", imei), (name, imei)
    assert re.fullmatch(r"[0-9]{4}", qr), (name, qr)
    area = re.sub(r"\d+$", "", name)
    rows.append(f"  ({q(serial)}, {q(imei)}, {q(qr)}, {q(name)}, {q(area)}, {float(lat):.6f}, {float(lon):.6f})")

assert len(rows) == 175, len(rows)

TARGET.write_text(
    "-- The 175 solar lights of Chaiyaphumi.md. Made by ../make_devices_sql.py, do not edit by hand.\n"
    "-- Safe to run again: existing lights are not changed.\n"
    "\\set ON_ERROR_STOP on\n"
    "BEGIN;\n"
    "CREATE TEMP TABLE import (serial text, imei text, qr_code text, name text, area text, latitude float8, longitude float8) ON COMMIT DROP;\n"
    "INSERT INTO import VALUES\n"
    + ",\n".join(rows) + ";\n"
    "INSERT INTO areas (name) SELECT DISTINCT area FROM import ORDER BY area ON CONFLICT DO NOTHING;\n"
    "INSERT INTO devices (serial, imei, qr_code, name, area_id, latitude, longitude)\n"
    "SELECT i.serial, i.imei, i.qr_code, i.name, a.id, i.latitude, i.longitude\n"
    "FROM import i JOIN areas a ON a.name = i.area ORDER BY i.name\n"
    "ON CONFLICT (serial) DO NOTHING;\n"
    "COMMIT;\n",
    encoding="utf-8", newline="\n")
print(f"wrote {len(rows)} lights to {TARGET}")
