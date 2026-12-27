import base64
import json
import re

from .runtime import CONTROL, ROOT


def host_file(name):
    """The newer of the agent's copy and the one an older scheduled task writes beside this file."""
    found = [p for p in (CONTROL / 'out' / name, ROOT / name) if p.is_file()]
    return max(found, key=lambda p: p.stat().st_mtime) if found else ROOT / name


def device_info():
    """Model, bay count and volumes, as the agent found them on this NAS."""
    info = dict(model='Synology NAS', bays=2, volumes=[1])
    try:
        d = json.loads((CONTROL / 'out' / 'device.json').read_bytes())
        if re.fullmatch(r'[A-Za-z0-9+ ._-]{2,32}', str(d.get('model', ''))):
            info['model'] = d['model']
        if type(d.get('bays')) is int and 1 <= d['bays'] <= 24:
            info['bays'] = d['bays']
        volumes = [v for v in d.get('volumes', []) if type(v) is int and 0 < v < 100]
        if volumes:
            info['volumes'] = volumes[:2]
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    return info


def drawing(bays, model=''):
    """Our own drawing of a desktop NAS with this many bays, used when no photo is provided."""
    columns = 1 if bays <= 1 else 2 if bays <= 2 else 4 if bays <= 4 else 5 if bays <= 5 else 6
    rows = -(-bays // columns)
    front, tall, depth = 70 * columns + 52, 190 * rows + 54, 30
    right, bottom = 6 + front, 18 + tall
    width, height = front + depth + 14, tall + 42

    def rect(x, y, w, h, r, fill, extra=''):
        return '<rect x="%d" y="%d" width="%d" height="%d" rx="%s" fill="%s"%s/>' % (
            x,
            y,
            w,
            h,
            r,
            fill,
            extra,
        )

    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d">' % (width, height),
        '<ellipse cx="%d" cy="%d" rx="%d" ry="7" fill="#0b1220" opacity=".22"/>'
        % (width // 2, bottom + 12, width // 2 - 4),
        rect(26, bottom - 6, 30, 16, 4, '#151a22'),
        rect(right - 50, bottom - 6, 30, 16, 4, '#151a22'),
        # top and right side give it some depth
        '<path d="M18 19 L36 5 H%d L%d 19 Z" fill="#4a5364"/>' % (right + depth - 10, right - 8),
        '<path d="M%d 19 L%d 5 Q%d 5 %d 16 V%d L%d %d Z" fill="#1c212b"/>'
        % (
            right - 8,
            right + depth - 10,
            right + depth,
            right + depth,
            bottom - 20,
            right - 8,
            bottom - 2,
        ),
    ]
    for k in range(7):
        y = 18 + tall * 0.56 + k * 9
        parts.append(
            '<path d="M%d %d L%d %d" stroke="#0d1016" stroke-width="3" stroke-linecap="round"/>'
            % (right + 6, y, right + depth - 7, y - 8)
        )
    parts.append(rect(6, 18, front, tall, 14, '#2e3542', ' stroke="#566075" stroke-width="1.5"'))
    for i in range(bays):
        x, y = 16 + 70 * (i % columns), 28 + 190 * (i // columns)
        parts.append(rect(x, y, 62, 180, 8, '#10141b'))
        parts.append(rect(x + 3, y + 3, 56, 174, 6, '#1b2029'))
        parts.append(rect(x + 17, y + 14, 28, 9, 4, '#090c11'))
        parts.append(rect(x + 19, y + 15, 24, 3, 1, '#414a5b'))
        parts.append(
            '<path d="M%d %d V%d" stroke="#2a313d" stroke-width="2"/>' % (x + 52, y + 36, y + 142)
        )
        parts.append('<circle cx="%d" cy="%d" r="3.5" fill="#5fe0a0"/>' % (x + 31, y + 162))
    # status, network and power on the right of the front
    x = right - 22
    for k, colour in enumerate(('#7df0b4', '#7df0b4', '#697386')):
        parts.append('<circle cx="%d" cy="%d" r="3" fill="%s"/>' % (x, 44 + k * 20, colour))
    power = bottom - 52
    parts.append('<circle cx="%d" cy="%d" r="9" fill="#151a22" stroke="#566075"/>' % (x, power))
    parts.append('<circle cx="%d" cy="%d" r="3" fill="#4da3ff"/>' % (x, power))
    parts.append(rect(x - 7, power + 18, 14, 7, 2, '#0d1016'))
    if re.fullmatch(r'[A-Za-z]{1,4}[0-9]{2,5}[A-Za-z+]{0,4}', model):
        parts.append(
            '<text x="18" y="%d" font-family="Arial,sans-serif" font-size="13" font-weight="700" fill="#c9d3e3">%s</text>'
            % (bottom - 10, model)
        )
    return ''.join(parts) + '</svg>', width, height


def product_style(model, bays):
    """CSS for the device picture: models/<model>.jpg|png|webp if present, otherwise a drawing."""
    name = model.replace(' ', '_')
    for ext, mime in (('jpg', 'image/jpeg'), ('png', 'image/png'), ('webp', 'image/webp')):
        photo = ROOT / 'models' / (name + '.' + ext)
        if photo.is_file() and photo.stat().st_size <= 1048576:
            extra = ROOT / 'models' / (name + '.css')
            rule = extra.read_text(encoding='utf-8') if extra.is_file() else 'aspect-ratio:1/1'
            return 'background:url(data:%s;base64,%s) center/contain no-repeat;%s' % (
                mime,
                base64.b64encode(photo.read_bytes()).decode(),
                rule,
            )
    svg, width, height = drawing(bays, model)
    return (
        'background:url(data:image/svg+xml;base64,%s) center/contain no-repeat;aspect-ratio:%d/%d'
        % (base64.b64encode(svg.encode()).decode(), width, height)
    )


def app_version():
    try:
        v = (ROOT.parent / 'VERSION').read_text().strip()
    except OSError:
        v = ''
    if not re.fullmatch(r'\d+\.\d+\.\d+', v):
        try:
            v = str(json.loads((CONTROL / 'out' / 'state.json').read_bytes())['update']['current'])
        except (OSError, ValueError, KeyError, TypeError):
            v = ''
    return v if re.fullmatch(r'\d+\.\d+\.\d+', v) else '—'
