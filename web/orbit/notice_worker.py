"""Health changes are delivered outside the collector and HTTP request threads."""

import time
from copy import deepcopy

from . import notice_rules as rules
from .delivery import deliver
from .health import health, health_lock

SETTLE = 600


def plan(state, events, seq, policy, now, hold=False):
    cursor = state.get('cursor', seq)
    if seq < cursor:
        state.clear()
        cursor = seq
    state['cursor'] = seq
    told = state.setdefault('told', {})
    pending = state.setdefault('pending', {})
    for item in reversed(events):
        if item['id'] > cursor:
            pending[item['key']] = item
    if hold:
        return []
    lines = []
    for key, item in list(pending.items()):
        level = item['level']
        minimum = policy['levels'][rules.group(key)]
        previous = told.get(key, 0)
        if minimum == 3:
            told.pop(key, None)
        elif level >= minimum and level > previous:
            told[key] = level
            lines.append(item)
        elif previous > level:
            if now - item['time'] < SETTLE:
                continue
            if level:
                told[key] = level
            else:
                told.pop(key)
                if policy['recovery']:
                    lines.append(item)
        pending.pop(key)
    return lines


def message(items):
    lines = ['Orbit Hub · NAS 상태 알림']
    for item in sorted(items, key=lambda e: -e['level'])[:6]:
        label = ('복구', '주의', '위험')[item['level']]
        text = f'[{label}] {item["title"]} · {item["reason"]}'
        lines.append(' '.join(text.split())[:145])
    if len(items) > 6:
        lines.append(f'외 {len(items) - 6}건 · 알림 센터에서 확인하세요.')
    return '\n'.join(lines)


def tick(name, now):
    with rules.LOCK:
        route = rules.config['routes'][name]
        policy = rules.config['policy']
        before = rules.progress.get(name, {})
        hold = rules.quiet(policy, now) or now < before.get('retry', 0)
        if not route['enabled']:
            return
        state = deepcopy(before)
    with health_lock:
        events, seq = list(health['events']), health['seq']
    items = plan(state, events, seq, policy, now, hold)
    if items:
        try:
            deliver(name, route, message(items))
            state.update(status=dict(ok=True, at=now), retry=0, failures=0)
        except Exception:
            # 실패한 건은 최신 상태로 다시 평가하고 재시도 간격을 늘립니다.
            failures = min(before.get('failures', 0) + 1, 6)
            state = dict(
                before,
                status=dict(ok=False, at=now),
                failures=failures,
                retry=now + 30 * 2 ** (failures - 1),
            )
    if state != before:
        with rules.LOCK:
            if rules.config['routes'][name] is not route:
                return
            rules.progress[name] = state
            rules.persist(rules.config, rules.progress)


def run(name):
    while True:
        try:
            tick(name, int(time.time()))
        except Exception as exc:
            print('notification worker:', name, type(exc).__name__, flush=True)
        time.sleep(5)
