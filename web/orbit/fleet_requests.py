"""Bound concurrent reads without caching credentials or stale NAS metrics."""

import hashlib
import ssl
import threading
from concurrent.futures import Future
from functools import lru_cache

import certifi

lock = threading.Lock()
pending = {}


@lru_cache(maxsize=1)
def tls_context():
    return ssl.create_default_context(cafile=certifi.where())


def read_once(account, origin, token, fetch):
    key = (account, origin, hashlib.sha256(token.encode()).digest())
    with lock:
        shared = pending.get(key)
        if shared is None:
            if len(pending) >= 4:
                return None
            pending[key] = job = Future()
    if shared is not None:
        return dict(shared.result(timeout=7))
    try:
        row = fetch(origin, token)
        job.set_result(dict(row))
        return row
    except Exception as exc:
        job.set_exception(exc)
        raise
    finally:
        with lock:
            pending.pop(key, None)
