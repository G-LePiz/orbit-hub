#!/usr/bin/env python3
"""First installation: writes the address file and the code for creating the first account."""

import hashlib
import json
import os
import re
import secrets
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / 'web'
ADDRESS = re.compile(r'https://[A-Za-z0-9.-]+(:\d{1,5})?')


def guess_dsm(site):
    host = site.split('//')[1].split(':')[0]
    if host.endswith('.synology.me'):
        host = '.'.join(host.split('.')[-3:])
    return 'https://%s:5001' % host


def save(name, data):
    path = WEB / name
    path.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    os.chmod(path, 0o644)  # the web container runs as an unprivileged user


def main(args, web=None):
    global WEB
    WEB = web or WEB
    args = [a.strip().rstrip('/') for a in args if a.strip()]
    if args:
        dsm = args[1] if len(args) > 1 else guess_dsm(args[0])
        if not all(ADDRESS.fullmatch(a) for a in (args[0], dsm)):
            sys.exit('주소는 https://이름 형식이어야 합니다.')
        save('site.json', dict(site=args[0], dsm=dsm, sso=''))
    elif not (WEB / 'site.json').is_file():
        sys.exit(
            '대시보드 주소를 알려주세요. 예: sh setup.sh https://dashboard.example.synology.me'
        )
    fresh = not (WEB / 'operators.json').is_file()
    if not fresh:
        try:
            fresh = 'setup' in json.loads((WEB / 'operators.json').read_text(encoding='utf-8'))
        except (ValueError, TypeError):
            pass
    if fresh:
        # The first account is made in the browser. The code proves it is the person who installed.
        code = ''.join(secrets.choice('ABCDEFGHJKLMNPQRSTUVWXYZ23456789') for _ in range(8))
        save('operators.json', dict(setup=hashlib.sha256(code.encode()).hexdigest(), local=[]))
        print(
            '설치 코드: %s-%s   (대시보드에 접속해 계정을 만들 때 입력합니다. 계정을 이미 만들었다면 필요 없습니다.)'
            % (code[:4], code[4:])
        )


if __name__ == '__main__':
    main(sys.argv[1:])
