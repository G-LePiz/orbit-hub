"""Orbit Hub web push (RFC 8030, RFC 8291 aes128gcm, RFC 8292 VAPID)."""

import base64
import hashlib
import json
import os
import queue
import re
import secrets
import threading
import time
import unicodedata
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

import jwt
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

# Only the browser vendors' push services: a subscription must never make the NAS call anything else.
HOSTS = ('fcm.googleapis.com', 'updates.push.services.mozilla.com')
SUFFIXES = ('.push.apple.com', '.notify.windows.com')
MAX_TOTAL, MAX_USER = 32, 5
SETTLE = 600


def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


def unb64(text):
    if (
        not isinstance(text, str)
        or len(text) > 200
        or not re.fullmatch(r'[A-Za-z0-9_-]+={0,2}', text)
    ):
        raise ValueError('base64')
    text = text.rstrip('=')
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def public_bytes(private):
    return private.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )


def private_from(raw):
    return ec.derive_private_key(int.from_bytes(raw, 'big'), ec.SECP256R1())


def derive(salt, key, info, length):
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(key)


def encrypt(data, p256dh, auth, sender=None, salt=None):
    sender = sender or ec.generate_private_key(ec.SECP256R1())
    salt = salt or secrets.token_bytes(16)
    receiver = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), p256dh)
    own = public_bytes(sender)
    ikm = derive(auth, sender.exchange(ec.ECDH(), receiver), b'WebPush: info\0' + p256dh + own, 32)
    key = derive(salt, ikm, b'Content-Encoding: aes128gcm\0', 16)
    nonce = derive(salt, ikm, b'Content-Encoding: nonce\0', 12)
    return (
        salt
        + (4096).to_bytes(4, 'big')
        + bytes([len(own)])
        + own
        + AESGCM(key).encrypt(nonce, data + b'\x02', None)
    )


def check_endpoint(url):
    if not isinstance(url, str) or len(url) > 1000 or not re.fullmatch(r'[!-~]+', url):
        raise ValueError('endpoint')
    u = urlsplit(url)
    host = u.hostname or ''
    if (
        u.scheme != 'https'
        or u.netloc.lower() != host
        or u.fragment
        or not (host in HOSTS or host.endswith(SUFFIXES))
    ):
        raise ValueError('endpoint')
    return url


def identifier(endpoint):
    return hashlib.sha256(endpoint.encode()).hexdigest()[:32]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Push:
    def __init__(self, path, subject, role_of, context=None):
        """role_of(sub) returns the subscriber's current role, or None if access is gone."""
        self.path, self.subject, self.role_of = path, subject, role_of
        self.lock = threading.RLock()
        self.jobs = queue.Queue(maxsize=200)
        self.tested = {}
        self.client = build_opener(HTTPSHandler(context=context), NoRedirect())
        try:
            self.state = json.loads(path.read_bytes())
            self.vapid = private_from(unb64(self.state['vapid']))
        except FileNotFoundError:
            self.vapid = ec.generate_private_key(ec.SECP256R1())
            raw = self.vapid.private_numbers().private_value.to_bytes(32, 'big')
            self.state = dict(vapid=b64(raw), subs={}, cursor=None)
            self.save()

    def save(self):
        tmp = self.path.with_suffix('.tmp')
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as f:
            json.dump(self.state, f, separators=(',', ':'))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self.path)

    def key(self):
        return b64(public_bytes(self.vapid))

    # --- subscriptions -------------------------------------------------
    def subscribe(self, profile, data):
        endpoint = check_endpoint(data.get('endpoint'))
        p256dh, auth = unb64(data.get('p256dh')), unb64(data.get('auth'))
        level = data.get('level')
        if (
            len(p256dh) != 65
            or p256dh[0] != 4
            or len(auth) != 16
            or type(level) is not int
            or level not in (1, 2)
        ):
            raise ValueError('keys')
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), p256dh)
        with self.lock:
            subs = self.state['subs']
            sid = identifier(endpoint)
            subs.pop(sid, None)
            # Accounts that lost access must not keep occupying places.
            for k, v in list(subs.items()):
                if self.role_of(v) is None:
                    subs.pop(k)
            mine = sorted((v['created'], k) for k, v in subs.items() if v['user'] == profile['key'])
            for _, k in mine[: max(0, len(mine) - MAX_USER + 1)]:
                subs.pop(k)
            if len(subs) >= MAX_TOTAL:
                raise ValueError('full')
            subs[sid] = dict(
                endpoint=endpoint,
                p256dh=b64(p256dh),
                auth=b64(auth),
                level=level,
                user=profile['key'],
                name=profile['name'],
                local=bool(profile.get('local')),
                version=profile.get('version'),
                created=int(time.time()),
                alerted={},
            )
            self.save()
        return sid

    def find(self, profile, endpoint):
        sid = identifier(check_endpoint(endpoint))
        with self.lock:
            sub = self.state['subs'].get(sid)
            if sub and sub['user'] == profile['key'] and self.role_of(sub):
                return sid, dict(sub)
        return sid, None

    def remove(self, sid):
        with self.lock:
            if self.state['subs'].pop(sid, None) is not None:
                self.save()

    def test(self, profile, endpoint):
        sid, sub = self.find(profile, endpoint)
        if not sub:
            return 404
        now = time.time()
        with self.lock:
            if now - self.tested.get(sid, 0) < 10:
                return 429
            self.tested[sid] = now
        return (
            204
            if self.send(
                sid,
                sub,
                dict(
                    title='Orbit Hub 테스트 알림',
                    body='이 기기에서 NAS 알림을 받을 수 있습니다.',
                    tag='test',
                ),
                'high',
            )
            else 502
        )

    # --- alerts --------------------------------------------------------
    def publish(self, events, seq, now=None, *, minimum=None, recovery=True, quiet=False):
        """Queue notifications for health changes. events are newest first; call this regularly.

        Worse news goes out at once. Better news waits until it has held for SETTLE seconds, so
        a flapping item stays quiet and nobody is told it cleared when it is about to return.
        """
        now = int(now or time.time())
        with self.lock:
            cursor = self.state['cursor']
            # First run, or the health history was reset: never replay old alerts.
            fresh = (
                []
                if cursor is None or seq < cursor
                else [e for e in reversed(events) if e['id'] > cursor]
            )
            changed = cursor != seq
            self.state['cursor'] = seq
            # Keep only the latest change of each item.
            held = self.state.pop('quiet_events', {})
            if cursor is None or seq < cursor:
                held.clear()
            latest = {**held, **{e['key']: e for e in fresh}}
            if quiet:
                self.state['quiet_events'] = latest
                if changed:
                    self.save()
                return
            changed = changed or bool(held)
            for sid, sub in list(self.state['subs'].items()):
                alerted = sub['alerted']
                if not latest and not any(a['low'] is not None for a in alerted.values()):
                    continue
                role = self.role_of(sub)
                if role is None:
                    continue
                items = []
                for key, e in latest.items():
                    if role != 'admin' and key.startswith(('app:', 'ops:')):
                        continue
                    a, level = alerted.get(key), e['level']
                    threshold = max(sub['level'], minimum(key) if minimum else 1)
                    if threshold == 3:
                        changed = changed or key in alerted
                        alerted.pop(key, None)
                        continue
                    if level >= threshold and (a is None or level > a['told']):
                        items.append(e)
                        alerted[key] = dict(told=level, low=None, event=e)
                        changed = True
                    elif a is not None:
                        a['event'] = e
                        a['low'] = (
                            None
                            if level >= a['told']
                            else (
                                max(e.get('time', now), now - SETTLE)
                                if a['low'] is None
                                else a['low']
                            )
                        )
                        changed = True
                for key, a in list(alerted.items()):
                    if a['low'] is None or now - a['low'] < SETTLE:
                        continue
                    changed = True
                    if a['event']['level']:
                        a.update(told=a['event']['level'], low=None)
                    else:
                        if (
                            recovery
                            and (not minimum or minimum(key) != 3)
                            and (role == 'admin' or not key.startswith(('ops:', 'app:')))
                        ):
                            items.append(a['event'])
                        alerted.pop(key)
                if items:
                    self.enqueue(sid, message(items))
            if changed:
                self.save()

    def notify(self, note):
        """Tell every subscribed administrator, whatever level they chose."""
        with self.lock:
            targets = [k for k, v in self.state['subs'].items() if self.role_of(v) == 'admin']
        for sid in targets:
            self.enqueue(sid, dict(note))

    def announce(self, topic, value, note):
        """Notify administrators once for each new value of a topic."""
        with self.lock:
            told = self.state.setdefault('told', {})
            if told.get(topic) == value or not any(
                self.role_of(v) == 'admin' for v in self.state['subs'].values()
            ):
                return
            told[topic] = value
            self.save()
        self.notify(note)

    def enqueue(self, sid, note):
        try:
            self.jobs.put_nowait((sid, note))
        except queue.Full:
            print('push queue full', flush=True)

    def deliver(self, sid, note):
        with self.lock:
            sub = self.state['subs'].get(sid)
            sub = dict(sub) if sub else None
        if not sub or self.role_of(sub) is None:
            return
        urgency = note.pop('urgency', 'normal')
        if not self.send(sid, sub, note, urgency):
            time.sleep(5)
            with self.lock:
                alive = sid in self.state['subs']
            if alive:
                self.send(sid, sub, note, urgency)

    def send(self, sid, sub, note, urgency):
        try:
            endpoint = check_endpoint(sub['endpoint'])
            body = encrypt(
                json.dumps(note, ensure_ascii=False).encode(),
                unb64(sub['p256dh']),
                unb64(sub['auth']),
            )
            u = urlsplit(endpoint)
            token = jwt.encode(
                dict(
                    aud=u.scheme + '://' + u.netloc, exp=int(time.time()) + 43200, sub=self.subject
                ),
                self.vapid,
                algorithm='ES256',
            )
            req = Request(
                endpoint,
                data=body,
                method='POST',
                headers={
                    'Authorization': 'vapid t=' + token + ', k=' + self.key(),
                    'Content-Encoding': 'aes128gcm',
                    'Content-Type': 'application/octet-stream',
                    'TTL': '86400',
                    'Urgency': urgency,
                },
            )
            with self.client.open(req, timeout=10):
                return True
        except HTTPError as err:
            print('push rejected', err.code, flush=True)
            if err.code in (404, 410):
                self.remove(sid)
        except Exception as err:
            print('push failed', type(err).__name__, flush=True)
        return False

    def run(self):
        while True:
            try:
                self.deliver(*self.jobs.get())
            except Exception as err:
                print('push worker', type(err).__name__, flush=True)


def clip(text, limit):
    text = ''.join(c for c in str(text) if unicodedata.category(c)[0] != 'C')
    return text if len(text) <= limit else text[: limit - 1] + '…'


def message(items):
    labels = {0: '해제', 1: '주의', 2: '위험'}
    items = sorted(items, key=lambda e: -e['level'])
    top = items[0]
    urgency = 'high' if top['level'] == 2 else 'normal'
    if len(items) == 1:
        return dict(
            title=clip('[%s] %s' % (labels[top['level']], top['title']), 80),
            body=clip(top['reason'], 200),
            tag=clip(top['key'], 100),
            urgency=urgency,
        )
    return dict(
        title='NAS 알림 %d건' % len(items),
        body=clip(' / '.join('[%s] %s' % (labels[e['level']], e['title']) for e in items), 300),
        tag='summary-' + str(max(e['id'] for e in items)),
        urgency=urgency,
    )
