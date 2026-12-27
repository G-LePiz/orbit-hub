"""Owner-only, short-lived read-only links between independent installations."""

import hashlib
import hmac
import json
import math
import re
import secrets
import ssl
import threading
import time
from contextlib import closing
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlsplit

import certifi

from .accounts import active_profile, owner
from .agent_link import read_status
from .auth import SID, SITE, lock, sessions
from .health import health_snapshot
from .metrics import host_metrics
from .runtime import FRESH_LOGIN
from .service_checks import endpoint
from .storage import DBError, db

TTL = 86400
PATH = '/api/fleet/summary'
guard = threading.Lock()
slots = threading.BoundedSemaphore(4)
issued = None
links = {}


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
    alerts = health_snapshot(True)['active']
    return dict(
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
    digest = hashlib.sha256(header[7:].encode()).digest()
    with guard:
        valid = issued and issued[1] > time.time() and hmac.compare_digest(issued[0], digest)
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
    context = ssl.create_default_context(cafile=certifi.where())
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
    global issued
    if op != 'info' and time.time() - profile.get('at', 0) >= FRESH_LOGIN:
        return handler.reply(428)
    sid = handler.getcookie(SID)
    result = {}
    with guard:
        result['origins'] = [
            origin
            for (session, origin), (_, until) in links.items()
            if session == sid and until > time.time()
        ]
        if op == 'issue':
            token = secrets.token_urlsafe(32)
            issued = (hashlib.sha256(token.encode()).digest(), int(time.time()) + TTL)
            result['code'] = SITE + '|' + token
        if op == 'revoke':
            issued = None
        result['expires'] = issued[1] if issued and issued[1] > time.time() else 0
    return answer(handler, result)


def remote(handler, body, sid):
    origin = body['origin']
    if not isinstance(origin, str) or len(origin) > 300:
        return handler.reply(400)
    op = body['action']
    key = (sid, origin)
    with lock, guard:
        for k in list(links):
            if k[0] not in sessions or links[k][1] <= time.time():
                del links[k]
        if op == 'remove':
            links.pop(key, None)
        saved = links.get(key)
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
        token = saved[0]
    else:
        return handler.reply(400)
    if not slots.acquire(blocking=False):
        return handler.reply(429)
    try:
        result = fetch(origin, token)
    finally:
        slots.release()
    with lock, guard:
        full = key not in links and len(links) >= 64
        if op == 'pair' and 'error' not in result and not full and sid in sessions:
            links[key] = (token, min(sessions[sid]['until'], time.time() + TTL))
        if op == 'read' and result.get('error') == 'key' and links.get(key) == saved:
            links.pop(key, None)
    if op == 'pair' and full:
        return handler.reply(429)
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
        return remote(handler, body, sid)
    except (ValueError, TypeError, AttributeError, KeyError, RecursionError):
        return handler.reply(400)
    except (HTTPException, OSError, DBError):
        return handler.reply(503)
