"""HTTPS checks for explicitly configured NAS services."""

import json
import re
import socket
import ssl
import time
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlsplit

import certifi

from . import auth
from .runtime import ROOT


def presets():
    result = {'hub': ('Orbit Hub', auth.SITE), 'dsm': ('DSM', auth.DSM_URL)}
    if auth.SSO:
        result['sso'] = ('SSO Server', auth.SSO)
    return result


def trusted_origins():
    origins = [url for _, url in presets().values()]
    try:
        more = json.loads((ROOT / 'site.json').read_text(encoding='utf-8')).get('serviceOrigins')
        if isinstance(more, list):
            origins.extend(x for x in more if isinstance(x, str))
    except (OSError, ValueError, AttributeError):
        pass
    return {url.lower().rstrip('/') for url in origins}


def endpoint(url):
    if (
        not isinstance(url, str)
        or not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(?:/[a-zA-Z0-9._~/-]*)?', url)
        or len(url) > 300
    ):
        raise ValueError
    parts = urlsplit(url)
    host = parts.hostname
    if (
        not host
        or parts.port == 0
        or '..' in host
        or any(p in ('.', '..') for p in parts.path.split('/'))
    ):
        raise ValueError
    origin = 'https://' + parts.netloc.lower()
    if origin not in trusted_origins():
        # 개인 DDNS 아래에 등록한 역방향 프록시만 추가로 허용합니다.
        base = urlsplit(auth.DSM_URL).hostname
        if not (
            re.fullmatch(r'[a-z0-9-]+\.synology\.me', base)
            and parts.port in (443, None)
            and (
                host == base
                or (
                    host.endswith('.' + base)
                    and re.fullmatch(r'[a-z0-9-]{1,63}', host[: -(len(base) + 1)])
                )
            )
        ):
            raise ValueError
    return origin + (parts.path or '/')


def sample(url):
    started = time.monotonic()
    expires = None
    code = None
    error = None
    try:
        parts = urlsplit(endpoint(url))
        context = ssl.create_default_context(cafile=certifi.where())
        conn = HTTPSConnection(parts.hostname, parts.port or 443, timeout=6, context=context)
        try:
            conn.connect()
            expires = int(ssl.cert_time_to_seconds(conn.sock.getpeercert()['notAfter']))
            # 본문이나 쿠키를 보관하지 않고 로그인 리디렉션도 따라가지 않습니다.
            conn.request(
                'GET', parts.path, headers={'User-Agent': 'OrbitHub/1.13', 'Connection': 'close'}
            )
            response = conn.getresponse()
            code = response.status
            if not 200 <= code < 400:
                error = 'http'
            response.close()
        finally:
            conn.close()
    except ssl.SSLCertVerificationError as exc:
        error = 'expired' if getattr(exc, 'verify_code', None) == 10 else 'certificate'
    except ssl.SSLError:
        error = 'tls'
    except socket.gaierror:
        error = 'dns'
    except TimeoutError:
        error = 'timeout'
    except (HTTPException, OSError):
        error = 'connection'
    except (ValueError, KeyError, AttributeError, TypeError):
        error = 'address'
    elapsed = max(1, round((time.monotonic() - started) * 1000))
    return [int(time.time()), elapsed, code, expires, error]
