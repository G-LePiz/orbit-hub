// Fit the median pairwise slope of daily medians to suppress isolated spikes.
function median(values) {
  const v = values.slice().sort((a, b) => a - b),
    i = Math.floor(v.length / 2)
  return v.length ? (v[i] + v[v.length - 1 - i]) / 2 : null
}
function estimateSpace(r: UsageHistory, key: string, pair: UsagePair) {
  const [used, total] = pair,
    free = total - used,
    stats = r.totals[key + 'Bytes']
  const samples = r.points
    .filter((x) => Number.isFinite(x[1][key]?.[0]))
    .map(([t, v]) => [t, (v[key][0] * total) / 100])
  const out = {
    reason: undefined as string | undefined,
    samples,
    days: 0,
    span: 0,
    rate: null,
    eta: null,
    change: stats ? stats[4] - stats[3] : null,
  }
  const hold = (reason) => ({ ...out, reason })
  if (free <= 0) return hold('공간 소진')
  if (!samples.length || !stats) return hold('수집 대기')
  const day = 86400,
    step = r.step
  const begin = Math.max(samples[0][0], r.first || 0)
  out.span = Math.max(0, (r.end - begin) / day)
  const medians = []
  for (let i = 0; i < 30; i++) {
    const until = r.end - i * day
    const group = samples.filter(([t]) => t > until - day && t <= until && t + step > begin)
    if (group.length >= 3)
      medians.push([median(group.map((x) => x[0])), median(group.map((x) => x[1]))])
  }
  out.days = medians.length
  if (r.end - samples.at(-1)[0] > step * 2) return hold('최근 기록 부족')
  if (out.span < 7 || out.days < 7) return hold('기록 수집 중')
  if (out.days < Math.floor(out.span) * 0.7) return hold('연속 기록 부족')
  if (
    Math.abs((r.totals[key][0] * total) / 100 - stats[0]) > Math.max(1024 * 1024, total * 0.00001)
  )
    return hold('볼륨 용량 변경 감지')
  const slopes = []
  medians.forEach(([t, v], i) => {
    for (const [u, w] of medians.slice(i + 1)) slopes.push(((v - w) * day) / (t - u))
  })
  const rate = median(slopes)
  out.rate = rate
  if (Math.abs(rate) < 1) {
    out.rate = 0
    return hold('사용량 유지')
  }
  if (rate <= 0) return hold(rate === 0 ? '사용량 유지' : '사용량 감소')
  if (slopes.filter((v) => v > 0).length < slopes.length * 0.65) return hold('사용량 변동이 큽니다')
  const eta = free / rate
  if (eta > 3650) return hold('10년 이상 · 장기 추정')
  out.eta = eta
  return out
}
let capacityCache, capacityLoad
async function capacityHistory() {
  if (capacityCache && Date.now() - capacityCache.at < 300000) return capacityCache.report
  if (!capacityLoad)
    capacityLoad = (async () => {
      const res = await fetch('/api/history?days=30&offset=0', {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      })
      if (!res.ok) throw Error()
      sessionCheck(res)
      const report = await res.json()
      capacityCache = { at: Date.now(), report }
      return report
    })().finally(() => {
      capacityLoad = null
    })
  return capacityLoad
}
function signedSpace(v) {
  return v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + size(Math.abs(v))
}
function forecastGraph(el, r, plan, pair) {
  const points = plan.samples
  if (!points.length) return
  const [used, total] = pair,
    project = plan.eta != null
  const begin = Math.max(r.first || 0, points[0][0]),
    end = r.end
  const extent = project ? Math.min(30, plan.eta) * 86400 : 0
  const x = (t) => (400 * (Math.max(begin, t) - begin)) / Math.max(1, end + extent - begin)
  const y = (v) => 100 * (1 - Math.min(1, v / total))
  let path = '',
    prev
  for (const [t, v] of points) {
    path += (!prev || t - prev > r.step ? 'M' : 'L') + x(t) + ' ' + y(v) + 'h.1'
    prev = t
  }
  const future = project
    ? '<path d="M' +
      x(end) +
      ' ' +
      y(used) +
      'L400 ' +
      y(used + (plan.rate * extent) / 86400) +
      '" stroke="var(--mint)" stroke-dasharray="5 4"/>'
    : ''
  el.innerHTML =
    '<div class="row"><small>사용률 · 6시간 평균</small><small>' +
    (project ? '점선 · 향후 ' + Math.ceil(extent / 86400) + '일 추정' : '실측 기록') +
    '</small></div><svg viewBox="0 0 400 100" preserveAspectRatio="none" role="img" aria-label="볼륨 사용률 추이"><g stroke="var(--line)" stroke-width="1"><path d="M0 0H400M0 50H400M0 100H400"/></g><g fill="none" stroke-width="2.5" stroke-linecap="round"><path d="' +
    path +
    '" stroke="var(--act)"/>' +
    future +
    '</g><circle cx="' +
    x(end) +
    '" cy="' +
    y(used) +
    '" r="3.8" fill="var(--act)"/></svg><div class="row"><small>' +
    historyDate(begin, false) +
    '</small><small>' +
    historyDate(end + extent, false) +
    '</small></div>'
}
async function showVolume(i) {
  const key = i === 2 ? 'vol1' : 'vol2',
    name = i === 2 ? '볼륨 {{vol1}}' : '볼륨 {{vol2}}'
  const pair = i === 2 ? data?.volume1 : data?.storage,
    stamp = i === 2 ? data?.measured : data?.time
  if (!pair?.[1]) return openBox(name, '<p>최신 용량을 기다리는 중입니다.</p>')
  const [used, total] = pair,
    pct = (used / total) * 100
  openBox(
    name + ' · 저장 공간',
    '<div class="capacity"><div class="capacityHead"><b>' +
      pct.toFixed(2) +
      '%</b><span>' +
      fmt(pair) +
      '</span></div><div class="capacityTrack"><div style="width:' +
      Math.min(pct, 100) +
      '%"></div></div>' +
      lines([['남은 공간', size(total - used)]]) +
      '<small>{{model}} · ' +
      historyDate(stamp) +
      ' 기준</small><div class="forecast" role="status">최근 30일 이력을 분석하고 있습니다.</div></div>',
  )
  detail.scrollTop = 0
  if (admin) storageSection($('.capacity'), i === 2 ? '{{vol1}}' : '{{vol2}}')
  const box = $('.forecast')
  if (!canUseMenu('statistics')) {
    box.remove()
    return
  }
  try {
    const r = await capacityHistory()
    if (!box.isConnected || !dlg.open) return
    const p = estimateSpace(r, key, pair)
    const etaText = (days) =>
      days < 1
        ? '1일 이내'
        : days >= 730
          ? '약 ' + (days / 365).toFixed(1) + '년 후'
          : new Date((stamp + days * 86400) * 1000).toLocaleDateString('ko-KR') + '경'
    const reason = p.reason || etaText(p.eta)
    const guide =
      p.reason === '기록 수집 중'
        ? '최소 7일의 기록이 필요합니다. 하루에 6시간 구간 3개 이상이 수집된 날을 집계합니다.'
        : '최근 최대 30일의 일별 사용량 중앙값으로 증가 추세를 계산합니다. 삭제·백업 등으로 실제 소진일은 달라질 수 있습니다.'
    box.innerHTML =
      '<div class="forecastTop"><small>예상 소진 시점</small><h3>' +
      reason +
      '</h3><span>최근 30일 중 유효 기록 ' +
      p.days +
      '일</span></div><div class="capacityPlot"></div>' +
      lines([
        ['수집 기간 순변화', signedSpace(p.change)],
        ['하루 변화 추정', signedSpace(p.rate)],
        [
          '90% 도달 예상',
          pct >= 90 ? '이미 도달' : p.eta == null ? '—' : etaText((total * 0.9 - used) / p.rate),
        ],
      ]) +
      '<p>' +
      guide +
      '</p><button class="link">사용 통계 보기　›</button>'
    forecastGraph(box.querySelector('.capacityPlot'), r, p, pair)
    box.querySelector('button').onclick = () => {
      dlg.close()
      historyMetric = key
      historyOffset = 0
      historyDays = 30
      for (const b of historyPanel.querySelectorAll<HTMLButtonElement>('[data-days]'))
        b.setAttribute('aria-pressed', String(+b.dataset.days === 30))
      selectStatistics(false)
      view(admin ? 3 : 2)
    }
  } catch {
    box.textContent = '이력을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.'
  }
}
