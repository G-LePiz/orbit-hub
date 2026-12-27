"""Short-lived PostgreSQL transactions over the private local socket."""

import queue
import threading
import time
from pathlib import Path

from pg8000 import dbapi

dbapi.paramstyle = 'qmark'
DBError = dbapi.Error
DATA = Path('/tmp')
SOCKET = '/run/orbit-db/.s.PGSQL.5432'
_idle = queue.LifoQueue(maxsize=3)
_slots = threading.BoundedSemaphore(16)


def connect():
    return dbapi.connect(
        user='orbit',
        database='orbit',
        unix_sock=SOCKET,
        ssl_context=False,
        timeout=45,
        application_name='orbit-hub',
    )


class Row(tuple):
    """Keep both positional and named access used by the web handlers."""

    def __new__(cls, values, names):
        row = super().__new__(cls, values)
        row.names = names
        return row

    def keys(self):
        return self.names

    def __getitem__(self, key):
        return super().__getitem__(self.names.index(key) if isinstance(key, str) else key)


class Result:
    def __init__(self, cursor):
        self.rowcount = cursor.rowcount
        self.names = tuple(col[0] for col in cursor.description or ())
        self.cursor = cursor

    def fetchone(self):
        row = self.cursor.fetchone()
        return Row(row, self.names) if row is not None else None

    def __iter__(self):
        return (Row(row, self.names) for row in self.cursor)

    def fetchall(self):
        return list(self)


class Transaction:
    def __init__(self, raw):
        self.raw = raw

    def execute(self, sql, params=()):
        values = tuple(int(i) if type(i) is bool else i for i in params)
        cursor = self.raw.cursor()
        cursor.execute(sql, values)
        return Result(cursor)

    def commit(self):
        self.raw.commit()

    def __enter__(self):
        return self

    def __exit__(self, kind, *_):
        if kind is None:
            self.commit()
        else:
            self.raw.rollback()

    def close(self):
        raw, self.raw = self.raw, None
        if raw is None:
            return
        try:
            raw.rollback()
            _idle.put_nowait((time.monotonic(), raw))
        except (queue.Full, DBError, OSError):
            discard(raw)
        finally:
            _slots.release()


def discard(raw):
    try:
        raw.close()
    except (DBError, OSError):
        pass


def db():
    if not _slots.acquire(timeout=5):
        raise DBError('database busy')
    try:
        while True:
            try:
                idle_since, raw = _idle.get_nowait()
                if time.monotonic() - idle_since > 90:
                    discard(raw)
                    continue
            except queue.Empty:
                # Only retry opening the connection. Never replay a write.
                try:
                    return Transaction(connect())
                except (OSError, DBError):
                    time.sleep(0.15)
                    try:
                        return Transaction(connect())
                    except OSError as exc:
                        raise DBError('unavailable') from exc
            try:
                raw.cursor().execute('SELECT 1')
                raw.rollback()
                return Transaction(raw)
            except (DBError, OSError):
                discard(raw)
    except BaseException:
        _slots.release()
        raise
