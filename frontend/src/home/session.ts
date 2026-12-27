function $<K extends keyof HTMLElementTagNameMap>(s: K): HTMLElementTagNameMap[K]
function $(
  s:
    | '#enabled'
    | '#useLocal'
    | '#useDsm'
    | '#memberName'
    | '#tempPass'
    | '#detail input'
    | '#company'
    | '#tint'
    | '#logoUpload',
): HTMLInputElement
function $(s: '#dbRange' | '#access' | '#traffic select'): HTMLSelectElement
function $(
  s:
    | '#noLogo'
    | '#restore'
    | '#dbSave'
    | '#histNext'
    | '#histPrev'
    | '#histNow'
    | '#schedule'
    | '#unschedule'
    | '#appUpdate'
    | '#dsmUpdate',
): HTMLButtonElement
function $(
  s: '#branding' | '#limits' | '#acct form' | '#dbOptions' | '#detail form',
): HTMLFormElement
function $(s: '#histApps tbody'): HTMLTableSectionElement
function $(s: '#detail a'): HTMLAnchorElement
function $(s: string): HTMLElement
function $(s: string) {
  return document.querySelector<HTMLElement>(s)
}
const dlg = $('dialog'),
  detail = $('#detail')
const account: SessionProfile = JSON.parse(
  document.querySelector<HTMLMetaElement>('meta[name="orbit"]').content,
)
const admin = account.role === 'admin',
  viewer = account.role === 'viewer',
  monitoring = admin || viewer
const canUseMenu = (menu: 'statistics' | 'timeline') =>
  admin || (viewer && (account.menus?.includes(menu) ?? true))
if (viewer) {
  document.body.classList.add('viewer')
  $('#docker').hidden = true
  $('#edit').hidden = true
}
const storageName = 'air:' + account.key + ':'
function loadPref(k: string) {
  try {
    const value = localStorage.getItem(storageName + k)
    if (value !== null) return value
    if (admin && account.migrate) {
      const old = localStorage.getItem(k)
      if (old !== null) {
        localStorage.setItem(storageName + k, old)
        localStorage.removeItem(k)
        return old
      }
    }
  } catch {}
  return null
}
function savePref(k, v) {
  localStorage.setItem(storageName + k, v)
}
let leavingHub = false
function beginSignOut() {
  if (leavingHub) return
  leavingHub = true
  if (entryReduced.matches || !document.body.animate) return
  const dark = document.body.classList.contains('dark')
  try {
    sessionStorage.setItem('orbitHub.exit.v1', JSON.stringify({ at: Date.now(), dark }))
  } catch {}
  const veil = document.createElement('div')
  veil.id = 'orbitDeparture'
  veil.setAttribute('role', 'status')
  const label = document.createElement('span')
  label.textContent = '로그아웃 중…'
  veil.append(transitionEmblem('out'), label)
  document.body.append(veil)
  if (dlg.open) dlg.close()
  veil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 235, easing: entryEase })
  veil.firstElementChild.animate(
    [
      { opacity: 0, transform: 'scale(.66) rotate(-12deg)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 320, easing: entryEase },
  )
}
detail.addEventListener('submit', (e) => {
  if (
    !(e.target instanceof HTMLFormElement) ||
    !e.target.matches('form[action="/logout"]') ||
    e.defaultPrevented
  )
    return
  if (leavingHub) {
    e.preventDefault()
    return
  }
  beginSignOut()
})
function expired() {
  if (!leavingHub && !window.hubUpdating) location.replace('/?expired=1')
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
function sessionCheck(r) {
  if (r.status === 503) {
    if (r.headers.get('X-Orbit-Database') === 'offline') location.replace('/')
    throw Error('unavailable')
  }
  if (r.status === 401 || r.status === 403 || r.headers.get('X-Orbit-User') !== account.key) {
    expired()
    throw Error('session')
  }
}
const profile = document.getElementById('profile')
profile.querySelector('b').textContent = account.name[0].toUpperCase()
profile.querySelector('span').textContent = account.name
profile.onclick = () => {
  openBox(
    '내 계정',
    '<p></p><div class="row"><span>접근 권한</span><b>' +
      roleLabel[account.role] +
      '</b></div><div class="row"><span>로그인 만료</span><b>' +
      new Date(account.until * 1000).toLocaleString('ko-KR') +
      '</b></div><p>앱 배치와 테마는 이 브라우저에서 계정별로 저장됩니다. 로그아웃하면 Orbit Hub 세션만 종료됩니다.</p><div class="up-actions"><button class="main" form="logoutForm">로그아웃</button></div><form id="logoutForm" method="post" action="/logout"></form>',
  )
  detail.querySelector('p').textContent =
    account.name + (account.local ? ' · Orbit Hub' : ' · Synology DSM')
  const sessionsLink = make('button', 'st-row', '로그인 세션 관리 ›')
  sessionsLink.id = 'mySessions'
  sessionsLink.onclick = () => sessionPanel()
  detail.querySelector('.up-actions').before(sessionsLink)
  if (account.local)
    detail
      .querySelector('.up-actions')
      .insertAdjacentHTML(
        'afterbegin',
        '<button type="button" onclick="changePass()">비밀번호 변경</button>',
      )
}
if (!monitoring) {
  document.querySelector<HTMLElement>('#docker').hidden = true
  document.querySelector<HTMLElement>('.metrics').hidden = true
  document.querySelector<HTMLElement>('#traffic').hidden = true
  document.querySelector<HTMLElement>('#sky>span').hidden = true
  document.querySelector<HTMLElement>('.columns').style.gridTemplateColumns = '1fr'
}
