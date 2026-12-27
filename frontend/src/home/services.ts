const svcPanel = $('#services'),
  svcAdd = $('#svcAdd') as HTMLButtonElement
let serviceDays = 1,
  serviceRequest = 0,
  serviceTimer = 0,
  serviceSignature = ''
const servicePage = {
  show(visible: boolean) {
    svcPanel.hidden = !visible
    window.clearTimeout(serviceTimer)
    serviceRequest++
    if (visible) void loadServices()
  },
}
async function serviceApi(data: Record<string, unknown>) {
  const res = await fetch('/api/services', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, account: account.key }),
    signal: AbortSignal.timeout(12000),
  })
  if (res.status === 401) expired()
  if (!res.ok)
    throw new Error(
      {
        400: '주소 허용 범위와 중복 등록 여부를 확인하세요.',
        403: '권한이 없습니다.',
        409: '설정이 바뀌었습니다. 다시 확인하세요.',
        428: '다시 로그인한 후 30분 이내에 변경하세요.',
      }[res.status] || '서비스 요청에 실패했습니다.',
    )
  return res.json()
}
function serviceMessage(error: unknown) {
  return error instanceof Error && error.name === 'Error'
    ? error.message
    : '연결을 확인하세요. 최신 상태를 확인하지 못했습니다.'
}
async function loadServices() {
  const seq = ++serviceRequest
  window.clearTimeout(serviceTimer)
  if (!serviceSignature) {
    svcPanel.setAttribute('aria-busy', 'true')
    $('#svcNote').textContent = '서비스 상태를 불러오는 중입니다.'
  }
  let wait = 30000
  try {
    const data: ServiceReport = await serviceApi({ action: 'list', days: serviceDays })
    if (seq !== serviceRequest) return
    const signature = JSON.stringify([
      serviceDays,
      data.rows.map((r) => [r.id, r.version, r.last, r.state, r.total]),
      Math.floor(data.at / 300),
    ])
    if (signature !== serviceSignature) {
      const focus = svcPanel.contains(document.activeElement)
        ? (document.activeElement as HTMLElement).id
        : ''
      renderServices(data)
      serviceSignature = signature
      if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
    }
    $('#svcNote').textContent = ''
    $('#svcTime').textContent = 'NAS에서 5분마다 점검 · ' + serviceTime(data.at) + ' 조회'
    if (data.rows.some((r) => r.state === 'waiting')) wait = 3000
  } catch (error) {
    if (seq !== serviceRequest) return
    $('#svcNote').textContent = serviceMessage(error)
    $('#svcGrid').replaceChildren()
    $('#svcSummary').replaceChildren()
    serviceSignature = ''
    svcAdd.hidden = true
  } finally {
    if (seq === serviceRequest) svcPanel.removeAttribute('aria-busy')
    if (seq === serviceRequest && !svcPanel.hidden && !document.hidden)
      serviceTimer = window.setTimeout(loadServices, wait)
  }
}
async function saveService(
  button: HTMLButtonElement,
  data: Record<string, unknown>,
  area: HTMLElement,
) {
  button.disabled = true
  area.textContent = ''
  try {
    await serviceApi(data)
    if (detail.contains(button)) dlg.close()
    if (!svcPanel.hidden) await loadServices()
  } catch (error) {
    area.textContent = serviceMessage(error)
  } finally {
    button.disabled = false
  }
}
function renderServices(data: ServiceReport) {
  const summary = $('#svcSummary'),
    grid = $('#svcGrid')
  grid.replaceChildren()
  summary.replaceChildren()
  const active = data.rows.filter((r) => r.enabled)
  const good = active.filter((r) => r.state === 'ok').length
  const down = active.filter((r) => r.state === 'down').length
  for (const [title, count] of [
    ['감시 중', active.length],
    ['정상', good],
    ['확인 필요', active.length - good - down],
    ['장애', down],
  ] as const) {
    const item = make('div', '', title, summary)
    make('b', '', count, item)
  }
  svcAdd.hidden = !account.dbOwner
  svcAdd.disabled = data.rows.length >= data.limit
  for (const row of data.rows) serviceCard(grid, row, data.at)
}
function serviceCard(grid: HTMLElement, row: ServiceRow, at: number) {
  const card = make('article', 'svcCard', null, grid)
  const head = make('div', 'svcHead', null, card)
  make('h3', '', row.name, head)
  make('b', 'svcState ' + row.state, serviceStates[row.state], head)
  make('small', 'svcAddress', row.url, card)
  const stats = make('div', 'svcStats', null, card)
  const last = row.enabled && row.state !== 'waiting' && row.state !== 'stale' ? row.last : null
  const days = last?.[3] ? Math.floor((last[3] - at) / 86400) : null
  const uptime = row.total
    ? Math.min(row.ok === row.total ? 100 : 99.99, (100 * row.ok) / row.total).toFixed(2) + '%'
    : '—'
  const speed = last && !last[4] ? last[1] + ' ms' : '—'
  for (const [label, value] of [
    ['최근 응답', speed],
    ['가동률', uptime],
    ['인증서', days === null ? '—' : days <= 0 ? '오늘 만료' : 'D−' + days],
  ]) {
    make('b', '', value, make('div', '', label, stats))
  }
  serviceChart(card, row, at, serviceDays)
  const foot = make('div', 'svcHead', null, card)
  const info = make('button', 'svcInfo', '측정 이력 ›', foot)
  info.id = 'svcInfo' + row.id
  info.onclick = () => serviceDetail(row)
  if (account.dbOwner) {
    const toggle = make('button', 'link', row.enabled ? '감시 끄기' : '감시 켜기', foot)
    toggle.id = 'svcToggle' + row.id
    toggle.setAttribute('aria-label', row.name + ' ' + toggle.textContent)
    toggle.onclick = () =>
      void saveService(
        toggle,
        { action: 'toggle', id: row.id, version: row.version, enabled: !row.enabled },
        $('#svcNote'),
      )
  }
}
function serviceDetail(row: ServiceRow) {
  openBox(row.name, '')
  const box = make('div', 'svcDetail', null, detail)
  make('p', 'svcAddress', row.url, box)
  function pair(label: string, value: string) {
    const line = make('div', 'row', null, box)
    make('span', 'dim', label, line)
    make('b', '', value, line)
  }
  if (row.last) {
    const [t, , code, expires, error] = row.last
    pair('최근 점검', serviceTime(t))
    pair('결과', [error ? serviceErrors[error] : '정상', code ? 'HTTP ' + code : ''].join(' '))
    if (expires) pair('인증서 만료', new Date(expires * 1000).toLocaleString('ko-KR'))
  }
  pair('성공 / 측정', row.ok + ' / ' + row.total + '회')
  pair('평균 응답', row.average === null ? '—' : row.average + ' ms')
  make(
    'p',
    'dim',
    '가동률은 실제 측정 중 성공 비율입니다. 평균은 성공한 응답만 포함합니다. 그래프의 빈 구간은 실패 또는 미수집입니다.',
    box,
  )
  make('h3', '', (serviceDays === 1 ? '최근 24시간' : '최근 7일') + ' · 장애 및 복구', box)
  if (!row.events.length) make('p', 'dim', '기록된 장애 및 복구가 없습니다.', box)
  for (const [t, error, code] of row.events)
    pair(serviceTime(t), error ? serviceErrors[error] + (code ? ' ' + code : '') : '복구')
  if (account.dbOwner && !row.builtin) {
    const remove = make('button', 'link', '서비스 삭제', box)
    const note = make('p', '', null, box)
    remove.onclick = async () => {
      if (await ask('서비스 삭제', '등록한 주소와 측정 이력이 삭제됩니다.', '삭제', true))
        await saveService(remove, { action: 'remove', id: row.id, version: row.version }, note)
    }
  }
}
svcAdd.onclick = () => {
  openBox('서비스 추가', '')
  const form = make('form', 'svcDetail', null, detail)
  make(
    'p',
    'dim',
    'NAS에 등록한 HTTPS 주소 또는 같은 Synology DDNS의 하위 도메인을 사용하세요. 로그인 정보와 쿼리 문자열은 사용할 수 없습니다.',
    form,
  )
  function field(label: string, type: string, placeholder: string, max: number) {
    const input = make('input', '', null, make('label', '', label, form))
    input.required = true
    input.type = type
    input.maxLength = max
    input.placeholder = placeholder
    return input
  }
  const name = field('서비스 이름', 'text', '사진 보관함', 36)
  const url = field('점검 주소', 'url', 'https://photos.example.synology.me/', 300)
  const note = make('p', '', null, form)
  note.setAttribute('role', 'alert')
  const save = make('button', 'link', '추가하고 감시 시작', form)
  form.onsubmit = (e) => {
    e.preventDefault()
    void saveService(save, { action: 'add', name: name.value.trim(), url: url.value.trim() }, note)
  }
  name.focus()
}
for (const button of svcPanel.querySelectorAll<HTMLButtonElement>('[data-days]')) {
  button.onclick = () => {
    serviceDays = Number(button.dataset.days)
    for (const other of svcPanel.querySelectorAll('[data-days]'))
      other.setAttribute('aria-pressed', String(other === button))
    void loadServices()
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) window.clearTimeout(serviceTimer)
  else if (admin && !svcPanel.hidden) void loadServices()
})
