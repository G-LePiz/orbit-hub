"""Owner-managed alert policy. Times use Korea Standard Time."""

import json
import os
import re
import tempfile
import threading
import time
from contextlib import closing
from pathlib import Path

from .accounts import active_profile, owner
from .auth import SID
from .delivery import CHANNELS, checked_route, deliver
from .runtime import FRESH_LOGIN
from .storage import db

FILE = Path('/tmp/orbit-notices.json')
LOCK = threading.RLock()
GROUPS = ('system', 'disk', 'docker', 'backup', 'security', 'database', 'service')
DEFAULT = dict(
    quiet=False, start='22:00', end='07:00', recovery=True, levels=dict.fromkeys(GROUPS, 1)
)
config = dict(policy=DEFAULT, routes={name: {'enabled': False} for name in CHANNELS}, revision=0)
progress = {}
tested = {}


def group(key):
    if key.startswith('ops:service:'):
        return 'service'
    if key.startswith('ops:db:'):
        return 'database'
    if key.startswith('ops:login'):
        return 'security'
    if key.startswith('ops:'):
        return 'backup'
    if key.startswith('app:'):
        return 'docker'
    if key in ('storage', 'volume1') or key.startswith(('smart:', 'disk:', 'raid:')):
        return 'disk'
    return 'system'


def quiet(policy, now):
    if not policy['quiet']:
        return False
    local = time.strftime('%H:%M', time.gmtime(now + 9 * 3600))
    start, end = policy['start'], policy['end']
    return start <= local < end if start < end else local >= start or local < end


def checked_policy(p):
    if not isinstance(p, dict) or p.keys() != DEFAULT.keys():
        raise ValueError
    if any(type(p[k]) is not bool for k in ('quiet', 'recovery')):
        raise ValueError
    for k in ('start', 'end'):
        if not isinstance(p[k], str) or not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]', p[k]):
            raise ValueError
    if p['quiet'] and p['start'] == p['end']:
        raise ValueError
    levels = p['levels']
    if (
        not isinstance(levels, dict)
        or set(levels) != set(GROUPS)
        or any(type(x) is not int or x not in (1, 2, 3) for x in levels.values())
    ):
        raise ValueError
    return p


def persist(settings, state):
    # DB 백업에 발송 자격 증명이 포함되지 않도록 전용 파일로 분리합니다.
    with tempfile.NamedTemporaryFile(dir=FILE.parent, delete=False) as tmp:
        try:
            tmp.write(json.dumps(dict(config=settings, progress=state)).encode())
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            os.replace(tmp.name, FILE)
        finally:
            tmp.close()
            Path(tmp.name).unlink(missing_ok=True)


def load():
    try:
        data = json.loads(FILE.read_bytes())
        stored = data['config']
        # 1.12에 저장된 발송 경로와 방해 금지는 그대로 유지합니다.
        levels = stored['policy']['levels']
        if isinstance(levels, dict):
            levels.setdefault('service', 1)
        checked_policy(stored['policy'])
        for name in CHANNELS:
            checked_route(name, stored['routes'][name], {})
        if type(stored['revision']) is not int or not isinstance(data['progress'], dict):
            raise ValueError
        config.update(stored)
        progress.update(data['progress'])
    except FileNotFoundError:
        pass
    except (ValueError, TypeError, KeyError, OSError, RecursionError):
        print('notification settings unavailable', flush=True)


def public():
    routes = {}
    for name, row in config['routes'].items():
        routes[name] = dict(
            {k: v for k, v in row.items() if k != 'secret'},
            configured=bool(row.get('secret')),
            status=progress.get(name, {}).get('status'),
        )
    return dict(policy=config['policy'], routes=routes, revision=config['revision'])


def save_settings(body):
    # 호출자가 LOCK을 보유한 상태에서 파일 저장 성공 후에만 메모리 설정을 교체합니다.
    raw = body['routes']
    if not isinstance(raw, dict) or set(raw) != set(CHANNELS):
        raise ValueError
    routes = {k: checked_route(k, raw[k], config['routes'][k]) for k in CHANNELS}
    updated = dict(
        policy=checked_policy(body['policy']),
        routes=routes,
        revision=config['revision'] + 1,
    )
    keep = {k: v for k, v in progress.items() if routes[k] == config['routes'][k]}
    from .health import health, health_lock

    with health_lock:
        for k in CHANNELS:
            if routes[k]['enabled'] and k not in keep:
                keep[k] = {'cursor': health['seq']}
    persist(updated, keep)
    config.update(updated)
    progress.clear()
    progress.update(keep)


def action(handler):
    with closing(db()) as c:
        profile = active_profile(handler.getcookie(SID), c)
    if not profile:
        return handler.reply(401)
    if profile.get('reset') or not owner(profile):
        return handler.reply(403)
    if handler.headers.get_content_type() != 'application/json':
        return handler.reply(415)
    try:
        n = int(handler.headers.get('Content-Length', '0'))
        if not 0 < n <= 8192:
            return handler.reply(413)
        body = json.loads(handler.rfile.read(n))
        if not isinstance(body, dict):
            raise ValueError
        with LOCK:
            op = body.get('action')
            if op == 'get':
                return handler.response(**public())
            if time.time() - profile.get('at', 0) >= FRESH_LOGIN:
                return handler.reply(428)
            if body.get('revision') != config['revision']:
                return handler.reply(409)
            if op == 'save':
                save_settings(body)
                return handler.response(**public())
            if op != 'test' or body.get('channel') not in CHANNELS:
                raise ValueError
            name = body['channel']
            route = config['routes'][name]
            if not route['enabled']:
                raise ValueError
            now = time.monotonic()
            if now - tested.get(name, -60) < 30:
                return handler.reply(429)
            tested[name] = now
    except (KeyError, ValueError, TypeError, RecursionError):
        return handler.reply(400)
    except OSError:
        return handler.reply(503)
    try:
        deliver(name, route, 'Orbit Hub · 연결 테스트입니다. 실제 장애가 발생한 것은 아닙니다.')
    except Exception:
        return handler.reply(502)
    return handler.reply(204)
