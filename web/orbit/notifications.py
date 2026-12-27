import json
import re

from . import runtime
from .metrics import app_status
from .runtime import CONTROL


def announce_images():
    """One alert for each new set of images, only for projects that can be updated from here."""
    try:
        stacks = json.loads((CONTROL / 'out' / 'state.json').read_bytes())['projects']
        rows = sorted(
            (str(r['name']), str(r.get('signature', '')))
            for r in stacks
            if r.get('allowed') and r.get('images') == 'available'
        )
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return
    if rows:
        runtime.push_service.announce(
            'images',
            ' '.join(a + ':' + b for a, b in rows),
            dict(
                tag='image-update',
                title='컨테이너 업데이트',
                body=runtime.push.clip(
                    ', '.join(a for a, _ in rows) + ' 프로젝트에 새 이미지가 있습니다.', 200
                ),
            ),
        )


def announce_app(now):
    info = app_status(now)
    if not info:
        return

    def short(v):
        return re.sub(r'^(\d+\.\d+)\.0$', r'\1', v)

    last = info.get('last')
    if isinstance(last, dict) and now - last.get('at', 0) < 86400:
        done = short(str(last.get('version')))
        runtime.push_service.announce(
            'app-result',
            done + '-' + str(last.get('at')),
            dict(
                tag='app-result',
                title='Orbit Hub 업데이트 완료' if last.get('ok') else 'Orbit Hub 업데이트 실패',
                body=done
                + (
                    ' 버전으로 업데이트했습니다.'
                    if last.get('ok')
                    else ' 설치에 실패해 이전 버전을 그대로 사용합니다.'
                ),
            ),
        )
    if info['available']:
        # With automatic updates, wait until the night is booked so the alert can say so.
        if info.get('auto') and not info.get('held') and not info.get('scheduled'):
            return
        text = short(info['latest']) + (
            ' 버전을 새벽 3시에 자동으로 설치합니다.'
            if info.get('auto') and info.get('scheduled')
            else ' 업데이트를 설치할 수 있습니다.'
        )
        runtime.push_service.announce(
            'app',
            info['latest'],
            dict(
                title='Orbit Hub 새 버전',
                body=runtime.push.clip(text + ' 현재 ' + short(info['current']), 200),
                tag='app-update',
            ),
        )
