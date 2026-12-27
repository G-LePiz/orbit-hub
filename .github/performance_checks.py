import sqlite3
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path('web').resolve()))
sys.path.insert(0, str(Path('web/vendor/pgdriver.zip').resolve()))
from orbit import history as h  # noqa: E402

reads = []
now = 3600 * 1000 + 60


def database():
    reads.append(True)
    db = sqlite3.connect(':memory:')
    db.execute('create table usage(kind,bucket,stats)')
    db.execute('insert into usage values(0,?,?)', (now - 10860, '{"cpu":[1,8,8,8,8,8]}'))
    db.execute('insert into usage values(1,?,?)', (now - 10860, '{"app:cpu":[1,8,8,8,8,8]}'))
    db.execute('insert into usage values(0,?,?)', (now - 60, '{"cpu":[1,10,10,10,10,10]}'))
    return db


with patch.object(h, 'db', database):
    h.history_ok = True
    h.history_last_write = now
    for days in (7, 30):
        h.history_pending.clear()
        reads.clear()
        assert h.usage_report(days, 0, True, now)['apps']['app']['cpu'][0] == 8
        assert 'apps' not in h.usage_report(days, 0, False, now)
        h.save_usage(0, now, 'cpu', 12)
        for role in (True, False, True):
            report = h.usage_report(days, 0, role, now)
            assert ('apps' in report) == role
            assert report['totals']['cpu'] == [10, 12, 8, 8, 12, 3]
        assert len(reads) == 2
        with patch.object(h, 'monotonic', return_value=float('inf')):
            h.usage_report(days, 0, True, now)
        assert len(reads) == 3
        h.usage_report(days, 1, True, now)
        h.usage_report(days, 0, False, now, rolling=True)
        assert len(reads) == 5
print('PASS history reuse, live samples, roles, expiration and rolling windows')
