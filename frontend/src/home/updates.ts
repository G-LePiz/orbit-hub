// Update screen: one place for "up to date", "ready to install" and "scheduled".
const UPDATE_ART =
  '<svg viewBox="0 0 400 176" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="upP" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8ff0d6"/><stop offset=".5" stop-color="#8fb4ff"/><stop offset="1" stop-color="#1f5fd8"/></linearGradient><linearGradient id="upR" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#14b89a" stop-opacity="0"/><stop offset=".55" stop-color="#14b89a"/><stop offset="1" stop-color="#1f5fd8"/></linearGradient></defs><ellipse class="up-ring" cx="200" cy="96" rx="170" ry="38" fill="none" stroke="url(#upR)" stroke-width="5" stroke-linecap="round" transform="rotate(-13 200 96)" opacity=".45"/><circle class="up-planet" cx="200" cy="88" r="58" fill="url(#upP)"/><path d="M34.36 134.24A170 38 -13 0 0 365.64 57.76" fill="none" stroke="url(#upR)" stroke-width="7" stroke-linecap="round"/><circle class="up-moon" r="8" fill="#1f5fd8"><animate attributeName="opacity" dur="3.2s" repeatCount="indefinite" values="0;1;1;0" keyTimes="0;.18;.86;1"/><animateMotion dur="3.2s" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keySplines=".45 0 .35 1" path="M34.36 134.24A170 38 -13 0 0 365.64 57.76"/></circle></svg>'
function openUpdate() {
  openBox('소프트웨어 업데이트', '')
  const info = appInfo,
    available = !!info?.available
  const hero = make('div', 'up-hero', null, detail)
  hero.innerHTML = UPDATE_ART
  if (entryReduced.matches) {
    const moon = hero.querySelector('.up-moon')
    moon.replaceChildren()
    moon.setAttribute('cx', String(372))
    moon.setAttribute('cy', String(58))
  }
  make(
    'span',
    'up-name',
    'Orbit Hub ' + shortVer(available ? info.latest : info?.current || '{{version}}'),
    detail,
  )
  const scheduled =
    available && info.scheduled
      ? new Date(info.scheduled * 1000).toLocaleString('ko-KR', {
          month: 'long',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
      : ''
  make(
    'span',
    'up-state',
    !available ? '최신 버전입니다' : scheduled ? '설치가 예약됐습니다' : '업데이트 설치 준비 완료',
    detail,
  )
  make(
    'p',
    'up-note',
    !available
      ? '새 버전은 자동으로 확인합니다. 지금 바로 확인할 수도 있습니다.'
      : (scheduled
          ? scheduled + '에 자동으로 설치합니다. '
          : info.held
            ? '이 버전은 자동으로 설치하지 않습니다. '
            : info.auto
              ? '새 파일을 받아 새벽 설치를 예약하는 중입니다. '
              : '') +
          '설치하는 1~2분 동안 대시보드가 다시 켜지며, 다시 로그인해야 합니다. NAS는 재부팅되지 않습니다.',
    detail,
  )
  const changes = make('div', 'up-changes', null, detail)
  if (available) {
    newChanges(info, changes)
    const more = make('button', 'up-more', '업데이트 내용 모두 보기', detail)
    more.type = 'button'
    more.onclick = () => {
      changeList(changes, info.history || [])
      more.remove()
    }
  }
  const message = make('p', 'up-note', '', detail)
  message.setAttribute('role', 'status')
  const actions = make('div', 'up-actions', null, detail)
  const button = (id, label, main, run) => {
    const b = make('button', main ? 'main' : '', label, actions)
    b.type = 'button'
    b.id = id
    b.onclick = () => run(b)
  }
  if (!available) button('checkNow', '업데이트 확인', true, (b) => checkUpdate(b, message))
  else {
    if (scheduled)
      button('unschedule', '예약 취소', false, (b) => scheduleUpdate(b, message, 'unschedule'))
    else button('schedule', '설치 예약', false, (b) => scheduleUpdate(b, message, 'schedule'))
    button('appGo', '지금 설치', true, (b) => appUpdate(b, message))
  }
}
$('#appUpdate').onclick = openUpdate
// Sends one request and returns the NAS's answer, or null if none came.
async function askNas(command, message) {
  const { id } = await controlCall('run', { command })
  for (const end = Date.now() + 90000; Date.now() < end && message.isConnected;) {
    await new Promise((done) => setTimeout(done, 1500))
    const r = await controlCall('result', { id })
    if (!r.pending) return r
  }
  return null
}
// The NAS publishes its new state a moment after it answers.
async function refreshApp(done) {
  for (let i = 0; i < 10; i++) {
    const s = await (await fetch('/api/status', { cache: 'no-store' })).json()
    if (s.app) {
      paintApp(s.app)
      if (done(s.app)) return
    }
    await new Promise((next) => setTimeout(next, 1500))
  }
}
async function checkUpdate(button, message) {
  button.disabled = true
  message.textContent = '확인하는 중…'
  try {
    const r = await askNas('check', message)
    if (!r) message.textContent = '응답이 없습니다. NAS의 실행 작업이 켜져 있는지 확인하세요.'
    else {
      const found = r.message.startsWith('새 버전')
      await refreshApp((app) => app.available || !found)
      if (!message.isConnected) return
      if (appInfo?.available) return openUpdate()
      message.textContent = r.message
    }
  } catch (err) {
    message.textContent = err.message
  }
  button.disabled = false
}
async function scheduleUpdate(button, message, command) {
  if (
    command === 'schedule' &&
    !(await ask(
      '설치를 예약할까요?',
      '오늘 밤(새벽 3시)에 자동으로 설치합니다. 예약은 언제든 취소할 수 있습니다.',
      '예약',
    ))
  )
    return
  button.disabled = true
  message.textContent = '요청하는 중…'
  try {
    const r = await askNas(command, message)
    if (r?.ok) {
      await refreshApp((app) => !!app.scheduled === (command === 'schedule'))
      if (message.isConnected) return openUpdate()
    }
    message.textContent = r ? r.message : '응답이 없습니다. 잠시 후 다시 확인하세요.'
  } catch (err) {
    message.textContent = err.message
  }
  button.disabled = false
}
const roleLabel = { admin: '관리자', user: '일반 사용자', viewer: '조회 전용' }
const accountError = (msg) => {
  const el = $('#acctError')
  if (el) el.textContent = msg
}
