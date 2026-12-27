import json
import re
import time

from .device import host_file
from .runtime import CONTROL


def add_projects(rows):
    """Which compose project each container belongs to, as the agent last saw it."""
    try:
        state = json.loads((CONTROL / 'out' / 'state.json').read_bytes())
        names = {c['name']: c.get('project') for c in state['containers']}
        for row in rows or []:
            row['project'] = names.get(row['name'])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass


def app_status(now):
    """Installed and newest version, as the agent last checked them."""
    try:
        state = json.loads((CONTROL / 'out' / 'state.json').read_bytes())
        u = state['update']
        if now - state['at'] > 300:
            return None
        return dict(
            current=str(u['current']),
            latest=str(u['latest']),
            notes=str(u['notes']),
            history=u.get('history') or [],
            scheduled=u.get('scheduled'),
            available=u['available'] is True,
            auto=u.get('auto') is True,
            held=u.get('held') is True,
            last=u.get('last'),
        )
    except (OSError, ValueError, KeyError, TypeError):
        return None


def host_metrics():
    result = {'volume1': None, 'containers': None, 'measured': None}
    try:
        path = host_file('metrics.txt')
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 524288:
            return result
        lines = path.read_text().splitlines()
        stamp = int(lines[0])
        if not -5 <= time.time() - stamp <= 150:
            return result
        result['measured'] = stamp
        rows = {}
        for line in lines[1:]:
            fields = line.split()
            if len(fields) == 3 and fields[0] == 'vol' and all(x.isdigit() for x in fields[1:]):
                used, total = map(int, fields[1:])
                if 0 <= used <= total and total > 0:
                    result['volume1'] = [used * 1024, total * 1024]
            if len(fields) == 3 and fields[0] == 'vol2' and all(x.isdigit() for x in fields[1:]):
                used, total = map(int, fields[1:])
                if 0 <= used <= total and total > 0:
                    result['volume2'] = [used * 1024, total * 1024]
            if (
                len(fields) == 3
                and fields[0] == 'row'
                and re.fullmatch(r'[a-zA-Z0-9_.-]+', fields[1])
            ):
                if fields[2] in (
                    'running',
                    'exited',
                    'paused',
                    'restarting',
                    'created',
                    'dead',
                    'removing',
                ):
                    rows[fields[1]] = dict(name=fields[1], state=fields[2], cpu=None, memory=None)
            if len(fields) == 4 and fields[0] == 'stat' and fields[1] in rows:
                row = rows[fields[1]]
                if row['state'] != 'running':
                    continue
                if re.fullmatch(r'\d+(?:\.\d+)?%', fields[2]):
                    row['cpu'] = fields[2]
                if re.fullmatch(r'\d+(?:\.\d+)?[KMGTPEk]?i?B', fields[3]):
                    row['memory'] = fields[3]
        if 'listed' in lines:
            result['containers'] = sorted(
                rows.values(), key=lambda x: (x['state'] == 'running', x['name'])
            )
    except (OSError, ValueError, IndexError):
        pass
    return result
