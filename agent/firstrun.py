#!/usr/bin/env python3
"""First installation: writes the address file and a one-time administrator password."""
import hashlib, json, os, re, secrets, sys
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
        sys.exit('대시보드 주소를 알려주세요. 예: sh setup.sh https://dashboard.example.synology.me')
    if not (WEB / 'operators.json').is_file():
        password = secrets.token_urlsafe(12)
        salt = secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 600000)
        save('first-admin.json', dict(name='admin', secret=salt.hex() + ':' + digest.hex()))
        save('operators.json', dict(owner='admin', local=['admin']))
        print('첫 관리자 아이디: admin')
        print('임시 비밀번호: ' + password + '   (첫 로그인에서 바꿉니다)')


if __name__ == '__main__':
    main(sys.argv[1:])
