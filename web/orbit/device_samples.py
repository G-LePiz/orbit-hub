"""Per-installation samples. The existing usage tables remain local to this Hub."""

import json
from contextlib import closing

from .agent_link import agent_id, connected, read_state, valid_device
from .storage import db

INTERVAL = 300
WINDOW = 24 * 3600


def sample_key(device):
    if not valid_device(device):
        raise ValueError('invalid device')
    return 'device.samples.v1.' + device


def read_samples(con, device):
    row = con.execute('SELECT value FROM meta WHERE key=?', (sample_key(device),)).fetchone()
    if not row:
        return []
    data = json.loads(row[0])
    if (
        not isinstance(data, dict)
        or data.get('deviceId') != device
        or not isinstance(data.get('samples'), list)
    ):
        raise ValueError('invalid device samples')
    return data['samples']


def percent(value):
    return round(value, 2) if type(value) in (float, int) and 0 <= value <= 100 else None


def record_sample(con, device, payload):
    key = sample_key(device)
    at = int(payload['time']) // INTERVAL * INTERVAL
    samples = read_samples(con, device)
    if samples and samples[-1]['at'] >= at:
        return False
    memory = payload.get('memory')
    ratio = None
    if (
        isinstance(memory, (list, tuple))
        and len(memory) == 2
        and all(type(v) in (int, float) for v in memory)
        and memory[1] > 0
    ):
        ratio = percent(100 * memory[0] / memory[1])
    # 장치별로 최근 하루만 보관하며 앱 이름, IP, 계정 정보는 저장하지 않습니다.
    samples = [s for s in samples if s['at'] > at - WINDOW]
    samples.append(dict(at=at, cpu=percent(payload.get('cpu')), memory=ratio))
    value = json.dumps(dict(deviceId=device, samples=samples), allow_nan=False)
    con.execute(
        'INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value',
        (key, value),
    )
    return True


def record_local(payload, now):
    try:
        state = read_state()
    except (OSError, ValueError):
        return
    device = agent_id(state)
    if not device or not connected(state, now):
        return
    with closing(db()) as con, con:
        record_sample(con, device, payload)
