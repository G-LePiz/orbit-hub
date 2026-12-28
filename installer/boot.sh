#!/bin/sh
# Inside the installer container: find this folder on the NAS and continue there.
set -u
HOST="nsenter -t 1 -m -u -i -n -p -- env PATH=/usr/local/bin:/usr/syno/bin:/usr/syno/sbin:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root PYTHONIOENCODING=utf-8 PYTHONDONTWRITEBYTECODE=1"
inspect() { $HOST docker inspect -f "$1" "$(hostname)"; }
DIR=$(inspect '{{range .Mounts}}{{if eq .Destination "/installer"}}{{.Source}}{{end}}{{end}}')
PROJECT=$(inspect '{{index .Config.Labels "com.docker.compose.project"}}')
[ -n "$DIR" ] || { echo "실패: 설치 폴더를 찾지 못했습니다."; exit 1; }
if [ "$PROJECT" = orbit-hub ]; then
  echo "실패: 이 프로젝트 이름은 대시보드가 씁니다. orbit-hub-installer 라는 이름으로 다시 만드세요."
  exit 1
fi
exec $HOST "ORBIT_UPDATE_MODE=${ORBIT_UPDATE_MODE:-manual}" sh "$DIR/host.sh" "${ADDRESS:-}"
