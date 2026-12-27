"""Bounded per-service measurement history in the existing backup-managed meta table."""

import json

from .service_checks import endpoint, presets

INTERVAL = 300
RETENTION = 30 * 86400
PREFIX = 'service:v1:'
LIMIT = 10


def read_all(c):
    items = {}
    for key, raw in c.execute('SELECT key,value FROM meta WHERE key LIKE ?', (PREFIX + '%',)):
        items[key[len(PREFIX) :]] = json.loads(raw)
    current = presets()
    if 'sso' not in current:
        items.pop('sso', None)
    for key, (name, url) in current.items():
        target = endpoint(url)
        if key not in items or items[key]['url'] != target:
            items[key] = new_service(name, target)
    return items


def read_one(c, key):
    data = c.execute('SELECT value FROM meta WHERE key=?', (PREFIX + key,)).fetchone()
    return json.loads(data[0]) if data else None


def new_service(name, url):
    return dict(name=name, url=url, enabled=False, version=0, points=[], events=[], failures=0)


def write(c, key, row):
    c.execute(
        'INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        (PREFIX + key, json.dumps(row, separators=(',', ':'))),
    )


def record(row, point):
    now, _, _, _, error = point
    points = row['points']
    previous = points[-1] if points else None
    row['points'] = [p for p in points if now - RETENTION < p[0] < now] + [point]
    row['points'] = row['points'][-(RETENTION // INTERVAL) :]
    if previous and now - previous[0] > INTERVAL * 2:
        row['failures'] = 0
    was_down = row.get('down', False)
    row['failures'] = row['failures'] + 1 if error else 0
    if row['failures'] >= 2 or not error:
        row['down'] = bool(error)
    if was_down != row.get('down', False):
        row['events'].insert(0, [now, error, point[2]])
    row['events'] = [e for e in row['events'][: RETENTION // INTERVAL] if e[0] > now - RETENTION]


def report(key, row, now, days):
    start = now - days * 86400
    points = [p for p in row['points'] if p[0] > start]
    ok = [p for p in points if not p[4]]
    end = points[-1] if points else None
    state = 'ok'
    if not row['enabled']:
        state = 'paused'
    elif not row['points'] or row.get('pending'):
        state = 'waiting'
    elif not end or now - end[0] > INTERVAL * 2:
        state = 'stale'
    elif end[4]:
        state = 'down' if row.get('down') else 'retry'
    elif end[3] and end[3] - now <= 30 * 86400:
        state = 'expiry'
    return dict(
        id=key,
        name=row['name'],
        url=row['url'],
        enabled=row['enabled'],
        version=row['version'],
        builtin=key in ('hub', 'dsm', 'sso'),
        state=state,
        last=end,
        total=len(points),
        ok=len(ok),
        average=round(sum(p[1] for p in ok) / len(ok)) if ok else None,
        points=[[p[0], p[1] if not p[4] else None] for p in points],
        events=[e for e in row['events'][:100] if e[0] > start],
    )
