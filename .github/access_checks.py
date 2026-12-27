"""Exercise access boundaries with isolated sessions and an in-memory preference store."""

import runpy
import sqlite3
import time
from unittest.mock import patch


def test_grants(access):
    c = sqlite3.connect(':memory:')
    c.execute('CREATE TABLE meta (key text PRIMARY KEY,value text)')
    request = dict(name='test', role='viewer', menus=[])
    assert access.read_menus(c, 'test') == list(access.MENUS)
    assert access.save_menus(c, request, None)
    assert access.read_menus(c, 'test') == []
    assert access.decode_menus('bad') == []
    assert not access.valid_menus(['statistics', 'statistics'])
    assert not access.valid_menus(['docker'])
    for role in ('admin', 'viewer', 'user'):
        p = dict(role=role, menus=['timeline'])
        assert access.permitted(p, 'timeline') == (role != 'user')
        assert access.permitted(p, 'statistics') == (role == 'admin')
        assert not access.permitted(dict(p, reset=True), 'timeline')
    c.close()


def test_sessions(access):
    now = int(time.time())
    row = dict(at=now, until=now + 300, key='one', name='test', local=True, version=1)
    sessions = {
        'current-cookie': row,
        'other-cookie': dict(row),
        'foreign-cookie': dict(row, key='two', name='another'),
        'old-cookie': dict(row, until=now - 1),
    }
    with patch.dict(access.sessions, sessions, clear=True), patch.dict(access.refs, {}, clear=True):
        mine = access.session_rows('current-cookie', row, False)
        all_rows = access.session_rows('current-cookie', row, True)
        assert len(mine) == 2 and len(all_rows) == 3
        assert 'cookie' not in str(all_rows)
        assert access.revoke('current-cookie', row, mine[0]['ref'], True) is None
        foreign = next(x['ref'] for x in all_rows if x['name'] == 'another')
        assert access.revoke('current-cookie', row, foreign, False) is None
        assert access.revoke('current-cookie', row, mine[1]['ref'], False)
        assert access.revoke('current-cookie', row, foreign, True)
        access.invalidate_member('test', 2)
        assert not access.sessions


def run_checks():
    runpy.run_path('/app/web.py')
    from orbit import access

    test_grants(access)
    test_sessions(access)


run_checks()
print('PASS account menus, session references, isolation and invalidation')
