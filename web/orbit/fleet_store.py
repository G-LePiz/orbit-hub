"""Persistent owner links, separate from database exports and browser preferences."""

import json
import os
import tempfile
from contextlib import contextmanager
from threading import Lock

from cryptography.fernet import Fernet, InvalidToken

from .auth import SITE
from .storage import DATA

BASE = DATA / 'orbit-fleet'
mutex = Lock()


def write(path, data):
    with tempfile.NamedTemporaryFile(dir=BASE, delete=False) as tmp:
        try:
            tmp.write(data)
            tmp.flush()
            os.fsync(tmp.fileno())
        finally:
            tmp.close()
    os.replace(tmp.name, path)


@contextmanager
def directory():
    with mutex:
        BASE.mkdir(mode=0o700, exist_ok=True)
        if BASE.is_symlink() or (hasattr(os, 'getuid') and BASE.stat().st_uid != os.getuid()):
            raise OSError('unsafe directory')
        key = BASE / 'local.key'
        path = BASE / 'connections.bin'
        if not key.exists() and not path.exists():
            write(key, Fernet.generate_key())
        cipher = Fernet(key.read_bytes())
        try:
            raw = cipher.decrypt(path.read_bytes()) if path.exists() else b'{}'
        except InvalidToken as exc:
            raise OSError('invalid fleet storage') from exc
        records = json.loads(raw)
        state = records.setdefault(SITE, {'issued': '', 'links': {}})
        before = json.dumps(state)
        yield state
        if before != json.dumps(state):
            write(path, cipher.encrypt(json.dumps(records).encode()))
