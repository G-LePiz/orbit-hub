"""Outbound notifications. Only approved HTTPS APIs and authenticated TLS mail."""

import json
import re
import smtplib
import ssl
from email.message import EmailMessage
from http.client import HTTPSConnection

import certifi

MAIL = {'gmail': 'smtp.gmail.com', 'naver': 'smtp.naver.com', 'daum': 'smtp.daum.net'}
CHANNELS = ('telegram', 'discord', 'email')
ADDRESS = r'[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,180}\.[A-Za-z]{2,24}'


def checked_route(name, row, previous):
    if not isinstance(row, dict) or type(row.get('enabled')) is not bool:
        raise ValueError
    if row == {'enabled': False}:
        return row
    fields = {'telegram': {'chat'}, 'discord': set(), 'email': {'provider', 'sender', 'recipient'}}[
        name
    ]
    if set(row) != fields | {'enabled', 'secret'}:
        raise ValueError
    if not all(isinstance(row[k], str) and len(row[k]) <= 512 for k in fields | {'secret'}):
        raise ValueError
    secret = row['secret'] or previous.get('secret', '')
    if not secret or not secret.isascii() or not secret.isprintable():
        raise ValueError
    if name == 'telegram':
        if not re.fullmatch(r'[0-9]{5,16}:[\w-]{25,128}', secret) or not re.fullmatch(
            r'-?[0-9]{1,20}', row['chat']
        ):
            raise ValueError
    elif name == 'discord':
        if not re.fullmatch(
            r'https://discord\.com/api/webhooks/[0-9]{10,24}/[\w.-]{30,180}', secret
        ):
            raise ValueError
    else:
        if row['provider'] not in MAIL or not all(
            re.fullmatch(ADDRESS, row[k]) for k in ('sender', 'recipient')
        ):
            raise ValueError
        # 저장된 자격 증명을 다른 메일 서버나 계정으로 전달하지 않습니다.
        if not row['secret'] and any(row[k] != previous.get(k) for k in ('provider', 'sender')):
            raise ValueError
    return dict(row, secret=secret)


def post(host, path, body, context):
    conn = HTTPSConnection(host, timeout=8, context=context)
    try:
        conn.request(
            'POST',
            path,
            json.dumps(body).encode(),
            {'Content-Type': 'application/json', 'User-Agent': 'OrbitHub/1.12'},
        )
        response = conn.getresponse()
        if response.status not in (200, 204):
            raise OSError('delivery failed')
        if host == 'api.telegram.org' and not json.loads(response.read(65536)).get('ok'):
            raise OSError('telegram rejected')
    finally:
        conn.close()


def deliver(name, route, text):
    context = ssl.create_default_context(cafile=certifi.where())
    secret = route['secret']
    if name == 'telegram':
        post(
            'api.telegram.org',
            '/bot' + secret + '/sendMessage',
            dict(chat_id=route['chat'], text=text),
            context,
        )
    elif name == 'discord':
        post(
            'discord.com',
            secret.removeprefix('https://discord.com') + '?wait=true',
            dict(content=text, allowed_mentions={'parse': []}),
            context,
        )
    else:
        msg = EmailMessage()
        msg['Subject'] = 'Orbit Hub · NAS 상태 알림'
        msg['From'] = route['sender']
        msg['To'] = route['recipient']
        msg.set_content(text)
        user = route['sender']
        if route['provider'] == 'naver':
            user = user.split('@')[0]
        host = MAIL[route['provider']]
        client = (
            smtplib.SMTP(host, 587, timeout=8)
            if route['provider'] == 'naver'
            else smtplib.SMTP_SSL(host, 465, timeout=8, context=context)
        )
        with client as server:
            if route['provider'] == 'naver':
                server.starttls(context=context)
            server.login(user, secret)
            server.send_message(msg)
