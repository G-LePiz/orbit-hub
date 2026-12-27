#!/usr/bin/env python3
"""Prints the dashboard address: the given one, the one already set, or orbithub.<synology.me DDNS name>."""

import json
import re
import subprocess
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP / 'agent'))
import proxy  # noqa: E402

ADDRESS = re.compile(r'https://[A-Za-z0-9.-]+(:\d{1,5})?')
HOSTNAME = re.compile(r'[A-Za-z0-9-]+\.synology\.me')
DDNS_CONF = Path('/etc/ddns.conf')
MANUAL = 'installer/docker-compose.yml 의 ADDRESS 에 https://원하는주소 를 적고 다시 실행하세요.'


def saved():
    try:
        return json.loads((APP / 'web' / 'site.json').read_text(encoding='utf-8'))['site']
    except (OSError, ValueError, KeyError, TypeError):
        return ''


def ddns():
    """synology.me names registered on this NAS. DSM's certificate for them covers subdomains."""
    texts = []
    try:
        done = subprocess.run(
            [proxy.WEBAPI, '--exec', 'api=SYNO.Core.DDNS.Record', 'method=list', 'version=1'],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=60,
        )
        texts.append(done.stdout.decode('utf-8', 'replace'))
    except (OSError, subprocess.TimeoutExpired):
        pass
    try:
        texts.append(DDNS_CONF.read_text(encoding='utf-8', errors='replace'))
    except OSError:
        pass
    for text in texts:
        found = HOSTNAME.findall(text)
        if found:
            return found[0].lower()
    return ''


def free(host):
    for name in ('orbithub', 'orbit-hub', 'hub'):
        site = 'https://%s.%s' % (name, host)
        try:
            row = proxy.find(proxy.entries(), *proxy.split(site))
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            subprocess.TimeoutExpired,
        ):
            return site  # cannot look: the proxy step will not touch an address in use
        if not row or (row.get('backend') or {}).get('port') == proxy.PORT:
            return site
    return ''


def choose(given):
    given = given.strip().rstrip('/') or saved()
    if given:
        if not ADDRESS.fullmatch(given):
            raise ValueError('주소는 https://이름 형식이어야 합니다.')
        return given
    host = ddns()
    if not host:
        raise ValueError('synology.me DDNS 주소를 찾지 못했습니다. ' + MANUAL)
    site = free(host)
    if not site:
        raise ValueError('쓸 수 있는 주소가 없습니다. ' + MANUAL)
    return site


if __name__ == '__main__':
    try:
        print(choose(sys.argv[1] if len(sys.argv) > 1 else ''))
    except ValueError as err:
        print('실패: %s' % err, file=sys.stderr)
        sys.exit(1)
