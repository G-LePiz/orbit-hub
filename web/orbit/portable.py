"""Encrypted portable application data. No SQL, paths or executable objects in the format."""

import hashlib
import io
import json
import math
import re
import secrets
import time
import zlib

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import access, archive, branding, dbwatch, health, notice_rules, widgets

MAGIC = b'ORBIT-HUB-BACKUP\x01'
MAX_FILE = 32 << 20
MAX_RAW = 128 << 20
MAX_LINE = 2 << 20
MAX_ROWS = 300000
TABLES = ('members', 'events', 'meta', 'usage')
PREFIXES = ('home:v1:', access.PREFIX)
NAME = re.compile(r'[a-z0-9][a-z0-9._-]{2,39}')
ROLES = ('admin', 'viewer', 'user', 'guest')


def cipher(password, salt):
    if not isinstance(password, str) or not 12 <= len(password) <= 128 or not password.strip():
        raise ValueError('password')
    key = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 600000, 32)
    return AESGCM(key)


def checked(settings):
    if not isinstance(settings, dict) or set(settings) != {
        'brand',
        'health',
        'database',
        'notifications',
    }:
        raise ValueError
    branding.check_brand(settings['brand'])
    health.check_limits(settings['health'])
    dbwatch.validate(settings['database'])
    notice_rules.checked_policy(settings['notifications'])
    return settings


def valid_meta(key, raw):
    value = json.loads(raw)
    if key.startswith(access.PREFIX):
        return NAME.fullmatch(key[len(access.PREFIX) :]) and access.valid_menus(value)
    match = re.fullmatch(
        r'home:v1:[A-Za-z0-9_-]{43}:(admin|viewer|user|guest):(desktop|mobile)', key
    )
    return match and widgets.validate(value, *match.groups())


def valid_member(values):
    name, role, apps, active, secret, reset, version, verified = values
    ids = json.loads(apps)
    return (
        NAME.fullmatch(name)
        and role in ROLES
        and isinstance(ids, list)
        and all(type(i) is int and 0 <= i <= 8 for i in ids)
        and all(type(v) is int and v in (0, 1) for v in (active, reset, verified))
        and type(version) is int
        and 0 <= version < 2147483647
        and re.fullmatch('[a-f0-9]{32}:[a-f0-9]{64}', secret)
    )


def valid_row(row):
    if not isinstance(row, list) or not row or row[0] not in TABLES:
        return False
    table, *values = row
    if len(values) != len(archive.TABLES[table].split()):
        return False
    if any(type(v) not in (str, int) or (type(v) is str and '\x00' in v) for v in values):
        return False
    if table == 'members':
        return valid_member(values)
    if table == 'meta':
        return valid_meta(*values)
    first, stamp, *data = values
    if type(first) is not int or type(stamp) is not int or not 0 <= stamp < 4102444800:
        return False
    if table == 'events':
        return 0 < first < 2**63 - 2 and all(isinstance(v, str) and len(v) <= 2048 for v in data)
    stats = json.loads(data[0])
    if first in (2, 3):
        return isinstance(stats, list) and all(
            isinstance(item, dict)
            and item.get('time') == stamp
            and all(
                isinstance(item.get(field), str)
                for field in ('category', 'title', 'reason', 'level')
            )
            for item in stats
        )
    return (
        first in (0, 1)
        and isinstance(stats, dict)
        and all(
            isinstance(nums, list)
            and len(nums) == 6
            and all(type(v) in (int, float) and math.isfinite(v) for v in nums)
            for nums in stats.values()
        )
    )


def selected(rows):
    for row in rows:
        if row[0] in TABLES and (row[0] != 'meta' or row[1].startswith(PREFIXES)):
            yield row


def package(password, settings, rows, version, identity):
    salt = secrets.token_bytes(16)
    iv = secrets.token_bytes(12)
    aes = cipher(password, salt)
    header = dict(
        version=version, created=int(time.time()), settings=checked(settings), source=identity
    )
    pack = zlib.compressobj(level=3)
    dest = io.BytesIO()
    raw = archive.encode(header)
    dest.write(pack.compress(raw))
    size = len(raw)
    for count, row in enumerate(selected(rows), 1):
        if not valid_row(row):
            raise ValueError('record')
        raw = archive.encode(row)
        size += len(raw)
        if size > MAX_RAW or len(raw) > MAX_LINE or count > MAX_ROWS:
            raise OverflowError
        dest.write(pack.compress(raw))
        if dest.tell() > MAX_FILE:
            raise OverflowError
    dest.write(pack.flush())
    prefix = MAGIC + salt + iv
    result = prefix + aes.encrypt(iv, dest.getvalue(), prefix)
    if len(result) > MAX_FILE:
        raise OverflowError
    return result


def unpack(password, blob):
    offset = len(MAGIC)
    if not blob.startswith(MAGIC) or not offset + 44 < len(blob) <= MAX_FILE:
        raise ValueError
    start = offset + 28
    aes = cipher(password, blob[offset : offset + 16])
    try:
        compressed = aes.decrypt(blob[offset + 16 : start], blob[start:], blob[:start])
    except InvalidTag as err:
        raise ValueError('invalid backup') from err
    dec = zlib.decompressobj()
    raw = dec.decompress(compressed, MAX_RAW + 1)
    if not dec.eof or dec.unused_data or len(raw) > MAX_RAW:
        raise ValueError
    stream = io.BytesIO(raw)
    header = json.loads(stream.readline(MAX_LINE))
    if (
        not isinstance(header, dict)
        or type(header.get('created')) is not int
        or not 0 < header['created'] < 4102444800
        or not re.fullmatch(r'\d{1,4}\.\d{1,4}\.\d{1,4}', header['version'])
        or not re.fullmatch('[a-f0-9]{32}', header['source'])
    ):
        raise ValueError
    checked(header['settings'])
    return header, stream


def records(stream):
    stream.seek(0)
    stream.readline(MAX_LINE)
    last = None
    for count, line in enumerate(stream, 1):
        if len(line) > MAX_LINE or count > MAX_ROWS:
            raise ValueError
        row = json.loads(line)
        if not valid_row(row):
            raise ValueError('record')
        key = (TABLES.index(row[0]), row[1], row[2] if row[0] == 'usage' else 0)
        if last is not None and key <= last:
            raise ValueError('record order')
        last = key
        yield row
