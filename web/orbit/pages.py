"""Compose trusted page fragments before injecting installation and account values."""

import re

from .runtime import ROOT

INCLUDE = re.compile(r'/\* @include ([a-z0-9_/-]+\.(?:js|css)) \*/\n?')


def page_template(name):
    template = (ROOT / name).read_text(encoding='utf-8')

    def fragment(match):
        relative = match[1]
        if not relative.startswith(('styles/', 'scripts/')):
            raise ValueError('Invalid asset path')
        return (ROOT / relative).read_text(encoding='utf-8')

    if '<!-- orbit-mark -->' in template:
        mark = (ROOT / 'orbit-mark.svg').read_text(encoding='utf-8')
        template = template.replace('<!-- orbit-mark -->', mark)
    return INCLUDE.sub(fragment, template)
