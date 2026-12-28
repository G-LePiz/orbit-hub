import json
import runpy
import tempfile
import time
from pathlib import Path
from unittest.mock import Mock, patch

u = runpy.run_path('agent/updater.py')
with tempfile.TemporaryDirectory() as folder:
    home = Path(folder)
    (home / 'VERSION').write_text('2.5.1')
    (home / 'update.conf').write_text(json.dumps(dict(url=u['ORIGIN'])))
    (home / 'update.pub').touch()
    assert u['mode'](home) == 'auto'
    for old, mode in [(False, 'notify'), (True, 'auto')]:
        (home / 'auto.json').write_text(json.dumps(dict(on=old)))
        assert u['mode'](home) == mode
    (home / 'auto.json').write_text('{')
    assert u['mode'](home) == 'manual'
    latest = Mock(side_effect=OSError('disconnected'))
    with patch.dict(u['status'].__globals__, latest=latest):
        for mode in ('auto', 'notify'):
            u['set_mode'](home, mode)
            assert u['status'](home)['error']
            assert u['mode'](home) == mode
            assert not u['plan_auto'](home)
        assert latest.call_count == 2
        latest.reset_mock()
        for mode in ('manual', 'offline'):
            for auto in (True, False):
                (home / 'schedule.json').write_text(
                    json.dumps(dict(at=1, auto=auto, version='2.6.0'))
                )
                u['set_mode'](home, mode)
                assert not u['planned'](home)
                assert not u['status'](home, False)['available']
                assert not u['schedule'](home)['ok']
                assert not u['run_due'](home, None, time.time())
                assert not u['plan_auto'](home)
            assert runpy.run_path('agent/updater.py')['mode'](home) == mode
        assert not u['check'](home)['ok']
        latest.assert_not_called()
        u['set_mode'](home, 'manual')
        latest.side_effect = None
        latest.return_value = dict(version='2.6.0', notes='')
        assert u['check'](home)['ok']
        assert u['status'](home)['available']
        latest.assert_called_once_with(home)
for url in [
    'http://github.com',
    'https://github.com.example.org',
    'https://github.com@invalid.test',
]:
    try:
        u['trusted'](url)
    except ValueError:
        continue
    raise AssertionError(url)
print('PASS update modes, legacy settings, reservations, network restrictions and retry')
