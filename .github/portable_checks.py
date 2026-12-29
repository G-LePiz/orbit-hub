"""Portable backup contract using disposable settings and synthetic records."""

import json
import secrets
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path[:0] = [
    str(Path('web', suffix).resolve()) for suffix in ('vendor/pgdriver.zip', 'vendor', '')
]
from orbit import runtime  # noqa: E402


def rejected(call):
    try:
        call()
    except ValueError:
        return
    raise AssertionError('Invalid backup accepted')


with tempfile.TemporaryDirectory() as temp, patch.object(runtime, 'ROOT', Path(temp)):
    (Path(temp) / 'site.json').write_text(
        json.dumps(dict(site='https://local.example.org', dsm='https://nas.example.org'))
    )
    from orbit import portable, portable_api, portable_settings

    settings = portable_settings.current()
    rows = [
        ['members', 'alice', 'admin', '[]', 1, 'a' * 32 + ':' + 'b' * 64, 0, 1, 1],
        ['modes', 1, 1, 1],
        ['events', 1, 1700000000, 'Hub', 'alice', '성공'],
        ['meta', 'sso', 'sensitive'],
        ['usage', 0, 1700000000, '{"cpu":[1,2,2,2,2,2]}'],
    ]
    password = secrets.token_urlsafe(24)
    blob = portable.package(password, settings, rows, '2.7.0', 'a' * 32)
    header, stream = portable.unpack(password, blob)
    assert header['settings'] == settings
    assert list(portable.records(stream)) == [rows[0], rows[2], rows[4]]
    rejected(lambda: portable.unpack(password + 'x', blob))
    rejected(lambda: portable.unpack(password, blob[:-1] + bytes([blob[-1] ^ 1])))
    rejected(lambda: portable.package('short', settings, rows, '2.7.0', 'a' * 32))
    assert portable_api.token('a', blob, 1) != portable_api.token('b', blob, 1)
    print('PASS portable backup round trip, exclusions, session binding and tamper detection')
