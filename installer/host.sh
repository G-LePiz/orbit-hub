#!/bin/sh
# On the NAS, as root: choose the address, run the normal setup and show its log.
DIR=$(cd "$(dirname "$0")" && pwd -P)
APP=$(dirname "$DIR")
echo "Orbit Hub 설치를 시작합니다. 몇 분 걸릴 수 있습니다."
ADDRESS=$(python3 "$DIR/address.py" "${1:-}") || exit 1
echo "접속 주소: $ADDRESS"
sh "$APP/agent/setup.sh" "$ADDRESS"
code=$?
cat "$APP/agent/setup.log"
if [ "$code" = 0 ]; then
  echo "설치가 끝났습니다. $ADDRESS 에 접속하세요. 이 설치용 프로젝트는 삭제해도 됩니다."
fi
exit "$code"
