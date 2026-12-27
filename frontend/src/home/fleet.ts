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
    drawFleetUsage(card, row)
    fleetCardFooter(card, item, row)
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
    make('div', 'fleetLinks', null, foot)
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
  void resumeFleet()
}
async function resumeFleet() {
  if (!account.dbOwner) return
  const result = await fleetApi('info')
  if (result.error) {
    if (result.error === 'offline') window.setTimeout(resumeFleet, 30000)
    return
  }
  for (const origin of result.origins || []) {
    if (hubOrigin(origin) === origin && !hubs.links.some((item) => item.origin === origin))
      hubs.links.push({ name: new URL(origin).host, origin })
  }
  paintHubSwitch()
  for (const item of hubs.links) {
    if (result.origins?.includes(item.origin) && !fleetSamples.has(item.origin))
      fleetSamples.set(item.origin, { error: 'pending' })
  }
  void refreshFleet()
}
