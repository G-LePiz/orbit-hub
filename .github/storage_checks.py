"""Use only a temporary volume. CI exercises Linux directory descriptors."""

import os
import runpy
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

agent = runpy.run_path('agent/agent.py')
scope = agent['scan_share'].__globals__
stop = threading.Event()


def check_settings():
    for path in (
        '/etc',
        '/volume1/..',
        '/volume1/@app',
        '/volume1/a/b',
        '/volume1/',
        '/volume1/.hidden',
    ):
        with patch.dict(scope, config=lambda: dict(storage=dict(shares=[path]))):
            try:
                agent['storage_settings']()
            except ValueError:
                continue
            raise AssertionError(path)
    with patch.dict(scope, config=lambda: dict(allow=[])):
        assert agent['storage_settings']() == ([], 3, False)


def check_tree(root):
    (root / 'photos').mkdir()
    (root / 'photos' / 'test').write_bytes(b'abc')
    for folder in ['#recycle', '#snapshot', '@eaDir', 'external']:
        (root / folder).mkdir()
        (root / folder / 'test').write_bytes(b'12345')
    if os.name == 'posix':
        (root / 'alias').symlink_to(root / 'photos')
    system = os
    if os.name == 'nt':
        # Windows lacks scandir(fd). Only adapt directory handles on this platform.
        system = SimpleNamespace(
            scandir=os.scandir,
            path=os.path,
            O_DIRECTORY=0,
            O_NOFOLLOW=0,
            O_RDONLY=0,
            open=lambda name, flags, dir_fd=None: Path(dir_fd or '') / name,
            close=lambda fd: None,
            fstat=lambda fd: SimpleNamespace(st_dev=0) if fd.is_dir() else fd.stat(),
        )
    with patch.dict(
        scope, os=system, storage_mounts=lambda: {str(root) + '/external'}
    ), patch.object(os.path, 'ismount', return_value=True):
        row = agent['scan_share'](str(root), stop, time.monotonic() + 60, False)
        assert row == dict(bytes=8, trash=5, files=[], partial=False, large=0), row
        assert agent['scan_share'](str(root), stop, 0, False)['partial']
        assert agent['scan_share'](str(root / 'missing'), stop, time.monotonic() + 60, False)[
            'error'
        ]
    big = SimpleNamespace(st_size=1024**3)
    agent['count_storage'](row, big, 'private', False, False)
    assert row['large'] == 1 and not row['files']
    for n in range(9):
        agent['count_storage'](row, big, str(n), False, True)
    assert len(row['files']) == 5


def check_schedule():
    feed = agent['storage_feed']
    path = '/volume1/photo'
    now = int(time.time())
    hour = time.localtime(now).tm_hour
    samples = []

    def fake(*args):
        samples.append(1)
        return dict(bytes=123, trash=0, large=0, partial=len(samples) > 1, files=[])

    with patch.dict(scope, scan_share=fake):
        prev = feed([path], (hour + 1) % 24, False, stop, 30, {}, now)
        assert not samples
        first = feed([path], hour, False, stop, 30, prev, now)
        feed([path], hour, False, stop, 30, first, now)
        assert len(samples) == 1
        later = now + 86400
        second = feed([path], time.localtime(later).tm_hour, False, stop, 30, first, later)
        assert len(samples) == 2 and second['rows'][path]['history'] == [[now, 123]]
        assert feed([], hour, False, stop, 30, second, later)['rows'] == {}


check_settings()
with tempfile.TemporaryDirectory() as tmp:
    check_tree(Path(tmp))
check_schedule()
print('PASS storage scanning, exclusions, privacy, limits and daily schedule')


def check_api():
    import json
    import sys

    sys.path.insert(0, str(Path('web').resolve()))
    from orbit import storage_analysis as api

    handler = SimpleNamespace(reply=lambda code, *args, **kwargs: code)
    query = {'volume': ['1']}
    for profile in [dict(role='guest'), dict(role='viewer'), dict(role='admin', reset=True)]:
        assert api.respond(handler, profile, query) == 403
    admin = dict(role='admin', key='demo')
    assert api.respond(handler, admin, dict(volume=['../'])) == 400
    with tempfile.TemporaryDirectory() as tmp, patch.object(api, 'CONTROL', Path(tmp)):
        out = Path(tmp) / 'out'
        out.mkdir()
        assert api.storage_report(1) == dict(rows=[])
        row = dict(
            bytes=14, trash=3, large=0, at=123, history=[], partial=False, files=[[5, 'secret']]
        )
        data = dict(hour=3, filenames=False, rows={'/volume1/photo': row, '/volume2/archive': row})
        (out / 'storage.json').write_text(json.dumps(data))
        result = api.storage_report(1)
        assert len(result['rows']) == 1 and result['rows'][0]['name'] == 'photo'
        assert 'secret' not in str(result)
        assert api.respond(handler, admin, query) == 200
        (out / 'storage.json').write_text('{')
        assert api.respond(handler, admin, query) == 503


check_api()
