"""Owner diagnostics. Remote checks never accept an address from the request."""

import json
import math
import os
import socket
import ssl
import threading
import time
from contextlib import closing
from urllib.parse import urlsplit

import certifi

from . import archive, auth, dbwatch, runtime
from .accounts import active_profile, owner
from .agent_link import connected, read_state, read_status
from .storage import DATA, db

_tls_lock = threading.Lock()
_tls_cache = {}


def row(label, value, level='ok', hint='', action=''):
    return dict(label=label, value=value, level=level, hint=hint, action=action)


def certificate():
    # 설치 시 지정한 대시보드의 TLS 핸드셰이크만 수행한다. 쿠키나 HTTP 요청은 전송하지 않는다.
    with _tls_lock:
        now = time.time()
        if _tls_cache.get('until', 0) > now:
            return _tls_cache['item']
        url = urlsplit(auth.SITE)
        label = 'HTTPS 인증서'
        try:
            ctx = ssl.create_default_context(cafile=certifi.where())
            with socket.create_connection((url.hostname, url.port or 443), timeout=4) as sock:
                with ctx.wrap_socket(sock, server_hostname=url.hostname) as tls:
                    expires = ssl.cert_time_to_seconds(tls.getpeercert()['notAfter'])
            days = math.floor((expires - now) / 86400)
            item = row(
                label,
                f'{days}일 남음',
                'warn' if days <= 14 else 'ok',
                time.strftime('%Y. %m. %d. 만료 (UTC)', time.gmtime(expires)),
            )
        except ssl.SSLCertVerificationError:
            item = row(
                label,
                '인증서 검증 실패',
                'warn',
                'DSM에서 인증서 유효 기간, 도메인과 인증 기관을 확인하세요.',
            )
        except (OSError, ValueError, KeyError):
            item = row(
                label,
                '접속 확인 불가',
                'info',
                'NAS 내부에서 대시보드 주소로 연결되지 않습니다. DNS와 역방향 프록시를 확인하세요.',
            )
        _tls_cache.update(until=now + 60, item=item)
        return item


def update_row(update, info):
    label = 'GitHub 업데이트'
    mode = update.get('mode')
    if mode == 'offline':
        return row(label, '오프라인', 'info', '현재 방식에서는 GitHub에 접속하지 않습니다.')
    policy = {'notify': '알림만', 'manual': '수동', 'auto': '자동 설치'}.get(mode)
    if not policy:
        return row(label, '설정 확인 필요', 'warn', 'Agent와 업데이트 설정을 확인하세요.')
    if update.get('error'):
        return row(
            label,
            '확인 또는 다운로드 실패',
            'warn',
            '연결과 서명을 다시 확인해 업데이트 정보를 갱신하세요. 설치 방식은 유지됩니다.',
            'check',
        )
    if not update.get('latest'):
        return row(
            label,
            policy,
            'info',
            '저장된 확인 결과가 없습니다. 직접 연결을 확인할 수 있습니다.',
            'check',
        )
    checked = info.get('checked')
    stamp = (
        time.strftime('%m.%d %H:%M UTC · ', time.gmtime(checked))
        if type(checked) is int and 0 < checked < 4102444800
        else ''
    )
    return row(
        label, policy, 'ok', stamp + '마지막 서명 확인 버전 ' + str(update['latest'])[:24], 'check'
    )


def agent_rows(now):
    try:
        state = read_state(runtime.CONTROL)
        if not connected(state, now):
            raise ValueError('stale')
    except (ValueError, OSError):
        return [
            row(
                'NAS Agent',
                '응답 없음',
                'warn',
                'Container Manager에서 orbit-hub-agent 또는 DSM 예약 작업을 확인하세요. 설치 경로와 업데이트 상태는 확인할 수 없습니다.',
            )
        ]
    info = state.get('installation')
    if not isinstance(info, dict):
        info = {}
    update = state.get('update')
    if not isinstance(update, dict):
        update = {}
    inbound = runtime.CONTROL / 'in'
    allowed = (
        inbound.is_dir()
        and os.access(str(inbound), os.W_OK | os.X_OK)
        and info.get('mounts') is True
    )
    result = [
        row(
            'NAS Agent',
            '연결됨' if allowed else '권한 확인 필요',
            'ok' if allowed else 'warn',
            '명령 폴더 읽기·쓰기 연결을 확인했습니다.'
            if allowed
            else 'Agent 버전 및 control 폴더의 연결과 권한을 확인하세요.',
        )
    ]
    result.append(
        row('Docker 포트', '127.0.0.1 · 18761')
        if info.get('port')
        else row(
            'Docker 포트',
            '매핑 확인 필요',
            'warn',
            '웹 컨테이너의 포트 연결과 외부 노출 여부를 확인하세요.',
        )
    )
    item = update_row(update, info)
    if not allowed:
        item['action'] = ''
    result.append(item)
    for key, label in [
        ('app', '설치 폴더'),
        ('agent', 'Agent 폴더'),
        ('postgres', 'PostgreSQL 데이터'),
        ('branding', '설정 및 백업'),
    ]:
        path = info.get(key)
        if not isinstance(path, str) or not path.startswith('/'):
            result.append(
                row(label, '경로 확인 불가', 'info', 'Agent와 컨테이너의 볼륨 연결을 확인하세요.')
            )
        elif key == 'app' and not (info.get('files') and info.get('writable')):
            result.append(row(label, path, 'warn', '설치 파일과 Agent의 쓰기 권한을 확인하세요.'))
        else:
            result.append(row(label, path))
    return result


def backup_row():
    label = '데이터베이스 백업'
    try:
        files = archive.listing()
        if not os.access(str(DATA), os.W_OK | os.X_OK):
            return row(label, '저장 권한 확인 필요', 'warn', '설정 및 백업 볼륨을 확인하세요.')
        if not files:
            return row(
                label, '백업 없음', 'warn', '현재 데이터로 첫 백업을 만들 수 있습니다.', 'backup'
            )
        if dbwatch.state.get('failures'):
            return row(
                label,
                '최근 백업 실패',
                'warn',
                '디스크 여유 공간과 권한을 확인한 뒤 다시 시도하세요.',
                'backup',
            )
        return row(
            label, '최근 ' + time.strftime('%m.%d %H:%M UTC', time.gmtime(files[0].stat().st_mtime))
        )
    except OSError:
        return row(label, '저장소 확인 필요', 'warn', '백업 폴더 접근 권한을 확인하세요.')


def report(now):
    rows = [row('웹 서비스', '정상'), row('PostgreSQL', '연결됨')]
    try:
        read_status(now)
        rows.append(row('상태 수집기', '수신 중'))
    except (OSError, ValueError):
        rows.append(
            row(
                '상태 수집기',
                '수신 지연',
                'warn',
                'Container Manager에서 collector 실행 상태와 로그를 확인하세요.',
            )
        )
    rows.append(backup_row())
    rows.extend(agent_rows(now))
    return rows


def action(handler):
    with closing(db()) as c:
        profile = active_profile(handler.getcookie(auth.SID), c)
        if not profile:
            return handler.reply(401)
        if profile.get('reset') or not owner(profile):
            return handler.reply(403)
        c.execute('SELECT 1').fetchone()
    if handler.headers.get_content_type() != 'application/json':
        return handler.reply(415)
    try:
        length = int(handler.headers.get('Content-Length', '0'))
        if not 0 < length <= 256:
            return handler.reply(413)
        body = json.loads(handler.rfile.read(length))
    except (ValueError, OSError):
        return handler.reply(400)
    if body == dict(action='tls'):
        return handler.response(item=certificate())
    if body != dict(action='status'):
        return handler.reply(400)
    now = int(time.time())
    return handler.response(
        at=now, rows=report(now), fresh=now - profile.get('at', 0) < runtime.FRESH_LOGIN
    )
