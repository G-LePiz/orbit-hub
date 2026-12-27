import json
import runpy
import sqlite3
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path('web').resolve()))
sys.path.insert(0, str(Path('web/vendor/pgdriver.zip').resolve()))
from orbit import agent_link as link  # noqa: E402
from orbit import device_samples as samples
from orbit import metrics


def rejects(fn, *args):
    try:
        fn(*args)
    except ValueError:
        return
    raise AssertionError('accepted malformed input')


def test_identity(root):
    agent = runpy.run_path('agent/agent.py')
    home = root / 'a'
    home.mkdir()
    first = agent['installation_id'](home)
    assert first == agent['installation_id'](home)
    second = agent['installation_id'](root)
    assert first != second
    assert link.agent_id({'at': 123}) is None
    assert link.agent_id({'protocol': 1, 'deviceId': first}) == first
    for state in [
        {'deviceId': first},
        {'protocol': True, 'deviceId': first},
        {'protocol': 2, 'deviceId': first},
        {'protocol': 1, 'deviceId': '../bad'},
    ]:
        rejects(link.agent_id, state)
    perform = agent['perform']
    with patch.dict(perform.__globals__, DEVICE_ID=first, containers=lambda: []):
        for value in [second, '', None]:
            assert (
                'NAS'
                in perform(dict(action='stop', name='test', deviceId=value, at=time.time()))[
                    'message'
                ]
            )
        for req in [{}, {'deviceId': first}]:
            assert (
                '컨테이너'
                in perform(dict(req, action='stop', name='test', at=time.time()))['message']
            )
    (home / 'device-id').write_text('bad')
    rejects(agent['installation_id'], home)
    return first, second


def test_metrics(root, a, b):
    out = root / 'out'
    out.mkdir()
    stamp = int(time.time())
    path = out / 'metrics.txt'
    state = out / 'state.json'
    line = f'{stamp}\nrow demo running\nlisted\ndevice {a}\n'
    path.write_text(line)
    with patch.object(metrics, 'CONTROL', root), patch.object(
        metrics, 'host_file', return_value=path
    ):
        for device, at, valid in [
            (a, stamp, True),
            (b, stamp, False),
            (a, stamp - 100, False),
            (a, stamp + 20, False),
        ]:
            state.write_text(json.dumps(dict(at=at, protocol=1, deviceId=device, containers=[])))
            assert bool(metrics.host_metrics()['containers']) == valid
        path.write_text(line + f'device {a}\n')
        assert metrics.host_metrics()['containers'] is None
    path.write_text(json.dumps({'time': stamp}))
    assert link.read_status(stamp, path)['time'] == stamp
    rejects(link.read_status, stamp + 45, path)


def test_samples(a, b):
    con = sqlite3.connect(':memory:')
    con.execute('CREATE TABLE meta (key text PRIMARY KEY,value text)')
    payload = dict(time=900, cpu=30, memory=[3, 5], containers=['private'])
    assert samples.record_sample(con, a, payload)
    assert not samples.record_sample(con, a, dict(payload, time=901))
    assert samples.record_sample(con, b, dict(payload, cpu=60))
    assert samples.read_samples(con, a) == [dict(at=900, cpu=30, memory=60)]
    assert samples.read_samples(con, b)[0]['cpu'] == 60
    for n in range(1, 295):
        samples.record_sample(con, a, dict(payload, time=900 + 300 * n))
    assert len(samples.read_samples(con, a)) == 288
    assert len(samples.read_samples(con, b)) == 1
    rejects(samples.sample_key, '../bad')
    con.close()


with tempfile.TemporaryDirectory() as td:
    folder = Path(td)
    a, b = test_identity(folder)
    test_metrics(folder, a, b)
    test_samples(a, b)
print('PASS stable identities, target checks, feed isolation, legacy requests and retention')
