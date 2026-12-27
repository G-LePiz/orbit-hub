import base64
import html
import json
import os
import re
import secrets
import threading
from pathlib import Path

BRAND_FILE = Path('/tmp/orbit-brand.json')
BRAND_DEFAULT = dict(name='', color='#175acc', logo='')
brand_lock = threading.Lock()


def check_brand(b):
    if (
        type(b) is not dict
        or b.keys() != BRAND_DEFAULT.keys()
        or not all(type(v) is str for v in b.values())
    ):
        raise ValueError()
    name = b['name'].strip()
    if len(name) > 40 or re.search(r'[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]', name):
        raise ValueError()
    name.encode()
    if not re.fullmatch('#[0-9a-fA-F]{6}', b['color']):
        raise ValueError()
    logo = b['logo']
    if logo:
        if not logo.startswith('data:image/png;base64,') or len(logo) > 180000:
            raise ValueError()
        img = base64.b64decode(logo[22:], validate=True)
        if not img.startswith(b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') or not img.endswith(
            b'IEND\xaeB`\x82'
        ):
            raise ValueError()
        if not all(0 < int.from_bytes(img[i : i + 4], 'big') <= 384 for i in (16, 20)):
            raise ValueError()
    return dict(name=name, color=b['color'].lower(), logo=logo)


def branded(page):
    try:
        b = check_brand(json.loads(BRAND_FILE.read_bytes()))
    except (ValueError, OSError, RecursionError):
        b = BRAND_DEFAULT
    return page.replace('{{branding}}', html.escape(json.dumps(b)).replace('{', '&#123;'))


def save_brand(b):
    with brand_lock:
        tmp = BRAND_FILE.with_suffix('.' + secrets.token_hex(12))
        try:
            with tmp.open('x') as f:
                json.dump(b, f)
                f.flush()
                os.fsync(f.fileno())
            tmp.replace(BRAND_FILE)
        finally:
            tmp.unlink(missing_ok=True)
