"""Read-only timeline API. Restrict the data before returning or counting events."""

import json
import time
from contextlib import closing

from .reports import backup_log
from .storage import DBError, db
from .timeline import KIND, PRIVATE_KIND, event

LIMIT = 5000


def logins(c, start, now):
    rows = c.execute(
        "SELECT at,source,result FROM events WHERE at>? AND at<=? AND source IN ('Hub','DSM') ORDER BY id DESC",
        (start, now),
    )
    for at, source, result in rows:
        if result in ('성공', '거부', '실패', '인증 실패'):
            title = ('DSM SSO' if source == 'DSM' else 'Orbit Hub') + ' 로그인'
            yield event(at, 'security', title, result, 'success' if result == '성공' else 'warning')


def backups(c, start, now):
    for name, begin, end, status in (backup_log(c) or {}).get('runs', []):
        if start < end <= now:
            level = {'성공': 'success', '실패': 'critical'}.get(status, 'warning')
            yield event(end, 'backup', name, '백업 ' + status, level, start=begin)


def read_events(c, start, now, admin):
    result = []
    rows = c.execute(
        'SELECT stats FROM usage WHERE kind IN (?,?) AND bucket>? AND bucket<=? ORDER BY bucket DESC LIMIT 5001',
        (KIND, PRIVATE_KIND if admin else KIND, start, now),
    )
    for (raw,) in rows:
        result.extend(e for e in json.loads(raw) if admin or not e.get('private'))
        if len(result) > LIMIT:
            break
    if admin:
        result.extend(logins(c, start, now))
        result.extend(backups(c, start, now))
    result.sort(key=lambda x: x['time'], reverse=True)
    return dict(items=result[:LIMIT], limited=len(result) > LIMIT, at=now)


def respond(handler, profile, query):
    if profile['role'] not in ('admin', 'viewer') or profile.get('reset'):
        return handler.reply(403)
    if query.get('days') not in (['1'], ['7'], ['30']):
        return handler.reply(400)
    now = int(time.time())
    headers = [('X-Orbit-User', profile['key'])]
    try:
        with closing(db()) as c:
            data = read_events(
                c, now - int(query['days'][0]) * 86400, now, profile['role'] == 'admin'
            )
        return handler.reply(
            200, json.dumps(data, separators=(',', ':')).encode(), 'application/json', headers
        )
    except (ValueError, DBError, OSError):
        return handler.reply(503, headers=headers)
