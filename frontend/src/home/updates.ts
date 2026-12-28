// Update screen: one place for "up to date", "ready to install" and "scheduled".
function updateRings(front: boolean) {
  return [15, -15]
    .map((angle) => {
      const color = angle > 0 ? 'var(--up-blue)' : 'var(--up-green)'
      return `<g class="up-rail" style="transform:rotate(${angle}deg);transform-origin:200px 110px"><path d="M38 110a162 40 0 0 ${front ? 0 : 1} 324 0" stroke="${color}" stroke-width="${front ? 3.8 : 2.7}" opacity="${front ? 1 : 0.62}" fill="none"/><path class="up-meter" data-half="${front === angle < 0 ? 0 : 1}" d="M${front ? 362 : 38} 110a162 40 0 0 1 ${front ? -324 : 324} 0" fill="none" pathLength="1" stroke-dasharray="1 1" stroke-linecap="round" stroke-width="4.7" stroke="${color}"/><g class="up-dot" data-front="${front}" data-blue="${angle > 0}"><circle r="14" fill="${color}" opacity=".18"/><circle r="7.2" fill="${color}" stroke="#edffff" stroke-width="1.5"/></g></g>`
    })
    .join('')
}
const UPDATE_ART = `<svg viewBox="0 0 400 220" aria-hidden="true">
<defs>
<radialGradient id="pOrbitUpdate" cx=".19" cy=".07" r="1.05">
<stop stop-color="#e0fffb"/>
<stop offset=".26" stop-color="#79e9e4"/>
<stop offset=".6" stop-color="#62a4ff"/>
<stop offset=".91" stop-color="#305be2"/>
<stop offset="1" stop-color="#213899"/>
</radialGradient>
<radialGradient id="gOrbitUpdate">
<stop stop-color="#77dffe" stop-opacity=".68"/>
<stop offset="1" stop-color="#75cbff" stop-opacity="0"/>
</radialGradient>
</defs>
<circle cx="200" cy="110" class="glow" r="110" fill="url(#gOrbitUpdate)"/>
<g fill="currentColor" opacity=".75">
<circle cx="60" cy="58" r="1.6"/>
<circle cx="110" cy="33" r="1"/>
<circle cx="345" cy="148" r="1.6"/>
<circle cx="270" cy="35" r="1.4"/>
</g>
<circle class="wave" cx="200" cy="110" r="62" fill="none" stroke="currentColor" stroke-width="2"/>${updateRings(false)}<circle cx="200" cy="110" r="61" fill="url(#pOrbitUpdate)"/>
<g class="up-success" fill="none" stroke="#fff" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round">
<path class="tick" pathLength="1" stroke-dasharray="1 1" d="M177 106l15 15 31-32"/>
</g>${updateRings(true)}<defs>
<linearGradient id="glassOrbitUpdate" x2="0" y2="1">
<stop stop-color="#163e76" stop-opacity=".76"/>
<stop offset="1" stop-color="#0a265d" stop-opacity=".87"/>
</linearGradient>
</defs>
<g class="up-percent" font-family="Segoe UI, sans-serif" style="font-variant-numeric:tabular-nums">
<rect x="159" y="86" width="82" height="42" rx="21" fill="#0b3670" opacity=".16"/>
<rect x="159" y="84" width="82" height="42" rx="21" fill="url(#glassOrbitUpdate)" stroke="#fff" stroke-opacity=".42"/>
<g class="digits" transform="translate(200 0)">
<text x="-8" y="114" text-anchor="middle" fill="white" font-size="26" font-weight="650" letter-spacing="-.6">0</text>
<text class="unit" y="113" fill="#b1f7ff" font-size="14" font-weight="600">%</text>
</g>
</g>
</svg>`

function paintUpdateArt(hero: HTMLElement, step: string, value: number) {
  if (!hero?.isConnected) return
  const done = step === 'done'
  const rollback = step === 'rollback'
  const progress = done ? 100 : Math.min(99, Math.max(0, Math.floor(value)))
  hero.dataset.phase = done
    ? 'done'
    : rollback
      ? 'rollback'
      : step === 'wait' || step === 'download'
        ? 'download'
        : 'install'
  hero.querySelector('.digits text').textContent = String(progress)
  hero.querySelector('.unit').setAttribute('x', String(7 * String(progress).length - 4.5))
  for (const arc of hero.querySelectorAll<SVGPathElement>('.up-meter')) {
    const amount = Math.max(0, Math.min(1, progress / 50 - Number(arc.dataset.half)))
    arc.style.strokeDashoffset = String(1 - amount)
  }
}

function openUpdate() {
  openBox('소프트웨어 업데이트', '')
  const info = appInfo,
    available = !!info?.available
  const hero = make('div', 'up-hero', null, detail)
  hero.innerHTML = UPDATE_ART
  hero.dataset.phase = available ? 'found' : 'idle'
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
    info?.mode === 'offline'
      ? '파일로 업데이트'
      : info?.error
        ? '업데이트 확인 실패'
        : !info?.latest
          ? '설치된 버전'
          : !available
            ? '마지막 확인 기준 최신 버전입니다'
            : scheduled
              ? '설치가 예약됐습니다'
              : '업데이트 설치 준비 완료',
    detail,
  )
  make(
    'p',
    'up-note',
    info?.error
      ? '연결 또는 파일 검증에 실패했습니다. ' +
          (info.auto || info.mode === 'notify'
            ? '설정은 유지되며 자동으로 다시 시도합니다.'
            : '다시 확인해 주세요.')
      : !available
        ? info
          ? updatePolicy(info)[3]
          : 'NAS Agent 연결을 확인하세요.'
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
  updateActions(info, available, scheduled)
}
function updateActions(info, available, scheduled) {
  const message = make('p', 'up-note', '', detail)
  message.setAttribute('role', 'status')
  const actions = make('div', 'up-actions', null, detail)
  const button = (id, label, main, run) => {
    const b = make('button', main ? 'main' : '', label, actions)
    b.type = 'button'
    b.id = id
    b.onclick = () => run(b)
  }
  if (!info) return
  if (info.mode === 'offline') {
    if (!account.dbOwner) {
      message.textContent = '소유자만 파일로 설치할 수 있습니다.'
      return
    }
    const input = make('input', '', null, detail)
    input.type = 'file'
    input.accept = '.orbit'
    input.hidden = true
    button('uploadUpdate', '파일 선택', true, (b) => {
      input.value = ''
      input.onchange = () => {
        const file = input.files?.[0]
        if (!file) return
        if (
          !file.name.endsWith('.orbit') ||
          file.size < 13 ||
          file.size > 50 * 1024 * 1024 + 69644
        ) {
          message.textContent = '올바른 .orbit 업데이트 파일을 선택하세요.'
          return
        }
        void appUpdate(b, message, file)
      }
      input.click()
    })
    return
  }
  if (available && !account.dbOwner) {
    message.textContent = '소유자만 설치할 수 있습니다.'
    return
  }
  if (!available) button('checkNow', '업데이트 확인', true, (b) => checkUpdate(b, message))
  else {
    if (scheduled)
      button('unschedule', '예약 취소', false, (b) => scheduleUpdate(b, message, 'unschedule'))
    else if (info.mode !== 'manual')
      button('schedule', '설치 예약', false, (b) => scheduleUpdate(b, message, 'schedule'))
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
    else if (!r.ok) message.textContent = r.message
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
