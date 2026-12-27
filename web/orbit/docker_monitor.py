"""Read-only Docker trends and detection using the existing agent feed."""

import json
import re
import threading
import time
from collections import deque
from contextlib import closing

from .history import history_lock, history_pending, merge_usage, usage_bytes
from .storage import DBError, db

# The short window keeps individual samples. Longer views use existing hourly PostgreSQL rows.
live = {}
live_lock = threading.Lock()
watch = {}


def remember(rows, stamp):
    with live_lock:
        names = {r['name'] for r in rows}
        for name in list(live):
            if name not in names:
                del live[name]
        for row in rows:
            series = live.setdefault(row['name'], deque(maxlen=90))
            if series and stamp <= series[-1][0]:
                continue
            cpu = float(row['cpu'][:-1]) if row.get('cpu') else None
            series.append([stamp, cpu, usage_bytes(row.get('memory'))])


def restart_burst(row, state, stamp):
    count = row.get('restarts')
    if count is None:
        return False
    samples = state.setdefault('counts', deque(maxlen=120))
    if samples and count < samples[-1][1]:
        samples.clear()
    while samples and stamp - samples[0][0] > 600:
        samples.popleft()
    if not samples or samples[-1][0] < stamp:
        samples.append((stamp, count))
    return count - samples[0][1] >= 3


def conditions(row, stamp):
    name = row['name']
    state = watch.setdefault(name, {})
    identity = row.get('instance')
    if identity and identity != state.get('id'):
        state.clear()
        state['id'] = identity
    if stamp - state.get('last', stamp) > 150 or stamp < state.get('last', stamp):
        state.pop('high', None)
    state['last'] = stamp
    burst = restart_burst(row, state, stamp)
    running = row['state'] == 'running'
    if running and float((row.get('cpu') or '0%')[:-1]) >= 80:
        state.setdefault('high', stamp)
    else:
        state.pop('high', None)
    if row.get('oom'):
        return '메모리 부족으로 종료'
    if burst:
        return '10분 내 자동 재시작 3회 이상'
    if row['state'] == 'exited' and row.get('exitCode') not in (None, 0, 143):
        return f'비정상 종료 · 코드 {row["exitCode"]}'
    if running and row.get('check') == 'unhealthy' and row.get('failures', 0) >= 3:
        return '상태 검사 3회 이상 연속 실패'
    if running and row.get('limit') and (usage_bytes(row.get('memory')) or 0) >= 0.9 * row['limit']:
        return '메모리 제한의 90% 이상 사용'
    if stamp - state.get('high', stamp) >= 300:
        return 'CPU 80% 이상 5분 지속'
    return None


def evaluate(rows, stamp):
    remember(rows, stamp)
    reasons = {r['name']: conditions(r, stamp) for r in rows}
    for name in list(watch):
        if name not in reasons:
            del watch[name]
    return reasons


def hourly(name, start, now):
    keys = [name + ':cpu', name + ':memory']
    with history_lock:
        with closing(db()) as c:
            rows = c.execute(
                'SELECT bucket,stats FROM usage WHERE kind=1 AND bucket BETWEEN ? AND ? ORDER BY bucket',
                (start, now),
            ).fetchall()
        extra = {
            t: {k: v[k].copy() for k in keys if k in v}
            for (kind, t), v in history_pending.items()
            if kind == 1 and start <= t <= now
        }
    points = []
    for t, raw in rows:
        record = json.loads(raw)
        stats = {k: record[k] for k in keys if k in record}
        merge_usage(stats, extra.pop(t, {}))
        if stats:
            points.append(averages(t, stats, keys))
    points.extend(averages(t, v, keys) for t, v in extra.items() if v)
    return sorted(points)


def averages(t, stats, keys):
    return [t] + [stats[k][1] / stats[k][0] if k in stats and stats[k][0] else None for k in keys]


def respond(handler, profile, query):
    if profile['role'] != 'admin' or profile.get('reset'):
        return handler.reply(403)
    name = query.get('name', [''])[0]
    span = query.get('hours', [''])[0]
    if not re.fullmatch(r'[A-Za-z0-9_.-]{1,255}', name) or span not in ('1', '24', '168', '720'):
        return handler.reply(400)
    now = int(time.time())
    headers = [('X-Orbit-User', profile['key'])]
    if span == '1':
        start = now - 3600
        with live_lock:
            points = [p for p in live.get(name, []) if start <= p[0] <= now]
    else:
        start = now // 3600 * 3600 - (int(span) - 1) * 3600
        try:
            points = hourly(name, start, now)
        except (ValueError, DBError, OSError):
            return handler.reply(503, headers=headers)
    return handler.reply(
        200,
        json.dumps(dict(start=start, end=now, points=points)).encode(),
        'application/json',
        headers,
    )
