"""Regression checks executed against the disposable upgrade database."""

import runpy
import time
from contextlib import closing


def run_checks():
    runpy.run_path('/app/web.py')
    from orbit import reports
    from orbit.storage import db

    now = int(time.time())
    day = 86400
    row = dict(
        enabled=True,
        name='Hub',
        events=[[now, None, 200], [now - 300, 'http', 503]],
        points=[
            [now - 8 * day, 12, 200, None, None],
            [now - 300, 12, 503, None, 'http'],
            [now, 10, 200, None, None],
        ],
    )
    week = reports.service_summary(row, now - 7 * day, now)
    assert (week['total'], week['ok'], week['outages'], week['recovery']) == (2, 1, 1, 300)
    assert reports.service_summary(row, now - 30 * day, now)['total'] == 3
    row['events'][1][0] = row['points'][1][0] = now - 901
    assert reports.service_summary(row, now - 7 * day, now)['recovery'] is None
    row['events'] = row['events'][1:]
    assert reports.service_summary(row, now - 7 * day, now)['recovered'] == 0
    assert reports.backup_counts(None, now - day, now) is None
    # Use a separate key so the check never changes another monitor's records.
    reports.BACKUPS = 'report:test:v1'
    tasks = [
        dict(name='Photo', start=now - 100, end=now - 60, status='성공'),
        dict(name='Files', start=now - 500, end=now - 400, status='실패'),
        dict(name='Music', start=now - 9 * day, end=now - 8 * day, status='지연'),
    ]
    for delta in (0, 60):
        reports.track_backups(dict(tasks=tasks, sample=now + delta), now + delta)
    with closing(db()) as c, c:
        log = reports.backup_log(c)
        week = reports.backup_counts(log, now - 7 * day, now)
        assert (week['success'], week['total'], week['failed']) == (1, 2, 1)
        assert reports.backup_counts(log, now - 30 * day, now)['success'] == 2
        c.execute('DELETE FROM meta WHERE key=?', (reports.BACKUPS,))
    print('PASS reporting windows, recovery gaps and backup deduplication')


if __name__ == '__main__':
    run_checks()
