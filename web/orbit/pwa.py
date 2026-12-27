import json
from contextlib import closing
from pathlib import Path

from . import runtime
from .accounts import active_profile, member, modes
from .auth import DEVICE, SID, cookie, settings
from .branding import BRAND_FILE, check_brand
from .storage import DBError, db

PUSH_FILE = Path('/tmp/orbit-push.json')
STATIC = {
    '/sw.js': ('sw.js', 'text/javascript'),
    '/favicon.png': ('favicon.png', 'image/png'),
    '/icon-192.png': ('icon-192.png', 'image/png'),
    '/icon-512.png': ('icon-512.png', 'image/png'),
    '/apple-touch-icon.png': ('apple-touch-icon.png', 'image/png'),
    '/badge-96.png': ('badge-96.png', 'image/png'),
}


def push_role(sub):
    """Current role of a subscriber; None once the account lost monitoring access."""
    try:
        with closing(db()) as c:
            if sub['local']:
                u = member(c, sub['name'])
                if (
                    u
                    and u['active']
                    and u['version'] == sub['version']
                    and modes(c)['local']
                    and u['role'] in ('admin', 'viewer')
                ):
                    return u['role']
            elif modes(c)['dsm'] and settings()['users'].get(sub['name']) == 'admin':
                return 'admin'
    except (DBError, OSError, ValueError, KeyError):
        pass
    return None


def manifest():
    try:
        name = check_brand(json.loads(BRAND_FILE.read_bytes()))['name']
    except (ValueError, OSError, RecursionError):
        name = ''
    name = name or 'Orbit Hub'
    icons = [
        dict(
            src='/icon-%d.png' % n, sizes='%dx%d' % (n, n), type='image/png', purpose='any maskable'
        )
        for n in (192, 512)
    ]
    return dict(
        id='/',
        name=name,
        short_name=name,
        lang='ko',
        start_url='/',
        scope='/',
        display='standalone',
        background_color='#090f1c',
        theme_color='#090f1c',
        icons=icons,
    )


class PushRoutes:
    def push_action(self):
        with closing(db()) as c:
            profile = active_profile(self.getcookie(SID), c)
        if not profile:
            return self.reply(401)
        if profile['role'] not in ('admin', 'viewer'):
            return self.reply(403)
        if self.headers.get_content_type() != 'application/json':
            return self.reply(415)
        if not runtime.push_service:
            return self.reply(503)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 4096:
                return self.reply(413)
            a = json.loads(self.rfile.read(size))
            if not isinstance(a, dict):
                return self.reply(400)
            action = a.get('action')

            def answer(data, headers=()):
                return self.reply(200, json.dumps(data).encode(), 'application/json', headers)

            if action == 'key':
                return answer(dict(key=runtime.push_service.key()))
            if action == 'subscribe':
                sid = runtime.push_service.subscribe(profile, a)
                return answer(
                    dict(level=a['level']), [('Set-Cookie', cookie(DEVICE, sid, 31536000))]
                )
            if action == 'status':
                sid, sub = runtime.push_service.find(profile, a.get('endpoint'))
                return answer(dict(level=sub['level'] if sub else None))
            if action == 'unsubscribe':
                sid, sub = runtime.push_service.find(profile, a.get('endpoint'))
                if sub:
                    runtime.push_service.remove(sid)
                return self.reply(204, headers=[('Set-Cookie', cookie(DEVICE, '', 0))])
            if action == 'test':
                return self.reply(runtime.push_service.test(profile, a.get('endpoint')))
            return self.reply(400)
        except (ValueError, TypeError, RecursionError):
            return self.reply(400)
        except (DBError, OSError):
            return self.reply(503)
