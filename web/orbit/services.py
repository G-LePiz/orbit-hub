"""Service management and background sampling. No outbound calls in request handlers."""

import json
import secrets
import threading
import time
from contextlib import closing

from .accounts import active_profile, owner
from .auth import SID
from .health import health_lock, record_change
from .runtime import FRESH_LOGIN
from .service_checks import endpoint, sample
from .service_history import (
    INTERVAL,
    LIMIT,
    PREFIX,
    new_service,
    read_all,
    read_one,
    record,
    report,
    write,
)
from .storage import db

lock = threading.Lock()
wake = threading.Event()


def alerts(key, row, now):
    last = row['points'][-1] if row['points'] and row['enabled'] else None
    offline = bool(last and row.get('down'))
    expiry = last[3] if last else None
    days = (expiry - now) // 86400 if expiry else None
    level = 0 if not expiry or expiry - now > 30 * 86400 else 2 if expiry - now <= 7 * 86400 else 1
    with health_lock:
        record_change(
            now,
            'ops:service:' + key,
            2 if offline else 0,
            row['name'] + ' 접속',
            '연속 2회 이상 접속 실패' if offline else ('응답 정상' if last else '감시 중지'),
            '서비스 메뉴에서 접속 결과와 역방향 프록시를 확인하세요.',
        )
        if not last or expiry:
            record_change(
                now,
                'ops:service:tls:' + key,
                level,
                row['name'] + ' 인증서',
                f'만료까지 {days}일' if expiry else '감시 중지',
                'DSM에서 인증서 갱신과 도메인 연결을 확인하세요.',
            )


def change(c, items, body):
    op = body['action']
    if op == 'add':
        name = body['name']
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 36 or not name.isprintable():
            raise ValueError
        url = endpoint(body['url'])
        if len(items) >= LIMIT or any(r['url'] == url for r in items.values()):
            raise ValueError
        key = secrets.token_hex(8)
        row = new_service(name.strip(), url)
        row['enabled'] = True
    else:
        key = body['id']
        row = items[key]
        if type(body.get('version')) is not int or body['version'] != row['version']:
            return None
        if op == 'remove' and key not in ('hub', 'dsm', 'sso'):
            c.execute('DELETE FROM meta WHERE key=?', (PREFIX + key,))
            row['enabled'] = False
            return key, row
        if op != 'toggle' or type(body['enabled']) is not bool:
            raise ValueError
        if body['enabled'] == row['enabled']:
            return None
        if body['enabled']:
            endpoint(row['url'])
        row.update(enabled=body['enabled'], down=False, failures=0)
    row['version'] += 1
    row['pending'] = row['enabled']
    write(c, key, row)
    return key, row


def action(handler):
    if handler.headers.get_content_type() != 'application/json':
        return handler.reply(415)
    try:
        length = int(handler.headers.get('Content-Length', '0'))
        if not 0 < length <= 2048:
            return handler.reply(413)
        body = json.loads(handler.rfile.read(length))
        if not isinstance(body, dict):
            raise ValueError
        return process(handler, body)
    except (ValueError, KeyError, TypeError, RecursionError):
        return handler.reply(400)


def process(handler, body):
    now = int(time.time())
    with lock, closing(db()) as c:
        profile = active_profile(handler.getcookie(SID), c)
        if not profile:
            return handler.reply(401)
        if profile['role'] != 'admin' or profile.get('reset'):
            return handler.reply(403)
        if body.get('account') != profile['key']:
            return handler.reply(409)
        items = read_all(c)
        if body['action'] == 'list':
            days = body.get('days', 1)
            if type(days) is not int or days not in (1, 7):
                return handler.reply(400)
            rows = [report(k, v, now, days) for k, v in items.items()]
            rows.sort(key=lambda row: (not row['builtin'], row['name'].casefold()))
            result = dict(rows=rows, at=now, interval=INTERVAL, limit=LIMIT)
        else:
            if not owner(profile):
                return handler.reply(403)
            if now - profile.get('at', 0) >= FRESH_LOGIN:
                return handler.reply(428)
            changed = change(c, items, body)
            if not changed:
                return handler.reply(409)
            c.commit()
            if not changed[1]['enabled']:
                alerts(*changed, now)
            wake.set()
            result = dict(saved=True)
    return handler.response(**result)


def collect(key, expected):
    # 네트워크 응답 대기 중에는 DB 연결과 잠금을 점유하지 않습니다.
    point = sample(expected['url'])
    with lock, closing(db()) as c:
        row = read_one(c, key)
        if (
            not row
            or row['url'] != expected['url']
            or not row['enabled']
            or row['version'] != expected['version']
        ):
            return
        record(row, point)
        row['pending'] = False
        write(c, key, row)
        c.commit()
        alerts(key, row, point[0])


def run():
    while True:
        wake.clear()
        try:
            with lock, closing(db()) as c:
                items = read_all(c)
            due = []
            for key, row in items.items():
                if wake.is_set():
                    break
                if not row['enabled']:
                    continue
                last = row['points'][-1][0] if row['points'] else 0
                if row.get('pending') or last + INTERVAL <= time.time():
                    collect(key, row)
                    last = time.time()
                due.append(last + INTERVAL)
            wait = max(1, min(due) - time.time()) if due else 300
        except Exception as exc:
            print('service monitor:', type(exc).__name__, flush=True)
            wait = 30
        wake.wait(wait)
