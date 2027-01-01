#!/bin/bash
# Checks the MQTT broker and starts it if it is not running.
# Run by solar-broker-check.timer. Read the result with: journalctl -u solar-broker-check.service
# Exit 1 = the broker needs a person, and "systemctl --failed" lists the unit.
set -u
name=${1:-mqtt_broker}

state() { docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$name" 2>/dev/null; }

read -r status health <<< "$(state)"
if [ -z "$status" ]; then
  echo "<3>ERROR: container $name not found, run: docker compose up -d mosquitto"
  exit 1
fi

if [ "$status" != running ]; then
  echo "<4>WARNING: $name is $status, starting it"
  docker start "$name" >/dev/null
  sleep 5
  read -r status health <<< "$(state)"
  if [ "$status" != running ]; then
    echo "<3>ERROR: $name did not start (${status:-not found}), no lamp data is saved"
    exit 1
  fi
  echo "<4>WARNING: $name is running again"
fi

# No restart here: a wrong MQTT_ADMIN_PASSWORD also gives "unhealthy" while the lamps still work.
if [ "$health" = unhealthy ]; then
  echo "<3>ERROR: $name is running but unhealthy, see: docker logs --tail 50 $name"
  exit 1
fi
