interface SessionRow {
  ref: string
  name: string
  current: boolean
  local: boolean
  device: string
  at: number
  until: number
}
function deviceTime(timestamp: number) {
  return new Date(timestamp * 1000).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
function sessionCard(parent: HTMLElement, row: SessionRow, end: () => void) {
  const item = make('div', 'sessionItem', null, parent)
  const body = make('div', '', null, item)
  make('b', '', row.name + ' · ' + row.device, body)
  make(
    'small',
    '',
    (row.local ? 'Orbit Hub' : 'DSM SSO') + ' · ' + deviceTime(row.at) + ' 로그인',
    body,
  )
  make('small', '', deviceTime(row.until) + ' 만료', body)
  if (row.current) make('span', 'st-pill', '현재 세션', item)
  else {
    const button = make('button', 'link', '종료', item)
    button.setAttribute('aria-label', row.name + ' ' + row.device + ' 세션 종료')
    button.onclick = () => {
      const confirm = make('div', 'endSession', null, item)
      button.hidden = true
      make('span', '', '해당 기기의 Orbit Hub 연결을 종료할까요?', confirm)
      make('button', 'link', '취소', confirm).onclick = () => {
        confirm.remove()
        button.hidden = false
        button.focus()
      }
      const accept = make('button', 'link', '세션 종료', confirm)
      accept.onclick = end
      accept.focus()
    }
  }
}
function sessionPanel(all = false) {
  if (all && !account.dbOwner) return
  openBox(all ? '전체 로그인 세션' : '내 로그인 세션', '')
  const back = make('button', 'link', all ? '‹ 계정 및 로그인' : '‹ 내 계정', detail)
  back.onclick = () => {
    if (all) void accounts()
    else profile.click()
  }
  const intro = make(
    'p',
    'dim',
    '로그인할 때 확인한 기기 종류입니다. 세션을 종료해도 DSM 자체 로그인은 유지됩니다.',
    detail,
  )
  const section = make('div', 'sessionList', null, detail)
  const status = make('p', '', null, detail)
  status.setAttribute('role', 'status')
  const refresh = make('button', 'link', '새로고침', detail)
  async function request(ref?: string) {
    if (refresh.disabled) return
    refresh.disabled = true
    section.inert = true
    status.textContent = ref ? '세션 종료 중…' : '세션 확인 중…'
    try {
      const response: { rows: SessionRow[] } = await accountPost('sessions', {
        action: ref ? 'revoke' : 'list',
        scope: all ? 'all' : 'mine',
        account: account.key,
        ref,
      })
      if (!section.isConnected) return
      section.replaceChildren()
      intro.textContent =
        '로그인 세션 ' +
        response.rows.length +
        '개 · 기기 종류는 로그인 당시 기준입니다. DSM 자체 로그인은 유지됩니다.'
      for (const row of response.rows) sessionCard(section, row, () => void request(row.ref))
      status.textContent = ref ? '세션을 종료했습니다.' : ''
    } catch (error) {
      status.textContent = error.message
    } finally {
      refresh.disabled = false
      section.inert = false
    }
  }
  refresh.onclick = () => void request()
  void request()
}
function accessOptions(
  role: HTMLSelectElement,
  u: { menus?: string[] } | null,
  checks: HTMLInputElement[],
) {
  const grants = $('#grants')
  const menus = make('div', 'menuAccess', null)
  grants.before(menus)
  make('b', '', '조회 메뉴', menus)
  const choices = make('div', 'appChoices', null, menus)
  const inputs = [
    ['statistics', '통계'],
    ['timeline', '이벤트 이력'],
  ].map(([id, text]) => {
    const label = make('label', '', null, choices)
    const input = make('input', '', null, label)
    input.type = 'checkbox'
    input.value = id
    input.checked = u?.menus?.includes(id) ?? true
    label.append(' ' + text)
    return input
  })
  make(
    'small',
    '',
    '홈의 실시간 상태와 현재 알림은 유지됩니다. 통계를 끄면 저장 공간 예측도 숨겨집니다.',
    menus,
  )
  function visibility() {
    menus.hidden = role.value !== 'viewer'
  }
  role.addEventListener('change', visibility)
  visibility()
  const all = make('button', 'link grantAll', '', null)
  all.type = 'button'
  grants.querySelector('.appChoices').before(all)
  function count() {
    all.textContent = checks.every((x) => x.checked) ? '전체 해제' : '전체 선택'
  }
  for (const x of checks) x.addEventListener('change', count)
  all.onclick = () => {
    const on = !checks.every((x) => x.checked)
    for (const x of checks) x.checked = on
    count()
  }
  count()
  return () => inputs.filter((x) => x.checked).map((x) => x.value)
}
interface AccountEvent {
  source: string
  at: number
  name: string
  result: string
}
function activityLog(box: HTMLElement, events: AccountEvent[]) {
  const tabs = make('div', 'tlLevels activityFilter', null, box)
  const list = make('div', '', null, box)
  const buttons = ['전체', '로그인', '관리 작업'].map((label) => make('button', '', label, tabs))
  function show(index: number) {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)))
    const rows = events.filter(
      (x) =>
        !index ||
        (index === 2
          ? x.source === '관리'
          : ['Hub', 'DSM'].includes(x.source) &&
            ['성공', '실패', '거부', '인증 실패'].includes(x.result)),
    )
    list.replaceChildren()
    make('p', 'st-foot', '최근 ' + events.length + '건 중 ' + rows.length + '건', list)
    for (const item of rows) {
      const row = make('div', 'audit', null, list)
      make('small', '', deviceTime(item.at) + ' · ' + item.source, row)
      make('div', '', item.name + ' · ' + item.result, row)
    }
    if (!rows.length) make('p', '', '기록이 없습니다.', list)
  }
  buttons.forEach((b, i) => (b.onclick = () => show(i)))
  show(0)
}
function startPageChoice() {
  const card = make('div', 'st-card startPage', null, detail)
  const label = make('label', '', '첫 화면', card)
  const select = make('select', '', null, card)
  select.id = 'startPage'
  select.setAttribute('aria-label', '첫 화면')
  label.htmlFor = select.id
  for (const [i, title] of pageTitles.entries()) select.add(new Option(title, String(i)))
  select.value = String(preferredPage())
  const hint = make('small', '', '이 브라우저에서 계정별로 적용됩니다.', card)
  select.onchange = () => {
    try {
      savePref('startPage', pageTitles[Number(select.value)])
      hint.textContent = '다음 접속부터 적용됩니다.'
    } catch {
      hint.textContent = '브라우저 저장 공간을 확인하세요.'
    }
  }
  orbitPicker(select)
}
