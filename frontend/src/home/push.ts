// Web push: each device turns its own NAS alerts on or off.
const pushSupported =
  window.isSecureContext &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window
const appleMobile =
  /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
async function pushCall(action, extra = {}) {
  const r = await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...extra }),
    signal: AbortSignal.timeout(20000),
  })
  if (r.status === 401) {
    expired()
    throw Error('다시 로그인하세요.')
  }
  if (!r.ok)
    throw Error(
      r.status === 429
        ? '잠시 후 다시 시도하세요.'
        : r.status === 502
          ? '푸시 서버로 보내지 못했습니다. 알림을 껐다가 다시 켜 보세요.'
          : '서버에서 처리하지 못했습니다. 잠시 후 다시 시도하세요.',
    )
  return r.status === 204 ? {} : r.json()
}
const pushKeyBytes = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
async function pushDevice() {
  const reg = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  return reg.pushManager
}
async function pushEnable(level) {
  const manager = await pushDevice(),
    { key } = await pushCall('key'),
    bytes = pushKeyBytes(key)
  let sub = await manager.getSubscription()
  const old = sub?.options.applicationServerKey
  if (old && String(new Uint8Array(old)) !== String(bytes)) {
    await sub.unsubscribe()
    sub = null
  }
  sub ||= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes })
  const { endpoint, keys } = sub.toJSON()
  await pushCall('subscribe', { endpoint, p256dh: keys.p256dh, auth: keys.auth, level })
  savePref('orbitPush', String(level))
}
async function pushCurrent() {
  const sub = await (await pushDevice()).getSubscription()
  if (!sub || Notification.permission !== 'granted') return { sub, level: null }
  return { sub, level: (await pushCall('status', { endpoint: sub.endpoint })).level }
}
function pushSettings() {
  openBox(
    '휴대폰 알림',
    '<p>대시보드를 닫아 두어도 NAS에 문제가 생기거나 해결되면 이 기기로 알려드립니다. 기기마다 따로 켜고 끕니다.</p><div id="pushBody"></div><p id="pushMsg" role="status"></p>',
  )
  noteBack()
  pushPaint()
}
async function pushPaint(note = '') {
  const box = $('#pushBody'),
    msg = $('#pushMsg')
  if (!box) return
  msg.textContent = note
  const say = (text) => {
    const p = document.createElement('p')
    p.textContent = text
    box.replaceChildren(p)
  }
  if (appleMobile && !installed)
    return say(
      '아이폰·아이패드는 Safari의 공유 버튼에서 "홈 화면에 추가"를 한 뒤, 홈 화면의 아이콘으로 열어야 알림을 켤 수 있습니다. (iOS 16.4 이상)',
    )
  if (!pushSupported) return say('이 브라우저는 웹 푸시를 지원하지 않습니다.')
  if (Notification.permission === 'denied')
    return say(
      '이 기기에서 알림이 차단되어 있습니다. 브라우저 또는 기기의 알림 설정에서 허용해 주세요.',
    )
  if (!box.firstChild) say('확인하는 중…')
  try {
    const { sub, level } = await pushCurrent()
    if (!box.isConnected) return
    box.innerHTML =
      '<div class="options" role="group" aria-label="알림 받을 단계"><button data-level="1">주의와 위험</button><button data-level="2">위험만</button></div><div class="row"></div>'
    const chosen = level || Number(loadPref('orbitPush')) || 1,
      row = box.lastElementChild
    const run = async (task, done) => {
      box.inert = true
      msg.textContent = '처리 중…'
      try {
        await task()
        await pushPaint(done)
        box.inert = false
      } catch (err) {
        if (box.isConnected) {
          box.inert = false
          msg.textContent =
            err.name === 'NotAllowedError' ? '알림 권한이 허용되지 않았습니다.' : err.message
        }
      }
    }
    const button = (text, cls, click) => {
      const b = document.createElement('button')
      b.className = cls
      b.textContent = text
      b.onclick = click
      row.append(b)
    }
    let pick = chosen
    box.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((b) => {
      const n = +b.dataset.level
      b.setAttribute('aria-pressed', String(n === pick))
      b.onclick = () => {
        pick = n
        box
          .querySelectorAll<HTMLButtonElement>('[data-level]')
          .forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.level === pick)))
        if (level) run(() => pushEnable(pick), '알림 단계를 저장했습니다.')
      }
    })
    if (level) {
      button('테스트 알림 보내기', 'save', () =>
        run(() => pushCall('test', { endpoint: sub.endpoint }), '테스트 알림을 보냈습니다.'),
      )
      button('이 기기 알림 끄기', 'link', () =>
        run(async () => {
          await pushCall('unsubscribe', { endpoint: sub.endpoint })
          await sub.unsubscribe()
          savePref('orbitPush', '')
        }, '알림을 껐습니다.'),
      )
    } else {
      button('이 기기에서 알림 받기', 'save', () =>
        run(async () => {
          // Ask first: Safari only allows the prompt directly after the tap.
          if ((await Notification.requestPermission()) !== 'granted')
            throw Error('알림 권한이 허용되지 않았습니다.')
          await pushEnable(pick)
        }, '알림을 켰습니다.'),
      )
    }
  } catch (err) {
    if (box.isConnected) say('알림 설정을 불러오지 못했습니다. 잠시 후 다시 시도하세요.')
  }
}
// Restore this device's alerts after a logout or an account change on the server.
if (
  monitoring &&
  pushSupported &&
  Notification.permission === 'granted' &&
  Number(loadPref('orbitPush'))
) {
  pushCurrent()
    .then(({ level }) => {
      if (!level) return pushEnable(Number(loadPref('orbitPush')))
    })
    .catch(() => {})
}
