interface ShareSample {
  name: string
  at?: number
  bytes?: number
  trash?: number
  large?: number
  partial?: boolean
  error?: boolean
  history?: [number, number][]
  files?: [number, string][]
}
interface ShareSnapshot {
  rows: ShareSample[]
  hour?: number
  now?: number
}
function storageSection(parent: HTMLElement, volume: string) {
  const panel = make('details', 'sharePanel', null, parent)
  make('summary', '', '공유 폴더 분석', panel)
  const body = make('div', 'shareBody', null, panel)
  let busy = false
  panel.ontoggle = async () => {
    if (!panel.open || busy || body.dataset.loaded) return
    busy = true
    body.textContent = '최근 분석 결과를 불러오는 중입니다.'
    try {
      const res = await fetch('/api/storage?volume=' + volume, {
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      })
      sessionCheck(res)
      if (!res.ok) throw Error()
      const result: ShareSnapshot = await res.json()
      if (!panel.isConnected) return
      body.replaceChildren()
      if (!result.rows.length) {
        make(
          'p',
          '',
          '이 볼륨에는 분석 대상으로 지정된 공유 폴더가 없습니다. NAS Agent 설정 후 예약 시각에 분석을 시작합니다.',
          body,
        )
        make('small', '', 'Agent 설정 후 적용 필요 · storage.shares', body)
        make('code', 'shareExample', '["/volume' + volume + '/photo"]', body)
      } else renderShares(body, result)
      body.dataset.loaded = '1'
    } catch {
      body.textContent = '결과를 읽지 못했습니다. 접었다가 다시 펼쳐 주세요.'
    } finally {
      busy = false
    }
  }
}
function shareLine(parent: HTMLElement, label: string, value: string) {
  const line = make('div', 'shareLine', null, parent)
  make('span', '', label, line)
  make('b', '', value, line)
  return line
}
function shareChange(row: ShareSample, days: number) {
  if (row.partial || row.error || !row.at) return null
  const target = row.at - days * 86400
  // 예약 시각 변경과 일광 절약 시간에 따른 오차만 허용합니다.
  const from = row.history?.find(([at]) => Math.abs(at - target) <= 3 * 3600)
  if (!from) return null
  const diff = row.bytes - from[1]
  const rate = from[1] > 0 ? (100 * diff) / from[1] : null
  return { row, diff, rate }
}
function shareRank(parent: HTMLElement, rows: ShareSample[]) {
  const box = make('div', 'shareRank', null, parent)
  make('h4', '', '증가율 상위 5개', box)
  const tabs = make('div', 'tlPeriods', null, box)
  const list = make('div', 'shareResults', null, box)
  list.setAttribute('aria-live', 'polite')
  const days = [1, 7, 30]
  const buttons = days.map((day) => make('button', '', day + '일', tabs))
  function draw(day: number) {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(day === days[i])))
    list.replaceChildren()
    const known = rows.map((r) => shareChange(r, day)).filter((x) => x && x.rate !== null)
    const top = known
      .filter((x) => x.diff > 0)
      .sort((a, b) => b.rate - a.rate || b.diff - a.diff)
      .slice(0, 5)
    if (!top.length)
      make(
        'small',
        '',
        known.length
          ? '비교 가능한 폴더 중 증가한 곳이 없습니다.'
          : day + '일 전과 비교할 기록이 없습니다.',
        list,
      )
    for (const { row, diff, rate } of top) {
      shareLine(
        list,
        row.name,
        '+' + (rate < 0.1 ? '0.1% 미만' : rate.toFixed(1) + '%') + ' · ' + signedSpace(diff),
      )
    }
    if (!entryReduced.matches) list.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180 })
  }
  buttons.forEach((btn, i) => (btn.onclick = () => draw(days[i])))
  draw(1)
}
function shareCard(parent: HTMLElement, row: ShareSample, max: number) {
  const box = make('details', 'shareCard', null, parent)
  const head = make('summary', '', null, box)
  const state = row.error
    ? '접근 불가'
    : !row.at
      ? '예약 대기'
      : row.partial
        ? '일부 집계'
        : size(row.bytes)
  shareLine(head, row.name, state)
  if (row.at && !row.error) {
    const bar = make('div', 'shareTrack', null, head)
    make('i', '', null, bar).style.width = (100 * row.bytes) / max + '%'
  }
  if (!row.at || row.error) {
    make(
      'p',
      '',
      row.error
        ? '공유 폴더 경로와 볼륨 연결 상태를 확인하세요.'
        : '예약 분석 후 결과를 볼 수 있습니다.',
      box,
    )
    return
  }
  make('small', '', historyDate(row.at) + ' 기준', box)
  if (row.partial)
    make('p', '', '시간 제한이나 접근 오류로 일부만 집계했습니다. 증가율에서 제외됩니다.', box)
  shareLine(box, '휴지통 포함 합계', size(row.bytes))
  shareLine(box, '휴지통', size(row.trash))
  shareLine(box, '1 GiB 이상 파일', row.large.toLocaleString() + '개')
  for (const [bytes, name] of row.files || []) shareLine(box, name, size(bytes))
  if (row.trash > 0)
    make('small', '', '휴지통에 보관할 파일이 있는지 File Station에서 먼저 확인하세요.', box)
  if (row.large && !row.files?.length)
    make('small', '', '파일명은 수집하지 않았습니다. File Station에서 크기순으로 확인하세요.', box)
}
function renderShares(parent: HTMLElement, snapshot: ShareSnapshot) {
  const rows = snapshot.rows
  const latest = Math.max(0, ...rows.map((r) => r.at || 0))
  make('small', '', '매일 ' + snapshot.hour + '시 · NAS 시간 기준', parent)
  if (latest)
    make(
      'div',
      'shareStamp',
      historyDate(latest) + ' 분석' + (snapshot.now - latest > 36 * 3600 ? ' · 갱신 지연' : ''),
      parent,
    )
  const ready = rows.filter((r) => r.at && !r.error && !r.partial)
  const max = Math.max(1, ...rows.map((r) => r.bytes || 0))
  if (ready.length) {
    const trash = ready.reduce((n, r) => n + r.trash, 0)
    const total = ready.reduce((n, r) => n + r.bytes, 0)
    const summary = make('div', 'shareSummary', null, parent)
    shareLine(summary, '집계 완료 ' + ready.length + '개', size(total))
    shareLine(summary, '포함된 휴지통', size(trash))
    shareRank(parent, ready)
  }
  make('h4', '', '폴더별 사용량', parent)
  for (const row of [...rows].sort((a, b) => (b.bytes || 0) - (a.bytes || 0)))
    shareCard(parent, row, max)
  make(
    'small',
    '',
    '파일 크기 합계입니다. 스냅샷, 압축, 하드 링크 등으로 실제 볼륨 사용량과 다를 수 있습니다. 대용량 파일 수는 휴지통을 제외합니다.',
    parent,
  )
}
