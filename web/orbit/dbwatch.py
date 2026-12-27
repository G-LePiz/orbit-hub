"""Independent monitoring state survives database outages. All timestamps are UTC seconds."""

import json
import os
import re
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from threading import RLock

from . import archive
from .storage import DATA, DBError, db

KST = timezone(timedelta(hours=9))
FILE = DATA / 'db-monitor.json'
DEFAULT = dict(
    auto=True,
    schedule='03:00',
    days=30,
    alerts=True,
    connections=[80, 95],
    latency=[500, 1000],
    age=[26, 48],
)
limits = {'connections': 100, 'latency': 60000, 'age': 720}
lock = RLock()
state = dict(config=DEFAULT, samples=[], failures=0, since=int(time.time()))
current = None
misses = 0


def validate(cfg):
    if not isinstance(cfg, dict) or cfg.keys() != DEFAULT.keys():
        raise ValueError()
    if any(type(cfg[k]) is not bool for k in ('auto', 'alerts')):
        raise ValueError()
    if not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', str(cfg['schedule'])):
        raise ValueError()
    if type(cfg['days']) is not int or not 1 <= cfg['days'] <= 365:
        raise ValueError()
    for key, maximum in limits.items():
        v = cfg[key]
        if (
            not isinstance(v, list)
            or len(v) != 2
            or any(type(x) is not int for x in v)
            or not 1 <= v[0] < v[1] <= maximum
        ):
            raise ValueError()


def read_state():
    if not FILE.exists():
        return
    try:
        saved = json.loads(FILE.read_bytes())
        validate(saved['config'])
        if not isinstance(saved['samples'], list) or not all(
            isinstance(p, list) and len(p) == 2 and all(type(n) is int and n >= 0 for n in p)
            for p in saved['samples']
        ):
            raise ValueError()
        if any(type(saved.get(k, 0)) is not int for k in ('since', 'failures', 'daily', 'attempt')):
            raise ValueError()
        state.update(saved)
    except (KeyError, ValueError, TypeError):
        # Do not let a damaged preferences file prevent login or trigger pruning.
        FILE.replace(FILE.with_suffix('.bad-' + str(int(time.time()))))
        state.update(config=dict(DEFAULT, auto=False), failures=1)
        print('Database monitor settings damaged. Check backup options.', flush=True)


def persist(**changes):
    with lock:
        tmp = FILE.with_suffix('.new')
        with tmp.open('w', encoding='utf8') as f:
            json.dump(dict(state, **changes), f)
            f.flush()
            os.fsync(f.fileno())
        tmp.replace(FILE)
        state.update(changes)


def daily_time():
    with lock:
        return max(
            state.get('daily', 0),
            max(
                (int(p.stat().st_mtime) for p in archive.listing() if p.name.startswith('daily-')),
                default=0,
            ),
        )


def due(now):
    cfg = state['config']
    if not cfg['auto'] or now - state.get('attempt', 0) < 900:
        return False
    last = daily_time()
    hour, minute = map(int, cfg['schedule'].split(':'))
    target = datetime.fromtimestamp(now, KST).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )
    if target.timestamp() > now:
        target -= timedelta(days=1)
    return not last or last < target.timestamp()


def probe():
    global current, misses
    now = int(time.time())
    try:
        with closing(db()) as c:
            start = time.perf_counter()
            c.execute('SELECT 1').fetchone()
            latency = round((time.perf_counter() - start) * 1000, 2)
            version, total, used, capacity, hits, reads, uptime = c.execute("""
                SELECT current_setting('server_version_num')::integer/10000,
                       pg_database_size(datname), numbackends, current_setting('max_connections')::integer,
                       blks_hit, blks_read, extract(epoch FROM now()-pg_postmaster_start_time())::bigint
                FROM pg_stat_database WHERE datname=current_database()
            """).fetchone()
    except (DBError, OSError):
        with lock:
            misses += 1
        raise
    with lock:
        misses = 0
        current = dict(
            at=now,
            version=version,
            total=total,
            used=used,
            capacity=capacity,
            latency=latency,
            cache=round(100 * hits / (hits + reads), 2) if hits + reads else None,
            uptime=uptime,
        )
        samples = state['samples']
        if not samples or now - samples[-1][0] >= 3600:
            persist(samples=[p for p in samples if p[0] >= now - 30 * 86400] + [[now, total]])
        return current


def notices(now, notify=True):
    with lock:
        cfg = state['config']
        info = current

        def level(key, value):
            return sum(value >= x for x in cfg[key])

        last = daily_time() or state['since']
        age = max(0, (now - last) // 3600)
        pct = 100 * info['used'] / info['capacity'] if info else 0
        ms = info['latency'] if info else 0
        failures = state['failures']
        items = [
            (
                'link',
                min(misses, 2),
                'DB 연결 장애',
                f'연속 {misses}회 연결 실패',
                'PostgreSQL 컨테이너 상태를 확인하세요.',
            ),
            (
                'connections',
                level('connections', pct),
                'DB 연결 사용률',
                f'{pct:.1f}% 사용 중',
                '동시 접속 수와 장시간 유지된 연결을 확인하세요.',
            ),
            (
                'latency',
                level('latency', ms),
                'DB 응답 지연',
                f'{ms} ms',
                'NAS 부하와 디스크 상태를 확인하세요.',
            ),
            (
                'age',
                level('age', age) if cfg['auto'] else 0,
                'DB 자동 백업 지연',
                f'{age}시간 경과',
                '백업 일정을 확인하세요.',
            ),
            (
                'backup',
                min(failures, 2),
                'DB 백업 실패',
                f'연속 {failures}회 실패',
                '저장 공간과 백업 권한을 확인하세요.',
            ),
        ]
        return [
            ('ops:db:' + k, n if not notify or cfg['alerts'] else 0, title, reason, helptext)
            for k, n, title, reason, helptext in items
        ]


def report():
    info = probe()
    return dict(
        info=info,
        config=state['config'],
        samples=state['samples'],
        daily=daily_time(),
        failures=state['failures'],
        level=max(v[1] for v in notices(info['at'], notify=False)),
    )
