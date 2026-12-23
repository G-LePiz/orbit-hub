# Orbit Hub

Synology DSM 7 (Intel·AMD 모델) 용 NAS 대시보드입니다.

## 처음 설치
1. **Container Manager**와 **Python**(python3)이 있는지 확인합니다.
2. 이 폴더를 `docker` 공유 폴더에 `orbit-hub` 이름으로 넣습니다. 이 폴더에 쓸 수 있는 사람은 본인만 두세요.
3. **제어판 → 로그인 포털 → 고급 → 역방향 프록시**에서 `https://원하는주소` → `http://localhost:18761` 을 만들고,
   그 주소의 인증서를 연결합니다. HTTPS가 아니면 로그인할 수 없습니다.
4. **작업 스케줄러**에서 `root` 사용자 작업을 만들어 **한 번 실행**합니다. 주소는 3번의 주소입니다.
   ```
   sh /volume1/docker/orbit-hub/agent/setup.sh https://dashboard.example.synology.me
   ```
   DSM 주소가 `:5001` 기본값과 다르면 뒤에 하나 더 적습니다.
5. `agent/setup.log`에서 **임시 비밀번호**를 확인하고, 아이디 `admin`으로 로그인해 바로 바꿉니다.
6. `root` 사용자 작업을 하나 더 만들어 **매일, 1분마다** 반복합니다.
   ```
   python3 /volume1/@orbit-agent/agent.py
   ```

`docker` 폴더가 `volume2`에 있으면 4번의 경로도 `volume2`로 바꿉니다.

## 업데이트
파일을 덮어쓴 뒤 `sh .../agent/setup.sh` 를 주소 없이 실행합니다.

## 선택 설정
| 하고 싶은 것 | 파일 |
|---|---|
| 컨테이너·작업·프로젝트 조작 허용 (처음에는 모두 보기만) | `agent/config.json` (`config.example.json` 참고), 저장 후 업데이트 실행 |
| DSM 계정 로그인(SSO) | `web/oidc.json` 작성, `web/site.json`의 `sso`에 주소 |

## 장치 이미지
`web/models/<모델명>.jpg|png|webp`(1MB 이하)가 있으면 사용하고, 없으면 베이 수에 맞춘 그림을 그립니다.
제조사 제품 사진은 저장소에 넣지 않습니다.

## 제한
- ARM 모델은 지원하지 않습니다.
- 실행 스크립트는 `/volume1`에 설치됩니다.
- 볼륨은 앞의 2개까지 보여줍니다.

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
