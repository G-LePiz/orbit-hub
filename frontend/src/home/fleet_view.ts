interface FleetAlarm {
  id: string
  key: string
  level: number
  time: number
  title: string
  reason: string
  advice: string
}
const fleetPhotos = new Map<string, { model: string; image: string }>()
function fleetAlarmUpdate() {
  const next: FleetAlarm[] = []
  for (const item of hubs.links) {
    const row = fleetSamples.get(item.origin)
    if (!row || row.error === 'pending' || row.error === 'unpaired') continue
    const reason = fleetState(row)
    const level = row.critical ? 2 : reason === '알림 없음' ? 0 : 1
    const event = fleetChange(item.origin, level ? reason : '정상 복구', level)
    if (!level) continue
    const key = 'fleet:' + item.origin
    const last = fleetAlarms.find((x) => x.key === key && x.reason === reason)
    const time = last?.time || event?.time || Math.floor(Date.now() / 1000)
    next.push({
      id: last?.id || key + '-' + time + '-' + reason,
      key,
      level: row.critical ? 2 : 1,
      time,
      title: item.name,
      reason,
      advice: row.error
        ? '연결 주소와 키를 확인하세요. 통신 오류는 자동으로 다시 조회합니다.'
        : 'NAS 전환에서 해당 장치를 열어 상세 알림을 확인하세요.',
    })
  }
  fleetAlarms = next
  paintHealth()
}
function fleetIdentity(card: Element, row: FleetResponse, origin: string) {
  const badge = card.querySelector<HTMLElement>('.fleetScore')
  const image = card.querySelector<HTMLElement>('.fleetPicture')
  const model = card.querySelector<HTMLElement>('.fleetModel')
  if (row.image?.startsWith('data:image/') && row.model)
    fleetPhotos.set(origin, { model: row.model, image: row.image })
  const photo = fleetPhotos.get(origin)
  const src = origin
    ? photo?.image
    : getComputedStyle(document.querySelector('#device .product')).backgroundImage
  image.style.backgroundImage = origin && src ? 'url("' + src + '")' : src || ''
  image.hidden = !src || src === 'none'
  model.textContent = origin ? row.model || photo?.model || '' : $('#sky h1').textContent
  badge.textContent =
    row.score != null ? (row.coverage < 100 ? '부분 평가 ' : '건강 ') + row.score + '점' : ''
  badge.hidden = !badge.textContent
  card.setAttribute(
    'data-risk',
    row.critical ? 'critical' : row.warning || row.error ? 'warn' : 'ok',
  )
}
function fleetPeriod(days: number, select: (n: number) => void) {
  const controls = make('div', 'fleetPeriod', null, detail)
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', '조회 기간')
  for (const span of [1, 7]) {
    const button = fleetAction(controls, span === 1 ? '24시간' : '7일', () => {
      if (days === span) return
      select(span)
      detail
        .querySelector<HTMLButtonElement>('.fleetPeriod [aria-pressed="true"]')
        ?.focus({ preventScroll: true })
    })
    button.setAttribute('aria-pressed', String(days === span))
  }
}

function fleetCardFooter(card: Element, item: HubDestination, row: FleetResponse) {
  const actions = card.querySelector<HTMLElement>('.fleetLinks')
  const linked = !item.origin || fleetSamples.has(item.origin)
  const renew = linked && row.error === 'key'
  const signature = [linked, renew].join(':')
  if (actions.dataset.state === signature) return
  actions.dataset.state = signature
  actions.replaceChildren()
  if (linked) fleetAction(actions, '통계', () => fleetStats(item.name, item.origin))
  if (!item.origin) return
  if (!linked || renew) fleetAction(actions, renew ? '키 변경' : '조회 연결', () => pairFleet(item))
  if (linked) fleetAction(actions, '연결 해제', () => void unpairFleet(item.origin))
}

function drawFleetUsage(card: Element, row: FleetResponse) {
  const usage = card.querySelector<HTMLElement>('.fleetUsage')
  const values = [row.cpu, row.memory, row.volume1, row.volume2]
  const signature = row.at ? values.map((v) => (v == null ? '-' : Math.round(v))).join(':') : ''
  if (usage.dataset.signature === signature) return
  usage.dataset.signature = signature
  usage.replaceChildren()
  if (!row.at) return
  for (const [i, label] of ['CPU', '메모리', '볼륨 1', '볼륨 2'].entries()) {
    const value = values[i]
    if (i === 3 && value == null) continue
    const unit = make('span', '', label, usage)
    make('strong', '', Number.isFinite(value) ? Math.round(value) + '%' : '—', unit)
  }
}
