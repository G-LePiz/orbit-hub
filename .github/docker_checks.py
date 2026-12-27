"""Offline Docker feed, alert and time series checks."""

import runpy
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch


def run_checks():
    runpy.run_path('/app/web.py')
    from orbit import docker_monitor as dm
    from orbit import health, metrics

    now = int(time.time())
    row = dict(
        name='demo', state='running', cpu='82%', memory='92MiB', instance='first', restarts=0
    )
    dm.evaluate([row], now - 360)
    for delta in [300, 240, 180, 120]:
        assert not dm.evaluate([row], now - delta)['demo']
    assert 'CPU' in dm.evaluate([row], now - 60)['demo']
    dm.evaluate([row], now - 60)
    assert len(dm.live['demo']) == 6
    assert not dm.evaluate([row], now + 180)['demo']
    assert '90%' in dm.conditions(dict(row, limit=100 * 1024**2), now + 180)
    assert '상태 검사' in dm.conditions(dict(row, check='unhealthy', failures=3), now + 180)
    assert '재시작' in dm.conditions(dict(row, restarts=3), now + 240)
    assert not dm.conditions(dict(row, instance='next', restarts=8), now + 300)
    assert not dm.conditions(dict(row, state='exited', exitCode=0), now + 360)
    assert '비정상' in dm.conditions(dict(row, state='exited', exitCode=1), now + 420)
    with patch.dict(health.health, config=dict(health.defaults, ignore=['demo'])):
        notes = []
        health.assess_containers(
            now,
            dict(containers=[dict(row, state='dead')], volume1=[1, 2], measured=now),
            lambda *args: notes.append(args),
        )
        assert notes[-1][1] == 0
    with TemporaryDirectory() as td, patch.object(
        metrics, 'host_file', lambda n: Path(td) / n
    ), patch.object(metrics, 'CONTROL', Path(td)):
        path = Path(td) / 'metrics.txt'
        old = f'{now}\nrow demo running\nlisted\nstat demo 12% 44MiB\n'
        path.write_text(old)
        assert metrics.host_metrics()['containers'][0]['cpu'] == '12%'
        path.write_text(old + 'io demo 1kB 2GB 3MB 0B\n')
        assert metrics.host_metrics()['containers'][0]['io'] == ['1kB', '2GB', '3MB', '0B']
    dm.evaluate([], now)
    print('PASS Docker feeds, limits, telemetry gaps, restart counters and ignored containers')


if __name__ == '__main__':
    run_checks()
