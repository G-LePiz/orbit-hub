"""Publish only an aggregate score, never disk attributes or event details."""

import math
import re


def score(health, payload, metrics, count):
    sensors = health.get('sensors') or {}
    disks = list((sensors.get('smart') or {}).values())
    ops = sensors.get('ops') or {}
    disk_ready = (
        bool(sensors.get('raid'))
        and len(disks) == 2
        and all(
            d.get('status') == 'failed'
            or (
                d.get('status') == 'passed'
                and all(
                    type((d.get('attrs') or {}).get(k)) in (int, float) for k in ('5', '197', '198')
                )
            )
            or (d.get('status') == 'sleep' and (d.get('last') or {}).get('status') == 'passed')
            for d in disks
        )
    )
    groups = [
        (30, disk_ready, r'^(disk|raid|smart):'),
        (
            20,
            metrics.get('volume1') and (count < 2 or metrics.get('volume2')),
            r'^(volume1|storage)$',
        ),
        (15, payload.get('cpu') is not None and payload.get('memory'), r'^(cpu|memory)$'),
        (10, type(sensors.get('temp')) in (int, float), r'^temp$'),
        (15, ops.get('tasks'), r'^ops:backup$'),
        (10, ops.get('security'), r'^ops:login$'),
    ]
    total = earned = 0
    for i, (weight, ready, pattern) in enumerate(groups):
        level = max(
            (
                a['level']
                for a in health['active']
                if re.search(pattern, a['key']) and not a['key'].endswith(':read')
            ),
            default=0,
        )
        if ready or (i < 4 and level):
            total += weight
            earned += weight * (1, 0.5, 0)[level]
    return dict(score=math.floor(earned * 100 / total + 0.5) if total else None, coverage=total)
