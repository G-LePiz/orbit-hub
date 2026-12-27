"""Administrator reports built from the same measurements as the dashboard."""

import json
import time
from contextlib import closing

from .history import usage_report
from .service_history import INTERVAL, RETENTION, read_all
from .storage import DBError, db

BACKUPS = 'report:backups:v1'
MAX_RUNS = 3000


def backup_log(c):
    row = c.execute('SELECT value FROM meta WHERE key=?', (BACKUPS,)).fetchone()
    return json.loads(row[0]) if row else None


def track_backups(ops, now):
    tasks = ops.get('tasks')
    if tasks is None:
        return
    with closing(db()) as c, c:
        previous = backup_log(c)
        if previous and previous['sample'] == ops['sample']:
            return
        log = previous or dict(since=now, runs=[])
        runs = {
            (name, start): (end, state)
            for name, start, end, state in log['runs']
            if end > now - RETENTION
        }
        for task in tasks:
            end = task['end'] or task['start']
            state = task['status']
            if state in ('성공', '실패', '중단', '지연') and now - RETENTION < end <= now:
                runs[task['name'], task['start'] or end] = (
                    end,
                    '성공' if state == '지연' else state,
                )
        entries = sorted([[*key, *value] for key, value in runs.items()], key=lambda x: x[2])
        # 동일한 작업은 완료 상태만 갱신하고 수집 시각은 시간 단위로 기록합니다.
        if previous and entries == log['runs'] and now - log['sample'] < 3600:
            return
        log.update(sample=ops['sample'], runs=entries[-MAX_RUNS:])
        c.execute(
            'INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
            (BACKUPS, json.dumps(log, ensure_ascii=False, separators=(',', ':'))),
        )


def backup_counts(log, start, now):
    if not log:
        return None
    runs = [r for r in log['runs'] if start < r[2] <= now]
    if not runs and log['sample'] <= start:
        return None
    return dict(
        since=max(start, min(log['since'], runs[0][2] if runs else now)),
        last=log['sample'],
        total=len(runs),
        success=sum(r[3] == '성공' for r in runs),
        failed=sum(r[3] == '실패' for r in runs),
        stopped=sum(r[3] == '중단' for r in runs),
        limited=len(runs) >= MAX_RUNS,
    )


def security_counts(c, start, now):
    rows = c.execute(
        'SELECT at,result FROM events WHERE at>? AND at<=? AND source IN (?,?) ORDER BY at',
        (start, now, 'Hub', 'DSM'),
    ).fetchall()
    count, first = c.execute('SELECT count(*),min(at) FROM events').fetchone()
    return dict(
        success=sum(r == '성공' for _, r in rows),
        failed=sum(r in ('실패', '인증 실패') for _, r in rows),
        denied=sum(r == '거부' for _, r in rows),
        limited=count >= 500 and first >= start,
        first=first,
    )


def service_summary(row, start, now):
    points = [p for p in row['points'] if start < p[0] <= now]
    if not points and not row['enabled']:
        return None
    durations = []
    opened = None
    outages = 0
    gaps = {b[0] for a, b in zip(points, points[1:]) if b[0] - a[0] > 2 * INTERVAL}
    for ts, error, _ in reversed(row['events']):
        if not start < ts <= now:
            continue
        if error:
            outages += 1
            opened = ts
        elif opened is not None:
            if not any(opened < t <= ts for t in gaps):
                durations.append(ts - opened)
            opened = None
    return dict(
        name=row['name'],
        total=len(points),
        ok=sum(not p[4] for p in points),
        first=points[0][0] if points else None,
        last=points[-1][0] if points else None,
        outages=outages,
        recovered=len(durations),
        recovery=round(sum(durations) / len(durations)) if durations else None,
    )


def build_report(days, now):
    start = now - days * 86400
    usage = usage_report(days, 0, False, now, rolling=True)
    with closing(db()) as c:
        services = [s for row in read_all(c).values() if (s := service_summary(row, start, now))]
        return dict(
            usage=usage,
            services=sorted(services, key=lambda s: (-s['outages'], s['name'])),
            security=security_counts(c, start, now),
            backups=backup_counts(backup_log(c), start, now),
        )


def respond(handler, profile, query):
    if profile['role'] != 'admin' or profile.get('reset'):
        return handler.reply(403)
    if query.get('days') not in (['7'], ['30']):
        return handler.reply(400)
    headers = [('X-Orbit-User', profile['key'])]
    try:
        result = build_report(int(query['days'][0]), int(time.time()))
        return handler.reply(
            200, json.dumps(result, separators=(',', ':')).encode(), 'application/json', headers
        )
    except (DBError, OSError, ValueError):
        return handler.reply(503, headers=headers)
