#!/bin/sh
# Install or update Orbit Hub from the DSM Task Scheduler (user: root).
#   first time: sh setup.sh https://dashboard-address [https://dsm-address:5001]
#   update:     sh setup.sh
# The result is written to setup.log next to this file.
SRC=$(cd "$(dirname "$0")" && pwd -P)
APP=$(dirname "$SRC")
exec >"$SRC/setup.log" 2>&1
PATH="$PATH:/usr/local/bin"
fail() { echo "실패: $1"; exit 1; }
date
echo "폴더: $APP"
command -v docker >/dev/null || fail "docker 명령이 없습니다. Container Manager를 설치하세요."
command -v python3 >/dev/null || fail "python3 가 없습니다."
[ "${ORBIT_ARCH:-$(uname -m)}" = x86_64 ] || fail "Intel·AMD 모델만 지원합니다."
if docker compose version >/dev/null 2>&1; then DC="docker compose"
elif command -v docker-compose >/dev/null; then DC="docker-compose"
else fail "docker compose 가 없습니다."; fi
# One installation per NAS: a second folder would take over the running agent.
OTHER=$(cat "${ORBIT_DEST:-/volume1/@orbit-agent}/app.txt" 2>/dev/null)
if [ -n "$OTHER" ] && [ "$OTHER" != "$APP" ] && [ -f "$OTHER/docker-compose.yml" ]; then
  fail "이 NAS에는 이미 $OTHER 에 설치되어 있습니다. 아무것도 바꾸지 않았습니다."
fi

# Reuse the running project's name, or compose would start a second copy of the dashboard.
WEB=""
for id in $(docker ps -aq --filter label=com.docker.compose.service=web); do
  docker inspect -f '{{range .Mounts}}{{.Source}};{{end}}' "$id" | tr ';' '\n' | grep -qx "$APP/web" && WEB=$id
done
if [ -n "$WEB" ]; then
  FIRST=""
  PROJECT=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$WEB")
  FILES=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$WEB")
  case "$FILES" in
    "$APP/docker-compose.yml"|"$APP/docker-compose.yml,$APP/docker-compose.override.yml"|"") ;;
    *) fail "다른 compose 파일로 만든 프로젝트입니다: $FILES. 아무것도 바꾸지 않았습니다." ;;
  esac
else
  FIRST=1
  PROJECT=orbit-hub
  [ -z "$(docker ps -aq --filter label=com.docker.compose.project=$PROJECT)" ] ||
    fail "다른 폴더의 $PROJECT 프로젝트가 이미 있습니다. 아무것도 바꾸지 않았습니다."
  python3 "$SRC/firstrun.py" "$@" || fail "설정을 만들지 못했습니다."
fi
echo "프로젝트: $PROJECT"

ORBIT_FIRST="$FIRST" sh "$SRC/install.sh" || fail "설치 단계에서 중단했습니다."
cd "$APP" || fail "폴더 이동 실패"
# The containers run without privileges and only need to read these.
chmod -R a+rX web collector
up() { $DC -p "$PROJECT" up -d "$@"; }
running() {
  sleep "${ORBIT_WAIT:-15}"
  id=$($DC -p "$PROJECT" ps -q web)
  [ -n "$id" ] && [ "$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$id")" = "true 0" ]
}
if [ -n "$FIRST" ]; then up; else up --force-recreate web; fi
if [ $? = 0 ] && running; then
  docker logs --tail 20 "$($DC -p "$PROJECT" ps -q web)"
  # First install: connect the address to the dashboard. A failure only means doing it by hand.
  [ -z "$FIRST" ] || [ -z "${1:-}" ] || python3 "$SRC/proxy.py" "$1" || true
  if python3 "${ORBIT_DEST:-/volume1/@orbit-agent}/agent.py" --ensure; then
    echo "성공. NAS Agent가 컨테이너(orbit-hub-agent)로 실행 중입니다. 반복 작업은 등록하지 않아도 됩니다."
  else
    echo "성공. Agent 컨테이너를 만들지 못했으니 1분마다 실행할 작업을 등록하세요:  python3 ${ORBIT_DEST:-/volume1/@orbit-agent}/agent.py"
  fi
else
  docker logs --tail 40 "$($DC -p "$PROJECT" ps -aq web)"
  if [ -n "$FIRST" ]; then
    $DC -p "$PROJECT" down
    rm -f "$APP/docker-compose.override.yml" web/operators.json web/first-admin.json
  else
    rm -f "$APP/docker-compose.override.yml"
    echo "새 설정을 제거하고 되돌립니다."
    up --force-recreate web
  fi
  fail "대시보드가 정상 실행되지 않았습니다."
fi
