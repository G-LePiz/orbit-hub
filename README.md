<div align="center">
  <img src=".github/assets/orbit.svg" alt="" width="86">
  <h1>Orbit Hub</h1>
  <p><strong>Synology NAS의 상태와 자주 쓰는 앱을 한 화면에서.</strong></p>
  <p>
    <a href="https://github.com/G-LePiz/orbit-hub/releases/latest"><img alt="최신 릴리스" src="https://img.shields.io/github/v/release/G-LePiz/orbit-hub?style=flat-square&amp;label=Orbit%20Hub&amp;color=2563EB"></a>
    <a href="https://github.com/G-LePiz/orbit-hub/actions/workflows/upgrade.yml"><img alt="코드 품질 및 업데이트 검사" src="https://github.com/G-LePiz/orbit-hub/actions/workflows/upgrade.yml/badge.svg?branch=main"></a>
  </p>
  <p>
    <a href="https://github.com/G-LePiz/orbit-hub/releases/latest"><strong>최신 버전 다운로드</strong></a>　·　
    <a href="#install">처음 설치</a>　·　
    <a href="#update">업데이트</a>　·　
    <a href="#recovery">백업과 복구</a>　·　
    <a href="CHANGELOG.md">변경 내역</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/dashboard-dark.png">
  <img src=".github/assets/dashboard-light.png" alt="Orbit Hub 홈 화면에서 NAS 건강 점수, CPU와 메모리 사용률, 두 볼륨의 용량, 자주 쓰는 앱과 네트워크 트래픽을 보여 주는 예시" width="100%">
</picture>

<p align="center">
  <sub>예시 데이터로 구성한 홈 화면　·　<a href=".github/assets/dashboard-light.png">라이트 모드</a>　/　<a href=".github/assets/dashboard-dark.png">다크 모드</a></sub>
</p>

## 한눈에 보는 기능

| 화면 | 할 수 있는 일 |
| --- | --- |
| **홈** | NAS 건강 점수와 가동 시간을 확인하고 File Station, Photos, Drive 등 자주 쓰는 앱을 바로 엽니다. |
| **실시간 모니터** | CPU나 메모리를 눌러 사용량 변화를 살펴보고, 네트워크 그래프에서 다운로드와 업로드를 비교합니다. |
| **통계와 저장 공간** | 24시간·7일·30일 단위로 사용 이력을 비교하고, 기록이 충분하면 볼륨별 공간 소진 예상 시점을 확인합니다. |
| **운영 리포트** | 관리자용 7일·30일 리포트에서 자원, 서비스, 백업과 보안을 확인하고 PDF로 저장합니다. |
| **알림 센터** | 디스크 S.M.A.R.T.와 RAID 상태, 백업 지연, 로그인 실패 등 주의가 필요한 항목을 확인합니다. |
| **Docker** | 컨테이너별 실행 상태와 자원 사용량을 살펴보고 허용한 프로젝트의 이미지를 업데이트합니다. |
| **관리자 설정** | 계정과 권한을 관리하고, 회사 로고·이름·테마 색상과 이상 감지 기준을 지정합니다. |

<a id="install"></a>

## 처음 설치

이미 Orbit Hub를 사용 중이라면 [업데이트 방법](#update)으로 이동하세요.

| 준비 항목 | 확인할 내용 |
| --- | --- |
| NAS | Synology DSM 7 · Intel 또는 AMD 프로세서. ARM 모델은 지원하지 않습니다. |
| 패키지 | Container Manager와 Python 3. 프론트엔드 실행에 Node.js는 필요하지 않습니다. |
| 주소 | **제어판 → 외부 액세스 → DDNS**에서 `synology.me` 주소와 인증서를 준비합니다. |
| 저장 공간 | 실행 스크립트는 `/volume1`에 설치됩니다. 대시보드는 앞의 두 볼륨까지 표시합니다. |

> [!IMPORTANT]
> 설치 컨테이너와 NAS Agent는 NAS 전체에 접근할 수 있는 권한(`privileged`)으로 실행됩니다. 설치 폴더의 쓰기 권한은 신뢰하는 관리자에게만 부여하세요.

### 1. 설치 파일 준비

[최신 릴리스의 Assets](https://github.com/G-LePiz/orbit-hub/releases/latest)에서 **`orbit-hub-<버전>.zip`**을 받습니다. GitHub가 자동 생성하는 `Source code (zip)` 대신 서명된 업데이트에 사용하는 배포 ZIP을 선택하세요.

DSM의 File Station에서 `docker` 공유 폴더에 ZIP을 올리고 **여기에 압축 풀기**를 선택합니다. 압축을 푼 뒤 `docker/orbit-hub/installer/docker-compose.yml`이 보이면 됩니다.

### 2. 설치 프로젝트 생성

**Container Manager → 프로젝트 → 생성**에서 아래 값을 입력합니다.

| 항목 | 입력값 |
| --- | --- |
| 프로젝트 이름 | `orbit-hub-installer` |
| 경로 | `docker/orbit-hub/installer` |
| 소스 | **기존 docker-compose.yml을 사용** |

설치 프로그램이 기본 접속 주소 `https://orbithub.이름.synology.me`와 역방향 프록시를 설정합니다. 다른 주소를 쓰려면 프로젝트를 만들기 전에 [설치 설정 파일](installer/docker-compose.yml)의 `ADDRESS`에 원하는 HTTPS 주소를 입력하세요.

### 3. 첫 소유자 계정 만들기

프로젝트 로그 또는 `docker/orbit-hub/agent/setup.log`에서 **접속 주소**와 **설치 코드**를 확인합니다. 브라우저에서 해당 주소를 열고 설치 코드를 입력해 계정을 만듭니다.

설치용 프로젝트는 한 번 실행한 뒤 멈춥니다. 대시보드가 정상적으로 열리면 `orbit-hub-installer`만 삭제해도 됩니다. 외부에서 접속하려면 공유기의 HTTPS 포트 `443`이 NAS의 역방향 프록시로 연결되어 있어야 합니다.

<details>
<summary><strong>Container Manager로 설치할 수 없을 때 · DSM 작업 스케줄러</strong></summary>

DSM 작업 스케줄러에서 `root` 사용자 작업을 만들어 다음 명령을 **한 번만** 실행합니다. 예시 주소는 실제 접속 주소로 바꾸세요.

```sh
sh /volume1/docker/orbit-hub/agent/setup.sh https://orbithub.이름.synology.me
```

`docker` 공유 폴더가 두 번째 볼륨에 있으면 스크립트 경로의 `volume1`을 `volume2`로 바꿉니다. DSM 접속 주소가 기본 포트 `5001`과 다르면 명령 끝에 DSM의 전체 HTTPS 주소를 두 번째 인수로 추가합니다.

`setup.log`에 Agent 컨테이너를 만들지 못했다는 메시지가 있으면 아래 명령을 `root` 작업으로 **1분마다** 실행합니다.

```sh
python3 /volume1/@orbit-agent/agent.py
```

</details>

## 내 NAS에 맞게 설정하기

<details>
<summary><strong>브라우저 푸시와 외부 알림 채널 연결</strong></summary>

소유자 계정으로 **설정 → 알림 발송 설정**을 엽니다. 저장과 테스트는 로그인 후 30분 이내에 가능합니다. 외부 채널은 처음에는 모두 꺼져 있습니다.

1. 항목별 발송 기준과 방해 금지 시간을 선택합니다. 브라우저 푸시는 기기별 수신 기준과 공통 기준 중 더 엄격한 쪽을 따릅니다. 수신을 꺼도 감지 기록은 알림 센터에 남습니다.
2. 원하는 채널을 열고 사용을 켭니다. Telegram은 봇 토큰과 숫자 채팅 ID, Discord는 해당 채널의 Webhook URL을 입력합니다. 이메일은 Gmail·네이버·Daum 중 하나를 선택하고 발신 주소, 앱 비밀번호, 수신 주소를 입력합니다. 메일 계정에서 SMTP 사용을 허용해야 합니다.
3. **저장** 후 **저장된 채널로 테스트**를 누릅니다. 테스트는 채널당 30초에 한 번 가능합니다. 서비스에서 발송 요청을 수락한 뒤 실제 수신함도 확인하세요.

방해 금지 시간에는 위험을 포함한 NAS 상태 알림을 보류하고 종료 후 항목별 최신 상태를 확인합니다. 테스트와 소프트웨어 업데이트 안내는 예외입니다. 복구 알림은 발송 대상이었던 장애가 정상으로 돌아온 뒤 10분간 유지될 때 보냅니다.

> [!IMPORTANT]
> 활성화한 외부 채널에 장애 항목명과 사유가 전달됩니다. 수신자와 채널 공개 범위를 확인하세요. 자격 증명은 NAS의 `branding` 볼륨에 `orbit-notices.json` 파일로 저장됩니다. 파일 권한은 0600이며 값은 별도 암호화되지 않습니다. PostgreSQL 백업에 포함되지 않으므로 볼륨과 백업의 접근을 제한하세요. 사용을 꺼도 연결 정보는 유지됩니다. 완전히 지우려면 **저장 시 연결 정보 삭제**를 선택하고 저장하세요.

</details>

| 원하는 작업 | 설정 위치 |
| --- | --- |
| Orbit Hub 계정과 권한 관리 | **설정 → 계정 및 로그인** |
| DSM 계정으로 로그인 | DSM에 SSO Server를 설치한 뒤 **설정 → DSM 로그인 연결** |
| 회사명·로고·테마 색상 변경 | **설정 → 관리자 설정 · 회사 브랜딩** |
| 사용량·온도·컨테이너 경고 기준 변경 | **설정 → NAS 이상 감지 설정** |
| 실제 장치 사진 표시 | `web/models/`에 모델명과 같은 이름으로 1MB 이하의 JPG·PNG·WebP 파일 저장 |

장치 모델명에 공백이 있으면 밑줄로 바꿉니다. 예를 들어 DS220+는 `web/models/DS220+.png`를 사용합니다. 사진이 없으면 베이 수에 맞춘 그림이 표시됩니다. 제조사 제품 사진은 저장소에 포함하지 않습니다.

<details>
<summary><strong>NAS Agent와 제어 권한 설정</strong></summary>

`orbit-hub-agent`는 DSM 작업, 업데이트 정보, 디스크 상태를 다룹니다. Container Manager에서 Agent를 중지하면 NAS 관리 기능도 멈춥니다. 대시보드의 컨테이너 목록에서는 Agent를 중지할 수 없습니다.

- 컨테이너·작업·프로젝트는 기본적으로 조회만 허용됩니다. [설정 예시](agent/config.example.json)를 바탕으로 `agent/config.json`의 `allow`, `tasks`, `projects`에 허용할 대상만 지정합니다. 저장 후 아래의 수동 업데이트 명령으로 적용합니다.
- 1.3.x에서 업그레이드한 경우 기존 1분 주기 작업을 삭제하지 말고 비활성화하세요. Agent 컨테이너에 문제가 생기면 다시 활성화합니다.
- 컨테이너 대신 예약 작업을 사용하려면 기존 설정에 `"service": false`를 추가해 적용하고 Agent 컨테이너를 삭제한 다음 1분 주기 작업을 유지합니다.

</details>

<a id="update"></a>

### Docker 모니터링

관리자 계정으로 **Docker → 확인 필요**를 누르면 문제가 감지된 컨테이너를 바로 찾을 수 있습니다. 실행 중에도 문제가 발생할 수 있어 확인 필요 수는 상태별 개수와 겹칩니다. CPU와 메모리는 측정된 컨테이너의 합계이며 여러 코어를 사용하면 CPU가 100%를 넘을 수 있습니다. 합계를 누르면 높은 순으로 정렬합니다. **전체**를 누르면 원래 프로젝트 목록으로 돌아옵니다.

- 프로젝트를 펼쳐 컨테이너를 누르세요. 실시간 그래프는 최근 1시간의 NAS 측정값으로 갱신합니다. 에이전트 수집 간격은 통상 45~60초이며 웹 컨테이너가 다시 시작되면 실시간 기록이 새로 쌓입니다.
- 24시간·7일·30일 그래프는 같은 이름으로 저장한 시간별 평균입니다. **실행 정보 및 입출력**에서 이미지, 최근 시작 시각, 자동 재시작 횟수와 Docker의 누적 전송량을 확인합니다. 이전 에이전트에서 전달하지 않는 항목은 생략하거나 대시로 표시합니다.
- 기본 감시는 CPU 80% 이상 5분 지속, 설정한 메모리 제한의 90% 이상 사용, 10분 내 자동 재시작 횟수 3회 이상 증가, Docker 상태 검사 3회 이상 연속 실패와 비정상 종료를 감지합니다. 종료 코드 0과 143은 메모리 부족 종료가 아닌 경우 일반 중지로 처리합니다. 수집된 상태를 기준으로 하므로 두 수집 사이에 끝난 일시적인 변화는 누락될 수 있습니다.
- **알림 센터 → 감지 설정**에서 개별 컨테이너를 제외하거나 필수로 지정할 수 있습니다. 외부 발송은 기존 Docker 알림 설정을 따릅니다. 추가 제어 권한이 필요하지 않습니다.

### 서비스 모니터링

관리자 메뉴의 **서비스**에서 NAS 기준 HTTPS 응답 시간, 가동률, 인증서 만료일과 장애·복구 이력을 확인할 수 있습니다. 소유자만 로그인 후 30분 이내에 감시를 변경할 수 있습니다.

- 기본 주소는 Orbit Hub, DSM, 설정된 SSO입니다. 처음에는 감시가 꺼져 있습니다. 추가한 서비스는 즉시 감시를 시작합니다. 기본 주소 포함 최대 10개입니다.
- NAS에서 5분마다 인증 정보 없이 GET을 보냅니다. 200~399를 성공으로 계산하고 리디렉션을 따라가지 않습니다. 로그인 뒤의 기능과 외부 인터넷에서의 접속 가능 여부는 별도로 확인하세요.
- 조회 기간은 24시간 또는 7일입니다. 가동률은 측정 성공 횟수 / 전체 측정 횟수입니다. 미수집 시간은 제외합니다. 최근 7일 이내 장애·복구를 최대 100건까지 표시합니다.
- 2회 연속 실패하면 장애, 다음 성공 시 복구로 기록합니다. 인증서 만료 30일 전부터 주의, 7일 전부터 위험입니다. **설정 → 알림 발송 설정 → 서비스**에서 발송 기준을 선택합니다.
- 기존 설치 주소와 DSM의 같은 Synology DDNS 하위 도메인(443)을 지원합니다. 다른 주소는 `web/site.json`의 `serviceOrigins` 배열에 `["https://status.example.org"]`처럼 신뢰하는 HTTPS 출처를 명시하세요. 조회 전용 경로를 사용하세요. 사용자 정보, 쿼리 문자열과 프래그먼트는 허용하지 않습니다.

### 운영 리포트

관리자 계정으로 **통계 → 운영 리포트**를 열고 **7일** 또는 **30일**을 선택합니다. **인쇄 · PDF 저장**을 누르면 브라우저 인쇄 창에서 프린터 또는 PDF 저장을 선택할 수 있습니다.

- 시스템과 볼륨은 실제 기록이 있는 5분 구간만 사용합니다. 평균은 원본 표본 수로 가중합니다. 소진 예상은 현재 볼륨 용량과 최소 7일의 사용 추세로 계산합니다.
- 1.14.0부터 서비스별로 최근 30일의 측정값을 유지합니다. 서비스 메뉴는 기존 24시간·7일 조회를 유지합니다. 장애 수는 기간 중 새로 판정된 건수입니다. 평균 복구 시간은 기간 내 장애와 복구가 모두 확인되고 점검 간격이 10분을 넘지 않은 건만 계산합니다.
- 백업은 NAS에서 수집한 작업별 결과를 중복 없이 집계합니다. 성공률은 성공 횟수를 성공·실패·중단 횟수의 합으로 나눈 값입니다. 최초 수집 시 확인할 수 있는 최근 결과를 포함해 30일 이내 최대 3,000건까지 보관합니다. 수집 사이에 덮어쓴 결과는 누락될 수 있습니다.
- 로그인 집계는 최근 500개 감사 기록 안에 남은 Orbit Hub와 DSM SSO 로그인을 대상으로 합니다. 직접 DSM 로그인은 제외합니다. 보고서에는 계정명과 IP 주소를 포함하지 않습니다.

## 업데이트

**Orbit Hub 자체를 업데이트하려면** 소유자 계정으로 **설정 → 소프트웨어 업데이트**를 열거나 홈 화면의 **Orbit Hub 새 버전** 버튼을 누릅니다. 설치 전에 배포 서명과 새 Agent의 동작을 검사합니다. 실행에 실패하면 이전 버전으로 돌아갑니다.

자동 업데이트는 기본으로 켜져 있습니다. 새 버전을 미리 내려받고 NAS의 현지 시간으로 **오전 3시**에 설치합니다. **설정 → 자동 업데이트**에서 끌 수 있으며, 특정 버전의 예약을 취소하면 해당 버전을 자동 설치하지 않습니다.

<details>
<summary><strong>수동 업데이트 또는 Agent 설정 다시 적용</strong></summary>

업데이트 전 설치 폴더와 데이터를 백업합니다. 새 배포 파일로 업데이트하는 경우에는 기존 설정 파일을 보존하며 같은 설치 폴더에 압축을 풉니다. Agent 설정만 적용할 때는 압축을 다시 풀 필요가 없습니다. DSM에서 `root`로 주소 인수 없이 실행합니다.

```sh
sh /volume1/docker/orbit-hub/agent/setup.sh
```

설치 경로가 다르면 실제 경로에 맞춰 바꾸세요. 기존 프로젝트 이름과 데이터 볼륨을 유지합니다.

</details>

<details>
<summary><strong>다른 Docker 프로젝트의 이미지 업데이트</strong></summary>

**NAS 관리 → 프로젝트**에서 새 이미지가 있는 프로젝트에 **업데이트** 버튼이 표시됩니다. 하루 한 번 확인하며 **새 이미지 지금 확인**으로 바로 조회할 수도 있습니다. 설치는 직접 버튼을 누를 때 진행합니다.

- `agent/config.json`의 `projects` 목록에 허용한 프로젝트만 업데이트할 수 있습니다. 예를 들어 `"projects": ["notesnook"]`처럼 지정합니다.
- 기존 이미지를 보관한 뒤 새 이미지로 실행하고 30초간 정상 상태가 유지되는지 확인합니다. 실패하면 이전 이미지로 되돌리며, 성공한 경우에도 7일 동안 **이전 버전**을 선택할 수 있습니다.
- 같은 태그의 이미지가 변경된 경우만 감지합니다. 고정 태그의 상위 버전, NAS에서 직접 만든 이미지, Orbit Hub 자체는 제외합니다.

**이미지를 되돌려도 데이터는 복구되지 않습니다.** 프로젝트 데이터는 업데이트 전에 백업하세요.

</details>

<a id="recovery"></a>

## 데이터베이스 백업과 복구

소유자 계정으로 **설정 → 데이터베이스 관리**를 엽니다. 백업·복구 실행과 설정 변경은 로그인 후 30분 이내에 가능합니다.

| 탭 | 주요 기능 |
| --- | --- |
| **상태 모니터링** | PostgreSQL 상태를 30초마다 확인합니다. 새로고침 버튼으로 즉시 연결을 검사할 수 있습니다. |
| **백업·복구** | 수동 백업을 만들거나 백업 시점의 계정, 로그인 설정, 접속 기록과 통계를 복구합니다. |
| **설정** | 자동 백업 시간과 보관 기간, 관리자 이상 알림 기준을 변경합니다. 기본값은 매일 한국 시간 오전 3시, 30일 보관입니다. |

복구 전에 현재 DB를 자동으로 백업합니다. 복구가 끝나면 웹 서비스가 다시 시작되며 모든 사용자가 다시 로그인해야 합니다. **권한과 비밀번호도 선택한 백업 시점으로 돌아갑니다.**

> [!WARNING]
> 백업은 NAS의 `branding` 볼륨 안에 있는 `db-backups`에 저장됩니다. 계정 해시와 SSO 설정 등 민감한 정보가 포함되므로 접근 권한을 제한하고 별도의 암호화된 저장소에도 복사하세요. 사이트 파일, 브랜딩, 알림 설정 등 DB 외부 자료는 설치 폴더와 `branding` 볼륨을 별도로 백업해야 합니다.

<details>
<summary><strong>데이터베이스 지표와 자동 백업이 작동하는 방식</strong></summary>

소유자 계정에서 설정 → 데이터베이스 관리를 엽니다. 상태는 30초 간격으로 확인합니다. 새로고침 버튼은 즉시 연결을 검사합니다. 연결 수는 현재 DB에 접속한 세션 수와 서버 최대 연결 수입니다. 응답 시간은 웹 컨테이너에서 `SELECT 1`을 실행한 왕복 시간이며 캐시 적중률은 PostgreSQL 통계 초기화 이후 누계입니다. 용량 기록은 업데이트 이후 매시간 30일간 저장합니다.

자동 백업은 기본 한국 시간 03:00에 실행합니다. 백업이 없거나 예정 시간을 놓쳤다면 다음 점검에서 실행합니다. 실패 시 15분 후 재시도합니다. 보관 기간은 1~365일이며 다음 백업 성공 시 이관본 외의 오래된 백업을 정리합니다. 백업과 복구 실행 및 설정 변경은 로그인 후 30분 이내에 가능합니다.

관리자에게만 이상 알림을 표시합니다. DB 연결이 끊긴 동안 권한을 확인할 수 없어 푸시 처리를 보류합니다. 복구 후 알림 센터에서 이력을 확인할 수 있습니다. 일정과 상태 기록은 branding 볼륨의 `db-monitor.json`에 저장되며 DB 복구 시 유지됩니다. DB 접속 장애 시 10초마다 재시도합니다. 웹 컨테이너 자체가 중단되면 안내 화면을 표시할 수 없습니다.

</details>

<details>
<summary><strong>웹에 접속할 수 없을 때 · 명령줄 복구</strong></summary>

웹 접속이 불가능한 경우 같은 프로젝트 디렉터리에서 기존 프로젝트 이름으로 실행하세요. 아래 `PROJECT`와 `BACKUP_NAME`을 실제 값으로 바꿉니다. 볼륨을 삭제하지 마세요.

```sh
docker compose -p PROJECT stop web
docker compose -p PROJECT up -d --wait postgres
docker compose -p PROJECT run --rm --no-deps web python -IB /app/web.py backups
docker compose -p PROJECT run --rm --no-deps web python -IB /app/web.py restore BACKUP_NAME
# Restore verified 확인 후
docker compose -p PROJECT up -d web collector
```

</details>

<details>
<summary><strong>1.8.1에서 PostgreSQL로 전환할 때</strong></summary>

홈페이지 업데이트가 설정된 1.8.1에서는 기존 업데이트 버튼을 사용합니다. NAS에서 postgres:17-alpine 이미지를 받을 수 있어야 합니다. 원본 SQLite, PostgreSQL 데이터와 백업을 함께 보관할 여유 공간을 확인하세요. 전환 중에는 잠시 접속할 수 없습니다. 프로젝트 이름과 기존 볼륨을 유지하세요.

PostgreSQL은 외부 포트를 열지 않고 web 전용 소켓과 OS 사용자 인증을 사용합니다. 처음 시작할 때 SQLite 무결성을 검사하고 이관본을 저장한 뒤 계정, 로그인 방식, 접속 기록, DB 설정, 통계와 수집 진행 정보를 복사합니다. 테이블별 건수와 전체 내용의 SHA-256이 일치해야 커밋합니다. 기존 SQLite는 남아 있지만 전환 이후에는 갱신되지 않습니다. 구버전으로 임의로 내리면 새 기록을 볼 수 없습니다.

업데이트 실패 후 1.8.1이 다시 실행되어 SQLite가 바뀌면 오래된 계정 정보로 접속하는 것을 막기 위해 시작을 중단합니다. 두 저장소를 백업하고 어느 쪽이 최신인지 확인하세요. **SQLite가 기준일 때만** 구버전 웹을 중지하고 PostgreSQL을 지원하는 배포 파일과 PostgreSQL이 준비된 상태에서 위 복구 명령의 `BACKUP_NAME` 대신 `sqlite`를 지정합니다. 기존 PostgreSQL 내용은 복구 직전 백업으로 보관됩니다.

</details>

## 개발과 배포

[기여 가이드](CONTRIBUTING.md) · [프론트엔드 개발 환경](frontend/README.md) · [자동 검사](https://github.com/G-LePiz/orbit-hub/actions/workflows/upgrade.yml)

프론트엔드는 TypeScript와 Vite, 서버는 Python과 PostgreSQL 17을 사용합니다. NAS에서는 빌드된 JavaScript를 실행합니다.


<details>
<summary><strong>배포자용 · 서명 키와 릴리스 파일</strong></summary>

1. 새 배포 채널을 처음 만들 때만 `python release.py keygen`으로 서명 키를 생성합니다. 기존 채널은 원래 키를 유지합니다. 개인 키 `~/.orbit-hub/release-key.pem`은 별도로 백업하고 공유하지 마세요.
2. `agent/update.conf`의 `url`에 `latest.json`을 게시할 HTTPS 주소를 지정합니다.
3. [변경 내역](CHANGELOG.md) 맨 위에 새 버전을 기록하고 변경 사항을 커밋합니다. 검사와 프론트엔드 빌드를 마친 뒤 `python release.py build X.Y.Z`를 실행합니다. `X.Y.Z`는 실제 버전 번호로 바꾸세요.
4. `../orbit-hub-release`에 생성된 `latest.json`, `latest.json.sig`, `orbit-hub-<버전>.zip`을 같은 위치에 게시합니다. 처음 설치할 때도 이 ZIP을 사용해야 홈페이지 업데이트가 작동합니다.

</details>

<details>
<summary><strong>버전 번호를 정하는 기준</strong></summary>

| 올리는 자리 | 언제 | 예 |
|---|---|---|
| 큰 번호 | 전면 개편, 업데이트 버튼만으로 안 되고 설치 작업을 다시 해야 할 때 | 2.0.0 |
| 중간 번호 | 눈에 띄는 새 기능이나 화면이 추가될 때 | 1.3.0 |
| 작은 번호 | 기존 기능의 개선, 버그 수정 | 1.2.1 |

한 번 공개한 버전 번호는 다시 쓰지 않습니다. 모든 릴리스는 `CHANGELOG.md`에 먼저 적습니다.

</details>
