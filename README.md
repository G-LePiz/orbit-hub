# Orbit Hub

Synology DSM 7 (Intel·AMD 모델) 용 NAS 대시보드입니다.

## 처음 설치
1. **Container Manager**를 설치하고, **synology.me DDNS**와 인증서를 만들어 둡니다(제어판 → 외부 액세스 → DDNS).
2. [최신 릴리스](https://github.com/G-LePiz/orbit-hub/releases/latest)에서 `orbit-hub-x.y.z.zip`을 받아
   `docker` 공유 폴더에 올리고 **여기에 압축 풀기**를 합니다. `docker/orbit-hub` 폴더가 생겨야 합니다.
   이 폴더에 쓸 수 있는 사람은 본인만 두세요.
3. **Container Manager → 프로젝트 → 생성**: 프로젝트 이름 `orbit-hub-installer`, 경로 `docker/orbit-hub/installer`,
   **기존 docker-compose.yml을 사용**을 선택해 완료합니다.
4. 몇 분 뒤 프로젝트 **로그**(또는 `agent/setup.log`)에서 **접속 주소**와 **설치 코드**를 확인합니다.
5. 접속 주소에서 설치 코드로 계정을 만듭니다. 설치용 프로젝트는 한 번 실행하고 멈추며, 삭제해도 됩니다.

접속 주소는 `https://orbithub.이름.synology.me`로 정하고 역방향 프록시도 만듭니다. 다른 주소를 쓰려면
`installer/docker-compose.yml`의 `ADDRESS`에 적습니다. 설치용 컨테이너는 **NAS 전체 권한**으로 실행됩니다.
외부에서 접속하려면 공유기의 443 포트가 NAS로 열려 있어야 합니다.

### 작업 스케줄러로 설치 (위 방법이 안 될 때)
`root` 사용자 작업을 만들어 **한 번 실행**합니다.
```
sh /volume1/docker/orbit-hub/agent/setup.sh https://orbithub.이름.synology.me
```
`docker` 폴더가 `volume2`에 있으면 경로도 `volume2`로 바꿉니다. DSM 주소가 `:5001` 기본값과 다르면 뒤에 하나 더 적습니다.
`setup.log`에 Agent 컨테이너를 만들지 못했다고 나오면, `root` 작업으로 `python3 /volume1/@orbit-agent/agent.py` 를 **1분마다** 실행합니다.

## NAS Agent 컨테이너
- `orbit-hub-agent`는 DSM 작업, 업데이트 정보, 디스크 상태를 다루려고 **NAS 전체 권한(privileged)** 으로 실행됩니다.
- Container Manager에서 끄면 NAS 관리 기능이 함께 멈춥니다. 대시보드의 컨테이너 목록에서는 끌 수 없습니다.
- 1.3.x에서 올린 경우, 예전 "1분마다" 작업은 **삭제하지 말고 사용만 끕니다**. 컨테이너에 문제가 생기면 다시 켜세요.
- 컨테이너를 쓰지 않으려면 `agent/config.json`에 `"service": false` 를 넣고 컨테이너를 삭제한 뒤 1분 작업을 유지합니다.

## 업데이트
파일을 덮어쓴 뒤 `sh .../agent/setup.sh` 를 주소 없이 실행합니다.

## 선택 설정
| 하고 싶은 것 | 파일 |
|---|---|
| 컨테이너·작업·프로젝트 조작 허용 (처음에는 모두 보기만) | `agent/config.json` (`config.example.json` 참고), 저장 후 업데이트 실행 |
| DSM 계정 로그인(SSO) | DSM에 SSO Server를 설치하고, 대시보드 **설정 → DSM 로그인 연결**에서 안내대로 입력 |

## 장치 이미지
`web/models/<모델명>.jpg|png|webp`(1MB 이하)가 있으면 사용하고, 없으면 베이 수에 맞춘 그림을 그립니다.
제조사 제품 사진은 저장소에 넣지 않습니다.

## 제한
- ARM 모델은 지원하지 않습니다.
- 실행 스크립트는 `/volume1`에 설치됩니다.
- 볼륨은 앞의 2개까지 보여줍니다.

## 자동 업데이트
처음에는 **켜져** 있습니다. 새 버전을 미리 받아 서명을 확인하고 새벽 3시에 설치합니다.
**설정 → 자동 업데이트**에서 끌 수 있고, 예약을 취소하면 그 버전은 자동으로 설치하지 않습니다.
설치 전에 새 NAS Agent를 시험해서 동작하지 않으면 설치하지 않습니다.

## 원클릭 업데이트
새 버전이 있으면 대시보드에 **Orbit Hub 새 버전** 버튼이 보이고, 소유자가 누르면 설치합니다.
서명이 맞는 배포본만 설치하며, 실행에 실패하면 이전 버전으로 되돌립니다. 설정과 계정은 그대로입니다.

## 배포하는 사람 (한 번만 준비)
1. `python release.py keygen` — 서명 키를 만듭니다. 개인 키(`~/.orbit-hub/release-key.pem`)는 백업하고 공유하지 않습니다.
2. `agent/update.conf`의 `url`에 `latest.json`의 https 주소를 적습니다.
3. 새 버전: 변경을 git에 커밋한 뒤 `CHANGELOG.md` 맨 위에 새 버전 항목을 적고 `python release.py build 1.2.0`.
   `../orbit-hub-release`의 파일 3개를 2번 주소의 위치에 올립니다.

처음 설치용 압축 파일도 이때 만든 `orbit-hub-<버전>.zip`을 사용해야 업데이트 버튼이 동작합니다.

## 버전 규칙 (`큰.중간.작은`)
| 올리는 자리 | 언제 | 예 |
|---|---|---|
| 큰 번호 | 전면 개편, 업데이트 버튼만으로 안 되고 설치 작업을 다시 해야 할 때 | 2.0.0 |
| 중간 번호 | 눈에 띄는 새 기능이나 화면이 추가될 때 | 1.3.0 |
| 작은 번호 | 기존 기능의 개선, 버그 수정 | 1.2.1 |

한 번 공개한 버전 번호는 다시 쓰지 않습니다. 모든 릴리스는 `CHANGELOG.md`에 먼저 적습니다.
