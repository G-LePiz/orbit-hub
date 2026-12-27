"""Timeline snapshots. Only the health monitor writes this stream."""

import json
from contextlib import closing

from .metrics import app_status
from .notice_rules import group
from .storage import db

KEEP = 30 * 86400
CHECKPOINT = 'timeline:state:v1'
KIND = 2
PRIVATE_KIND = 3
# A small checkpoint survives web restarts so initial observations are not changes.
checkpoint = None
STATE_NAMES = {
    'running': '실행',
    'exited': '중지',
    'paused': '일시 정지',
    'restarting': '재시작 중',
    'dead': '오류',
    'created': '생성',
    'removing': '삭제 중',
}


def event(at, category, title, reason, level='info', **extra):
    return dict(time=at, category=category, title=title, reason=reason, level=level, **extra)


def alarm(note):
    key = note['key']
    category = group(key)
    level = ['recovered', 'warning', 'critical'][note['level']]
    if not note['level'] and note['reason'] == '감시 중지':
        level = 'info'
    return event(
        note['time'],
        category,
        note['title'],
        note['reason'],
        level,
        start=note.get('start'),
        advice=note.get('advice'),
        noteId=note['id'],
        private=key.startswith(('ops:', 'app:')),
        related=category in ('docker', 'service') or key in ('feed', 'host'),
    )


def inspect_boot(state, d, events):
    if not d or not isinstance(d.get('uptime'), int) or d['uptime'] < 0:
        return
    started = d['time'] - d['uptime']
    previous = state.get('boot')
    if previous is None or abs(started - previous) > 5:
        if previous and started > previous + 5 and started >= state.get('seen', 0) - 2:
            events.append(
                event(
                    started,
                    'system',
                    'NAS 재부팅 감지',
                    '가동 시간을 기준으로 추정한 시작 시각입니다.',
                    boot=True,
                )
            )
        state['boot'] = started


def inspect_containers(state, d, events):
    if not d or d.get('containers') is None or not d.get('measured'):
        return
    current = {}
    for row in d['containers']:
        name = row['name']
        old = state.get('containers', {}).get(name)
        status = row['state']
        instance = row.get('instance')
        if old and not instance:
            instance = old[1]
        count = row.get('restarts')
        started = row.get('started')
        if old and instance == old[1]:
            if count is None:
                count = old[2]
            started = started or old[3]
        current[name] = [status, instance, count, started]
        if not old:
            continue
        reason = None
        if instance and old[1] and instance != old[1]:
            reason = '컨테이너 교체 · ' + STATE_NAMES.get(status, status)
        elif count is not None and old[2] is not None and count > old[2]:
            reason = f'자동 재시작 {count - old[2]}회 감지'
        elif status != old[0]:
            reason = STATE_NAMES.get(old[0], old[0]) + ' → ' + STATE_NAMES.get(status, status)
        elif status == 'running' and started and old[3] and started != old[3]:
            reason = '컨테이너 다시 시작'
        if reason:
            events.append(event(d['measured'], 'docker', name, reason, private=True, related=True))
    state['containers'] = current


def inspect_update(state, now, events):
    last = (app_status(now) or {}).get('last')
    if (
        not isinstance(last, dict)
        or type(last.get('at')) is not int
        or type(last.get('ok')) is not bool
    ):
        return
    if state.get('update') == last:
        return
    state['update'] = last
    events.append(
        event(
            last['at'],
            'update',
            'Orbit Hub ' + str(last.get('version', '')),
            '업데이트 완료' if last['ok'] else '업데이트 실패',
            'success' if last['ok'] else 'critical',
            private=True,
        )
    )


def load_state():
    with closing(db()) as c:
        row = c.execute('SELECT value FROM meta WHERE key=?', (CHECKPOINT,)).fetchone()
        return json.loads(row[0]) if row else {}


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def persist(state, items, now):
    # 같은 시각에 들어온 알림도 같은 묶음에 보존합니다.
    batches = {}
    for item in items:
        if now - KEEP < item['time'] <= now + 60:
            kind = PRIVATE_KIND if item.get('private') else KIND
            batches.setdefault((kind, item['time']), []).append(item)
    with closing(db()) as c, c:
        for (kind, t), entries in batches.items():
            row = c.execute(
                'SELECT stats FROM usage WHERE kind=? AND bucket=?', (kind, t)
            ).fetchone()
            old = json.loads(row[0]) if row else []
            old.extend(x for x in entries if x not in old)
            c.execute(
                'INSERT INTO usage VALUES(?,?,?) ON CONFLICT(kind,bucket) DO UPDATE SET stats=excluded.stats',
                (kind, t, encode(old)),
            )
        if now // 3600 != state.get('cleaned'):
            c.execute(
                'DELETE FROM usage WHERE kind IN (?,?) AND bucket<=?',
                (KIND, PRIVATE_KIND, now - KEEP),
            )
            state['cleaned'] = now // 3600
        state['saved'] = now
        c.execute(
            'INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
            (CHECKPOINT, encode(state)),
        )


def collect(d, notes, seq, now):
    global checkpoint
    if checkpoint is None:
        checkpoint = load_state()
    state = checkpoint.copy()
    prior = state.get('seq', 0)
    events = [alarm(n) for n in reversed(notes) if n['id'] > prior or seq < prior]
    state['seq'] = seq
    inspect_boot(state, d, events)
    inspect_containers(state, d, events)
    if now // 30 != state.get('checked'):
        inspect_update(state, now, events)
    if events or state != checkpoint or now - state.get('saved', 0) >= 300:
        if d and d.get('uptime') is not None:
            state['seen'] = d['time']
        persist(state, events, now)
    state['checked'] = now // 30
    checkpoint = state
