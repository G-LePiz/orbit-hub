interface InstallRequest extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
let installRequest: InstallRequest | null = null
let standaloneMode = installed
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  installRequest = event as InstallRequest
  paintInstall()
})
window.addEventListener('appinstalled', () => {
  standaloneMode = true
  installRequest = null
  paintInstall()
})
function paintInstall() {
  const panel = $('#installPanel')
  if (!panel) return
  panel.replaceChildren()
  const mark = brandMark()
  if (mark) panel.append(mark)
  make('h3', '', standaloneMode ? '홈 화면 앱 사용 중' : '홈 화면에서 바로 열기', panel)
  const message = make(
    'p',
    '',
    standaloneMode ? '앱 아이콘으로 대시보드에 바로 접속할 수 있습니다.' : '',
    panel,
  )
  if (standaloneMode) return
  if (!window.isSecureContext) {
    message.textContent = 'HTTPS 주소로 접속한 뒤 다시 시도하세요.'
    return
  }
  if (!installRequest) {
    message.textContent = appleMobile
      ? 'Safari에서 공유 버튼을 누르고 ‘홈 화면에 추가’를 선택한 뒤 추가하세요.'
      : '브라우저 메뉴에서 ‘앱 설치’ 또는 ‘홈 화면에 추가’를 선택하세요. 메뉴가 없으면 이미 설치했거나 설치를 지원하지 않는 환경일 수 있습니다.'
    return
  }
  message.textContent = '이 기기에 바로가기를 추가해 브라우저 주소 입력 없이 접속하세요.'
  const button = make('button', 'link', '앱 설치', panel)
  button.onclick = async () => {
    const request = installRequest
    if (!request) return
    button.disabled = true
    installRequest = null
    try {
      await request.prompt()
      const result = await request.userChoice
      if (standaloneMode) return
      message.textContent =
        result.outcome === 'accepted'
          ? '설치가 끝나면 앱 아이콘으로 열어 주세요.'
          : '설치를 취소했습니다. 브라우저 메뉴에서 다시 설치할 수 있습니다.'
    } catch {
      message.textContent = '브라우저 메뉴에서 설치를 다시 시도하세요.'
    }
    button.remove()
  }
}
function showInstall() {
  openBox('홈 화면 앱', '')
  const back = make('button', 'link', '‹ 대시보드 설정', detail)
  back.onclick = openSettings
  make('div', '', null, detail).id = 'installPanel'
  paintInstall()
  make(
    'p',
    'dim',
    '연결이 끊기면 다시 접속할 수 있도록 안내합니다. NAS 데이터는 오프라인용으로 저장하지 않습니다.',
    detail,
  )
  if (monitoring) make('button', 'link', '휴대폰 알림 설정 ›', detail).onclick = pushSettings
}

let pendingCenter = false
async function openFromPush() {
  if (!monitoring || leavingHub || window.hubUpdating) return
  if (document.querySelector('dialog[open]')) {
    if (!$('#healthItems')) pendingCenter = true
    return
  }
  pendingCenter = false
  const ok = await poll()
  if (!ok) {
    pendingCenter = true
    return
  }
  if (document.querySelector('dialog[open]')) {
    pendingCenter = true
    return
  }
  if (!leavingHub && !window.hubUpdating) healthCenter()
}
function connectMobile() {
  if (window.isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.origin === location.origin && event.data?.type === 'orbit-alerts')
        void openFromPush()
    })
    void navigator.serviceWorker.register('/sw.js').catch(() => {})
  }
  if (location.hash === '#alerts') {
    history.replaceState(history.state, '', location.pathname + location.search)
    void openFromPush()
  }
  document.addEventListener(
    'close',
    () => {
      if (pendingCenter) void openFromPush()
    },
    true,
  )
}
connectMobile()
