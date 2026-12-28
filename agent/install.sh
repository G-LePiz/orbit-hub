#!/bin/sh
# Run as root on the NAS (normally through setup.sh).
set -eu
[ "$(id -u)" = 0 ] || { echo "sudo 로 실행하세요."; exit 1; }
command -v python3 >/dev/null || { echo "python3 를 찾을 수 없습니다."; exit 1; }
SRC=$(cd "$(dirname "$0")" && pwd)
DEST=${ORBIT_DEST:-/volume1/@orbit-agent}
OVERRIDE="$SRC/../docker-compose.override.yml"
if [ -e "$OVERRIDE" ] && ! cmp -s "$OVERRIDE" "$SRC/compose.control.yml"; then
  echo "docker-compose.override.yml 이 이미 있습니다. 덮어쓰지 않고 중단합니다."; exit 1
fi
# Kept outside shared folders so that only root can change what runs as root.
mkdir -p "$DEST/control/in" "$DEST/control/out"
chmod 700 "$DEST"
if [ "${ORBIT_FIRST:-1}" = 1 ] && [ ! -e "$DEST/auto.json" ] && [ ! -e "$DEST/VERSION" ]; then
  case "${ORBIT_UPDATE_MODE:-manual}" in
    auto) enabled=true ;;
    manual|offline|notify) enabled=false ;;
    *) echo "업데이트 방식을 확인하세요."; exit 1 ;;
  esac
  printf '{"mode":"%s","on":%s}\n' "${ORBIT_UPDATE_MODE:-manual}" "$enabled" > "$DEST/auto.json"
fi
cp "$SRC/agent.py" "$DEST/agent.py"
chmod 700 "$DEST/agent.py"
# What the one-click update needs, kept where only root can change it.
cp "$SRC/updater.py" "$DEST/updater.py"
cp "$SRC/update.conf" "$DEST/update.conf"
[ ! -f "$SRC/update.pub" ] || cp "$SRC/update.pub" "$DEST/update.pub"
cp "$SRC/../VERSION" "$DEST/VERSION"
(cd "$SRC/.." && pwd -P) > "$DEST/app.txt"
chmod 700 "$DEST/updater.py"
rm -f "$DEST/release.json"
# config.json next to this script replaces the installed allow list; it takes effect only when root installs.
if [ -f "$SRC/config.json" ]; then
  python3 -c 'import json,sys; assert isinstance(json.load(open(sys.argv[1], encoding="utf-8"))["allow"], list)' "$SRC/config.json" || { echo "agent/config.json 형식이 잘못됐습니다."; exit 1; }
  cp "$SRC/config.json" "$DEST/config.json"
elif [ ! -f "$DEST/config.json" ]; then
  cp "$SRC/config.example.json" "$DEST/config.json"
fi
chmod 600 "$DEST/config.json"
chown 65534:65534 "$DEST/control/in";  chmod 700 "$DEST/control/in"
chown 0:65534     "$DEST/control/out"; chmod 750 "$DEST/control/out"
cp "$SRC/compose.control.yml" "$OVERRIDE"
echo "실행 스크립트 설치 완료: $DEST"
