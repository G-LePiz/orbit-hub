"""Owner-only, persistent read-only links between independent installations."""

import hashlib
import hmac
import json
import math
import re
import secrets
import time
from contextlib import closing
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlsplit

from .accounts import active_profile, owner
from .agent_link import read_status
from .auth import SID, SITE
from .device import device_info, product_style
from .fleet_requests import read_once, tls_context
from .fleet_score import score
from .fleet_store import directory
from .health import health_snapshot
from .metrics import host_metrics
from .runtime import FRESH_LOGIN
from .service_checks import endpoint
from .storage import DBError, db

PATH = '/api/fleet/summary'


def percent(pair):
    if not isinstance(pair, (list, tuple)) or len(pair) != 2:
        return None
    used, total = pair
    if (
        all(type(x) in (int, float) and math.isfinite(x) for x in pair)
        and 0 <= used <= total
        and total
    ):
        return round(100 * used / total, 1)
    return None


def snapshot():
    payload = read_status(time.time())
    metrics = host_metrics()
    health = health_snapshot(True)
    alerts = health['active']
    device = device_info()
    return dict(
        model=device['model'],
        bays=device['bays'],
        **score(health, payload, metrics, len(device['volumes'])),
        at=int(payload['time']),
        cpu=payload.get('cpu'),
        memory=percent(payload.get('memory')),
        volume1=percent(metrics.get('volume1')),
        volume2=percent(metrics.get('volume2')),
        warning=sum(a['level'] == 1 for a in alerts),
        critical=sum(a['level'] == 2 for a in alerts),
    )


def checked(row):
    if (
        not isinstance(row, dict)
        or type(row.get('at')) is not int
        or abs(time.time() - row['at']) > 90
    ):
        raise ValueError
    result = {'at': row['at']}
    if not isinstance(row.get('model'), str) or not re.fullmatch(
        r'[A-Za-z0-9+ ._-]{2,32}', row['model']
    ):
        raise ValueError
    if type(row['bays']) is not int or not 1 <= row['bays'] <= 24:
        raise ValueError
    for field in ['coverage', 'score']:
        if field == 'score' and row[field] is None and row['coverage'] == 0:
            continue
        if type(row[field]) is not int or not 0 <= row[field] <= 100:
            raise ValueError
    result.update({k: row[k] for k in ('model', 'bays', 'coverage', 'score')})
    for key in ('cpu', 'memory', 'volume1', 'volume2'):
        value = row[key]
        if value is not None and (type(value) not in (int, float) or not 0 <= value <= 100):
            raise ValueError
        result[key] = value
    for key in ('warning', 'critical'):
        value = row[key]
        if type(value) is not int or not 0 <= value <= 100000:
            raise ValueError
        result[key] = value
    return result


def answer(handler, row):
    return handler.reply(200, json.dumps(row).encode(), 'application/json')


def summary(handler):
    header = handler.headers.get('Authorization', '')
    if not re.fullmatch(r'Bearer [A-Za-z0-9_-]{43}', header):
        return handler.reply(401)
    digest = hashlib.sha256(header[7:].encode()).hexdigest()
    try:
        with directory() as state:
            valid = hmac.compare_digest(state['issued'], digest)
    except (OSError, ValueError):
        return handler.reply(503)
    if not valid:
        return handler.reply(401)
    try:
        return answer(handler, checked(snapshot()))
    except (ValueError, KeyError, TypeError, OSError, OverflowError):
        return handler.reply(503)


def fetch(origin, token):
    # 기존 서비스 허용 목록을 매번 확인하고 다른 주소로 리디렉션하지 않습니다.
    if not isinstance(origin, str) or origin == SITE or endpoint(origin) != origin + '/':
        raise ValueError
    target = urlsplit(origin)
    context = tls_context()
    conn = HTTPSConnection(target.hostname, target.port or 443, context=context, timeout=5)
    try:
        conn.request(
            'GET', PATH, headers={'Authorization': 'Bearer ' + token, 'Connection': 'close'}
        )
        response = conn.getresponse()
        if response.status == 401:
            return {'error': 'key'}
        if response.status != 200:
            return {'error': 'unavailable'}
        try:
            raw = response.read(2049)
            if len(raw) > 2048:
                raise ValueError
            return checked(json.loads(raw))
        except (ValueError, KeyError, TypeError, OverflowError, RecursionError):
            return {'error': 'invalid'}
    finally:
        conn.close()


def credentials(handler, op, profile):
    if op != 'info' and time.time() - profile.get('at', 0) >= FRESH_LOGIN:
        return handler.reply(428)
    result = {}
    with directory() as state:
        result['origins'] = list(state['links'].get(profile['key'], {}))
        if op == 'issue':
            token = secrets.token_urlsafe(32)
            state['issued'] = hashlib.sha256(token.encode()).hexdigest()
            result['code'] = SITE + '|' + token
        if op == 'revoke':
            state['issued'] = ''
        result['issued'] = bool(state['issued'])
    return answer(handler, result)


def remote(handler, body, account):
    origin = body['origin']
    if not isinstance(origin, str) or len(origin) > 300:
        return handler.reply(400)
    op = body['action']
    with directory() as state:
        entries = state['links'].get(account, {})
        saved = entries.get(origin)
        if op == 'remove':
            entries.pop(origin, None)
    if op == 'remove':
        return answer(handler, {})
    if op == 'pair':
        if not isinstance(body.get('code'), str):
            return handler.reply(400)
        source, token = body['code'].split('|')
        if source != origin or not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
            return handler.reply(400)
    elif op == 'read':
        if not saved:
            return answer(handler, {'error': 'unpaired'})
        token = saved
    else:
        return handler.reply(400)
    result = read_once(account, origin, token, fetch)
    if result is None:
        return handler.reply(429)
    if op == 'read':
        # 네트워크 대기 중 다른 탭에서 연결을 해제한 경우 이전 응답을 폐기합니다.
        with directory() as state:
            current = state['links'].get(account, {}).get(origin)
        if current != saved:
            return answer(handler, {'error': 'unpaired'})
    if op == 'pair' and 'error' not in result:
        with directory() as state:
            entries = state['links'].setdefault(account, {})
            if entries.get(origin) != saved:
                return handler.reply(409)
            if origin not in entries and len(entries) >= 32:
                return handler.reply(429)
            entries[origin] = token
    if 'model' in result and body.get('knownModel') != result['model']:
        style = product_style(result['model'], result['bays'])
        result['image'] = style.split('url(', 1)[1].split(')', 1)[0]
    return answer(handler, result)


def action(handler):
    if handler.headers.get_content_type() != 'application/json':
        return handler.reply(415)
    try:
        length = int(handler.headers.get('Content-Length', '0'))
        if not 0 < length <= 2048:
            return handler.reply(413)
        body = json.loads(handler.rfile.read(length))
        if not isinstance(body, dict):
            raise ValueError
        sid = handler.getcookie(SID)
        with closing(db()) as c:
            profile = active_profile(sid, c)
        if not profile:
            return handler.reply(401)
        if not owner(profile) or profile.get('reset'):
            return handler.reply(403)
        if body.get('account') != profile['key']:
            return handler.reply(409)
        if body['action'] in ('issue', 'revoke', 'info'):
            return credentials(handler, body['action'], profile)
        return remote(handler, body, profile['key'])
    except (ValueError, TypeError, AttributeError, KeyError, RecursionError):
        return handler.reply(400)
    except (HTTPException, OSError, DBError):
        return handler.reply(503)
