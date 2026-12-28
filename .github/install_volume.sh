#!/bin/sh
# Isolated CI container with only a disposable /volume2 mount.
set -eu
app='/volume2/docker/NAS 한글 [A]'
home=/volume2/@orbit-agent
test ! -e /volume1
test ! -e "$home"
mkdir -p "$app/web" "$app/collector"
cp -R /src/agent /src/VERSION "$app/"
if ORBIT_UPDATE_MODE=invalid sh "$app/agent/install.sh"; then exit 1; fi
test ! -e "$home"
ORBIT_UPDATE_MODE=auto sh "$app/agent/install.sh"
test "$(cat "$home/app.txt")" = "$app"
test -d "$home/control/in"
test -d "$home/control/out"
grep -Fq "$home/control/in:/control/in" "$app/docker-compose.override.yml"
grep -Fq "$home/control/out:/control/out:ro" "$app/docker-compose.override.yml"
cp "$app/docker-compose.override.yml" /tmp/original
ORBIT_UPDATE_MODE=manual sh "$app/agent/install.sh"
cmp /tmp/original "$app/docker-compose.override.yml"
grep -Fq '"mode":"auto"' "$home/auto.json"
test ! -e /volume1
echo 'PASS volume2 installation and settings persistence'
