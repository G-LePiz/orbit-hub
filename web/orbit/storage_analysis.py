"""Administrator-only summaries from the scheduled Agent scan."""

import json
import time

from .runtime import CONTROL


def storage_report(volume):
    path = CONTROL / 'out' / 'storage.json'
    if not path.is_file():
        return dict(rows=[])
    if path.is_symlink() or path.stat().st_size > 2_000_000:
        raise ValueError
    snapshot = json.loads(path.read_bytes())
    rows = []
    prefix = '/volume%d/' % volume
    for path, row in snapshot['rows'].items():
        if not path.startswith(prefix) or '/' in path[len(prefix) :]:
            continue
        item = dict(name=path[len(prefix) :], at=row.get('at'), error=row.get('error', False))
        if item['at'] and not item['error']:
            item.update(
                bytes=row['bytes'], trash=row['trash'], large=row['large'], partial=row['partial']
            )
            if snapshot['filenames']:
                item['files'] = row.get('files', [])[:5]
            if not item['partial']:
                item['history'] = row['history'][-32:]
        rows.append(item)
    return dict(rows=rows, hour=snapshot['hour'], now=int(time.time()))


def respond(handler, profile, query):
    if profile['role'] != 'admin' or profile.get('reset'):
        return handler.reply(403)
    volumes = query.get('volume', [])
    if (
        len(volumes) != 1
        or not volumes[0].isascii()
        or not volumes[0].isdigit()
        or len(volumes[0]) > 2
        or volumes[0].startswith('0')
    ):
        return handler.reply(400)
    headers = [('X-Orbit-User', profile['key'])]
    try:
        data = storage_report(int(query['volume'][0]))
        return handler.reply(200, json.dumps(data).encode(), 'application/json', headers)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return handler.reply(503, headers=headers)
