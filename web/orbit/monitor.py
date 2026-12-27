import time

from . import dbwatch, notice_rules, reports, runtime, timeline
from .agent_link import read_status
from .control import dsm_status
from .device_samples import record_local
from .health import assess, hardware, health, health_lock, pending_events, protection, save_health
from .history import collect_usage
from .metrics import host_metrics
from .notifications import announce_app, announce_images


def publish_updates(now, events, seq):
    if runtime.push_service and not dbwatch.misses:
        policy = notice_rules.config['policy']
        runtime.push_service.publish(
            events,
            seq,
            now,
            quiet=notice_rules.quiet(policy, now),
            minimum=lambda key: policy['levels'][notice_rules.group(key)],
            recovery=policy['recovery'],
        )
        info = dsm_status(now)
        if info and info['available']:
            # Once per new version; without a version name, once per installed version.
            name = info['latest'] or 'DSM ' + info['version'] + ' 이후'
            runtime.push_service.announce(
                'dsm',
                name,
                dict(
                    title='DSM 새 업데이트',
                    body=runtime.push.clip(
                        (info['latest'] or '새 버전') + ' · 현재 ' + info['version'], 200
                    ),
                    tag='dsm-update',
                ),
            )
        announce_app(now)
        announce_images()


def watch_health():
    tick = 0
    saved = None
    while True:
        try:
            now = int(time.time())
            try:
                d = read_status(now)
                d.update(host_metrics())
            except (OSError, ValueError, KeyError):
                d = None
            if d and tick % 60 == 0:
                try:
                    record_local(d, now)
                except Exception as exc:
                    print('device sample:', type(exc).__name__, flush=True)
            if tick % 6 == 0:
                try:
                    dbwatch.probe()
                except Exception as exc:
                    print('database check:', type(exc).__name__, flush=True)
            try:
                collect_usage(d, now)
            except Exception as exc:
                print('usage history:', type(exc).__name__, flush=True)
            try:
                hw = dict(hardware(), ops=protection(now)) if tick % 6 == 0 else None
            except OSError:
                hw = None
            if hw:
                try:
                    reports.track_backups(hw['ops'], now)
                except Exception as exc:
                    print('backup history:', type(exc).__name__, flush=True)
            with health_lock:
                assess(d, now, hw, dbwatch.notices(now))
                version = (
                    health['seq'],
                    tuple(x['time'] for x in health.get('smart', {}).values()),
                )
                if saved != version:
                    save_health()
                    saved = version
                events, seq = list(health['events']), health['seq']
                pending = list(pending_events)
            try:
                notes = {x['id']: x for x in pending + events}
                timeline.collect(d, [notes[i] for i in sorted(notes, reverse=True)], seq, now)
                with health_lock:
                    while pending_events and pending_events[0]['id'] <= seq:
                        pending_events.popleft()
            except Exception as exc:
                print('timeline:', type(exc).__name__, flush=True)
            publish_updates(now, events, seq)
            tick += 1
        except Exception as exc:
            print('health monitor:', type(exc).__name__, flush=True)
        time.sleep(5)
