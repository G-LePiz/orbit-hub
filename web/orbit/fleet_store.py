"""Persistent, private owner links outside database exports and browser preferences."""

import json
import os
import tempfile
from contextlib import contextmanager
from pathlib import Path
from threading import Lock

from cryptography.fernet import Fernet, InvalidToken

from .auth import SITE
from .storage import DATA

BASE = DATA / 'orbit-fleet'
mutex = Lock()


def write(path, data):
    temp = tempfile.NamedTemporaryFile(dir=BASE, delete=False)
    try:
        with temp:
            temp.write(data)
            temp.flush()
            os.fsync(temp.fileno())
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def ensure_private():
    if BASE.is_symlink() or (hasattr(os, 'getuid') and BASE.stat().st_uid != os.getuid()):
        raise OSError('unsafe directory')
    for path in [BASE, BASE / 'local.key', BASE / 'connections.bin']:
        if path.is_symlink():
            raise OSError('unsafe fleet storage')
        if os.name == 'posix' and path.exists() and path.stat().st_mode & 0o077:
            path.chmod(0o700 if path == BASE else 0o600)


@contextmanager
def directory():
    with mutex:
        key = BASE / 'local.key'
        path = BASE / 'connections.bin'
        if BASE.exists():
            ensure_private()
        cipher = None
        records = {}
        if path.exists():
            cipher = Fernet(key.read_bytes())
            try:
                records = json.loads(cipher.decrypt(path.read_bytes()))
            except InvalidToken as exc:
                raise OSError('invalid fleet storage') from exc
        state = records.setdefault(SITE, {'issued': '', 'links': {}})
        before = json.dumps(state)
        yield state
        if before == json.dumps(state):
            return
        if not cipher:
            BASE.mkdir(mode=0o700, exist_ok=True)
            ensure_private()
            if not key.exists():
                write(key, Fernet.generate_key())
            cipher = Fernet(key.read_bytes())
        write(path, cipher.encrypt(json.dumps(records).encode()))
