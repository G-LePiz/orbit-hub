function noticeEditors(panel: HTMLElement, state: NoticeSettings) {
  make('h3', '', '외부 채널', panel)
  make(
    'p',
    '',
    '활성화하면 항목명과 발생 사유가 외부로 전송됩니다. 저장과 테스트는 소유자 로그인 후 30분 이내에 가능합니다.',
    panel,
  )
  return (Object.keys(noticeChannels) as NoticeChannel[]).map((name) => ({
    name,
    ...channelEditor(panel, name, state.routes[name]),
  }))
}
function noticeLevels(panel: HTMLElement, policy: NoticeSettings['policy']) {
  const levels = { ...policy.levels }
  const grid = make('div', 'noticeCard noticeLevels', null, panel)
  for (const [key, label] of Object.entries(noticeGroups)) {
    const row = make('div', '', null, grid)
    make('b', '', label, row)
    const options = make('div', 'options', null, row)
    options.setAttribute('role', 'group')
    options.setAttribute('aria-label', label + ' 알림')
    ;['주의 이상', '위험만', '끄기'].forEach((title, i) => {
      const b = make('button', '', title, options)
      b.setAttribute('aria-pressed', String(levels[key] === i + 1))
      b.onclick = () => {
        levels[key] = i + 1
        for (const el of options.children) el.setAttribute('aria-pressed', String(el === b))
      }
    })
  }
  return { levels, grid }
}
function noticeTiming(panel: HTMLElement, policy: NoticeSettings['policy']) {
  const timing = make('div', 'noticeCard noticeContent', null, panel)
  const recovery = noticeToggle(timing, '복구 알림 · 정상 상태 10분 유지 시', policy.recovery)
  const quiet = noticeToggle(timing, '방해 금지 · 한국 시간', policy.quiet)
  const times = make('div', 'noticeTimes', null, timing)
  const start = noticeInput(times, '시작', 'time', policy.start)
  const end = noticeInput(times, '종료', 'time', policy.end)
  times.hidden = !quiet.checked
  quiet.onchange = () => {
    times.hidden = !quiet.checked
  }
  make(
    'p',
    '',
    '방해 금지 중에는 위험 알림도 보류하고 종료 후 최신 상태를 확인합니다. 테스트와 업데이트 안내는 제외됩니다.',
    timing,
  )
  return { quiet, start, end, recovery }
}
const noticeGroups = {
  system: '시스템',
  disk: '디스크 · 볼륨',
  docker: 'Docker',
  backup: '백업',
  security: '보안',
  database: '데이터베이스',
  service: '서비스',
}
const noticeChannels = { telegram: 'Telegram', discord: 'Discord', email: '이메일' }
type NoticeChannel = keyof typeof noticeChannels
interface NoticeRoute {
  enabled: boolean
  configured: boolean
  chat?: string
  provider?: string
  sender?: string
  recipient?: string
  status?: { ok: boolean; at: number }
}
interface NoticeSettings {
  revision: number
  policy: {
    quiet: boolean
    start: string
    end: string
    recovery: boolean
    levels: Record<string, number>
  }
  routes: Record<NoticeChannel, NoticeRoute>
}

async function noticeCall(body: object): Promise<NoticeSettings | null> {
  const res = await fetch('/api/notifications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  if (res.status === 401) expired()
  const errors: Record<number, string> = {
    400: '채널 주소와 인증 정보, 방해 금지 시간을 확인하세요.',
    403: '소유자 계정에서만 설정할 수 있습니다.',
    409: '다른 화면에서 설정이 변경됐습니다. 창을 다시 열어 주세요.',
    428: '다시 로그인한 뒤 30분 이내에 저장하거나 테스트하세요.',
    429: '같은 채널은 30초 후에 다시 테스트하세요.',
    502: '발송하지 못했습니다. 수신처와 인증 정보, NAS 인터넷 연결을 확인하세요.',
  }
  if (!res.ok) throw Error(errors[res.status] || '알림 설정을 처리하지 못했습니다.')
  return res.status === 204 ? null : res.json()
}

async function noticeSettings() {
  openBox('알림 발송 설정', '<div id="noticePanel">설정을 불러오는 중…</div>')
  const panel = $('#noticePanel')
  try {
    const state = await noticeCall({ action: 'get' })
    if (panel.isConnected && state) renderNotices(panel, state)
  } catch {
    panel.textContent = '설정을 불러오지 못했습니다. 로그인 상태를 확인하세요.'
  }
}

function noticeToggle(parent: HTMLElement, label: string, value: boolean) {
  const row = make('label', 'noticeToggle', label, parent)
  const input = make('input', '', null, row)
  input.type = 'checkbox'
  input.checked = value
  return input
}

function noticeInput(parent: HTMLElement, label: string, type: string, value = '') {
  const field = make('label', 'noticeField', label, parent)
  const input = make('input', '', null, field)
  input.type = type
  input.value = value
  input.autocomplete = type === 'password' ? 'new-password' : 'off'
  input.maxLength = 512
  input.spellcheck = false
  return input
}

function channelEditor(panel: HTMLElement, channel: NoticeChannel, route: NoticeRoute) {
  const card = make('details', 'noticeCard', null, panel)
  const summary = make('summary', '', noticeChannels[channel], card)
  make('small', route.enabled ? 'on' : '', route.enabled ? '사용 중' : '꺼짐', summary)
  const content = make('div', 'noticeContent', null, card)
  const enabled = noticeToggle(content, '이 채널 사용', route.enabled)
  const controls: Record<string, HTMLInputElement | HTMLSelectElement> = {}
  if (channel === 'telegram') {
    controls.chat = noticeInput(content, '채팅 ID', 'text', route.chat)
  }
  if (channel === 'email') {
    const provider = make('select', '', null, make('label', 'noticeField', '메일 서비스', content))
    for (const [id, label] of Object.entries({ gmail: 'Gmail', naver: '네이버', daum: 'Daum' })) {
      provider.add(new Option(label, id))
    }
    provider.value = route.provider || 'gmail'
    controls.provider = provider
    controls.sender = noticeInput(content, '보내는 이메일', 'email', route.sender)
    controls.recipient = noticeInput(content, '받는 이메일', 'email', route.recipient)
  }
  const secret = noticeInput(
    content,
    { telegram: '봇 토큰', discord: 'Webhook URL', email: '앱 비밀번호' }[channel],
    'password',
  )
  secret.placeholder = route.configured ? '저장됨 · 변경할 때만 입력' : '인증 정보 입력'
  if (route.status)
    make(
      'p',
      '',
      '최근 자동 발송 ' +
        (route.status.ok ? '성공' : '실패') +
        ' · ' +
        new Date(route.status.at * 1000).toLocaleString('ko-KR'),
      content,
    )
  const remove = route.configured ? noticeToggle(content, '저장 시 연결 정보 삭제', false) : null
  if (remove)
    remove.onchange = () => {
      enabled.disabled = remove.checked
      if (remove.checked) enabled.checked = false
    }
  const test = make('button', 'link', '저장된 채널로 테스트', content)
  test.disabled = !route.enabled
  const read = () => {
    if (remove?.checked || (!enabled.checked && !route.configured && !secret.value))
      return { enabled: false }
    const fields = Object.fromEntries(
      Object.entries(controls).map(([key, input]) => [key, input.value.trim()]),
    )
    return { ...fields, enabled: enabled.checked, secret: secret.value.trim() }
  }
  return { read, test, card }
}

function renderNotices(panel: HTMLElement, state: NoticeSettings, feedback = '', expanded = '') {
  const scrollTop = panel.querySelector('.noticeScroll')?.scrollTop ?? 0
  panel.replaceChildren()
  const { policy, revision } = state
  make(
    'p',
    '',
    'NAS 상태 알림에 공통으로 적용됩니다. 감지 기록은 알림 센터에 계속 남습니다.',
    panel,
  )
  const { levels, grid } = noticeLevels(panel, policy)
  const { quiet, start, end, recovery } = noticeTiming(panel, policy)
  const push = make('button', 'link', '이 기기 브라우저 푸시 설정 ›', panel)
  push.onclick = () => {
    if (!dirty || confirm('저장하지 않은 변경 사항을 취소할까요?')) pushSettings()
  }
  const editors = noticeEditors(panel, state)
  const content = document.createElement('div')
  content.className = 'noticeScroll'
  content.append(...panel.childNodes)
  panel.append(content)
  const footer = make('div', 'noticeFooter', null, panel)
  const msg = make('small', '', feedback, footer)
  msg.setAttribute('role', 'status')
  const save = make('button', 'link', '저장', footer)
  let dirty = false
  const mark = () => {
    dirty = true
    msg.textContent = '변경 사항을 저장해 주세요.'
  }
  panel.oninput = mark
  grid.onclick = mark
  async function run(channel?: NoticeChannel) {
    if (channel && dirty) {
      msg.textContent = '먼저 변경 사항을 저장하세요.'
      return
    }
    const routes = Object.fromEntries(editors.map((e) => [e.name, e.read()]))
    const body = channel
      ? { action: 'test', channel, revision }
      : {
          action: 'save',
          revision,
          routes,
          policy: {
            levels,
            quiet: quiet.checked,
            start: start.value,
            end: end.value,
            recovery: recovery.checked,
          },
        }
    msg.textContent = channel ? '테스트 발송 중…' : '저장 중…'
    panel.inert = true
    try {
      const result = await noticeCall(body)
      if (result)
        renderNotices(panel, result, '저장했습니다.', editors.find((e) => e.card.open)?.name)
      else msg.textContent = '테스트 메시지를 발송했습니다.'
    } catch (error) {
      msg.textContent =
        error instanceof Error && /[가-힣]/.test(error.message)
          ? error.message
          : '연결을 확인한 뒤 다시 시도하세요.'
    } finally {
      panel.inert = false
    }
  }
  save.onclick = () => run()
  for (const e of editors) {
    e.card.open = e.name === expanded
    e.test.onclick = () => run(e.name)
  }
  content.scrollTop = scrollTop
}
