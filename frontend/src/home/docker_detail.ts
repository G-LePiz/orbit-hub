interface DockerSeries {
  start: number
  end: number
  points: [number, number | null, number | null][]
}
function dockerChart(parent: HTMLElement, r: DockerSeries, metric: 1 | 2, live: boolean) {
  const cpu = metric === 1
  const box = make('div', cpu ? 'dkChart' : 'dkChart ram', null, parent)
  const values = r.points.map((p) => p[metric]).filter((x) => x != null)
  const peak = values.length ? Math.max(...values) : 0
  const head = make('div', 'dkLine', null, box)
  make('b', '', cpu ? 'CPU' : '메모리', head)
  const value = (x: number) => (cpu ? +x.toFixed(2) + '%' : size(x))
  make(
    'small',
    '',
    values.length ? (live ? '최고 ' : '시간 평균 최고 ') + value(peak) : '측정 기록 없음',
    head,
  )
  if (!values.length) return
  const height = cpu ? Math.max(5, peak) : Math.max(1, peak)
  const parts: string[] = []
  const path: string[] = []
  let last = 0
  for (const [t, c, m] of r.points) {
    const v = cpu ? c : m
    if (v == null) {
      last = 0
      continue
    }
    const x = (392 * (t - r.start)) / Math.max(1, r.end - r.start) + 4
    const y = 62 - (56 * v) / height
    const move = !last || t - last > (live ? 150 : 3600)
    if (move) parts.push(`<circle cx="${x}" cy="${y}" r="2" fill="currentColor"/>`)
    path.push((move ? 'M' : 'L') + x + ' ' + y)
    last = t
  }
  parts.push(`<path d="${path.join(' ')}"/>`)
  const graph = make('div', 'dkGraph', null, box)
  graph.innerHTML = `<svg viewBox="0 0 400 68" preserveAspectRatio="none" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round"><path opacity=".22" stroke-dasharray="3 4" d="M4 6H396 M4 34H396 M4 62H396"/>${parts.join('')}</svg>`
  const foot = make('div', 'dkLine', null, box)
  make('small', '', serviceTime(r.start), foot)
  make('small', '', serviceTime(r.end), foot)
}
function dockerFacts(area: HTMLElement, x: ContainerInfo | undefined) {
  area.replaceChildren()
  if (!x) {
    make('p', 'dim', '현재 목록에서 확인할 수 없습니다.', area)
    return
  }
  const warn = dockerAlert(x.name) || (x.check === 'unhealthy' ? '상태 검사 실패' : '')
  if (warn) make('div', 'dkWarning', warn, area)
  const state = dockerLabels[x.state] || '미확인'
  make(
    'small',
    'dim',
    [x.project, state, clockText(new Date(data.measured * 1000), true) + ' 기준']
      .filter(Boolean)
      .join(' · '),
    area,
  )
  const metrics = make('div', 'dkMetrics', null, area)
  for (const [label, value] of [
    ['CPU', x.cpu],
    ['메모리', x.memory],
    ['자동 재시작', x.restarts == null ? null : x.restarts + '회'],
  ]) {
    make('b', '', value ?? '—', make('div', '', label, metrics))
  }
}
function dockerMore(area: HTMLElement, x: ContainerInfo | undefined) {
  area.replaceChildren()
  if (!x) return
  const started = Date.parse(x.started || '')
  function pair(label: string, val: string) {
    const row = make('div', 'dkLine', null, area)
    make('span', 'dim', label, row)
    make('b', '', val, row)
  }
  pair('이미지', x.image || '—')
  if (started > 0) {
    pair('최근 시작', new Date(started).toLocaleString('ko-KR'))
    if (x.state === 'running')
      pair('실행 시간', uptime(Math.max(0, Math.floor((Date.now() - started) / 1000))))
  }
  if (x.limit != null) pair('메모리 제한', x.limit ? size(x.limit) : '제한 없음')
  if (x.check)
    pair(
      '상태 검사',
      { healthy: '정상', unhealthy: '실패', starting: '시작 중' }[x.check] || x.check,
    )
  if (x.state === 'exited' && x.exitCode != null) pair('종료 코드', String(x.exitCode))
  if (x.io) {
    pair('수신 / 송신', x.io.slice(0, 2).join(' / '))
    pair('읽기 / 쓰기', x.io.slice(2).join(' / '))
    make('small', 'dim', '네트워크와 디스크는 Docker가 보고한 누적 전송량입니다.', area)
  }
}
function openDockerDetail(item: ContainerInfo) {
  openBox(item.name, '')
  const box = make('div', '', null, detail)
  box.id = 'dkDetail'
  const facts = make('div', '', null, box)
  const options = make('div', 'dkPeriods', null, box)
  options.setAttribute('role', 'group')
  options.setAttribute('aria-label', '사용량 조회 기간')
  const charts = make('div', '', null, box)
  charts.setAttribute('role', 'status')
  const more = make('details', 'dkExtras', null, box)
  make('summary', '', '실행 정보 및 입출력', more)
  const extra = make('div', '', null, more)
  let hours = 1,
    seq = 0,
    stamp = 0
  async function loadChart(refresh = false) {
    const id = ++seq
    charts.setAttribute('aria-busy', 'true')
    if (!refresh) charts.textContent = '측정 기록을 불러오는 중입니다.'
    try {
      const res = await fetch(
        '/api/container?name=' + encodeURIComponent(item.name) + '&hours=' + hours,
        { cache: 'no-store', signal: AbortSignal.timeout(14000) },
      )
      sessionCheck(res)
      if (!res.ok) throw Error()
      const result: DockerSeries = await res.json()
      if (id !== seq || !box.isConnected || !dlg.open) return
      charts.replaceChildren()
      dockerChart(charts, result, 1, hours === 1)
      dockerChart(charts, result, 2, hours === 1)
      make(
        'small',
        'dim',
        hours === 1
          ? '최근 1시간 · NAS에서 측정할 때마다 갱신됩니다.'
          : '같은 이름의 컨테이너를 시간당 평균으로 표시합니다.',
        charts,
      )
      if (!entryReduced.matches)
        charts.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 250 })
    } catch {
      if (id === seq)
        charts.textContent = '측정 기록을 불러오지 못했습니다. 기간을 눌러 다시 시도하세요.'
    } finally {
      if (id === seq) charts.removeAttribute('aria-busy')
    }
  }
  for (const [n, label] of [
    [1, '실시간'],
    [24, '24시간'],
    [168, '7일'],
    [720, '30일'],
  ] as const) {
    const b = make('button', '', label, options)
    b.setAttribute('aria-pressed', String(n === hours))
    b.onclick = () => {
      hours = n
      for (const other of options.children) other.setAttribute('aria-pressed', String(b === other))
      void loadChart()
    }
  }
  function updateDetail() {
    const current = data?.containers?.find((x) => x.name === item.name)
    dockerFacts(facts, current)
    dockerMore(extra, current)
    stamp = data?.measured
    void loadChart(true)
  }
  charts.textContent = '측정 기록을 불러오는 중입니다.'
  updateDetail()
  const timer = setInterval(() => {
    if (!dlg.open || !box.isConnected) {
      clearInterval(timer)
      return
    }
    if (!document.hidden && stamp !== data?.measured) updateDetail()
  }, 2000)
}
