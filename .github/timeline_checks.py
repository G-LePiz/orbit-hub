"""Exercise timeline isolation and replay inside a disposable upgrade project."""

import runpy
from contextlib import closing
from unittest.mock import patch


def run_checks():
    runpy.run_path('/app/web.py')
    from orbit import timeline as t
    from orbit import timeline_api as api
    from orbit.storage import db

    now = 1800000000
    state = {}
    events = []
    t.inspect_boot(state, dict(time=now, uptime=500), events)
    t.inspect_boot(state, dict(time=now + 30, uptime=530), events)
    assert not events
    t.inspect_boot(state, dict(time=now + 40, uptime=5), events)
    assert len(events) == 1 and events[0]['boot']
    row = dict(name='test', state='running', instance='id', restarts=0)
    data = dict(containers=[row], measured=now)
    t.inspect_containers(state, data, events)
    t.inspect_containers(state, None, events)
    assert len(events) == 1
    row['restarts'] = 3
    t.inspect_containers(state, data, events)
    t.inspect_containers(state, data, events)
    assert len(events) == 2 and '3회' in events[-1]['reason']
    update = dict(last=dict(version='1.16.0', ok=False, at=now))
    with patch.object(t, 'app_status', return_value=update):
        t.inspect_update(state, now, events)
        t.inspect_update(state, now, events)
    assert len(events) == 3 and events[-1]['level'] == 'critical'
    note = dict(
        id=22, time=now, level=0, key='ops:service:x', title='Demo', reason='정상', start=now - 125
    )
    recovered = t.alarm(note)
    assert recovered['level'] == 'recovered' and recovered['time'] - recovered['start'] == 125
    assert t.alarm(dict(note, reason='감시 중지'))['level'] == 'info'
    # Use isolated kinds and checkpoint so this test cannot overwrite live collector samples.
    with patch.multiple(t, KIND=91, PRIVATE_KIND=92, CHECKPOINT='timeline:test'), patch.multiple(
        api, KIND=91, PRIVATE_KIND=92
    ):
        events.extend(
            [
                recovered,
                t.alarm(dict(note, key='cpu', title='CPU')),
                t.event(now - t.KEEP, 'system', 'expired', 'old'),
            ]
        )
        t.persist({}, events, now + 60)
        t.persist({}, events, now + 60)
        with closing(db()) as c, c:
            viewer = api.read_events(c, now - t.KEEP - 1, now + 60, False)['items']
            assert len(viewer) == 2 and not any(e.get('private') for e in viewer)
            full = api.read_events(c, now - t.KEEP - 1, now + 60, True)['items']
            assert len([e for e in full if e.get('private')]) == 3
            c.execute('DELETE FROM usage WHERE kind IN (91,92)')
            c.execute('DELETE FROM meta WHERE key=?', (t.CHECKPOINT,))
    print('PASS timeline boot, restart, update, recovery, isolation and replay')


if __name__ == '__main__':
    run_checks()
