const timelineKinds = {
  system: '시스템',
  docker: 'Docker',
  disk: '저장 공간',
  database: '데이터베이스',
  service: '서비스',
  backup: '백업',
  security: '보안',
  update: '업데이트',
}
const timelineLevels = {
  info: '정보',
  success: '성공',
  warning: '주의',
  critical: '위험',
  recovered: '복구',
}
interface HistoryEvent {
  time: number
  title: string
  reason: string
  level: keyof typeof timelineLevels
  category: keyof typeof timelineKinds
  start?: number
  advice?: string
  noteId?: number
  boot?: boolean
  related?: boolean
}
interface TimelineResponse {
  items: HistoryEvent[]
  limited: boolean
  at: number
}
interface TimelineEntry {
  event: HistoryEvent
  children: HistoryEvent[]
}

function timelineTabs(history: boolean, parent: HTMLElement = detail) {
  if (!canUseMenu('timeline')) return
  const tabs = make('div', 'tlTabs', null, parent)
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', '알림 센터 화면')
  for (const [label, active, open] of [
    ['알림', !history, healthCenter],
    ['이벤트 이력', history, showTimeline],
  ] as const) {
    const b = make('button', '', label, tabs)
    b.setAttribute('aria-pressed', String(active))
    if (!active) b.onclick = open
  }
}
function timelineDay(at: number) {
  const date = new Date(at * 1000)
  const today = new Date()
  const prior = new Date(today)
  prior.setDate(today.getDate() - 1)
  const prefix =
    date.toDateString() === today.toDateString()
      ? '오늘 · '
      : date.toDateString() === prior.toDateString()
        ? '어제 · '
        : ''
  return (
    prefix + date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })
  )
}
function timelineClock(at: number) {
  return new Date(at * 1000).toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
function timelineDuration(t: number) {
  const h = Math.floor(t / 3600),
    m = Math.floor((t % 3600) / 60),
    s = Math.floor(t % 60)
  return [h && h + '시간', m && m + '분', s && s + '초'].filter(Boolean).join(' ') || '0초'
}
function timelineSearch(x: HistoryEvent) {
  return [timelineKinds[x.category], timelineLevels[x.level], x.title, x.reason]
    .join(' ')
    .toLowerCase()
}
function timelineGroups(items: HistoryEvent[], filter: string, search: string) {
  const entries: TimelineEntry[] = []
  const query = search.trim().toLowerCase()
  const roots = items.filter((e) => e.boot)
  const nested = new Map<HistoryEvent, HistoryEvent[]>()
  for (const e of items) {
    if (filter && e.level !== filter) continue
    if (query && !timelineSearch(e).includes(query)) continue
    const root =
      !filter && !query && e.related
        ? roots.find((b) => e.time >= b.time - 120 && e.time <= b.time + 300)
        : null
    if (root) {
      if (!nested.has(root)) nested.set(root, [])
      nested.get(root).push(e)
    } else entries.push({ event: e, children: [] })
  }
  for (const entry of entries) entry.children = nested.get(entry.event) || []
  return entries
}
function timelineItem(parent: HTMLElement, e: HistoryEvent) {
  const button = make('button', 'tlItem', null, parent)
  button.dataset.level = e.level
  make('time', '', timelineClock(e.time), button).dateTime = new Date(e.time * 1000).toISOString()
  const content = make('span', 'tlContent', null, button)
  const top = make('span', 'tlTop', null, content)
  make('span', 'tlKind', timelineKinds[e.category], top)
  make('span', 'tlLevel', timelineLevels[e.level], top)
  make('b', '', e.title, content)
  if (e.reason !== timelineLevels[e.level]) make('span', 'tlReason', e.reason, content)
  if (e.level === 'recovered' && e.start && e.time >= e.start)
    make('small', '', timelineDuration(e.time - e.start) + ' 후 해제', content)
  make('span', 'tlArrow', '›', button).setAttribute('aria-hidden', 'true')
  button.onclick = () => timelineDetail(e, button)
}
function timelineDetail(e: HistoryEvent, origin: HTMLButtonElement) {
  const list = $('#timeline')
  const top = detail.scrollTop
  list.hidden = true
  const card = make('div', 'tlDetail', null, detail)
  card.dataset.level = e.level
  const back = make('button', 'link', '‹ 이벤트 이력', card)
  back.onclick = () => {
    card.remove()
    list.hidden = false
    detail.scrollTop = top
    origin.focus({ preventScroll: true })
  }
  make('span', 'tlLevel', timelineLevels[e.level], card)
  make('h3', '', e.title, card)
  make(
    'small',
    '',
    timelineKinds[e.category] + ' · ' + new Date(e.time * 1000).toLocaleString('ko-KR'),
    card,
  )
  make('p', '', e.reason, card)
  if (e.start && e.time >= e.start && (e.level === 'recovered' || e.category === 'backup')) {
    make('p', 'dim', '시작 ' + new Date(e.start * 1000).toLocaleString('ko-KR'), card)
    make(
      'b',
      '',
      (e.level === 'recovered' ? '감지부터 해제까지 ' : '작업 시간 ') +
        timelineDuration(e.time - e.start),
      card,
    )
  }
  if (e.advice && e.level !== 'recovered') make('p', 'dim', e.advice, card)
  if (e.noteId && allNotes().some((n) => n.id === e.noteId)) markNotes([{ id: e.noteId }])
  detail.scrollTop = 0
  back.focus()
}
function timelineGroup(parent: HTMLElement, entry: TimelineEntry) {
  timelineItem(parent, entry.event)
  if (!entry.children.length) return
  const cluster = make('details', 'tlCluster', null, parent)
  make('summary', '', '재부팅 전후 이벤트 ' + entry.children.length + '건', cluster)
  cluster.ontoggle = () => {
    if (!cluster.open || cluster.childElementCount > 1) return
    make(
      'small',
      '',
      '재부팅 전 2분부터 이후 5분까지의 기록입니다. 원인은 다를 수 있습니다.',
      cluster,
    )
    for (const e of entry.children) timelineItem(cluster, e)
  }
}
function timelineButtons(
  parent: HTMLElement,
  labels: string[],
  initial: number,
  change: (index: number) => void,
) {
  const items = labels.map((label, index) => {
    const b = make('button', '', label, parent)
    b.setAttribute('aria-pressed', String(index === initial))
    b.onclick = () => {
      for (const item of items) item.setAttribute('aria-pressed', String(item === b))
      change(index)
    }
    return b
  })
}
function renderTimelinePages(body: HTMLElement, found: TimelineEntry[]) {
  let index = 0,
    last = ''
  function more() {
    const end = Math.min(index + 40, found.length)
    for (; index < end; index++) {
      const entry = found[index]
      const day = timelineDay(entry.event.time)
      if (day !== last) make('h3', 'tlDay', day, body)
      last = day
      timelineGroup(body, entry)
    }
    if (end < found.length) {
      const next = make('button', 'link tlMore', '더 보기', body)
      next.onclick = () => {
        next.remove()
        more()
      }
    }
  }
  more()
}
function showTimeline() {
  if (!canUseMenu('timeline')) return
  openBox('알림 센터', '')
  const panel = make('div', '', null, detail)
  panel.id = 'timeline'
  timelineTabs(true, panel)
  const tools = make('div', 'tlTools', null, panel)
  const periods = make('div', 'tlPeriods', null, tools)
  const search = make('input', '', null, tools)
  search.type = 'search'
  search.placeholder = '이벤트 검색'
  search.setAttribute('aria-label', '이벤트 검색')
  const levels = make('div', 'tlLevels', null, panel)
  const status = make('div', 'tlStatus', null, panel)
  status.setAttribute('role', 'status')
  const body = make('div', 'tlList', null, panel)
  let days = 1,
    filter = '',
    request = 0,
    response: TimelineResponse | null = null
  function draw() {
    if (!response) return
    const found = timelineGroups(response.items, filter, search.value)
    const count = found.reduce((sum, v) => sum + 1 + v.children.length, 0)
    body.replaceChildren()
    status.textContent = count
      ? count.toLocaleString() + '건 · ' + timelineClock(response.at) + ' 조회'
      : '조건에 맞는 이벤트가 없습니다.'
    renderTimelinePages(make('div', '', null, body), found)
    if (response.limited) make('small', 'tlFoot', '최근 5,000건까지 표시합니다.', body)
    if (admin)
      make(
        'small',
        'tlFoot',
        '로그인은 최근 감사 기록 500건, 백업은 최근 작업 3,000건 범위에서 표시합니다.',
        body,
      )
    if (!entryReduced.matches && !search.value)
      body.animate(
        [
          { opacity: 0.45, transform: 'translateY(4px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 210 },
      )
  }
  async function load() {
    const seq = ++request
    response = null
    body.replaceChildren()
    status.textContent = '기록을 불러오는 중입니다.'
    try {
      const res = await fetch('/api/timeline?days=' + days, {
        cache: 'no-store',
        signal: AbortSignal.timeout(16000),
      })
      sessionCheck(res)
      if (!res.ok) throw Error()
      const result: TimelineResponse = await res.json()
      if (seq !== request || !panel.isConnected) return
      response = result
      draw()
    } catch {
      if (seq === request)
        status.textContent = '기록을 불러오지 못했습니다. 기간을 눌러 다시 시도하세요.'
    }
  }
  timelineButtons(periods, ['24시간', '7일', '30일'], 0, (i) => {
    days = [1, 7, 30][i]
    void load()
  })
  timelineButtons(levels, ['전체', '주의', '위험', '복구'], 0, (i) => {
    filter = ['', 'warning', 'critical', 'recovered'][i]
    draw()
  })
  search.oninput = draw
  void load()
}
