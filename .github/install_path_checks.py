"""Exercise installation paths on a private filesystem, without touching DSM."""

import os
import runpy
import shutil
import tempfile
from pathlib import Path
from unittest.mock import patch

paths = runpy.run_path('agent/install_paths.py')
resolve = paths['agent_home']
config = paths['control_config']
check = paths['check_storage']


def reject(fn, *args):
    try:
        fn(*args)
    except ValueError:
        return
    raise AssertionError('unsafe path accepted')


def installation(root, volume, folder):
    app = root / volume / 'docker' / folder
    for part in ['agent', 'web', 'collector']:
        (app / part).mkdir(parents=True)
    shutil.copyfile('agent/control.template.yml', app / 'agent/control.template.yml')
    return app


def marker(home, app):
    home.mkdir(parents=True)
    (home / 'app.txt').write_text(str(app) + '\n', encoding='utf-8')


def fresh(root):
    for vol, name in [
        ('volume2', 'dashboard'),
        ('volume1', 'orbit-hub'),
        ('volume3', 'NAS [A].한글'),
        ('volume12', 'other'),
    ]:
        app = installation(root, vol, name)
        dest = resolve(app, '', root)
        assert dest == root / vol / '@orbit-agent'
        check(app, dest)
        config(app, dest, True)
        override = app / 'docker-compose.override.yml'
        original = override.read_bytes()
        text = original.decode()
        for suffix in ('in:/control/in', 'out:/control/out:ro'):
            assert dest.as_posix() + '/control/' + suffix in text
        config(app, dest, True)
        assert override.read_bytes() == original
        override.write_text('custom')
        reject(config, app, dest, True)
        assert override.read_text() == 'custom'
    reject(resolve, root / 'docker' / 'dashboard', '', root)
    reject(check, app, app / 'agent')
    with patch.object(shutil, 'disk_usage') as usage:
        usage.return_value.free = 0
        reject(check, app, dest)
    with patch('os.access', return_value=False):
        reject(check, app, dest)


def existing(root):
    app = installation(root, 'volume2', '한글 [A]')
    old = root / 'volume1' / '@orbit-agent'
    new = root / 'volume2' / '@orbit-agent'
    marker(old, app)
    assert resolve(app, '', root) == old
    config(app, old, True)
    original = (app / 'docker-compose.override.yml').read_bytes()
    reject(resolve, app, str(new), root)
    reject(resolve, installation(root, 'volume3', 'second'), '', root)
    if hasattr(os, 'geteuid'):
        (old / 'control').symlink_to(root, target_is_directory=True)
        reject(resolve, app, '', root)
        (old / 'control').unlink()
    marker(new, app)
    reject(resolve, app, '', root)
    assert (app / 'docker-compose.override.yml').read_bytes() == original


for scenario in [fresh, existing]:
    with tempfile.TemporaryDirectory() as temp:
        scenario(Path(temp).resolve())
assert not Path('agent/compose.control.yml').exists()
print('PASS installation volume detection, existing paths, duplicates, permissions and space')
