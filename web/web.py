from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import hashlib, hmac, time, json, re

ROOT=Path(__file__).resolve().parent
def host_file(name):
    """The newer of the agent's copy and the one an older scheduled task writes beside this file."""
    found=[p for p in (CONTROL/'out'/name,ROOT/name) if p.is_file()]
    return max(found,key=lambda p:p.stat().st_mtime) if found else ROOT/name

def device_info():
    """Model, bay count and volumes, as the agent found them on this NAS."""
    info=dict(model='Synology NAS',bays=2,volumes=[1])
    try:
        d=json.loads((CONTROL/'out'/'device.json').read_bytes())
        if re.fullmatch(r'[A-Za-z0-9+ ._-]{2,32}',str(d.get('model',''))):info['model']=d['model']
        if type(d.get('bays'))==int and 1<=d['bays']<=24:info['bays']=d['bays']
        volumes=[v for v in d.get('volumes',[]) if type(v)==int and 0<v<100]
        if volumes:info['volumes']=volumes[:2]
    except (OSError,ValueError,TypeError,AttributeError):pass
    return info

def drawing(bays,model=''):
    """Our own drawing of a desktop NAS with this many bays, used when no photo is provided."""
    columns=1 if bays<=1 else 2 if bays<=2 else 4 if bays<=4 else 5 if bays<=5 else 6
    rows=-(-bays//columns)
    front,tall,depth=70*columns+52,190*rows+54,30
    right,bottom=6+front,18+tall
    width,height=front+depth+14,tall+42
    def rect(x,y,w,h,r,fill,extra=''):
        return '<rect x="%d" y="%d" width="%d" height="%d" rx="%s" fill="%s"%s/>'%(x,y,w,h,r,fill,extra)
    parts=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d">'%(width,height),
        '<ellipse cx="%d" cy="%d" rx="%d" ry="7" fill="#0b1220" opacity=".22"/>'%(width//2,bottom+12,width//2-4),
        rect(26,bottom-6,30,16,4,'#151a22'),rect(right-50,bottom-6,30,16,4,'#151a22'),
        # top and right side give it some depth
        '<path d="M18 19 L36 5 H%d L%d 19 Z" fill="#4a5364"/>'%(right+depth-10,right-8),
        '<path d="M%d 19 L%d 5 Q%d 5 %d 16 V%d L%d %d Z" fill="#1c212b"/>'
            %(right-8,right+depth-10,right+depth,right+depth,bottom-20,right-8,bottom-2)]
    for k in range(7):
        y=18+tall*0.56+k*9
        parts.append('<path d="M%d %d L%d %d" stroke="#0d1016" stroke-width="3" stroke-linecap="round"/>'%(right+6,y,right+depth-7,y-8))
    parts.append(rect(6,18,front,tall,14,'#2e3542',' stroke="#566075" stroke-width="1.5"'))
    for i in range(bays):
        x,y=16+70*(i%columns),28+190*(i//columns)
        parts.append(rect(x,y,62,180,8,'#10141b'))
        parts.append(rect(x+3,y+3,56,174,6,'#1b2029'))
        parts.append(rect(x+17,y+14,28,9,4,'#090c11'))
        parts.append(rect(x+19,y+15,24,3,1,'#414a5b'))
        parts.append('<path d="M%d %d V%d" stroke="#2a313d" stroke-width="2"/>'%(x+52,y+36,y+142))
        parts.append('<circle cx="%d" cy="%d" r="3.5" fill="#5fe0a0"/>'%(x+31,y+162))
    # status, network and power on the right of the front
    x=right-22
    for k,colour in enumerate(('#7df0b4','#7df0b4','#697386')):
        parts.append('<circle cx="%d" cy="%d" r="3" fill="%s"/>'%(x,44+k*20,colour))
    power=bottom-52
    parts.append('<circle cx="%d" cy="%d" r="9" fill="#151a22" stroke="#566075"/>'%(x,power))
    parts.append('<circle cx="%d" cy="%d" r="3" fill="#4da3ff"/>'%(x,power))
    parts.append(rect(x-7,power+18,14,7,2,'#0d1016'))
    if re.fullmatch(r'[A-Za-z]{1,4}[0-9]{2,5}[A-Za-z+]{0,4}',model):
        parts.append('<text x="18" y="%d" font-family="Arial,sans-serif" font-size="13" font-weight="700" fill="#c9d3e3">%s</text>'%(bottom-10,model))
    return ''.join(parts)+'</svg>',width,height

def product_style(model,bays):
    """CSS for the device picture: models/<model>.jpg|png|webp if present, otherwise a drawing."""
    name=model.replace(' ','_')
    for ext,mime in (('jpg','image/jpeg'),('png','image/png'),('webp','image/webp')):
        photo=ROOT/'models'/(name+'.'+ext)
        if photo.is_file() and photo.stat().st_size<=1048576:
            extra=ROOT/'models'/(name+'.css')
            rule=extra.read_text(encoding='utf-8') if extra.is_file() else 'aspect-ratio:1/1'
            return 'background:url(data:%s;base64,%s) center/contain no-repeat;%s'%(mime,base64.b64encode(photo.read_bytes()).decode(),rule)
    svg,width,height=drawing(bays,model)
    return 'background:url(data:image/svg+xml;base64,%s) center/contain no-repeat;aspect-ratio:%d/%d'%(
        base64.b64encode(svg.encode()).decode(),width,height)

def app_version():
    try:v=(ROOT.parent/'VERSION').read_text().strip()
    except OSError:v=''
    if not re.fullmatch(r'\d+\.\d+\.\d+',v):
        try:v=str(json.loads((CONTROL/'out'/'state.json').read_bytes())['update']['current'])
        except (OSError,ValueError,KeyError,TypeError):v=''
    return v if re.fullmatch(r'\d+\.\d+\.\d+',v) else '—'

def announce_images():
    """One alert for each new set of images, only for projects that can be updated from here."""
    try:
        stacks=json.loads((CONTROL/'out'/'state.json').read_bytes())['projects']
        rows=sorted((str(r['name']),str(r.get('signature',''))) for r in stacks if r.get('allowed') and r.get('images')=='available')
    except (OSError,ValueError,KeyError,TypeError,AttributeError):return
    if rows:
        push_service.announce('images',' '.join(a+':'+b for a,b in rows),dict(tag='image-update',
            title='컨테이너 업데이트',body=push.clip(', '.join(a for a,_ in rows)+' 프로젝트에 새 이미지가 있습니다.',200)))

def announce_app(now):
    info=app_status(now)
    if not info:return
    short=lambda v:re.sub(r'^(\d+\.\d+)\.0$',r'\1',v)
    last=info.get('last')
    if isinstance(last,dict) and now-last.get('at',0)<86400:
        done=short(str(last.get('version')))
        push_service.announce('app-result',done+'-'+str(last.get('at')),dict(tag='app-result',
            title='Orbit Hub 업데이트 완료' if last.get('ok') else 'Orbit Hub 업데이트 실패',
            body=done+(' 버전으로 업데이트했습니다.' if last.get('ok') else ' 설치에 실패해 이전 버전을 그대로 사용합니다.')))
    if info['available']:
        # With automatic updates, wait until the night is booked so the alert can say so.
        if info.get('auto') and not info.get('held') and not info.get('scheduled'):return
        text=short(info['latest'])+(' 버전을 새벽 3시에 자동으로 설치합니다.' if info.get('auto') and info.get('scheduled')
              else ' 업데이트를 설치할 수 있습니다.')
        push_service.announce('app',info['latest'],dict(title='Orbit Hub 새 버전',
            body=push.clip(text+' 현재 '+short(info['current']),200),tag='app-update'))

def add_projects(rows):
    """Which compose project each container belongs to, as the agent last saw it."""
    try:
        state=json.loads((CONTROL/'out'/'state.json').read_bytes())
        names={c['name']:c.get('project') for c in state['containers']}
        for row in rows or []:row['project']=names.get(row['name'])
    except (OSError,ValueError,KeyError,TypeError,AttributeError):pass

def app_status(now):
    """Installed and newest version, as the agent last checked them."""
    try:
        state=json.loads((CONTROL/'out'/'state.json').read_bytes())
        u=state['update']
        if now-state['at']>300:return None
        return dict(current=str(u['current']),latest=str(u['latest']),notes=str(u['notes']),history=u.get('history') or [],scheduled=u.get('scheduled'),available=u['available'] is True,
            auto=u.get('auto') is True,held=u.get('held') is True,last=u.get('last'))
    except (OSError,ValueError,KeyError,TypeError):return None

def host_metrics():
    result={'volume1':None,'containers':None,'measured':None}
    try:
        path=host_file('metrics.txt')
        if path.is_symlink() or not path.is_file() or path.stat().st_size>524288: return result
        lines=path.read_text().splitlines()
        stamp=int(lines[0])
        if not -5<=time.time()-stamp<=150: return result
        result['measured']=stamp
        rows={}
        for line in lines[1:]:
            fields=line.split()
            if len(fields)==3 and fields[0]=='vol' and all(x.isdigit() for x in fields[1:]):
                used,total=map(int,fields[1:])
                if 0<=used<=total and total>0: result['volume1']=[used*1024,total*1024]
            if len(fields)==3 and fields[0]=='vol2' and all(x.isdigit() for x in fields[1:]):
                used,total=map(int,fields[1:])
                if 0<=used<=total and total>0: result['volume2']=[used*1024,total*1024]
            if len(fields)==3 and fields[0]=='row' and re.fullmatch(r'[a-zA-Z0-9_.-]+',fields[1]):
                if fields[2] in ('running','exited','paused','restarting','created','dead','removing'):
                    rows[fields[1]]=dict(name=fields[1],state=fields[2],cpu=None,memory=None)
            if len(fields)==4 and fields[0]=='stat' and fields[1] in rows:
                row=rows[fields[1]]
                if row['state']!='running': continue
                if re.fullmatch(r'\d+(?:\.\d+)?%',fields[2]): row['cpu']=fields[2]
                if re.fullmatch(r'\d+(?:\.\d+)?[KMGTPEk]?i?B',fields[3]): row['memory']=fields[3]
        if 'listed' in lines: result['containers']=sorted(rows.values(),key=lambda x:(x['state']=='running',x['name']))
    except (OSError,ValueError,IndexError): pass
    return result

import base64, html, secrets, threading, ssl, sys
from http.cookies import SimpleCookie
from urllib.parse import urlencode, urlsplit, parse_qs
from urllib.request import build_opener, HTTPSHandler, HTTPRedirectHandler, Request
from urllib.error import HTTPError
sys.path.insert(0,str(ROOT/'vendor'))
import jwt, certifi
sys.path.append(str(ROOT))
# Alerts are optional: a missing or unreadable module must not take the dashboard down.
try:import push
except Exception as err:
    push=None
    print('push module unavailable:',type(err).__name__,flush=True)

def site_config():
    """Addresses of this installation; see site.example.json."""
    try:
        cfg=json.loads((ROOT/'site.json').read_text(encoding='utf-8'))
        out={k:str(cfg[k]).rstrip('/') for k in ('site','dsm')}
        out['sso']=str(cfg.get('sso') or '').rstrip('/')
    except (OSError,ValueError,KeyError,TypeError):
        sys.exit('web/site.json 을 확인하세요 (site.example.json 참고).')
    if not all(re.fullmatch(r'https://[A-Za-z0-9.-]+(:\d{1,5})?',v) for k,v in out.items() if v or k!='sso'):
        sys.exit('web/site.json 의 주소는 https://이름 형식이어야 합니다.')
    return out

_site=site_config()
SITE,SSO,DSM_URL=_site['site'],_site['sso'],_site['dsm']+'/'
CALLBACK=SITE+'/auth/callback'
ISSUER=SSO+'/webman/sso'
SID='__Host-orbit'
FLOW='__Host-orbit-flow'
DEVICE='__Host-orbit-push'
sessions={}
flows={}
lock=threading.Lock()

def saved_sso():
    """The DSM connection made on the settings screen; web/oidc.json, if present, wins."""
    try:
        with closing(db()) as c:row=c.execute("SELECT value FROM meta WHERE key='sso'").fetchone()
        return json.loads(row[0]) if row else None
    except (sqlite3.Error,ValueError):return None

def use_sso(url):
    global SSO,ISSUER
    SSO,ISSUER=url,url+'/webman/sso'

def settings():
    try:return json.loads((ROOT/'oidc.json').read_text())
    except FileNotFoundError:return saved_sso() or dict(users={},owner=None)

def sso_ready():
    return bool(SSO) and ((ROOT/'oidc.json').is_file() or saved_sso() is not None)

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args): return None

def remote(url,form=None,headers=None,base=None):
    if not url.startswith((base or SSO)+'/'): raise ValueError('bad origin')
    ctx=ssl.create_default_context(cafile=certifi.where())
    client=build_opener(HTTPSHandler(context=ctx),NoRedirect())
    req=Request(url,data=urlencode(form).encode() if form else None,headers=headers or {})
    with client.open(req,timeout=10) as res:
        return json.loads(res.read(262144))

def discovery():
    cfg=remote(ISSUER+'/.well-known/openid-configuration')
    if cfg['issuer']!=ISSUER or not cfg['authorization_endpoint'].startswith(SSO+'/'):
        raise ValueError('issuer')
    return cfg

def challenge(text):
    return base64.urlsafe_b64encode(hashlib.sha256(text.encode()).digest()).decode().rstrip('=')

def verify_token(raw,cfg,app,nonce):
    keys=jwt.PyJWKSet.from_dict(remote(cfg['jwks_uri'])).keys
    kid=jwt.get_unverified_header(raw).get('kid')
    selected=[k for k in keys if (not kid or k.key_id==kid) and k.key_type=='RSA' and k.public_key_use in (None,'sig')]
    if len(selected)!=1: raise ValueError('key')
    claims=jwt.decode(raw,selected[0].key,algorithms=['RS256'],issuer=ISSUER,
                      audience=app['id'],leeway=30,options={'require':['iss','exp','iat','aud','sub']})
    if claims.get('azp',app['id'])!=app['id']: raise ValueError('azp')
    if not hmac.compare_digest(claims.get('nonce',''),nonce): raise ValueError('nonce')
    return claims

def exchange(app,flow,code):
    cfg=discovery()
    form={'grant_type':'authorization_code','code':code,'redirect_uri':CALLBACK,
          'client_id':app['id'],'code_verifier':flow['verifier']}
    headers={}
    if 'client_secret_post' in cfg.get('token_endpoint_auth_methods_supported',[]):
        form['client_secret']=app['secret']
    else:
        pair=app['id']+':'+app['secret']
        headers['Authorization']='Basic '+base64.b64encode(pair.encode()).decode()
    tokens=remote(cfg['token_endpoint'],form,headers)
    claims=verify_token(tokens['id_token'],cfg,app,flow['nonce'])
    if not claims.get('username'):
        info=remote(cfg['userinfo_endpoint'],headers={'Authorization':'Bearer '+tokens['access_token']})
        if info['sub']!=claims['sub']: raise ValueError('identity')
        claims['username']=info['username']
    return claims['username'],claims['sub']

def cookie(key,value,age=None):
    result=key+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax'
    return result if age is None else result+'; Max-Age='+str(age)

def purge():
    for table in (flows,sessions):
        for key in list(table):
            if time.time()>=table[key]['until']: table.pop(key,None)

import os
BRAND_FILE=Path('/tmp/orbit-brand.json')
BRAND_DEFAULT=dict(name='',color='#175acc',logo='')
brand_lock=threading.Lock()

def check_brand(b):
    if type(b)!=dict or b.keys()!=BRAND_DEFAULT.keys() or not all(type(v)==str for v in b.values()):
        raise ValueError()
    name=b['name'].strip()
    if len(name)>40 or re.search(r'[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]',name): raise ValueError()
    name.encode()
    if not re.fullmatch('#[0-9a-fA-F]{6}',b['color']): raise ValueError()
    logo=b['logo']
    if logo:
        if not logo.startswith('data:image/png;base64,') or len(logo)>180000: raise ValueError()
        img=base64.b64decode(logo[22:],validate=True)
        if not img.startswith(b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') or not img.endswith(b'IEND\xaeB`\x82'): raise ValueError()
        if not all(0<int.from_bytes(img[i:i+4],'big')<=384 for i in (16,20)): raise ValueError()
    return dict(name=name,color=b['color'].lower(),logo=logo)

def branded(page):
    try:
        b=check_brand(json.loads(BRAND_FILE.read_bytes()))
    except (ValueError,OSError,RecursionError):
        b=BRAND_DEFAULT
    return page.replace('{{branding}}',html.escape(json.dumps(b)).replace('{','&#123;'))

def save_brand(b):
    with brand_lock:
        tmp=BRAND_FILE.with_suffix('.'+secrets.token_hex(12))
        try:
            with tmp.open('x') as f:
                json.dump(b,f)
                f.flush()
                os.fsync(f.fileno())
            tmp.replace(BRAND_FILE)
        finally:
            tmp.unlink(missing_ok=True)


import sqlite3
from contextlib import closing

DB=Path('/tmp/orbit-hub.sqlite3')
APP_IDS=(0,1,3,5,6,7,8)
work=threading.BoundedSemaphore(2)
def db():
    c=sqlite3.connect(DB,timeout=5)
    c.row_factory=sqlite3.Row
    return c

def init_accounts():
    with closing(db()) as c,c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS members(
          name TEXT PRIMARY KEY,role TEXT,apps TEXT,active INTEGER,secret TEXT,
          reset INTEGER,version INTEGER,verified INTEGER);
        CREATE TABLE IF NOT EXISTS modes(id INTEGER PRIMARY KEY,dsm INTEGER,local INTEGER);
        INSERT OR IGNORE INTO modes VALUES(1,1,1);
        CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,at INTEGER,source TEXT,name TEXT,result TEXT);
        CREATE INDEX IF NOT EXISTS events_at ON events(at);
        CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);
        """)
    os.chmod(DB,0o600)
    seed_admin()
    linked=None if (ROOT/'oidc.json').is_file() else saved_sso()
    if linked:use_sso(linked['sso'])

def seed_admin():
    """Creates the installer's administrator, only while there is no account at all."""
    try:
        first=json.loads((ROOT/'first-admin.json').read_text())
        name,secret=str(first['name']),str(first['secret'])
    except (OSError,ValueError,KeyError,TypeError):return
    if not re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,39}',name) or not re.fullmatch(r'[0-9a-f]{32}:[0-9a-f]{64}',secret):return
    with closing(db()) as c,c:
        if c.execute('SELECT 1 FROM members').fetchone():return
        # reset=1: the temporary password must be changed at the first login.
        c.execute('INSERT INTO members VALUES(?,?,?,?,?,?,?,?)',(name,'admin',json.dumps(list(APP_IDS)),1,secret,1,1,0))

def modes(c):
    m={k:bool(v) for k,v in dict(c.execute("SELECT dsm,local FROM modes").fetchone()).items()}
    m['dsm']=m['dsm'] and sso_ready()
    return m

def log_event(c,source,name,result):
    c.execute("INSERT INTO events(at,source,name,result) VALUES(?,?,?,?)",(int(time.time()),source,name[:80],result))
    c.execute("DELETE FROM events WHERE id<=(SELECT max(id)-500 FROM events)")

def audit(source,name,result):
    with closing(db()) as c,c: log_event(c,source,name,result)

def hash_password(p,old=''):
    salt=bytes.fromhex(old.split(':')[0]) if old else secrets.token_bytes(16)
    return salt.hex()+':'+hashlib.pbkdf2_hmac('sha256',p.encode(),salt,600000).hex()

def valid_password(p):
    return isinstance(p,str) and 8<=len(p)<=128 and p.strip() and len(set(p))>=5

def member_info(row):
    return dict(name=row['name'],role=row['role'],apps=json.loads(row['apps']),active=bool(row['active']),
                version=row['version'],reset=bool(row['reset']),verified=bool(row['verified']))

def member(c,name):
    return c.execute("SELECT * FROM members WHERE name=?",(name,)).fetchone()

def active_profile(sid,c):
    with lock:
        purge()
        p=sessions.get(sid)
    if not p:return None
    if p.get('local'):
        u=member(c,p['name'])
        if u and u['active'] and u['version']==p['version'] and modes(c)['local']:return p
    elif modes(c)['dsm'] and settings()['users'].get(p['name'])==p['role']:return p
    return None

def operators_file():
    try:
        data=json.loads((ROOT/'operators.json').read_text())
        return data if isinstance(data,dict) else {}
    except (OSError,ValueError):return {}

def hub_owner():
    """Named in operators.json, or else whoever created the first account."""
    named=operators_file().get('owner')
    if named:return named
    try:
        with closing(db()) as c:row=c.execute("SELECT value FROM meta WHERE key='owner'").fetchone()
    except sqlite3.Error:return None
    return row[0] if row else None

def setup_needed(c):
    """A new installation: a setup code was issued and there is no account yet."""
    return bool(operators_file().get('setup')) and not c.execute('SELECT 1 FROM members').fetchone()

def owner(p):
    """The DSM owner, or the Hub administrator the installer created."""
    if p['role']!='admin':return False
    if p.get('local'):return p['name']==hub_owner()
    return p['name']==settings().get('owner')

def operator(p):
    """Who may control the NAS: the DSM owner, and Hub admins named in operators.json."""
    if owner(p):return True
    if not p.get('local') or p['role']!='admin':return False
    try:names=json.loads((ROOT/'operators.json').read_text())['local']
    except (OSError,ValueError,KeyError,TypeError):return False
    return isinstance(names,list) and p['name'] in names

def checked_modes(c):
    m=modes(c)
    return m['dsm'] or (m['local'] and c.execute("SELECT 1 FROM members WHERE active=1 AND verified=1 AND role='admin'").fetchone())

def require(condition,msg='입력값을 확인하세요.'):
    if not condition:raise ValueError(msg)

def login_modes():
    with closing(db()) as c:return modes(c)

class Accounts:
    def response(self,status=200,**data):
        return self.reply(status,json.dumps(data).encode(),'application/json')

    def accounts(self):
        try:
            if self.headers.get_content_type()!='application/json':return self.reply(415)
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=8192:return self.reply(413)
            raw=self.rfile.read(length)
            a=json.loads(raw)
            if not isinstance(a,dict):return self.reply(400)
            sid=self.getcookie(SID)
            with closing(db()) as c,c:
                p=active_profile(sid,c)
                if self.path=='/auth/setup':
                    return self.first_account(c,a,sid)
                if self.path=='/auth/local':
                    return self.local_login(c,a,sid)
                if not p:return self.reply(401)
                if self.path=='/api/password':
                    if not p.get('local'):return self.reply(403)
                    return self.password_change(c,p,a)
                if p['role']!='admin':return self.reply(403)
                if self.path=='/api/sso':
                    return self.sso_settings(c,p,a)
                if self.path=='/api/accounts/list':
                    users=[member_info(r) for r in c.execute("SELECT * FROM members ORDER BY name")]
                    events=[dict(r) for r in c.execute("SELECT * FROM events ORDER BY id DESC LIMIT 100")]
                    return self.response(users=users,events=events,modes=modes(c),owner=owner(p))
                c.execute('BEGIN IMMEDIATE')
                if not active_profile(sid,c):return self.reply(401)
                if self.path=='/api/accounts/modes':
                    m=modes(c)
                    if type(a.get('dsm'))!=bool or type(a.get('local'))!=bool:return self.reply(400)
                    if not owner(p) and not (p.get('local') and a['dsm'] and a['local']==m['local']):return self.reply(403)
                    c.execute("UPDATE modes SET dsm=?,local=?",(a['dsm'],a['local']))
                    require(checked_modes(c),'로그인을 완료한 자체 관리자를 먼저 준비하세요. 두 방식을 모두 끌 수 없습니다.')
                    log_event(c,'관리',p['name'],'로그인 방식 변경')
                    c.commit()
                    with lock:
                        for k,v in list(sessions.items()):
                            if not a['local' if v.get('local') else 'dsm']:sessions.pop(k,None)
                        if not a['dsm']:flows.clear()
                    return self.response(reload=not a['local' if p.get('local') else 'dsm'])
                name=a.get('name')
                require(isinstance(name,str) and re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,39}',name),'아이디는 영문 소문자 또는 숫자로 시작하는 3~40자입니다.')
                require(name not in [n.lower() for n in settings()['users']],'DSM 등록 계정과 다른 아이디를 사용하세요.')
                old=member(c,name)
                role=a.get('role')
                require(role in ('admin','user','viewer') and type(a.get('active'))==bool)
                if (role=='admin' or (old and old['role']=='admin')) and not owner(p):return self.reply(403)
                require(a.get('version')==(old['version'] if old else 0),'계정 정보가 변경됐습니다. 목록을 다시 열어주세요.')
                apps=a.get('apps')
                require(isinstance(apps,list) and all(type(i)==int and i in APP_IDS for i in apps))
                pw=a.get('password','')
                require(type(pw)==str and ((old and not pw) or valid_password(pw)),'임시 비밀번호는 8~128자로 서로 다른 문자 5개 이상을 사용하세요.')
                secret=hash_password(pw) if pw else old['secret']
                verified=int(bool(old and old['verified'] and not pw and role==old['role'] and a['active']))
                c.execute('INSERT OR REPLACE INTO members VALUES(?,?,?,?,?,?,?,?)',
                  (name,role,json.dumps(sorted(set(apps))),a['active'],secret,1 if pw else old['reset'],a['version']+1,verified))
                require(checked_modes(c),'DSM 로그인을 먼저 켜세요. 마지막 자체 관리자를 변경할 수 없습니다.')
                log_event(c,'관리',p['name'],('생성 ' if not old else '변경 ')+name)
                c.commit()
                return self.response()
        except (ValueError,TypeError,RecursionError) as err:
            return self.response(400,error=str(err) if type(err)==ValueError and str(err)[:1] in '아입계임로비D' else '입력값을 확인하세요.')
        except (sqlite3.Error,OSError):return self.reply(503)

    def sso_settings(self,c,p,a):
        """Connects DSM sign-in from the settings screen. Owner only; the secret is never sent back."""
        if not owner(p):return self.response(403,error='DSM 로그인 연결은 소유자만 할 수 있습니다.')
        action=a.get('action')
        from_file=(ROOT/'oidc.json').is_file()
        linked=None if from_file else saved_sso()
        if action=='get' and from_file:
            # What is connected, for reading only. The secret stays in the file.
            try:app=str(settings().get('id') or '')
            except (OSError,ValueError,AttributeError):app=''
            return self.response(source='file',callback=CALLBACK,sso=SSO,id=app,ready=bool(app) and sso_ready())
        if action=='get':
            names=(linked or {}).get('users',{})
            boss=(linked or {}).get('owner') or ''
            return self.response(source='screen' if linked else '',callback=CALLBACK,
                sso=(linked or {}).get('sso') or _site['sso'] or _site['dsm'],id=(linked or {}).get('id',''),
                owner=boss,users=sorted(n for n in names if n!=boss))
        if action not in ('save','remove'):return self.reply(400)
        if from_file:return self.response(409,error='설정 파일(web/oidc.json)로 연결되어 있어 여기서는 바꾸지 않습니다.')
        if time.time()-p.get('at',0)>=FRESH_LOGIN:
            return self.response(403,error='로그인 후 30분이 지났습니다. 다시 로그인한 뒤 저장하세요.')
        if action=='remove':
            if not (modes(c)['local'] and c.execute("SELECT 1 FROM members WHERE active=1 AND verified=1 AND role='admin'").fetchone()):
                return self.response(400,error='Orbit Hub 관리자 계정 로그인이 켜져 있어야 연결을 해제할 수 있습니다.')
            c.execute("DELETE FROM meta WHERE key='sso'")
            log_event(c,'관리',p['name'],'DSM 로그인 연결 해제')
            c.commit()
            use_sso(_site['sso'])
        else:
            def text(key):return a.get(key).strip() if isinstance(a.get(key),str) else ''
            url=text('sso').rstrip('/')
            app=text('id')
            secret=text('secret') or (linked or {}).get('secret','')
            boss=text('owner')
            others=a.get('users')
            name=r'[^\s,:/]{1,64}'
            if not re.fullmatch(r'https://[A-Za-z0-9.-]+(:\d{1,5})?',url):
                return self.response(400,error='DSM 주소는 https://이름:포트 형식으로 입력하세요.')
            if not re.fullmatch(r'\S{1,128}',app) or not re.fullmatch(r'\S{1,256}',secret):
                return self.response(400,error='애플리케이션 ID와 비밀 키를 입력하세요.')
            if not re.fullmatch(name,boss) or not isinstance(others,list) or len(others)>50 \
                    or not all(isinstance(n,str) and re.fullmatch(name,n) for n in others):
                return self.response(400,error='DSM 아이디를 확인하세요.')
            try:
                found=remote(url+'/webman/sso/.well-known/openid-configuration',base=url)
                if found['issuer']!=url+'/webman/sso':raise ValueError('issuer')
            except Exception as err:
                print('sso check',type(err).__name__,flush=True)
                return self.response(400,error='이 주소에서 SSO Server를 찾지 못했습니다. SSO Server의 OIDC 사용 설정, 서버 URL, 인증서를 확인하세요.')
            users={n:'user' for n in others}
            users[boss]='admin'
            c.execute("INSERT OR REPLACE INTO meta VALUES('sso',?)",(json.dumps(dict(sso=url,id=app,secret=secret,owner=boss,users=users)),))
            c.execute("UPDATE modes SET dsm=1")
            log_event(c,'관리',p['name'],'DSM 로그인 연결 저장')
            c.commit()
            use_sso(url)
        with lock:
            flows.clear()
            # Whoever signed in through the old connection signs in again, except the one saving.
            for key,value in list(sessions.items()):
                if not value.get('local') and key!=self.getcookie(SID):sessions.pop(key,None)
        return self.response()

    def first_account(self,c,a,sid):
        """Creates the owner of a new installation. Works only while there is no account at all."""
        if not setup_needed(c):return self.reply(403)
        now=int(time.time())
        tries=c.execute("SELECT count(*) FROM events WHERE source='Hub' AND name='-setup' AND at>?",(now-300,)).fetchone()[0]
        if tries>=6 or not work.acquire(False):return self.reply(429)
        try:
            code=re.sub(r'[^A-Z0-9]','',str(a.get('code',''))[:32].upper())
            if not hmac.compare_digest(hashlib.sha256(code.encode()).hexdigest(),str(operators_file().get('setup'))):
                log_event(c,'Hub','-setup','실패')
                c.commit()
                return self.response(401,error='설치 코드를 확인하세요.')
            name=a.get('name').strip().lower() if isinstance(a.get('name'),str) else ''
            require(re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,39}',name),'아이디는 영문 소문자 또는 숫자로 시작하는 3~40자입니다.')
            require(valid_password(a.get('password')),'비밀번호는 8~128자로 서로 다른 문자 5개 이상을 사용하세요.')
            secret=hash_password(a['password'])
            c.execute('BEGIN IMMEDIATE')
            if not setup_needed(c):return self.reply(403)
            c.execute('INSERT INTO members VALUES(?,?,?,?,?,?,?,?)',(name,'admin',json.dumps(list(APP_IDS)),1,secret,0,1,1))
            c.execute("INSERT OR REPLACE INTO meta VALUES('owner',?)",(name,))
            info=member_info(member(c,name))
            log_event(c,'Hub',name,'성공')
            c.commit()
            key=secrets.token_urlsafe(32)
            with lock:
                sessions.pop(sid,None)
                sessions[key]=dict(**info,key=challenge('local|'+name),local=True,migrate=False,at=now,until=now+28800)
            return self.reply(204,headers=[('Set-Cookie',cookie(SID,key))])
        finally:work.release()

    def local_login(self,c,a,sid):
        if not modes(c)['local']:return self.reply(403)
        name=a.get('name','').strip().lower() if isinstance(a.get('name'),str) else ''
        if not re.fullmatch('[a-z0-9][a-z0-9._-]{2,39}',name):name='-'
        pw=a.get('password')
        require(isinstance(pw,str) and len(pw)<=128)
        now=int(time.time())
        n,g=c.execute("SELECT count(CASE WHEN name=? AND at>? THEN 1 END),count(CASE WHEN at>? THEN 1 END) FROM events WHERE source='Hub' AND result='실패'",(name,now-300,now-60)).fetchone()
        if n>=6 or g>=35 or not work.acquire(False):return self.reply(429)
        try:
            u=member(c,name)
            digest=hash_password(pw,u['secret'] if u else '')
            if not u or not u['active'] or not hmac.compare_digest(digest,u['secret']):
                log_event(c,'Hub',name,'실패')
                return self.reply(401)
            if u['reset']:
                if not a.get('new'):return self.reply(428)
                require(valid_password(a['new']) and a['new']!=pw,'임시 비밀번호와 다른 8~128자를 입력하세요.')
                digest=hash_password(a['new'])
            c.execute('BEGIN IMMEDIATE')
            if not modes(c)['local'] or member(c,name)['version']!=u['version']:return self.reply(401)
            c.execute("UPDATE members SET verified=1,secret=?,version=version+reset,reset=0 WHERE name=?",(digest,name))
            info=member_info(member(c,name))
            log_event(c,'Hub',name,'성공')
            c.commit()
            remember=a.get('remember') is True
            duration=604800 if remember else 28800
            key=secrets.token_urlsafe(32)
            with lock:
                sessions.pop(sid,None)
                sessions[key]=dict(**info,key=challenge('local|'+name),local=True,migrate=False,at=now,until=now+duration)
            return self.reply(204,headers=[('Set-Cookie',cookie(SID,key,duration if remember else None))])
        finally:work.release()

    def password_change(self,c,p,a):
        pw=a.get('password')
        require(isinstance(pw,str) and len(pw)<=128 and valid_password(a.get('new')) and pw!=a['new'],'새 비밀번호는 기존과 다른 8~128자로 입력하세요.')
        u=member(c,p['name'])
        if not hmac.compare_digest(hash_password(pw,u['secret']),u['secret']):
            log_event(c,'Hub',p['name'],'비밀번호 변경 실패')
            with lock:sessions.pop(self.getcookie(SID),None)
            return self.reply(401)
        changed=c.execute("UPDATE members SET secret=?,version=version+1 WHERE name=? AND version=?",(hash_password(a['new']),p['name'],p['version']))
        require(changed.rowcount==1)
        log_event(c,'Hub',p['name'],'비밀번호 변경')
        c.commit()
        return self.reply(204,headers=[('Set-Cookie',cookie(SID,'',0))])

CONTROL=Path('/control')
FRESH_LOGIN=1800
PUSH_FILE=Path('/tmp/orbit-push.json')
push_service=None
STATIC={'/sw.js':('sw.js','text/javascript'),
        '/icon-192.png':('icon-192.png','image/png'),
        '/icon-512.png':('icon-512.png','image/png'),
        '/apple-touch-icon.png':('apple-touch-icon.png','image/png'),
        '/badge-96.png':('badge-96.png','image/png')}

def push_role(sub):
    """Current role of a subscriber; None once the account lost monitoring access."""
    try:
        with closing(db()) as c:
            if sub['local']:
                u=member(c,sub['name'])
                if u and u['active'] and u['version']==sub['version'] and modes(c)['local'] and u['role'] in ('admin','viewer'):return u['role']
            elif modes(c)['dsm'] and settings()['users'].get(sub['name'])=='admin':return 'admin'
    except (sqlite3.Error,OSError,ValueError,KeyError):pass
    return None

def dsm_status(now):
    """DSM version and update notice from the NAS agent; None when it has nothing recent."""
    try:
        d=json.loads((CONTROL/'out'/'state.json').read_bytes())['dsm']
        fresh=type(d['checked'])==int and now-d['checked']<2*86400
        latest=d.get('latest')
        return dict(version=str(d['version'])[:60],available=d['available'] is True and fresh,
                    latest=str(latest)[:60] if latest else None,checked=d['checked'] if fresh else None)
    except (OSError,ValueError,KeyError,TypeError):return None

def manifest():
    try:name=check_brand(json.loads(BRAND_FILE.read_bytes()))['name']
    except (ValueError,OSError,RecursionError):name=''
    name=name or 'Orbit Hub'
    icons=[dict(src='/icon-%d.png'%n,sizes='%dx%d'%(n,n),type='image/png',purpose='any maskable') for n in (192,512)]
    return dict(id='/',name=name,short_name=name,lang='ko',start_url='/',scope='/',display='standalone',
                background_color='#090f1c',theme_color='#090f1c',icons=icons)

class Web(Accounts,BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def getcookie(self,key):
        try: return SimpleCookie(self.headers.get('Cookie',''))[key].value
        except Exception: return ''
    def reply(self,status,data=b'',mime='text/plain',headers=()):
        self.send_response(status)
        for key,value in headers: self.send_header(key,value)
        self.send_header('Cache-Control','public, max-age=31536000, immutable' if mime=='font/woff2' else 'private, no-store')
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Content-Type',mime if mime in ('font/woff2','image/png') else mime+'; charset=utf-8')
        self.send_header('Referrer-Policy','same-origin')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' "+SSO)
        self.end_headers()
        if self.command!='HEAD': self.wfile.write(data)
    def redirect(self,url,*cookies):
        return self.reply(303,headers=[('Location',url)]+[('Set-Cookie',c) for c in cookies])
    def login(self,msg=''):
        with closing(db()) as c:first='1' if setup_needed(c) else ''
        return self.reply(200,branded((ROOT/'login.html').read_text()).replace('{{setup}}',first).replace('{{sso}}',SSO).replace('{{modes}}',json.dumps(login_modes())).replace('{{message}}',msg).encode(),'text/html')
    def do_POST(self):
        if self.headers.get('Origin')!=SITE: return self.reply(403,b'Origin rejected')
        if self.path in ('/auth/setup','/auth/local','/api/password','/api/accounts/list','/api/accounts/modes','/api/accounts/save','/api/sso'):
            return self.accounts()
        if self.path=='/api/push':
            return self.push_action()
        if self.path=='/api/control':
            return self.control_action()
        if self.path=='/api/health':
            with closing(db()) as c: profile=active_profile(self.getcookie(SID),c)
            if not profile:return self.reply(401)
            if profile['role']!='admin':return self.reply(403)
            if self.headers.get_content_type()!='application/json':return self.reply(415)
            try:
                size=int(self.headers.get('Content-Length','0'))
                if not 0<size<=65536:return self.reply(413)
                cfg=check_limits(json.loads(self.rfile.read(size)))
                with health_lock:
                    old=health['config']
                    health['config']=cfg
                    try:save_health()
                    except OSError:
                        health['config']=old
                        raise
                    if old['cpu']!=cfg['cpu']:
                        timers.pop('warn',None)
                        timers.pop('crit',None)
            except (ValueError,RecursionError):return self.reply(400)
            except OSError:return self.reply(503)
            return self.reply(204)
        if self.path=='/api/branding':
            with closing(db()) as c: profile=active_profile(self.getcookie(SID),c)
            if not profile: return self.reply(401)
            if profile['role']!='admin': return self.reply(403)
            if self.headers.get_content_type()!='application/json': return self.reply(415)
            try:
                size=int(self.headers.get('Content-Length','0'))
                if not 0<size<=185000: return self.reply(413)
                b=check_brand(json.loads(self.rfile.read(size)))
                save_brand(b)
            except (ValueError,RecursionError): return self.reply(400)
            except OSError: return self.reply(503)
            return self.reply(204)

        if self.path=='/logout':
            with lock: sessions.pop(self.getcookie(SID),None)
            device=self.getcookie(DEVICE)
            if device and push_service:
                try:push_service.remove(device)
                except OSError:print('push storage unavailable',flush=True)
            return self.redirect('/login',cookie(SID,'',0),cookie(FLOW,'',0),cookie(DEVICE,'',0))
        if self.path!='/auth/start': return self.reply(404)
        if not login_modes()['dsm']:return self.reply(403)
        size=int(self.headers.get('Content-Length','0'))
        if not 0<=size<=100: return self.reply(400)
        remember=parse_qs(self.rfile.read(size).decode()).get('remember')==['yes']
        try:
            cfg=discovery()
            app=settings()
            key=secrets.token_urlsafe(32)
            flow=dict(state=secrets.token_urlsafe(32),nonce=secrets.token_urlsafe(32),
                      verifier=secrets.token_urlsafe(48),remember=remember,until=time.time()+600)
            with lock:
                purge()
                if len(flows)>=512: return self.reply(429)
                flows[key]=flow
            params=dict(response_type='code',scope='openid',client_id=app['id'],redirect_uri=CALLBACK,
                        state=flow['state'],nonce=flow['nonce'],code_challenge_method='S256',
                        code_challenge=challenge(flow['verifier']))
            target=cfg['authorization_endpoint']+'?'+urlencode(params)
            if self.headers.get('X-Orbit-Login')=='start':
                return self.reply(200,json.dumps({'target':target}).encode(),'application/json',[('Set-Cookie',cookie(FLOW,key,600))])
            return self.redirect(target,cookie(FLOW,key,600))
        except Exception as err:
            print('discovery',type(err).__name__,flush=True)
            return self.login('인증 서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.')
    def push_action(self):
        with closing(db()) as c: profile=active_profile(self.getcookie(SID),c)
        if not profile:return self.reply(401)
        if profile['role'] not in ('admin','viewer'):return self.reply(403)
        if self.headers.get_content_type()!='application/json':return self.reply(415)
        if not push_service:return self.reply(503)
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=4096:return self.reply(413)
            a=json.loads(self.rfile.read(size))
            if not isinstance(a,dict):return self.reply(400)
            action=a.get('action')
            answer=lambda data,headers=():self.reply(200,json.dumps(data).encode(),'application/json',headers)
            if action=='key':return answer(dict(key=push_service.key()))
            if action=='subscribe':
                sid=push_service.subscribe(profile,a)
                return answer(dict(level=a['level']),[('Set-Cookie',cookie(DEVICE,sid,31536000))])
            if action=='status':
                sid,sub=push_service.find(profile,a.get('endpoint'))
                return answer(dict(level=sub['level'] if sub else None))
            if action=='unsubscribe':
                sid,sub=push_service.find(profile,a.get('endpoint'))
                if sub:push_service.remove(sid)
                return self.reply(204,headers=[('Set-Cookie',cookie(DEVICE,'',0))])
            if action=='test':return self.reply(push_service.test(profile,a.get('endpoint')))
            return self.reply(400)
        except (ValueError,TypeError,RecursionError):return self.reply(400)
        except (sqlite3.Error,OSError):return self.reply(503)
    def control_action(self):
        with closing(db()) as c: profile=active_profile(self.getcookie(SID),c)
        if not profile:return self.reply(401)
        if not operator(profile):return self.reply(403)
        if self.headers.get_content_type()!='application/json':return self.reply(415)
        # Installed only when the NAS agent folders are mounted.
        if not (CONTROL/'in').is_dir():return self.reply(404)
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=1024:return self.reply(413)
            a=json.loads(self.rfile.read(size))
            if not isinstance(a,dict):return self.reply(400)
            action=a.get('action')
            fresh=time.time()-profile.get('at',0)<FRESH_LOGIN
            try:
                state=json.loads((CONTROL/'out'/'state.json').read_bytes())
                alive=-10<=time.time()-state['at']<90
                rows=state['containers']
                jobs=state.get('tasks',[])
                stacks=state.get('projects',[])
            except (OSError,ValueError,KeyError,TypeError):alive,rows,jobs,stacks=False,[],[],[]
            if action=='state':return self.response(agent=alive,fresh=fresh,containers=rows,tasks=jobs,projects=stacks)
            if not fresh:return self.response(403,error='로그인 후 30분이 지났습니다. 다시 로그인한 뒤 실행하세요.')
            if action=='result':
                key=a.get('id')
                if not isinstance(key,str) or not re.fullmatch('[0-9a-f]{32}',key):return self.reply(400)
                try:data=(CONTROL/'out'/('result-'+key+'.json')).read_bytes()
                except FileNotFoundError:return self.response(pending=True)
                return self.reply(200,data,'application/json')
            if action!='run':return self.reply(400)
            command,name=a.get('command'),a.get('name')
            if command not in ('start','stop','restart','logs','task','project','images','update','check','schedule','unschedule','auto-on','auto-off'):return self.reply(400)
            if not alive:return self.response(503,error='NAS Agent의 응답이 없습니다.')
            if command=='task':
                number=a.get('task')
                if type(number)!=int:return self.reply(400)
                job=next((r for r in jobs if r.get('id')==number and r.get('allowed')),None)
                if not job:return self.response(403,error='NAS에서 허용하지 않은 작업입니다.')
                name,order=str(job['name']),dict(action=command,task=number)
            elif command=='check':
                name,order='Orbit Hub',dict(action=command)
            elif command=='images':
                name,order='이미지 확인',dict(action=command)
            elif command in ('schedule','unschedule','auto-on','auto-off'):
                if not owner(profile):return self.response(403,error='업데이트는 소유자만 할 수 있습니다.')
                name,order='Orbit Hub',dict(action=command)
            elif command=='update':
                # Replaces the software itself, so only the owner.
                if not owner(profile):return self.response(403,error='업데이트는 소유자만 할 수 있습니다.')
                info=app_status(time.time())
                if not info or not info['available']:return self.response(409,error='설치할 새 버전이 없습니다.')
                name,order='Orbit Hub '+info['latest'],dict(action=command)
            elif command=='project':
                op,name=a.get('op'),a.get('project')
                if op not in ('plan','up','delete','update','rollback'):return self.reply(400)
                if not any(r.get('name')==name and r.get('allowed') for r in stacks):
                    return self.response(403,error='NAS에서 허용하지 않은 프로젝트입니다.')
                order=dict(action=command,project=name,op=op)
                if op in ('update','rollback'):
                    if a.get('confirm')!=name:return self.response(400,error='확인 값이 맞지 않습니다.')
                    order['confirm']=name
                if op=='delete':
                    picked=a.get('options')
                    keys=('volumes','data','images','files')
                    if a.get('confirm')!=name:return self.response(400,error='프로젝트 이름이 맞지 않습니다.')
                    if not isinstance(picked,dict) or any(type(picked.get(k))!=bool for k in keys):return self.reply(400)
                    order.update(confirm=name,options={k:picked[k] for k in keys})
            elif any(r.get('name')==name and r.get('allowed') for r in rows):order=dict(action=command,name=name)
            else:return self.response(403,error='NAS에서 허용하지 않은 컨테이너입니다.')
            if len(list((CONTROL/'in').iterdir()))>=10:return self.reply(429)
            key=secrets.token_hex(16)
            tmp=CONTROL/'in'/('.'+key+'.tmp')
            detail=command+' '+name
            if command=='project':detail='project '+order['op']+' '+name+''.join(' +'+k for k,v in order.get('options',{}).items() if v)
            audit('제어',profile['name'],detail)
            tmp.write_text(json.dumps(dict(order,at=time.time())))
            tmp.replace(CONTROL/'in'/(key+'.json'))
            if command not in ('logs','check','images') and order.get('op')!='plan' and push_service:
                label=dict(start='컨테이너 시작',stop='컨테이너 중지',restart='컨테이너 재시작',task='작업 실행',up='프로젝트 추가',delete='프로젝트 삭제',update='업데이트',schedule='업데이트 예약',unschedule='업데이트 예약 취소',
                    rollback='이전 버전으로 되돌리기',**{'auto-on':'자동 업데이트 켜기','auto-off':'자동 업데이트 끄기'}).get(order.get('op',command),command)
                push_service.notify(dict(title=label+' 요청',body=push.clip(name+' · '+profile['name'],200),tag='control-'+key))
            return self.response(id=key)
        except (ValueError,TypeError,AttributeError,RecursionError):return self.reply(400)
        except (sqlite3.Error,OSError):return self.reply(503)
    def callback(self,query):
        if not login_modes()['dsm']:return self.reply(403)
        with lock:
            purge()
            flow=flows.pop(self.getcookie(FLOW),None)
        if not flow or not hmac.compare_digest(query.get('state',[''])[0].encode(),flow['state'].encode()) or len(query.get('code',[]))!=1:
            return self.redirect('/?expired=1',cookie(FLOW,'',0))
        try:
            app=settings()
            user,uid=exchange(app,flow,query['code'][0])
            role=app['users'].get(user)
            if role not in ('admin','user') or not uid:
                audit('DSM',user,'거부')
                return self.redirect('/?denied=1',cookie(FLOW,'',0))
            audit('DSM',user,'성공')
            duration=604800 if flow['remember'] else 28800
            sid=secrets.token_urlsafe(32)
            profile=dict(name=user,key=challenge(ISSUER+'|'+str(uid)),role=role,migrate=user==app['owner'],at=int(time.time()),until=int(time.time())+duration)
            with lock:
                sessions.pop(self.getcookie(SID),None)
                sessions[sid]=profile
            return self.redirect('/',cookie(SID,sid,duration if flow['remember'] else None),cookie(FLOW,'',0))
        except Exception as err:
            audit('DSM','-','인증 실패')
            print('verification',type(err).__name__,getattr(err,'code',0),str(err) if str(err) in ('nonce','azp','key','issuer','identity') else '',flush=True)
            return self.redirect('/?failed=1',cookie(FLOW,'',0))
    def do_GET(self):
        if self.path=='/Pretendard-1.3.9.woff2':
            return self.reply(200,(ROOT/'Pretendard-1.3.9.woff2').read_bytes(),'font/woff2')
        if self.path=='/Pretendard-LICENSE.txt':
            return self.reply(200,(ROOT/'Pretendard-LICENSE.txt').read_bytes())
        url=urlsplit(self.path)
        query=parse_qs(url.query)
        # Public on purpose: browsers fetch these without the session, and they hold no NAS data.
        if url.path=='/manifest.webmanifest':
            return self.reply(200,json.dumps(manifest()).encode(),'application/manifest+json')
        if url.path in STATIC:
            name,mime=STATIC[url.path]
            try:return self.reply(200,(ROOT/name).read_bytes(),mime)
            except OSError:return self.reply(404)
        if url.path=='/api/update-progress':
            # No session here: the restart signs the owner out while they watch.
            # The id is the random request number only that owner was given.
            key=query.get('id',[''])[0]
            if not re.fullmatch('[0-9a-f]{32}',key):return self.reply(404)
            try:data=(CONTROL/'out'/('progress-'+key+'.json')).read_bytes()
            except OSError:return self.response(step='wait',percent=2)
            return self.reply(200,data,'application/json')
        if url.path=='/auth/callback': return self.callback(query)
        if url.path not in ('/','/api/status','/login','/api/history'):return self.reply(404)
        with closing(db()) as c: profile=active_profile(self.getcookie(SID),c)
        if not profile:
            if url.path in ('/api/status','/api/history'):return self.reply(401)
            msg='로그인 시간이 만료됐습니다. 다시 로그인하세요.' if 'expired' in query else '접근이 허용되지 않은 계정입니다.' if 'denied' in query else '인증에 실패했습니다. 다시 로그인하세요.' if 'failed' in query else ''
            return self.login(msg)
        if url.path=='/api/history':
            if profile['role'] not in ('admin','viewer'):return self.reply(403)
            try:
                days=int(query.get('days',['1'])[0])
                offset=int(query.get('offset',['0'])[0])
                if days not in (1,7,30) or offset<0 or offset*days>=365:return self.reply(400)
            except ValueError:return self.reply(400)
            headers=[('X-Orbit-User',profile['key'])]
            try:
                result=usage_report(days,offset,profile['role']=='admin',int(time.time()))
                return self.reply(200,json.dumps(result,separators=(',',':')).encode(),'application/json',headers)
            except (ValueError,sqlite3.Error,OSError):return self.reply(503,headers=headers)
        if url.path=='/api/status': return self.status_data(profile['role'],profile['key'])
        info=device_info()
        page=(ROOT/'home.html').read_text().replace('{{version}}',app_version()).replace('{{dsm}}',DSM_URL).replace('{{model}}',info['model']).replace(
            '{{volcount}}',str(len(info['volumes']))).replace('{{product}}',product_style(info['model'],info['bays']))
        for i,n in enumerate(info['volumes']):
            page=page.replace('{{vol%d}}'%(i+1),str(n))
        data=branded(page.replace('{{vol1}}','1').replace('{{vol2}}','2')).replace('{{account}}',html.escape(json.dumps(profile)))
        return self.reply(200,data.encode(),'text/html')
    def status_data(self,role,key):
        headers=[('X-Orbit-User',key)]
        if role not in ('admin','viewer'): return self.reply(200,b'{}','application/json',headers)
        try:
            payload=json.loads(Path('/data/status.json').read_bytes())
            if abs(time.time()-payload['time'])<45:
                payload.update(host_metrics())
                # "storage" is the second volume; a NAS with one volume has none.
                second=payload.pop('volume2',None)
                payload['storage']=second if len(device_info()['volumes'])>1 else None
                payload['dsm']=dsm_status(time.time())
                payload['app']=app_status(time.time()) if role=='admin' else None
                payload['health']=health_snapshot(role=='admin')
                if role=='viewer':payload['containers']=None
                add_projects(payload.get('containers'))
                return self.reply(200,json.dumps(payload).encode(),'application/json',headers)
        except (OSError,ValueError,KeyError):pass
        return self.reply(503,json.dumps(dict(health=health_snapshot(role=='admin'))).encode(),'application/json',headers)
    do_HEAD=do_GET
# Orbit Hub health monitor. Keep the last confirmed state through gaps in telemetry.
health_file=Path('/tmp/orbit-health.json')
health_lock=threading.RLock()
defaults=dict(cpu=[80,95],memory=[85,95],volume1=[80,90],storage=[80,90],temp=[75,85],minutes=5,required=[],ignore=[])
health=dict(config=defaults,active={},events=[],seq=0)
timers={}
sensors={}
def check_limits(cfg):
    if type(cfg)!=dict or set(cfg)!=set(defaults):raise ValueError
    for k,v in cfg.items():
        if k in ('required','ignore'):
            if type(v)!=list or len(v)>512 or any(type(n)!=str or not re.fullmatch('[a-zA-Z0-9_.-]{1,255}',n) for n in v):raise ValueError
        elif k=='minutes':
            if type(v)!=int or not 1<=v<=60:raise ValueError
        elif type(v)!=list or len(v)!=2 or any(type(n)!=int for n in v) or not 1<=v[0]<v[1]<=100:raise ValueError
    if set(cfg['required']) & set(cfg['ignore']):raise ValueError
    return cfg

def save_health():
    tmp=health_file.with_suffix('.tmp')
    tmp.write_text(json.dumps(health,separators=(',',':')))
    tmp.replace(health_file)

def protection(now):
    out={'at':now,'security':None,'tasks':None,'blocked':None,'sample':None}
    try:
        with closing(db()) as c:
            rows=c.execute("SELECT at,source,result FROM events WHERE at BETWEEN ? AND ? ORDER BY id DESC",(now-86400,now)).fetchall()
        log=[dict(at=t,source=s,result=r) for t,s,r in rows if s in ('Hub','DSM') and r in ('성공','실패','거부','인증 실패')]
        failed=[v for v in log if v['result']!='성공']
        out['security']=dict(success=len(log)-len(failed),failed=len(failed),recent=sum(x['at']>now-600 for x in failed),events=log[:10],limited=len(rows)>=500)
    except sqlite3.Error:pass
    try:
        obj=json.loads(host_file('ops.json').read_bytes())
        t=int(obj['at'])
        out['sample']=t
        if not -60<=now-t<=900:return out
        if type(obj.get('blocked'))==int and obj['blocked']>=0:out['blocked']=obj['blocked']
        tasks=[]
        for item in obj['tasks']:
            name=str(item['name'])[:80]
            state=str(item['result']).lower()
            start=int(item.get('start') or 0)
            end=int(item.get('end') or 0)
            if not 0<start<=now+60:start=0
            if not start<=end<=now+60:end=0
            status='실패' if state in ('fail','failed','error') else '중단' if state in ('interrupt','interrupted','cancel','cancelled','partial','warning') else '성공' if state in ('done','success','succeeded') and (start or end) else '확인 필요'
            if status=='성공' and name in ('Synology Photo','사진 백업') and now-(end or start)>172800:status='지연'
            tasks.append(dict(name=name,status=status,start=start,end=end))
        out['tasks']=tasks
    except (OSError,ValueError,KeyError,TypeError,AttributeError,OverflowError):pass
    return out

def protection_notes(o,note):
    s=o['security']
    if s:
        note('ops:login',2 if s['recent']>=10 else int(s['recent']>=5),'로그인 실패 반복','Orbit Hub에서 최근 10분간 인증 실패 또는 거부가 반복되었습니다.','보안 모니터에서 로그인 이력을 확인하세요.')
    tasks=o['tasks']
    if tasks is not None:
        level=max([2 if x['status']=='실패' else int(x['status']!='성공') for x in tasks],default=1)
        note('ops:backup',level,'백업 점검 필요','Hyper Backup 작업 결과 또는 최근 백업 시각을 확인하세요.','백업 모니터에서 해당 작업을 확인하세요.')
    if o['sample'] or tasks is not None or health.get('ops_seen'):
        health['ops_seen']=True
        note('ops:feed',int(tasks is None),'백업 수집 지연','최신 Hyper Backup 기록을 읽지 못했습니다.','DSM 작업 스케줄러의 Orbit Agent를 확인하세요.')


def hardware():
    def read(path):
        try:return path.read_text().strip()
        except OSError:return ''
    raids={p.parent.parent.name:int(v) for p in Path('/sys/block').glob('md*/md/degraded') if (v:=read(p)).isdigit()}
    disks={p.parent.parent.name:v for p in Path('/sys/block').glob('*/device/state') if re.fullmatch(r'(sd[a-z]+|sata[0-9]+|sas[0-9]+)',p.parent.parent.name) and (v:=read(p))}
    temps=[]
    for p in Path('/sys/class/hwmon').glob('hwmon*'):
        if read(p/'name') in ('coretemp','k10temp'):
            temps.extend(int(v)/1000 for f in p.glob('temp*_input') if (v:=read(f)).isdigit() and 0<int(v)<130000)
    return dict(raid=raids,disk=disks,temp=max(temps,default=None))


def read_smart(now):
    path=host_file('smart.txt')
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size>65536:return {}
        rows=path.read_text(errors='replace').splitlines()
        ts=int(rows[0])
        if rows[-1]!='end' or not -10<=now-ts<=750:return {}
    except (ValueError,OSError,IndexError):return {}
    result={}
    for part in re.split(r'(?m)^drive ', '\n'.join(rows))[1:]:
        slot,_,body=part.partition('\n')
        if not re.fullmatch(r'[1-9]\d?',slot):continue
        info=dict(time=ts,attrs={},status='unknown',test='unknown',errors=None)
        result[slot]=info
        if re.search(r'\b(STANDBY|SLEEP)\b',body):
            info['status']='sleep'
            continue
        m=re.search(r'(?im)^SMART (?:overall.*?|Health.*?)\s*:\s*(PASSED|OK|FAIL\w*)',body)
        if m:info['status']='failed' if m[1].upper().startswith('FAIL') else 'passed'
        for line in body.splitlines():
            f=line.split()
            if len(f)>=10 and f[0] in ('5','9','12','184','187','188','190','194','197','198','199','200') and f[9].isdigit():
                info['attrs'][f[0]]=int(f[9])
                if f[8]=='FAILING_NOW':info['status']='failed'
            if line.startswith('No Errors Logged'):info['errors']=0
            err=re.match(r'ATA Error Count:\s*(\d+)',line)
            if err:info['errors']=int(err[1])
            if line.startswith('No self-tests'):info['test']='none'
            if re.match(r'^#\s*1\s',line):
                for word,state in [('completed without error','passed'),('failure','failed'),('failed','failed'),('aborted','aborted'),('interrupted','aborted'),('in progress','running')]:
                    if word in line.lower():
                        info['test']=state
                        break
                age=re.search(r'\d+%\s+(\d+)',line)
                if age:info['testHour']=int(age[1])
    return result

def smart_alerts(now,note):
    rows=read_smart(now)
    snapshots=health.setdefault('smart',{})
    output={}
    # Every bay that reports, plus bays seen before, so that a vanished disk is still noticed.
    for slot in sorted(set(rows)|set(snapshots),key=int):
        key='smart:'+slot
        title='디스크 '+slot+' · S.M.A.R.T.'
        row=rows.get(slot,dict(status='missing',attrs={},test='unknown'))
        prev=snapshots.get(slot,{})
        a=row['attrs']
        sleep=row['status']=='sleep'
        complete=row['status']=='passed' and all(k in a for k in ('5','197','198'))
        output[slot]=dict(row,last=prev if sleep or row['status']=='missing' else None)
        note(key+':read',0 if sleep or complete or row['status']=='failed' else 1,title+' 수집',
             '절전 중' if sleep else '진단 파일 지연' if row['status']=='missing' else '진단 수신' if complete or row['status']=='failed' else '일부 진단값 미수신',
             'DSM 작업 스케줄러의 Orbit Agent와 드라이브 지원 항목을 확인하세요.')
        if sleep or row['status']=='missing':continue
        issues=[]
        if row['status']=='failed':issues.append('건강 상태 실패')
        for num,label in [('197','보류 섹터'),('198','복구 불가 섹터')]:
            if a.get(num):issues.append(label+' '+str(a[num]))
        level=2 if issues else 0
        if a.get('5'):
            issues.append('재할당 섹터 '+str(a['5']))
            level=max(1,level)
        old=health['active'].get(key,{})
        if complete or level>=max(1,old.get('level',0)):
            note(key,level,title,' · '.join(issues) or '주요 진단 항목 정상','중요 데이터를 먼저 백업하고 DSM 저장소 관리자에서 드라이브 상태와 교체 필요성을 확인하세요.')
        if row['test'] in ('failed','passed'):
            note(key+':test',2 if row['test']=='failed' else 0,title+' 자체 검사',
                 '최근 자체 검사 실패' if row['test']=='failed' else '최근 자체 검사 통과','백업을 확인하고 DSM 저장소 관리자에서 자체 검사 기록을 확인하세요.')
        if complete:
            if prev and prev.get('time')!=row['time']:
                for num,label in [('199','전송 CRC 오류'),('187','보고된 복구 불가 오류')]:
                    base=prev['attrs'].get(num)
                    if base is not None and num in a:
                        diff=a[num]-base
                        if diff>0 or (key+':'+num in health['active'] and diff==0):
                            note(key+':'+num,int(diff>0),title,label+(' '+str(diff)+'건 증가' if diff else ' 추가 발생 없음'),'DSM에서 드라이브 연결과 오류 이력을 확인하세요.')
            snapshots[slot]=row
    sensors['smart']=output

def assess(d,now,hw):
    active=health['active']
    cfg=health['config']
    def note(k,level,title,reason,advice):
        prev=active.get(k)
        if (prev or {}).get('level',0)==level:return
        health['seq']+=1
        item=dict(id=health['seq'],key=k,level=level,title=title,reason=reason,advice=advice,time=now,start=prev['start'] if prev else now)
        if level:active[k]=item
        else:active.pop(k)
        health['events'].insert(0,item)
        del health['events'][100:]
    def duration(k,on):
        if not on:
            timers.pop(k,None)
            return 0
        return now-timers.setdefault(k,now)
    def metric(k,name,x,advice):
        if x is None:return
        a,b=cfg[k]
        unit='°C' if k=='temp' else '%'
        level=2 if x>=b else 1 if x>=a else 0
        if k=='cpu':
            delay=cfg['minutes']*60
            w=duration('warn',x>=a)
            c=duration('crit',x>=b)
            previous=active.get(k,{}).get('level',0)
            level=2 if c>=delay or (previous==2 and x>=b) else 1 if w>=delay or (previous and x>=a) else 0
        note(k,level,name,f'{x:.1f}{unit} · 주의 {a}{unit} / 위험 {b}{unit}'+(f" · {cfg['minutes']}분 지속 기준" if k=='cpu' else ''),advice)
    if hw is not None:
        sensors.update(hw)
        if 'ops' in hw:protection_notes(hw['ops'],note)
        smart_alerts(now,note)
        metric('temp','CPU 온도',hw['temp'],'통풍구와 냉각 팬의 작동 상태를 확인하세요.')
        for name,n in hw['raid'].items():
            note('raid:'+name,2 if n else 0,'RAID '+name,'부족한 구성 장치 '+str(n)+'개','DSM 저장소 관리자에서 스토리지 풀 상태와 백업을 확인하세요.')
        for name,state in hw['disk'].items():
            if state in ('offline','blocked','transport-offline','running'):
                note('disk:'+name,0 if state=='running' else 2,'디스크 '+name,state,'DSM 저장소 관리자에서 드라이브 연결과 상태를 확인하세요.')
    gap=duration('feed',not d)
    note('feed',2 if gap>=120 else 1 if gap>=15 else 0,'NAS 상태 수집','상태 데이터 수신 '+('지연' if not d else '재개'),'Orbit Hub 수집 컨테이너 상태를 확인하세요.')
    if not d or d.get('cpu') is None or now-timers.get('last',now)>20:
        timers.pop('warn',None)
        timers.pop('crit',None)
    if not d:return
    timers['last']=now
    metric('cpu','CPU 사용률',d.get('cpu'),'리소스 모니터에서 CPU 사용량이 높은 프로세스를 확인하세요.')
    for k,name in [('memory','메모리'),('volume1','첫 번째 볼륨'),('storage','두 번째 볼륨')]:
        if d.get(k):
            used,total=d[k]
            metric(k,name+' 사용률',100*used/total,'실행 중인 패키지의 메모리 사용량을 확인하세요.' if k=='memory' else '저장소 관리자에서 여유 공간과 스냅샷 사용량을 확인하세요.')
    rows=d.get('containers')
    missing=not d.get('volume1') or rows is None
    wait=duration('host',missing)
    note('host',1 if wait>=15 else 0,'DSM 지표 수집','볼륨 1 또는 Docker 정보 지연' if missing else '수집 재개','DSM 작업 스케줄러에서 Orbit Agent 실행 결과를 확인하세요.')
    if rows is None:return
    states={r['name']:r['state'] for r in rows}
    for name in sorted(set(states)|set(cfg['required'])|{k[4:] for k in active if k.startswith('app:')}):
        state=states.get(name,'목록에 없음')
        level=2 if name in cfg['required'] and state!='running' else int(state in ('dead','restarting') and name not in cfg['ignore'])
        reason={'running':'실행 중','exited':'중지','dead':'오류','created':'생성됨','paused':'일시 정지','restarting':'재시작 중','removing':'삭제 중'}.get(state,state)
        note('app:'+name,level,name,'Docker · '+reason,'Container Manager에서 실행 상태와 최근 로그를 확인하세요.')

def health_snapshot(admin):
    with health_lock:
        def visible(items):return [v for v in items if admin or not v['key'].startswith(('app:','ops:'))]
        return dict(active=visible(health['active'].values()),events=visible(health['events']),**(dict(config=health['config'],sensors=dict(sensors)) if admin else {}))

# Persistent resource history. The named /tmp volume survives web restarts.
import math
HISTORY_DB=Path('/tmp/orbit-usage-v1.sqlite3')
HISTORY_KEEP=365*86400
history_lock=threading.Lock()
history_pending={}
history_clock={}
history_last_write=0
history_ok=False

def init_history():
    global history_ok
    with closing(sqlite3.connect(HISTORY_DB,timeout=2)) as con,con:
        con.execute('CREATE TABLE IF NOT EXISTS usage (kind INTEGER, bucket INTEGER, stats TEXT NOT NULL, PRIMARY KEY(kind,bucket)) WITHOUT ROWID')
        con.execute('CREATE TABLE IF NOT EXISTS progress (id INTEGER PRIMARY KEY, clocks TEXT)')
        row=con.execute('SELECT clocks FROM progress WHERE id=1').fetchone()
        if row:history_clock.update(json.loads(row[0]))
    history_ok=True

# count, sum, minimum, maximum, first, last. Merge in chronological order.
def merge_usage(target,values):
    for key,v in values.items():
        a=target.get(key)
        if a is None:target[key]=v.copy()
        else:
            a[0]+=v[0];a[1]+=v[1]
            a[2]=min(a[2],v[2]);a[3]=max(a[3],v[3]);a[5]=v[5]

def save_usage(kind,ts,key,value):
    if value is None or not math.isfinite(value) or value<0:return
    step=3600 if kind else 300
    group=history_pending.setdefault((kind,ts//step*step),{})
    merge_usage(group,{key:[1,value,value,value,value,value]})

def usage_bytes(raw):
    match=re.fullmatch(r'([0-9.]+)([KMGTPE]?)(i?)B',raw or '',re.I)
    if match:return float(match[1])*(1024 if match[3] else 1000)**(' KMGTPE'.index(match[2].upper()) if match[2] else 0)

def add_usage(d):
    ts=d['time']
    if ts>history_clock.get('system',0):
        save_usage(0,ts,'cpu',d.get('cpu'))
        for key,source in [('memory','memory'),('vol2','storage')]:
            pair=d.get(source)
            if pair and pair[1]>0:
                save_usage(0,ts,key,100*pair[0]/pair[1])
                save_usage(0,ts,key+'Bytes',pair[0])
        history_clock.setdefault('first',ts)
        history_clock['system']=ts
    pending_net=[]
    for stamp,down,up in reversed(d.get('history',[])):
        if stamp<=history_clock.get('net',0):break
        # Recover recent samples missed between collector and web polls.
        if stamp<=ts and stamp>=ts-60:
            pending_net.append((stamp,down,up))
    for stamp,down,up in reversed(pending_net):
        save_usage(0,stamp,'down',down)
        save_usage(0,stamp,'up',up)
        history_clock['net']=stamp
    stamp=d.get('measured')
    if stamp and stamp>history_clock.get('host',0):
        pair=d.get('volume1')
        if pair and pair[1]>0:
            save_usage(0,stamp,'vol1',100*pair[0]/pair[1])
            save_usage(0,stamp,'vol1Bytes',pair[0])
        for row in d.get('containers') or []:
            name=row['name']
            save_usage(1,stamp,name+':running',int(row['state']=='running'))
            if row.get('cpu'):save_usage(1,stamp,name+':cpu',float(row['cpu'].rstrip('%')))
            save_usage(1,stamp,name+':memory',usage_bytes(row.get('memory')))
        history_clock['host']=stamp

def collect_usage(d,now):
    global history_last_write,history_ok
    with history_lock:
        if not history_ok:init_history()
        if d:add_usage(d)
        if len(history_pending)>320:
            for k in sorted(history_pending,key=lambda x:x[1])[:-320]:history_pending.pop(k)
        if not history_pending or now-history_last_write<60:return
        with closing(sqlite3.connect(HISTORY_DB,timeout=2)) as con,con:
            for (kind,ts),values in history_pending.items():
                row=con.execute('SELECT stats FROM usage WHERE kind=? AND bucket=?',(kind,ts)).fetchone()
                stats=json.loads(row[0]) if row else {}
                merge_usage(stats,values)
                con.execute('INSERT OR REPLACE INTO usage VALUES(?,?,?)',(kind,ts,json.dumps(stats,separators=(',',':'))))
            con.execute('INSERT OR REPLACE INTO progress VALUES(1,?)',(json.dumps(history_clock),))
            if now//3600!=history_last_write//3600:
                for kind in (0,1):con.execute('DELETE FROM usage WHERE kind=? AND bucket<?',(kind,now-HISTORY_KEEP))
        history_pending.clear()
        history_last_write=now

def usage_report(days,offset,admin,now):
    step={1:300,7:3600,30:21600}[days]
    # Align the boundaries to full hours for consistent Docker comparisons.
    hour=now//3600*3600
    end=hour+3600-offset*days*86400
    start=end-days*86400
    with history_lock:
        if not history_ok or (history_pending and now-history_last_write>180):raise sqlite3.OperationalError('history unavailable')
        with closing(sqlite3.connect(HISTORY_DB,timeout=2)) as con:
            first=con.execute('SELECT min(bucket) FROM usage WHERE kind=0').fetchone()[0]
            rows=con.execute('SELECT kind,bucket,stats FROM usage WHERE kind IN (0,?) AND bucket>=? AND bucket<? ORDER BY kind,bucket',(int(admin),start,end)).fetchall()
        pending={k:{x:v.copy() for x,v in a.items()} for k,a in history_pending.items() if (admin or not k[0]) and start<=k[1]<end}
        saved=history_last_write
        latest=history_clock.get('system')
        first=max(first or 0,history_clock.get('first',0)) or None
    groups={}
    totals={}
    docker={}
    def include(kind,t,values):
        if kind:
            merge_usage(docker,values)
        else:
            merge_usage(totals,values)
            merge_usage(groups.setdefault((t-start)//step,{}),values)
    for kind,t,raw in rows:
        values=json.loads(raw)
        merge_usage(values,pending.pop((kind,t),{}))
        include(kind,t,values)
    for (kind,t),values in sorted(pending.items()):include(kind,t,values)
    def summary(v):return [v[1]/v[0],v[3],v[2],v[4],v[5],v[0]]
    report=dict(start=start,end=min(now,end),step=step,previous=start>now-HISTORY_KEEP and bool(first and first<start),
                first=first,latest=latest,saved=saved,totals={k:summary(v) for k,v in totals.items()},
                points=[[start+i*step,{k:[round(v[1]/v[0],4),v[3]] for k,v in group.items() if not k.endswith('Bytes')}] for i,group in sorted(groups.items())])
    if admin:
        apps={}
        for key,v in docker.items():
            name,metric=key.rsplit(':',1)
            apps.setdefault(name,{})[metric]=summary(v)
        report['apps']=apps
    return report

def watch_health():
    tick=0
    saved=None
    while True:
        try:
            now=int(time.time())
            try:
                d=json.loads(Path('/data/status.json').read_bytes())
                if abs(now-d['time'])>=45:d=None
                else:d.update(host_metrics())
            except (OSError,ValueError,KeyError):d=None
            try:collect_usage(d,now)
            except Exception as exc:print('usage history:',type(exc).__name__,flush=True)
            try:hw=dict(hardware(),ops=protection(now)) if tick%6==0 else None
            except OSError:hw=None
            with health_lock:
                assess(d,now,hw)
                version=(health['seq'],tuple(x['time'] for x in health.get('smart',{}).values()))
                if saved!=version:
                    save_health()
                    saved=version
                events,seq=list(health['events']),health['seq']
            if push_service:
                push_service.publish(events,seq)
                info=dsm_status(now)
                if info and info['available']:
                    # Once per new version; without a version name, once per installed version.
                    name=info['latest'] or 'DSM '+info['version']+' 이후'
                    push_service.announce('dsm',name,dict(title='DSM 새 업데이트',
                        body=push.clip((info['latest'] or '새 버전')+' · 현재 '+info['version'],200),tag='dsm-update'))
                announce_app(now)
                announce_images()
            tick+=1
        except Exception as exc:print('health monitor:',type(exc).__name__,flush=True)
        time.sleep(5)

if __name__=='__main__':
    os.umask(0o077)
    init_accounts()
    if health_file.exists():
        try:
            state=json.loads(health_file.read_bytes())
            check_limits(state['config'])
            health.update(state)
        except (ValueError,OSError,KeyError,TypeError):print('health state unavailable',flush=True)
    if push:
      try:
        push_service=push.Push(PUSH_FILE,SITE,push_role,ssl.create_default_context(cafile=certifi.where()))
        threading.Thread(target=push_service.run,daemon=True).start()
      except (OSError,ValueError,KeyError,TypeError):print('push unavailable',flush=True)
    threading.Thread(target=watch_health,daemon=True).start()
    if not BRAND_FILE.exists():
        try:
            save_brand(BRAND_DEFAULT)
            print('Brand storage initialized',flush=True)
        except OSError:
            print('Brand storage unavailable',flush=True)
    ThreadingHTTPServer(('0.0.0.0',8080),Web).serve_forever()
