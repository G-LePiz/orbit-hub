import json
import math
import re
import threading
from contextlib import closing
from copy import deepcopy
from time import monotonic

# Persistent resource history in PostgreSQL.
from .storage import DBError, db

HISTORY_KEEP = 365 * 86400
history_lock = threading.Lock()
history_pending = {}
_window_cache = {}
history_clock = {}
history_last_write = 0
history_ok = False


def init_history():
    global history_ok
    _window_cache.clear()
    with closing(db()) as con, con:
        row = con.execute('SELECT clocks FROM progress WHERE id=1').fetchone()
        if row:
            history_clock.update(json.loads(row[0]))
    history_ok = True


# count, sum, minimum, maximum, first, last. Merge in chronological order.
def merge_usage(target, values):
    for key, v in values.items():
        a = target.get(key)
        if a is None:
            target[key] = v.copy()
        else:
            a[0] += v[0]
            a[1] += v[1]
            a[2] = min(a[2], v[2])
            a[3] = max(a[3], v[3])
            a[5] = v[5]


def save_usage(kind, ts, key, value):
    if value is None or not math.isfinite(value) or value < 0:
        return
    step = 3600 if kind else 300
    group = history_pending.setdefault((kind, ts // step * step), {})
    merge_usage(group, {key: [1, value, value, value, value, value]})


def usage_bytes(raw):
    match = re.fullmatch(r'([0-9.]+)([KMGTPE]?)(i?)B', raw or '', re.I)
    if match:
        return float(match[1]) * (1024 if match[3] else 1000) ** (
            ' KMGTPE'.index(match[2].upper()) if match[2] else 0
        )


def add_usage(d):
    ts = d['time']
    if ts > history_clock.get('system', 0):
        save_usage(0, ts, 'cpu', d.get('cpu'))
        for key, source in [('memory', 'memory'), ('vol2', 'storage')]:
            pair = d.get(source)
            if pair and pair[1] > 0:
                save_usage(0, ts, key, 100 * pair[0] / pair[1])
                save_usage(0, ts, key + 'Bytes', pair[0])
        history_clock.setdefault('first', ts)
        history_clock['system'] = ts
    pending_net = []
    for stamp, down, up in reversed(d.get('history', [])):
        if stamp <= history_clock.get('net', 0):
            break
        # Recover recent samples missed between collector and web polls.
        if stamp <= ts and stamp >= ts - 60:
            pending_net.append((stamp, down, up))
    for stamp, down, up in reversed(pending_net):
        save_usage(0, stamp, 'down', down)
        save_usage(0, stamp, 'up', up)
        history_clock['net'] = stamp
    stamp = d.get('measured')
    if stamp and stamp > history_clock.get('host', 0):
        pair = d.get('volume1')
        if pair and pair[1] > 0:
            save_usage(0, stamp, 'vol1', 100 * pair[0] / pair[1])
            save_usage(0, stamp, 'vol1Bytes', pair[0])
        for row in d.get('containers') or []:
            name = row['name']
            save_usage(1, stamp, name + ':running', int(row['state'] == 'running'))
            if row.get('cpu'):
                save_usage(1, stamp, name + ':cpu', float(row['cpu'].rstrip('%')))
            save_usage(1, stamp, name + ':memory', usage_bytes(row.get('memory')))
        history_clock['host'] = stamp


def collect_usage(d, now):
    global history_last_write, history_ok
    with history_lock:
        if not history_ok:
            init_history()
        if d:
            add_usage(d)
        if len(history_pending) > 320:
            for k in sorted(history_pending, key=lambda x: x[1])[:-320]:
                history_pending.pop(k)
        if not history_pending or now - history_last_write < 60:
            return
        with closing(db()) as con, con:
            for (kind, ts), values in history_pending.items():
                row = con.execute(
                    'SELECT stats FROM usage WHERE kind=? AND bucket=?', (kind, ts)
                ).fetchone()
                stats = json.loads(row[0]) if row else {}
                merge_usage(stats, values)
                con.execute(
                    'INSERT INTO usage VALUES(?,?,?) ON CONFLICT(kind,bucket) DO UPDATE SET stats=excluded.stats',
                    (kind, ts, json.dumps(stats, separators=(',', ':'))),
                )
            con.execute(
                'INSERT INTO progress VALUES(1,?) ON CONFLICT(id) DO UPDATE SET clocks=excluded.clocks',
                (json.dumps(history_clock),),
            )
            if now // 3600 != history_last_write // 3600:
                for kind in (0, 1):
                    con.execute(
                        'DELETE FROM usage WHERE kind=? AND bucket<?', (kind, now - HISTORY_KEEP)
                    )
        history_pending.clear()
        _window_cache.clear()
        history_last_write = now


def _read_window(start, end, admin, now, key):
    # Only closed buckets can be reused. Replay the last two hours with live samples.
    cutoff = end - 7200
    with history_lock:
        if not history_ok or (history_pending and now - history_last_write > 180):
            raise DBError('history unavailable')
        pending = {
            k: {x: v.copy() for x, v in a.items()}
            for k, a in history_pending.items()
            if (admin or not k[0]) and start <= k[1] < end
        }
        if any(t < cutoff for _, t in pending):
            key = None
        cached = _window_cache.get(key)
        if cached and cached[0] == start and monotonic() < cached[1]:
            _, _, first, rows, aggregate = cached
        else:
            aggregate = None
            with closing(db()) as con:
                first = con.execute('SELECT min(bucket) FROM usage WHERE kind=0').fetchone()[0]
                rows = con.execute(
                    'SELECT kind,bucket,stats FROM usage WHERE kind IN (0,?) AND bucket>=? AND bucket<? ORDER BY kind,bucket',
                    (int(admin), start, end),
                ).fetchall()
        saved = history_last_write
        latest = history_clock.get('system')
        first = max(first or 0, history_clock.get('first', 0)) or None
    return key, first, latest, saved, pending, rows, aggregate


def _remember_window(key, start, first, saved, tail, aggregate):
    if len(aggregate[2]) > 1500 or sum(len(raw) for _, _, raw in tail) > 500000:
        return
    entry = (start, monotonic() + 60, first, tail, deepcopy(aggregate))
    with history_lock:
        if saved == history_last_write:
            _window_cache[key] = entry


def usage_report(days, offset, admin, now, *, rolling=False):
    step = {1: 300, 7: 3600, 30: 21600}[days]
    # Align the boundaries to full hours for consistent Docker comparisons.
    hour = now // 3600 * 3600
    end = hour + 3600 - offset * days * 86400
    if rolling:
        end = now + 1
    start = now - days * 86400 if rolling else end - days * 86400
    key = (days, bool(admin)) if not rolling and not offset and days in (7, 30) else None
    key, first, latest, saved, pending, rows, aggregate = _read_window(start, end, admin, now, key)
    coverage = {}
    totals, groups, docker = deepcopy(aggregate) if aggregate else ({}, {}, {})

    def include(kind, t, values):
        if kind:
            merge_usage(docker, values)
        else:
            if rolling:
                for key in values:
                    coverage.setdefault(key, [t, t, 0])
                    coverage[key][1] = t
                    coverage[key][2] += 1
            merge_usage(totals, values)
            merge_usage(groups.setdefault((t - start) // step, {}), values)

    if key and not aggregate:
        tail = []
        for kind, t, raw in rows:
            if t < end - 7200:
                include(kind, t, json.loads(raw))
            else:
                tail.append((kind, t, raw))
        _remember_window(key, start, first, saved, tail, (totals, groups, docker))
        rows = tail
    for kind, t, raw in rows:
        values = json.loads(raw)
        merge_usage(values, pending.pop((kind, t), {}))
        include(kind, t, values)
    for (kind, t), values in sorted(pending.items()):
        include(kind, t, values)

    def summary(v):
        return [v[1] / v[0], v[3], v[2], v[4], v[5], v[0]]

    report = dict(
        start=start,
        end=min(now, end),
        step=step,
        previous=start > now - HISTORY_KEEP and bool(first and first < start),
        first=first,
        latest=latest,
        saved=saved,
        totals={k: summary(v) for k, v in totals.items()},
        points=[
            [
                start + i * step,
                {
                    k: [round(v[1] / v[0], 4), v[3]]
                    for k, v in group.items()
                    if not k.endswith('Bytes')
                },
            ]
            for i, group in sorted(groups.items())
        ],
    )
    if rolling:
        report['coverage'] = coverage
    if admin:
        apps = {}
        for key, v in docker.items():
            name, metric = key.rsplit(':', 1)
            apps.setdefault(name, {})[metric] = summary(v)
        report['apps'] = apps
    return report
