"""Per-account menu restrictions and non-authenticating session references."""

import json
import secrets
import time

from .auth import lock, purge, sessions
from .runtime import FRESH_LOGIN

MENUS = ('statistics', 'timeline')
PREFIX = 'access:v1:'
refs = {}


def valid_menus(value):
    return (
        isinstance(value, list)
        and len(value) <= len(MENUS)
        and all(x in MENUS for x in value)
        and len(value) == len(set(value))
    )


def read_menus(c, name):
    row = c.execute('SELECT value FROM meta WHERE key=?', (PREFIX + name,)).fetchone()
    return decode_menus(row[0] if row else None)


def decode_menus(raw):
    if raw is None:
        return list(MENUS)
    try:
        value = json.loads(raw)
        return value if valid_menus(value) else []
    except (ValueError, TypeError, RecursionError):
        return []


def save_menus(c, request, old):
    name = request['name']
    previous = read_menus(c, name) if old else list(MENUS)
    selected = request.get('menus', previous)
    if not valid_menus(selected):
        raise ValueError
    if request['role'] != 'viewer':
        return False
    c.execute(
        'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        (PREFIX + name, json.dumps(selected)),
    )
    return set(previous) != set(selected)


def permitted(profile, menu):
    if profile.get('reset'):
        return False
    return profile['role'] == 'admin' or (
        profile['role'] == 'viewer' and menu in profile.get('menus', MENUS)
    )


def device_label(headers):
    agent = headers.get('User-Agent', '')
    for token, label in [
        ('iPhone', 'iPhone'),
        ('iPad', 'iPad'),
        ('Android', 'Android'),
        ('Windows', 'Windows'),
        ('Macintosh', 'Mac'),
        ('Linux', 'Linux'),
    ]:
        if token in agent:
            return label
    return '기타 기기'


def session_rows(sid, profile, all_users):
    # 인증 쿠키와 독립적인 참조만 브라우저에 전달합니다.
    rows = []
    with lock:
        purge()
        for key in refs.keys() - sessions.keys():
            del refs[key]
        for key, item in sessions.items():
            if not all_users and profile['key'] != item['key']:
                continue
            if key not in refs:
                refs[key] = secrets.token_urlsafe(18)
            rows.append(
                dict(
                    ref=refs[key],
                    current=key == sid,
                    name=item['name'],
                    local=bool(item.get('local')),
                    device=item.get('device', '기타 기기'),
                    at=item['at'],
                    until=item['until'],
                )
            )
    return sorted(rows, key=lambda x: (x['current'], x['at']), reverse=True)


def revoke(sid, profile, ref, all_users):
    with lock:
        purge()
        key = next((key for key, value in refs.items() if value == ref), None)
        if sid not in sessions or key == sid or key not in sessions:
            return None
        if not all_users and sessions[key]['key'] != profile['key']:
            return None
        refs.pop(key, None)
        return sessions.pop(key)


def manage(handler, c, sid, profile, body, is_owner, log):
    action = body.get('action')
    scope = body.get('scope')
    if profile.get('reset') or body.get('account') != profile['key']:
        return handler.reply(403)
    if scope not in ('mine', 'all') or action not in ('list', 'revoke'):
        return handler.reply(400)
    all_users = scope == 'all'
    if all_users and not is_owner:
        return handler.reply(403)
    if action == 'revoke':
        if time.time() - profile.get('at', 0) >= FRESH_LOGIN:
            return handler.response(
                428, error='세션 종료는 다시 로그인한 후 30분 이내에 가능합니다.'
            )
        target = revoke(sid, profile, body.get('ref'), all_users)
        if not target:
            return handler.response(409, error='종료할 수 없는 세션입니다. 목록을 새로고침하세요.')
        log(c, '관리' if all_users else '세션', profile['name'], '세션 종료 · ' + target['name'])
        c.commit()
    return handler.response(rows=session_rows(sid, profile, all_users))


def invalidate_member(name, version):
    with lock:
        for key, item in list(sessions.items()):
            if item.get('local') and item['name'] == name and item['version'] < version:
                sessions.pop(key, None)
                refs.pop(key, None)


def member_summary(old, request, changed):
    details = []
    if not old or old['role'] != request['role']:
        details.append(
            {'admin': '관리자', 'viewer': '조회 전용', 'user': '일반 사용자'}[request['role']]
        )
    if not old or bool(old['active']) != request['active']:
        details.append('활성' if request['active'] else '비활성')
    if old and request.get('password'):
        details.append('비밀번호 초기화')
    if changed:
        details.append('메뉴 변경')
    if old and set(json.loads(old['apps'])) != set(request['apps']):
        details.append('앱 변경')
    title = ('계정 생성 · ' if not old else '계정 변경 · ') + request['name']
    return ' · '.join([title, *details])
