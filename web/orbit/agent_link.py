"""Local NAS transport. No request parameter selects a filesystem path."""

import json
import re
from pathlib import Path

from .runtime import CONTROL


def valid_device(value):
    return isinstance(value, str) and bool(re.fullmatch('[0-9a-f]{32}', value))


def agent_id(state):
    # 이전 Agent는 두 필드를 모두 생략합니다. 일부만 있으면 손상된 상태로 처리합니다.
    if 'protocol' not in state and 'deviceId' not in state:
        return None
    if (
        type(state.get('protocol')) is not int
        or state['protocol'] != 1
        or not valid_device(state.get('deviceId'))
    ):
        raise ValueError('invalid agent identity')
    return state['deviceId']


def read_state(control=CONTROL):
    raw = json.loads((control / 'out' / 'state.json').read_bytes())
    if not isinstance(raw, dict) or type(raw.get('at')) is not int:
        raise ValueError('invalid agent state')
    agent_id(raw)
    return raw


def connected(state, now):
    return -10 <= now - state['at'] < 90


def read_status(now, path=Path('/data/status.json')):
    payload = json.loads(path.read_bytes())
    if (
        not isinstance(payload, dict)
        or type(payload.get('time')) not in (int, float)
        or not abs(now - payload['time']) < 45
    ):
        raise ValueError('invalid collector data')
    return payload
