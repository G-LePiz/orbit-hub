import hashlib
import json
import runpy
import tempfile
from pathlib import Path
from unittest.mock import Mock, patch


def unpack(data, fresh):
    (fresh / 'VERSION').write_text('1.21.0')
    (fresh / 'extra').write_bytes(data)
    return ['VERSION', 'extra']


def check(outcome):
    apply = runpy.run_path('agent/updater.py')['apply']
    with tempfile.TemporaryDirectory() as tmp:
        home = Path(tmp)
        app = home / 'app'
        (app / 'web').mkdir(parents=True)
        (home / 'app.txt').write_text(str(app), encoding='utf8')
        for folder in (app, home):
            (folder / 'VERSION').write_text('1.20.0')
        release = dict(version='1.21.0', sha256=hashlib.sha256(b'test').hexdigest())
        restart = Mock(side_effect=[False, outcome])
        with patch.dict(
            apply.__globals__,
            latest=lambda _: release,
            download=lambda *_: b'test',
            web_project=lambda *_: 'test',
            unpack=unpack,
            selftest=lambda *_: True,
            restart=restart,
        ):
            result = apply(home, None)
        assert restart.call_count == 2
        assert not result['ok']
        assert ('되돌렸습니다' in result['message']) == (outcome is True)
        assert (app / 'VERSION').read_text() == '1.20.0'
        assert not (app / 'extra').exists()
        assert (home / 'held.txt').read_text() == '1.21.0'
        assert not json.loads((home / 'last.json').read_text())['ok']


for result in [True, False, OSError()]:
    check(result)
print('PASS update rollback and recovery reporting')
