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
ORBIT_DEST=$(python3 "$SRC/install_paths.py") || fail "설치 위치를 확인하세요."
export ORBIT_DEST
echo "NAS Agent: $ORBIT_DEST"
OVERRIDE="$APP/docker-compose.override.yml"
HAD_OVERRIDE=0
[ ! -f "$OVERRIDE" ] || HAD_OVERRIDE=1
if docker inspect --type container orbit-hub-agent >/dev/null 2>&1; then
  ACTIVE=$(docker inspect -f '{{range .Config.Cmd}}{{println .}}{{end}}' orbit-hub-agent) || fail "Agent 실행 경로를 확인하지 못했습니다."
  printf '%s\n' "$ACTIVE" | grep -Fqx "$ORBIT_DEST/agent.py" || fail "기존 Agent 실행 경로가 다릅니다. 설치를 중단합니다."
fi

# Reuse the running project's name, or compose would start a second copy of the dashboard.
WEB=""
WEB_IDS=$(docker ps -aq --filter label=com.docker.compose.service=web) || fail "Docker 상태를 확인하지 못했습니다."
for id in $WEB_IDS; do
  MOUNTS=$(docker inspect -f '{{range .Mounts}}{{println .Source}}{{end}}' "$id") || fail "기존 웹 컨테이너의 연결 경로를 확인하지 못했습니다."
  printf '%s\n' "$MOUNTS" | grep -Fqx "$APP/web" && WEB=$id
done
if [ -n "$WEB" ]; then
  FIRST=""
  PROJECT=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$WEB") || fail "프로젝트 이름을 확인할 수 없습니다."
  [ -n "$PROJECT" ] || fail "프로젝트 이름을 확인할 수 없습니다."
  FILES=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$WEB") || fail "기존 Compose 파일을 확인할 수 없습니다."
  case "$FILES" in
    "$APP/docker-compose.yml"|"$APP/docker-compose.yml,$APP/docker-compose.override.yml"|"") ;;
    *) fail "다른 compose 파일로 만든 프로젝트입니다: $FILES. 아무것도 바꾸지 않았습니다." ;;
  esac
else
  FIRST=1
  PROJECT=orbit-hub
  FOUND=$(docker ps -aq --filter label=com.docker.compose.project=$PROJECT) || fail "기존 프로젝트를 확인하지 못했습니다."
  [ -z "$FOUND" ] ||
    fail "다른 폴더의 $PROJECT 프로젝트가 이미 있습니다. 아무것도 바꾸지 않았습니다."
  python3 "$SRC/install_paths.py" --check-port >/dev/null || fail "설치 전 진단에 실패했습니다."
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
  if python3 "$ORBIT_DEST/agent.py" --ensure; then
    echo "성공. NAS Agent가 컨테이너(orbit-hub-agent)로 실행 중입니다. 반복 작업은 등록하지 않아도 됩니다."
  else
    echo "성공. Agent 컨테이너를 만들지 못했으니 1분마다 실행할 작업을 등록하세요:  python3 $ORBIT_DEST/agent.py"
  fi
else
  docker logs --tail 40 "$($DC -p "$PROJECT" ps -aq web)"
  if [ -n "$FIRST" ]; then
    $DC -p "$PROJECT" down
    [ "$HAD_OVERRIDE" = 1 ] || rm -f "$OVERRIDE"
  else
    [ "$HAD_OVERRIDE" = 1 ] || rm -f "$OVERRIDE"
    echo "기존 연결 설정으로 다시 시작합니다."
    up --force-recreate web
  fi
  fail "대시보드가 정상 실행되지 않았습니다."
fi
