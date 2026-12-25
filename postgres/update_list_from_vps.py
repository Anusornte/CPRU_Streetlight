"""Updates ../Chaiyaphumi.md from the database on the VPS, then rebuilds init/002_devices.sql.

Run from anywhere:  python postgres/update_list_from_vps.py
The database is only read. A lamp added on the website is added to the list, and a deleted lamp leaves it.
The list before the change is kept in ../backup (not on GitHub).
"""
import csv
import io
import re
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIST = HERE.parent / "Chaiyaphumi.md"
SSH = ["ssh", "-i", str(Path.home() / ".ssh" / "id_solar_vps"), "-o", "StrictHostKeyChecking=yes",
       "-o", "ConnectTimeout=15", "root@187.127.102.131",
       "docker exec -i postgres psql -q -U solar_owner -d solar -v ON_ERROR_STOP=1"]
SQL = """SET default_transaction_read_only = on;
COPY (SELECT d.serial, d.imei, d.qr_code, d.name, a.name AS area, round(d.latitude::numeric, 6) AS lat, round(d.longitude::numeric, 6) AS lon
        FROM devices d LEFT JOIN areas a ON a.id = d.area_id WHERE d.removed_at IS NULL ORDER BY d.name) TO STDOUT (FORMAT csv, HEADER);
"""
FIELDS = ["Latitude", "Longitude", "Map", "Item Name", "QRCODE", "IMEI", "Serial Number"]


def read_list(text):
    """{serial: cells} in the order of the file."""
    rows = {}
    for line in text.splitlines():
        cells = [c.strip() for c in line.split("|")[1:-1]]
        if len(cells) == 7 and re.fullmatch(r"[A-Za-z0-9]{32}", cells[6]):
            rows[cells[6]] = cells
    return rows


def main():
    sys.stdout.reconfigure(encoding="utf-8")                  # names can be Thai
    if len(sys.argv) > 1:                                     # a saved answer, for tests
        answer = Path(sys.argv[1]).read_text(encoding="utf-8")
    else:
        answer = subprocess.run(SSH, input=SQL, capture_output=True, text=True, encoding="utf-8", timeout=60)
        if answer.returncode:
            sys.exit("Could not read the database on the VPS:\n" + answer.stderr)
        answer = answer.stdout
    lamps = {r["serial"]: r for r in csv.DictReader(io.StringIO(answer))}
    old_text = LIST.read_text(encoding="utf-8")
    old = read_list(old_text)
    if not lamps or len(lamps) < len(old) / 2:
        sys.exit(f"The database gave {len(lamps)} lamps, the list has {len(old)}. Nothing was changed.")

    changes, rows = [], []
    for serial in [s for s in old if s in lamps] + [s for s in lamps if s not in old]:
        r, was = lamps[serial], old.get(serial)
        assert "|" not in r["name"], r["name"]
        place = f"{r['lat']},{r['lon']}" if r["lat"] and r["lon"] else ""
        if was and [was[0], was[1]] == [r["lat"], r["lon"]]:
            link = was[2]                                     # same position: keep the link as it was
        else:
            link = f"[Open map](https://www.google.com/maps?q={place})" if place else ""
        cells = [r["lat"], r["lon"], link, r["name"], r["qr_code"], r["imei"], serial]
        rows.append(cells)
        if not was:
            changes.append(f"added    {r['name']}")
        elif was != cells:
            changes.append(f"changed  {r['name']}: " + ", ".join(
                f"{f} {a or '-'} -> {b or '-'}" for f, a, b in zip(FIELDS, was, cells) if a != b and f != "Map"))
        if r["area"] != re.sub(r"\d+$", "", r["name"]):       # the list has no area column
            print(f"note: {r['name']} is in area {r['area'] or '-'} on the website, the list cannot show that")
    changes += [f"removed  {old[s][3]}" for s in old if s not in lamps]

    now = datetime.now()
    if changes:
        keep = HERE.parent / "backup" / f"Chaiyaphumi-{now:%Y%m%d-%H%M%S}.md"
        keep.parent.mkdir(exist_ok=True)
        shutil.copy2(LIST, keep)
        print("\n".join(changes))
        print(f"{len(rows)} lamps. The old list is in {keep}", flush=True)
    else:
        print(f"{len(rows)} lamps. The list was already the same as the database.", flush=True)
    LIST.write_text("\n".join([
        "# Chaiyaphum Equipment List", "",
        f"- Source: VPS database, updated {now:%Y-%m-%d %H:%M} by postgres/update_list_from_vps.py (first list: PhotoList.xlsx)",
        f"- Total rows: {len(rows)}", "",
        "| " + " | ".join(FIELDS) + " |", "|" + "---|" * len(FIELDS),
        *("| " + " | ".join(c) + " |" for c in rows), ""]), encoding="utf-8", newline="\n")
    subprocess.run([sys.executable, "-X", "utf8", str(HERE / "make_devices_sql.py")], check=True)


main()
