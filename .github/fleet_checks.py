"""Exercise the read-only fleet boundary without a live NAS or network."""

import json
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch


class Peer:
    def __init__(self, host, port, **kwargs):
        assert host == 'peer.example.org' and port == 443 and kwargs['context'].check_hostname

    def request(self, method, path, headers):
        assert (method, path) == ('GET', '/api/fleet/summary')
        assert set(headers) == {'Authorization', 'Connection'}
        self.headers = headers

    def getresponse(self):
        fleet.summary(self)
        return self

    def reply(self, status, raw=b'', *args):
        self.status = status
        self.raw = raw

    def read(self, size):
        return self.raw[:size]

    def close(self):
        pass


class Owner:
    def getcookie(self, key):
        return 'session'

    def reply(self, status, data=b'', *args):
        return json.loads(data) if data else status


def concurrency():
    import threading
    from concurrent.futures import ThreadPoolExecutor

    from orbit import fleet_requests as req

    started = threading.Event()
    release = threading.Event()
    waiter = threading.Event()

    class WatchedFuture(req.Future):
        def result(self, timeout=None):
            waiter.set()
            return super().result(timeout)

    def blocked(origin, token):
        started.set()
        assert release.wait(5)
        return dict(cpu=45)

    with patch.object(req, 'Future', WatchedFuture), ThreadPoolExecutor(max_workers=2) as pool:
        args = ('owner', 'origin', 'token', blocked)
        first = pool.submit(req.read_once, *args)
        assert started.wait(2)
        second = pool.submit(req.read_once, *args)
        assert waiter.wait(2)
        assert req.read_once('another', 'origin', 'token', lambda *_: dict(cpu=0)) == dict(cpu=0)
        release.set()
        a, b = first.result(), second.result()
        assert a == b == dict(cpu=45) and a is not b and not req.pending
    try:
        req.read_once('owner', 'origin', 'token', lambda *_: int('bad'))
    except ValueError:
        pass
    assert not req.pending


def check():
    handler = Owner()
    now = int(time.time())
    profile = {'at': now, 'until': now + 600, 'key': 'account'}
    fleet_store.BASE = Path(folder) / 'private'
    assert fleet.credentials(handler, 'issue', {'at': now - 2000}) == 428
    fleet.credentials(handler, 'info', profile)
    assert not fleet_store.BASE.exists()
    token = fleet.credentials(handler, 'issue', profile)['code'].split('|')[1]
    origin = 'https://peer.example.org'
    try:
        fleet.fetch('https://elsewhere.example.org', token)
    except ValueError:
        pass
    else:
        raise AssertionError('untrusted origin')

    def request(action):
        return fleet.remote(
            handler,
            dict(action=action, origin=origin, code=origin + '|' + token, knownModel='DS220+'),
            'account',
        )

    row = dict(
        model='DS220+',
        bays=2,
        score=80,
        coverage=50,
        at=now,
        cpu=8,
        memory=30,
        volume1=15,
        volume2=None,
        warning=2,
        critical=1,
    )
    with patch.object(fleet, 'HTTPSConnection', Peer), patch.object(
        fleet, 'snapshot', return_value=dict(row, secret='private')
    ) as snapshot:
        assert request('read') == {'error': 'unpaired'}
        assert request('pair') == row
        assert request('read') == row
        assert token.encode() not in (fleet_store.BASE / 'connections.bin').read_bytes()
        assert fleet.remote(handler, dict(action='read', origin=origin), 'other') == {
            'error': 'unpaired'
        }
        assert fleet.credentials(handler, 'info', profile)['origins'] == [origin]
        assert request('remove') == {}
        assert request('read') == {'error': 'unpaired'}
        assert request('pair') == row

        def disconnect(*args):
            request('remove')
            return row

        with patch.object(fleet, 'fetch', disconnect):
            assert request('read') == {'error': 'unpaired'}
        assert request('pair') == row
        for bad in [dict(cpu=101), dict(memory=False), dict(at=now - 300), dict(critical=-1)]:
            snapshot.return_value = {**row, **bad}
            assert request('read') == {'error': 'unavailable'}
        fleet.credentials(handler, 'revoke', profile)
        assert request('read') == {'error': 'key'}
        assert not fleet.credentials(handler, 'info', profile)['issued']
        assert request('remove') == {}
        assert not fleet.credentials(handler, 'info', profile)['origins']


if sys.platform == 'win32':
    # NAS에 포함된 Linux 바이너리 대신 개발 PC의 Windows 패키지를 먼저 불러옵니다.
    import cryptography  # noqa: F401

sys.path[:0] = [
    str(Path('web', suffix).resolve()) for suffix in ('vendor/pgdriver.zip', 'vendor', '')
]
from orbit import runtime  # noqa: E402

with tempfile.TemporaryDirectory() as folder, patch.object(runtime, 'ROOT', Path(folder)):
    (Path(folder) / 'site.json').write_text(
        json.dumps(
            dict(
                site='https://local.example.org',
                dsm='https://nas.example.org',
                serviceOrigins=['https://peer.example.org'],
            )
        )
    )
    from orbit import fleet, fleet_store

    concurrency()
    check()
    print('PASS fleet key lifecycle, scoped metrics, validation and trusted origins')
