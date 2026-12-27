interface FleetSample {
  score: number | null
  coverage: number
  model: string
  image?: string
  at: number
  cpu: number | null
  memory: number | null
  volume1: number | null
  volume2: number | null
  warning: number
  critical: number
}
type FleetResponse = Partial<FleetSample> & {
  error?: string
  issued?: boolean
  code?: string
  origins?: string[]
}
const fleetSamples = new Map<string, FleetResponse>()
let fleetSequence = 0
let fleetTimer = 0
async function fleetApi(action: string, origin = '', code = ''): Promise<FleetResponse> {
  try {
    const response = await fetch('/api/fleet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        account: account.key,
        action,
        origin,
        code,
        knownModel: fleetPhotos.get(origin)?.model,
      }),
      signal: AbortSignal.timeout(9000),
    })
    if (response.status === 401) expired()
    if (!response.ok)
      return {
        error:
          ({ 400: 'address', 428: 'fresh', 403: 'owner', 409: 'owner' } as Record<number, string>)[
            response.status
          ] || 'offline',
      }
    return await response.json()
  } catch {
    return { error: 'offline' }
  }
}
function fleetMessage(code: string) {
  return (
    (
      {
        key: '키 폐기 · 재연결 필요',
        address: '주소와 키가 일치하는지, 허용된 HTTPS 주소인지 확인하세요.',
        invalid: '측정 시간 또는 형식 확인 필요',
        unavailable: '수집 지연 또는 미지원 버전',
        fresh: '다시 로그인한 후 30분 안에 시도하세요.',
        owner: '소유자 계정으로 다시 로그인하세요.',
        unpaired: '연결 필요',
        pending: '조회 중',
      } as Record<string, string>
    )[code] || '응답 없음'
  )
}
function fleetLocal(): FleetResponse {
  if (!data || !Array.isArray(report?.active)) return { error: 'unavailable' }
  const ratio = (v?: UsagePair) => (v?.[1] ? (100 * v[0]) / v[1] : null)
  const alarms = report.active
  const health = healthScore(data, report, admin)
  return {
    at: data.time,
    score: health.score,
    coverage: health.total,
    cpu: data.cpu,
    memory: ratio(data.memory),
    volume1: ratio(data.volume1),
    volume2: ratio(data.storage),
    warning: alarms.filter((a) => a.level === 1).length,
    critical: alarms.filter((a) => a.level === 2).length,
  }
}
function fleetState(row: FleetResponse) {
  if (row.error) return fleetMessage(row.error)
  if (!row.at || Math.abs(Date.now() / 1000 - row.at) > 100) return '갱신 지연'
  const counts = [
    row.critical ? '위험 ' + row.critical : '',
    row.warning ? '주의 ' + row.warning : '',
  ].filter(Boolean)
  return counts.join(' · ') || '알림 없음'
}
function paintFleet() {
  const button = $('#fleetOpen')
  button.hidden = !fleetSamples.size
  const rows = [fleetLocal(), ...fleetSamples.values()]
  const issues = rows.filter((r) => fleetState(r) !== '알림 없음').length
  button.textContent = '통합 ' + rows.length + '대' + (issues ? ' · 확인 ' + issues : '')
  button.classList.toggle('attention', issues > 0)
  fleetBoard(rows)
  fleetAlarmUpdate()
  const list = document.querySelector<HTMLElement>('#fleetList')
  if (!list) return
  const cards = [{ name: currentHub(), origin: '' }, ...hubs.links]
  for (const [i, item] of cards.entries()) {
    const row = i ? fleetSamples.get(item.origin) || { error: 'unpaired' } : rows[0]
    const card = list.children[i]
    if (!card) continue
    fleetIdentity(card, row, item.origin)
    const level = card.querySelector('.fleetState')
    level.textContent = fleetState(row)
    level.classList.toggle('attention', level.textContent !== '알림 없음')
    const percent = (n?: number | null) => (Number.isFinite(n) ? Math.round(n) + '%' : '—')
    const usage = card.querySelector('.fleetUsage')
    usage.replaceChildren()
    if (row.at) {
      for (const [label, value] of [
        ['CPU', row.cpu],
        ['메모리', row.memory],
        ['볼륨 1', row.volume1],
        ['볼륨 2', row.volume2],
      ] as const) {
        if (label === '볼륨 2' && value == null) continue
        const unit = make('span', '', label, usage)
        make('strong', '', percent(value), unit)
      }
    }
    card.querySelector('.fleetTime').textContent = row.at
      ? '측정 ' + new Date(row.at * 1000).toLocaleTimeString('ko-KR')
      : ''
  }
}
const fleetPending = new Map<string, Promise<FleetResponse>>()
function fleetRead(origin: string) {
  const request = fleetPending.get(origin)
  if (request) return request
  const next = fleetApi('read', origin).finally(() => {
    if (fleetPending.get(origin) === next) fleetPending.delete(origin)
  })
  fleetPending.set(origin, next)
  return next
}
async function refreshFleet() {
  if (!account.dbOwner) return
  clearTimeout(fleetTimer)
  const seq = ++fleetSequence
  const queue = [...fleetSamples.keys()]
  async function next() {
    while (seq === fleetSequence && queue.length && !document.hidden) {
      const origin = queue.shift()
      const row = await fleetRead(origin)
      if (seq !== fleetSequence) return
      fleetSamples.set(origin, row)
      paintFleet()
    }
  }
  paintFleet()
  if (!queue.length || document.hidden) return
  await Promise.all([next(), next()])
  if (seq === fleetSequence) fleetTimer = window.setTimeout(refreshFleet, 30000)
}
function fleetAction(parent: HTMLElement, label: string, run: () => void) {
  const button = make('button', 'link', label, parent)
  button.type = 'button'
  button.onclick = run
  return button
}
function fleetNotice(parent: HTMLElement) {
  const note = make('p', 'hubError', '', parent)
  note.setAttribute('role', 'alert')
  return note
}
function pairFleet(item: HubDestination) {
  openBox('조회 연결', '')
  const form = make('form', 'hubForm', null, detail)
  const field = hubField(
    form,
    item.name + ' · ' + new URL(item.origin).host,
    '',
    '조회 키 붙여넣기',
    400,
  )
  field.type = 'password'
  make(
    'p',
    'hubHint',
    '대상 NAS의 설정 → NAS 전환 → 통합 모니터링에서 조회 키를 발급하세요. 외부 주소는 이 NAS의 serviceOrigins 허용 목록에 등록해야 합니다.',
    form,
  )
  const note = fleetNotice(form)
  const actions = make('div', 'hubActions', null, form)
  fleetAction(actions, '취소', showFleet)
  const submit = make('button', 'save', '연결', actions)
  submit.type = 'submit'
  form.onsubmit = async (e) => {
    e.preventDefault()
    submit.disabled = true
    const code = field.value.trim()
    field.value = ''
    const row = await fleetApi('pair', item.origin, code)
    if (!hubs.links.some((entry) => entry.origin === item.origin)) {
      void fleetApi('remove', item.origin)
      return
    }
    field.value = ''
    submit.disabled = false
    if (row.error) {
      note.textContent = fleetMessage(row.error)
      return
    }
    fleetSamples.set(item.origin, row)
    if (form.isConnected && dlg.open) showFleet()
    void refreshFleet()
  }
}
async function manageFleet() {
  openBox('이 NAS의 조회 키', '')
  const box = make('div', 'fleetKeys', null, detail)
  make(
    'p',
    'hubHint',
    '신뢰하는 Orbit Hub 소유자에게만 공유하세요. 모델·건강 점수·사용률과 주의·위험 건수를 조회할 수 있습니다. 폐기 또는 재발급할 때까지 유효합니다.',
    box,
  )
  const state = make('p', 'hubHint', '확인 중', box)
  const note = fleetNotice(box)
  const controls = make('div', 'hubActions', null, box)
  const field = make('input', 'fleetCode', null, box)
  field.readOnly = true
  field.hidden = true
  field.setAttribute('aria-label', '조회 키')
  field.onclick = () => field.select()
  async function updateKey(op: string) {
    controls.replaceChildren()
    field.hidden = true
    field.value = ''
    const result = await fleetApi(op)
    if (!box.isConnected || !dlg.open) return
    note.textContent = result.error ? fleetMessage(result.error) : ''
    state.textContent = result.issued
      ? '발급됨 · 폐기 전까지 유효'
      : result.error
        ? ''
        : '발급된 키 없음'
    if (result.code && box.isConnected && dlg.open) {
      dlg.addEventListener(
        'close',
        () => {
          field.value = ''
        },
        { once: true },
      )
      field.value = result.code
      field.hidden = false
      field.select()
      make('p', 'hubHint', '지금만 표시됩니다. 복사 후 안전하게 전달하세요.', box)
    }
    if (!result.error) {
      fleetAction(controls, result.issued ? '재발급' : '발급', () => {
        if (!result.issued || confirm('기존 연결을 해제하고 재발급할까요?')) void updateKey('issue')
      })

      if (result.issued)
        fleetAction(controls, '폐기', () => {
          if (confirm('이 키를 쓰는 모든 연결을 해제할까요?')) void updateKey('revoke')
        })
    }
    fleetAction(controls, '목록', showFleet)
  }
  await updateKey('info')
}

async function unpairFleet(origin: string) {
  const result = await fleetApi('remove', origin)
  if (result.error) {
    fleetSamples.set(origin, result)
    paintFleet()
    return
  }
  fleetSamples.delete(origin)
  fleetPending.delete(origin)
  fleetPhotos.delete(origin)
  forgetFleet(origin)
  if (dlg.open && document.querySelector('#fleetList')) showFleet()
  void refreshFleet()
}
function showFleet() {
  if (!account.dbOwner) return
  openBox('통합 모니터링', '')
  if (fleetSamples.size)
    fleetAction(detail, '통합 운영 리포트', () => fleetReport()).className =
      'hubAdd fleetReportOpen'
  const list = make('div', 'hubList', null, detail)
  list.id = 'fleetList'
  for (const item of [{ name: currentHub() + ' · 현재', origin: '' }, ...hubs.links]) {
    const card = make('div', 'fleetCard', null, list)
    const head = make('div', 'row', null, card)
    const pic = make('span', 'fleetPicture', null, head)
    pic.setAttribute('aria-hidden', 'true')
    const identity = make('div', 'fleetName', null, head)
    make('b', '', item.name, identity)
    make('small', 'fleetModel', null, identity)
    const facts = make('div', 'fleetFacts', null, head)
    make('b', 'fleetScore', null, facts)
    make('small', 'fleetState', null, facts)
    make('small', 'fleetUsage', null, card)
    const foot = make('div', 'row', null, card)
    make('small', 'fleetTime', null, foot)
    if (!item.origin || fleetSamples.has(item.origin))
      fleetAction(foot, '통계', () => fleetStats(item.name, item.origin))
    if (item.origin) {
      const paired = fleetSamples.has(item.origin)
      if (!paired) fleetAction(foot, '조회 연결', () => pairFleet(item))
      else fleetAction(foot, '연결 해제', () => void unpairFleet(item.origin))
    }
  }
  const controls = make('div', 'hubActions', null, detail)
  fleetAction(controls, 'NAS 목록', showHubs)
  fleetAction(controls, '이 NAS의 조회 키', () => void manageFleet())
  make(
    'p',
    'hubHint',
    '30초마다 갱신합니다. 통신이 끊기면 자동으로 다시 시도합니다. 연결 해제 전까지 이 계정에 연결을 보관합니다.',
    detail,
  )
  void refreshFleet()
}
function syncFleet(next: HubDirectory) {
  if (!account.dbOwner) return
  for (const origin of fleetSamples.keys()) {
    if (!next.links.some((item) => item.origin === origin)) {
      fleetSamples.delete(origin)
      fleetPending.delete(origin)
      fleetPhotos.delete(origin)
      forgetFleet(origin)
      void fleetApi('remove', origin)
    }
  }
  void refreshFleet()
}
if (account.dbOwner) {
  $('#fleetOpen').onclick = showFleet
  document.addEventListener('visibilitychange', () => void refreshFleet())
  void fleetApi('info').then((result) => {
    for (const origin of result.origins || []) {
      if (hubOrigin(origin) === origin && !hubs.links.some((item) => item.origin === origin))
        hubs.links.push({ name: new URL(origin).host, origin })
    }
    paintHubSwitch()
    for (const item of hubs.links) {
      if (result.origins?.includes(item.origin)) fleetSamples.set(item.origin, { error: 'pending' })
    }
    void refreshFleet()
  })
}
