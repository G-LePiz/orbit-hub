import json
from contextlib import closing

from .accounts import active_profile
from .auth import SID
from .storage import DBError, db

SCREENS = ('desktop', 'mobile')


def widget_ids(role):
    ids = {'overview', 'launcher'}
    if role in ('viewer', 'admin'):
        ids.add('traffic')
    if role == 'admin':
        ids.update(('backupOps', 'loginOps', 'docker'))
    return ids


def validate(rows, role, screen):
    if screen not in SCREENS or not isinstance(rows, list):
        raise ValueError
    remaining = widget_ids(role)
    for row in rows:
        if not isinstance(row, dict) or row.keys() != {'id', 'hidden', 'size'}:
            raise ValueError
        name = row['id']
        if not isinstance(name, str) or name not in remaining or type(row['hidden']) is not bool:
            raise ValueError
        remaining.remove(name)
        compact = screen == 'mobile' or name in ('overview', 'docker')
        if row['size'] not in ('normal', 'compact' if compact else 'wide'):
            raise ValueError
    if remaining or all(row['hidden'] for row in rows):
        raise ValueError
    return rows


def layout_key(profile, screen):
    # 계정과 권한은 요청 본문이 아닌 인증된 세션에서 결정합니다.
    return f'home:v1:{profile["key"]}:{profile["role"]}:{screen}'


def layouts(c, profile):
    result = {}
    for screen in SCREENS:
        row = c.execute(
            'SELECT value FROM meta WHERE key=?', (layout_key(profile, screen),)
        ).fetchone()
        if row:
            try:
                result[screen] = validate(json.loads(row[0]), profile['role'], screen)
            except (ValueError, TypeError, RecursionError):
                # 손상된 설정이 홈 화면 진입을 막지 않도록 기본값을 사용합니다.
                continue
    return result


def save_layout(handler):
    if handler.headers.get_content_type() != 'application/json':
        return handler.reply(415)
    try:
        length = int(handler.headers.get('Content-Length', '0'))
        if not 0 < length <= 4096:
            return handler.reply(413)
        body = json.loads(handler.rfile.read(length))
        if not isinstance(body, dict) or body.keys() != {'screen', 'rows', 'account'}:
            return handler.reply(400)
        screen = body['screen']
        with closing(db()) as c:
            profile = active_profile(handler.getcookie(SID), c)
            if not profile:
                return handler.reply(401)
            if body['account'] != profile['key']:
                return handler.reply(409)
            rows = validate(body['rows'], profile['role'], screen)
            c.execute(
                'INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value',
                (layout_key(profile, screen), json.dumps(rows)),
            )
            c.commit()
    except (ValueError, RecursionError):
        return handler.reply(400)
    except (DBError, OSError):
        return handler.reply(503)
    return handler.reply(204)
