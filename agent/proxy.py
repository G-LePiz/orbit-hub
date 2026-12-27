#!/usr/bin/env python3
"""Creates the DSM reverse proxy entry for the dashboard at first install.

Uses DSM's own web API (not a published one), so every failure falls back to
telling the installer how to add the entry by hand. Existing entries are never changed.
"""

import json
import re
import subprocess
import sys

WEBAPI = '/usr/syno/bin/synowebapi'
API = 'SYNO.Core.AppPortal.ReverseProxy'
PORT = 18761


def call(method, **params):
    args = [WEBAPI, '--exec', 'api=' + API, 'method=' + method, 'version=1']
    args += ['%s=%s' % (k, json.dumps(v, ensure_ascii=False)) for k, v in params.items()]
    done = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
    text = done.stdout.decode('utf-8', 'replace')
    reply = json.loads(text[text.index('{') :])
    if not reply.get('success'):
        raise ValueError('DSM error %s' % (reply.get('error') or {}).get('code'))
    return reply.get('data') or {}


def entries():
    return call('list')['entries']


def split(site):
    found = re.fullmatch(r'https://([A-Za-z0-9.-]+)(?::(\d{1,5}))?', site.rstrip('/'))
    if not found:
        raise ValueError('bad address')
    return found[1].lower(), int(found[2] or 443)


def find(rows, host, port):
    for row in rows:
        front = row.get('frontend') or {}
        if str(front.get('fqdn', '')).lower() == host and front.get('port') == port:
            return row
    return None


def ensure(site):
    """'created', 'exists' or 'taken' (the address already leads somewhere else)."""
    host, port = split(site)
    row = find(entries(), host, port)
    if row:
        return 'exists' if (row.get('backend') or {}).get('port') == PORT else 'taken'
    call(
        'create',
        entry=dict(
            description='Orbit Hub',
            proxy_connect_timeout=60,
            proxy_read_timeout=60,
            proxy_send_timeout=60,
            proxy_http_version=1,
            proxy_intercept_errors=False,
            customize_headers=[],
            frontend=dict(acl=None, fqdn=host, port=port, protocol=1, https=dict(hsts=False)),
            backend=dict(fqdn='127.0.0.1', port=PORT, protocol=0),
        ),
    )
    if not find(entries(), host, port):
        raise ValueError('entry missing after create')
    return 'created'


def remove(site):
    """Deletes only an entry that points at the dashboard."""
    row = find(entries(), *split(site))
    if not row or (row.get('backend') or {}).get('port') != PORT:
        return False
    call('delete', uuids=[row['UUID']])
    return True


def main(args):
    site = args[0]
    try:
        result = ensure(site)
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        subprocess.TimeoutExpired,
    ) as err:
        print('역방향 프록시를 자동으로 만들지 못했습니다 (%s).' % err)
        print(
            '제어판 → 로그인 포털 → 고급 → 역방향 프록시에서 %s → http://localhost:%d 을 직접 만드세요.'
            % (site, PORT)
        )
        return 1
    if result == 'taken':
        print(
            '%s 는 이미 다른 서비스가 쓰고 있어 건드리지 않았습니다. 다른 주소를 사용하세요.' % site
        )
        return 1
    print(
        '역방향 프록시: %s → http://localhost:%d (%s)'
        % (site, PORT, '만들었습니다' if result == 'created' else '이미 있습니다')
    )
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
