"""Verify that the freshness exception cannot authorize Docker requests or their results."""

import io
import json
import sys
import tempfile
import time
from email.message import Message
from pathlib import Path
from unittest.mock import Mock, patch

sys.path[:0] = [
    str(Path('web', suffix).resolve()) for suffix in ('vendor/pgdriver.zip', 'vendor', '')
]
from orbit import runtime  # noqa: E402


def check(control, folder):
    class Handler(control.ControlRoutes):
        sid = 'session-one'

        def getcookie(self, key):
            return self.sid

        def response(self, status=200, **data):
            return status, data

        def reply(self, status, *args):
            return status, {}

        def post(self, **data):
            raw = json.dumps(data).encode()
            self.headers = Message()
            self.headers['Content-Type'] = 'application/json'
            self.headers['Content-Length'] = str(len(raw))
            self.rfile = io.BytesIO(raw)
            return self.control_action()

    h = Handler()
    profile = dict(at=time.time() - 3600, role='admin', name='owner')
    incoming = folder / 'in'
    incoming.mkdir()
    (folder / 'out').mkdir()
    with patch.multiple(
        control,
        CONTROL=folder,
        db=Mock(),
        active_profile=Mock(return_value=profile),
        operator=Mock(return_value=True),
        owner=Mock(return_value=True),
        audit=Mock(),
        connected=Mock(return_value=True),
        read_state=Mock(return_value=dict(containers=[])),
        app_status=Mock(return_value=dict(available=True, latest='9.0.0')),
    ):
        assert not h.post(action='state')[1]['fresh']
        for command in [
            'auto-on',
            'auto-off',
            'auto-manual',
            'auto-offline',
            'start',
            'stop',
            'restart',
            'logs',
            'images',
            'project',
            'task',
        ]:
            assert h.post(action='run', command=command, op='update')[0] == 403
        for command in ['check', 'schedule', 'unschedule', 'update']:
            status, body = h.post(action='run', command=command)
            assert status == 200
            key = body['id']
            assert h.post(action='result', id=key) == (200, dict(pending=True))
            (folder / 'out' / ('result-' + key + '.json')).write_bytes(b'{}')
            assert h.post(action='result', id=key)[0] == 200
            h.sid = 'other'
            assert h.post(action='result', id=key)[0] == 403
            h.sid = 'session-one'
        assert h.post(action='result', id='0' * 32, command='check')[0] == 403
        control.owner.return_value = False
        for command in ['schedule', 'unschedule', 'update']:
            assert h.post(action='run', command=command)[0] == 403
        assert h.post(action='result', id=key)[0] == 403
        control.active_profile.return_value = None
        assert h.post(action='run', command='update')[0] == 401
        assert h.post(action='result', id=key)[0] == 401


with tempfile.TemporaryDirectory() as tmp, patch.object(runtime, 'ROOT', Path(tmp)):
    (Path(tmp) / 'site.json').write_text(
        json.dumps(dict(site='https://local.example.org', dsm='https://nas.example.org'))
    )
    from orbit import control

    check(control, Path(tmp))
print('PASS update session scope and result isolation')
