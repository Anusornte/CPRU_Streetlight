#!/bin/bash
# Daily copy of the database on the VPS, started by solar-backup.timer.
# Keeps 30 daily copies and 12 monthly copies. Old copies are removed only after a new one is good.
set -euo pipefail
umask 077                                     # the copies hold user accounts: root only

DIR=${BACKUP_DIR:-/root/backup}
mkdir -p "$DIR/daily" "$DIR/monthly"
exec 9> "$DIR/.lock"
flock -n 9 || { echo "Another backup is running" >&2; exit 1; }

stamp=$(TZ=Asia/Bangkok date +%Y%m%d-%H%M%S)
new="$DIR/daily/solar-$stamp.dump"
trap 'rm -f "$new.part"' EXIT

docker exec postgres pg_dump -U solar_owner -d solar -Fc > "$new.part"
# A complete copy can be read to its end and holds the lamp list, the reports and the accounts.
docker exec -i postgres pg_restore -f /dev/null < "$new.part"
list=$(docker exec -i postgres pg_restore -l < "$new.part")
for table in devices readings users; do
  grep -q "TABLE DATA public $table " <<< "$list" || { echo "The copy has no table $table" >&2; exit 1; }
done
mv "$new.part" "$new"

month="$DIR/monthly/solar-${stamp:0:6}.dump"
[ -e "$month" ] || cp "$new" "$month"

# The names sort by date, so everything after the newest 30 (12) is old.
prune() { find "$1" -maxdepth 1 -type f -name 'solar-[0-9]*.dump' | sort -r | tail -n +$(($2 + 1)) | xargs -r rm -f --; }
prune "$DIR/daily" 30
prune "$DIR/monthly" 12
echo "Saved $new ($(stat -c %s "$new") bytes)"
