interface PortablePreview {
  counts: { members: number; usage: number; events: number; meta: number }
  admins: number
  skipped: number
  foreign: boolean
  created: number
  version: string
  until: number
  token: string
}
async function portableRequest(
  action: 'export' | 'preview' | 'restore' | 'last',
  password: string,
  file?: File,
  extra = {},
) {
  const body = new Blob([
    JSON.stringify({ action, password, ...extra }) + '\n',
    ...(file ? [file] : []),
  ])
  const response = await fetch('/api/portable', {
    method: 'POST',
    headers: { 'Content-Type': 'application/vnd.orbit.backup' },
    body,
  })
  if (response.status === 401) expired()
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => ({}))).error ||
        '소유자 로그인, 연결 상태와 파일 크기를 확인하세요.',
    )
  return response
}
function portablePanel() {
  if (!account.dbOwner) return
  openBox('통합 백업 및 복원', '<div id="portable"></div>')
  const root = $('#portable')
  const recent = make('p', 'portStatus', '', root)
  recent.hidden = true
  void portableRequest('last', '')
    .then((r) => r.json())
    .then(({ last }) => {
      if (!last) return
      recent.hidden = false
      recent.textContent =
        new Date(last.at * 1000).toLocaleString('ko-KR') +
        (last.ok ? ' · 최근 복원 완료' : ' · 복원 실패로 이전 상태로 돌아갔습니다.')
    })
    .catch((err) => {
      recent.hidden = false
      recent.textContent = err.message
    })
  const tabs = make('div', 'portTabs', null, root)
  const save = make('button', '', '백업 만들기', tabs)
  const load = make('button', '', '파일 복원', tabs)
  const view = make('div', 'portView', null, root)
  const choose = (restore: boolean) => {
    save.setAttribute('aria-pressed', String(!restore))
    load.setAttribute('aria-pressed', String(restore))
    view.replaceChildren()
    portableForm(view, restore)
  }
  save.onclick = () => choose(false)
  load.onclick = () => choose(true)
  dlg.addEventListener(
    'close',
    () => {
      view.replaceChildren()
    },
    { once: true },
  )
  choose(false)
}
function portableField(parent: HTMLElement, text: string, type = 'password') {
  const label = make('label', '', text, parent)
  const input = make('input', '', null, label)
  input.type = type
  input.required = true
  if (type === 'password') {
    input.autocomplete = 'new-password'
    input.placeholder = '12자 이상'
  }
  return input
}
function portableForm(view: HTMLElement, restore: boolean) {
  make('h3', '', restore ? '복원 전 미리보기' : '암호화된 백업 파일', view)
  make(
    'p',
    '',
    restore
      ? '직접 만든 .orbitbackup 파일만 선택하세요. 내용을 확인하고 복원을 승인하기 전까지는 변경되지 않습니다.'
      : '로컬 계정, 홈 배치, 사용 통계와 타임라인, 로그인 기록, 로고·테마, 감지 기준과 알림 정책을 한 파일에 저장합니다.',
    view,
  )
  const details = make('details', '', null, view)
  make('summary', '', '이전되지 않는 항목', details)
  make(
    'p',
    '',
    'NAS 파일과 앱, Docker 데이터, 브라우저 설정, DSM·SSO 연결, 알림 채널, 서비스 주소, 통합 모니터링 연결과 Agent 설정은 포함하지 않습니다.',
    details,
  )
  const file = restore ? portableField(view, '백업 파일 · 최대 32 MB', 'file') : null
  if (file) file.accept = '.orbitbackup'
  const password = portableField(view, '백업 암호')
  const again = restore ? null : portableField(view, '암호 확인')
  if (!restore)
    make(
      'p',
      'portTip',
      '로그인 비밀번호와 다른 암호를 사용하세요. 암호를 잊으면 복원할 수 없습니다.',
      view,
    )
  const button = make('button', 'save', restore ? '파일 확인' : '암호화하여 다운로드', view)
  const status = make('p', 'portStatus', '', view)
  status.setAttribute('role', 'status')
  const preview = make('div', 'portPreview', null, view)
  view.oninput = () => {
    preview.replaceChildren()
    status.textContent = ''
  }
  button.onclick = async () => {
    const selected = file?.files?.[0]
    preview.replaceChildren()
    const key = password.value
    if (
      restore &&
      (!selected ||
        selected.size > 32 * 1024 * 1024 ||
        !selected.name.toLowerCase().endsWith('.orbitbackup'))
    ) {
      status.textContent = '32 MB 이하의 .orbitbackup 파일을 선택하세요.'
      return
    }
    if ([...key].length < 12 || [...key].length > 128 || !key.trim()) {
      status.textContent = '백업 암호는 12~128자로 입력하세요.'
      return
    }
    if (again && key !== again.value) {
      status.textContent = '두 암호가 일치하지 않습니다.'
      return
    }
    button.disabled = true
    status.textContent = restore ? '파일 검증 중…' : '암호화 중…'
    try {
      const result = await portableRequest(restore ? 'preview' : 'export', key, selected)
      if (
        !button.isConnected ||
        !dlg.open ||
        password.value !== key ||
        file?.files?.[0] !== selected
      )
        return
      if (selected) {
        portableReview(preview, await result.json(), selected, password, status)
        status.textContent = '검증 완료 · 10분 이내에 확인하세요.'
        preview.scrollIntoView({ block: 'nearest' })
      } else {
        const url = URL.createObjectURL(await result.blob())
        const link = make('a', '', '')
        link.href = url
        link.download =
          'Orbit-Hub-' + new Date().toISOString().replace(/[:.]/g, '-') + '.orbitbackup'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 60000)
        password.value = ''
        if (again) again.value = ''
        status.textContent = '다운로드를 요청했습니다. 파일과 암호를 따로 보관하세요.'
      }
    } catch (err) {
      status.textContent = err.message
    } finally {
      button.disabled = false
    }
  }
}
function portableReview(
  box: HTMLElement,
  info: PortablePreview,
  file: File,
  password: HTMLInputElement,
  status: HTMLElement,
) {
  make('h3', '', info.foreign ? '다른 NAS에서 만든 백업' : '이 NAS에서 만든 백업', box)
  make(
    'small',
    '',
    new Date(info.created * 1000).toLocaleString('ko-KR') + ' · v' + info.version,
    box,
  )
  const grid = make('div', 'st-facts', null, box)
  for (const [label, value] of Object.entries({
    '가져올 계정': info.counts.members,
    '사용량·타임라인': info.counts.usage,
    '로그인 기록': info.counts.events,
    '보호된 계정': info.skipped,
  })) {
    const cell = make('div', '', null, grid)
    make('small', '', label, cell)
    make('b', '', value.toLocaleString(), cell)
  }
  make(
    'p',
    '',
    '통계·타임라인·접속 기록과 공통 설정을 교체합니다. 같은 이름의 로컬 계정은 암호와 권한도 변경됩니다. 대상 NAS의 소유자와 제어 계정, 로그인 방식은 유지됩니다.',
    box,
  )
  if (info.admins)
    make(
      'p',
      'portTip',
      info.foreign
        ? '가져온 관리자 ' + info.admins + '명은 비활성화됩니다. 복원 후 계정과 권한을 확인하세요.'
        : '관리자 ' + info.admins + '명의 계정 정보도 복원됩니다.',
      box,
    )
  const confirm = portableField(box, '계속하려면 ‘복원’을 입력하세요.', 'text')
  confirm.oninput = (e) => e.stopPropagation()
  const apply = make('button', 'save', '이 백업으로 복원', box)
  apply.onclick = async () => {
    if (confirm.value !== '복원') {
      confirm.focus()
      return
    }
    if (
      !(await ask(
        '복원을 진행할까요?',
        '현재 상태를 먼저 백업하고 대시보드를 재시작합니다. 모든 사용자가 다시 로그인해야 합니다.',
        '복원',
        true,
      ))
    )
      return
    if (!apply.isConnected || !dlg.open) return
    const controls = $('#portable').querySelectorAll('button,input')
    controls.forEach((el: HTMLButtonElement | HTMLInputElement) => (el.disabled = true))
    const message = make('p', 'portStatus', '복원 중입니다. 창을 닫지 마세요.', box)
    message.setAttribute('role', 'status')
    try {
      await portableRequest('restore', password.value, file, {
        confirm: confirm.value,
        token: info.token,
        until: info.until,
      })
      password.value = ''
      message.textContent = '다시 시작 중입니다. 로그인 후 설정과 복원 결과를 확인하세요.'
      setTimeout(() => location.reload(), 7000)
    } catch (err) {
      controls.forEach((el: HTMLButtonElement | HTMLInputElement) => (el.disabled = false))
      message.textContent = err.message
      status.textContent = '복원 결과를 확인해 주세요.'
    }
  }
}
