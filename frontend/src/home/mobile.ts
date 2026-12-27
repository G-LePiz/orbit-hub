const touchLayout = matchMedia('(max-width: 780px)')
const syncHint = make('div', 'syncHint', null, document.body)
syncHint.hidden = true
syncHint.setAttribute('role', 'status')
const syncLabel = make('span', '', null, syncHint)
const retrySync = make('button', '', '다시 연결', syncHint)
retrySync.onclick = () => void manualSync()
let hintTimer = 0
let syncing = false
function syncMessage(text: string, retry = false, duration = 0) {
  clearTimeout(hintTimer)
  syncHint.hidden = !text
  retrySync.hidden = !retry
  syncLabel.textContent = text
  if (duration) hintTimer = window.setTimeout(() => (syncHint.hidden = true), duration)
}
function connectionResult(ok: boolean) {
  if (ok && pendingCenter && !document.querySelector('dialog[open]')) {
    pendingCenter = false
    if (!leavingHub && !window.hubUpdating) healthCenter()
  }
  if (syncing) return
  if (!touchLayout.matches) {
    syncMessage('')
    return
  }
  if (!ok && downSince && Date.now() - downSince >= 10000) syncMessage('NAS 연결 지연', true)
  if (ok && !syncHint.hidden && !retrySync.hidden) syncMessage('다시 연결됐습니다', false, 1600)
}
async function manualSync() {
  if (syncing || leavingHub || window.hubUpdating) return
  syncing = true
  syncMessage('새로고침 중…')
  try {
    const ok = await poll()
    if (ok && !historyPanel.hidden) refreshStatistics()
    if (ok && !svcPanel.hidden && admin) void loadServices()
    if (ok) syncMessage('NAS 상태 갱신 완료', false, 1300)
    else syncMessage('NAS 연결 대기 중', true)
  } finally {
    syncing = false
  }
}

function bindPull() {
  let origin: Touch | null = null
  let pulling = false,
    armed = false
  function cancel() {
    origin = null
    if (pulling) syncMessage('')
    pulling = armed = false
  }
  document.addEventListener(
    'touchstart',
    (e) => {
      cancel()
      if (
        !touchLayout.matches ||
        !monitoring ||
        syncing ||
        scrollY > 0 ||
        e.touches.length !== 1 ||
        document.querySelector('dialog[open]') ||
        !(e.target instanceof Element) ||
        !e.target.closest('main') ||
        e.target.closest(
          'button,a,input,textarea,select,canvas,svg,[contenteditable],[role=slider]',
        ) ||
        (window.visualViewport?.scale || 1) > 1
      )
        return
      origin = e.touches[0]
    },
    { passive: true },
  )
  $('main').addEventListener(
    'touchmove',
    (e) => {
      if (!origin) return
      if (e.touches.length !== 1 || scrollY > 0 || !e.cancelable) return cancel()
      const point = e.touches[0]
      const dy = point.clientY - origin.clientY,
        dx = Math.abs(point.clientX - origin.clientX)
      if (dy < 0 || dx > Math.max(8, dy) || point.identifier !== origin.identifier) return cancel()
      if (dy < 5 && !pulling) return
      e.preventDefault()
      const next = dy >= 76
      if (!pulling || next !== armed) syncMessage(next ? '놓으면 새로고침' : '↓ 당겨서 새로고침')
      pulling = true
      armed = next
    },
    { passive: false },
  )
  document.addEventListener('touchcancel', cancel)
  document.addEventListener('touchend', () => {
    const refresh = armed
    cancel()
    if (refresh) void manualSync()
  })
}
bindPull()
window.addEventListener('offline', () => {
  if (touchLayout.matches) syncMessage('네트워크 연결 끊김', true)
})
window.addEventListener('online', () => void poll())
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - lastPollAt > MONITOR_INTERVAL_MS) void poll()
})
