import base64
import hashlib
import hmac
import json
import re
import ssl
import sys
import threading
import time
from contextlib import closing
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

import certifi
import jwt

from .runtime import ROOT
from .storage import DBError, db


def site_config():
    """Addresses of this installation; see site.example.json."""
    try:
        cfg = json.loads((ROOT / 'site.json').read_text(encoding='utf-8'))
        out = {k: str(cfg[k]).rstrip('/') for k in ('site', 'dsm')}
        out['sso'] = str(cfg.get('sso') or '').rstrip('/')
    except (OSError, ValueError, KeyError, TypeError):
        sys.exit('web/site.json 을 확인하세요 (site.example.json 참고).')
    if not all(
        re.fullmatch(r'https://[A-Za-z0-9.-]+(:\d{1,5})?', v)
        for k, v in out.items()
        if v or k != 'sso'
    ):
        sys.exit('web/site.json 의 주소는 https://이름 형식이어야 합니다.')
    return out


_site = site_config()
SITE, SSO, DSM_URL = _site['site'], _site['sso'], _site['dsm'] + '/'
CALLBACK = SITE + '/auth/callback'
ISSUER = SSO + '/webman/sso'
SID = '__Host-orbit'
FLOW = '__Host-orbit-flow'
DEVICE = '__Host-orbit-push'
sessions = {}
flows = {}
lock = threading.Lock()


def saved_sso():
    """The DSM connection made on the settings screen; web/oidc.json, if present, wins."""
    try:
        with closing(db()) as c:
            row = c.execute("SELECT value FROM meta WHERE key='sso'").fetchone()
        return json.loads(row[0]) if row else None
    except (DBError, ValueError):
        return None


def use_sso(url):
    global SSO, ISSUER
    SSO, ISSUER = url, url + '/webman/sso'


def settings():
    try:
        return json.loads((ROOT / 'oidc.json').read_text())
    except FileNotFoundError:
        return saved_sso() or dict(users={}, owner=None)


def sso_ready():
    return bool(SSO) and ((ROOT / 'oidc.json').is_file() or saved_sso() is not None)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def remote(url, form=None, headers=None, base=None):
    if not url.startswith((base or SSO) + '/'):
        raise ValueError('bad origin')
    ctx = ssl.create_default_context(cafile=certifi.where())
    client = build_opener(HTTPSHandler(context=ctx), NoRedirect())
    req = Request(url, data=urlencode(form).encode() if form else None, headers=headers or {})
    with client.open(req, timeout=10) as res:
        return json.loads(res.read(262144))


def discovery():
    cfg = remote(ISSUER + '/.well-known/openid-configuration')
    if cfg['issuer'] != ISSUER or not cfg['authorization_endpoint'].startswith(SSO + '/'):
        raise ValueError('issuer')
    return cfg


def challenge(text):
    return base64.urlsafe_b64encode(hashlib.sha256(text.encode()).digest()).decode().rstrip('=')


def verify_token(raw, cfg, app, nonce):
    keys = jwt.PyJWKSet.from_dict(remote(cfg['jwks_uri'])).keys
    kid = jwt.get_unverified_header(raw).get('kid')
    selected = [
        k
        for k in keys
        if (not kid or k.key_id == kid)
        and k.key_type == 'RSA'
        and k.public_key_use in (None, 'sig')
    ]
    if len(selected) != 1:
        raise ValueError('key')
    claims = jwt.decode(
        raw,
        selected[0].key,
        algorithms=['RS256'],
        issuer=ISSUER,
        audience=app['id'],
        leeway=30,
        options={'require': ['iss', 'exp', 'iat', 'aud', 'sub']},
    )
    if claims.get('azp', app['id']) != app['id']:
        raise ValueError('azp')
    if not hmac.compare_digest(claims.get('nonce', ''), nonce):
        raise ValueError('nonce')
    return claims


def exchange(app, flow, code):
    cfg = discovery()
    form = {
        'grant_type': 'authorization_code',
        'code': code,
        'redirect_uri': CALLBACK,
        'client_id': app['id'],
        'code_verifier': flow['verifier'],
    }
    headers = {}
    if 'client_secret_post' in cfg.get('token_endpoint_auth_methods_supported', []):
        form['client_secret'] = app['secret']
    else:
        pair = app['id'] + ':' + app['secret']
        headers['Authorization'] = 'Basic ' + base64.b64encode(pair.encode()).decode()
    tokens = remote(cfg['token_endpoint'], form, headers)
    claims = verify_token(tokens['id_token'], cfg, app, flow['nonce'])
    if not claims.get('username'):
        info = remote(
            cfg['userinfo_endpoint'], headers={'Authorization': 'Bearer ' + tokens['access_token']}
        )
        if info['sub'] != claims['sub']:
            raise ValueError('identity')
        claims['username'] = info['username']
    return claims['username'], claims['sub']


def cookie(key, value, age=None):
    result = key + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax'
    return result if age is None else result + '; Max-Age=' + str(age)


def purge():
    for table in (flows, sessions):
        for key in list(table):
            if time.time() >= table[key]['until']:
                table.pop(key, None)
