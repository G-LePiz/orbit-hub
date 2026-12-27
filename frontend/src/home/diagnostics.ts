function renderContainerWatch(cfg) {
  const names = [
    ...new Set([...(data?.containers || []).map((x) => x.name), ...cfg.required, ...cfg.ignore]),
  ].sort()
  const modes = names.map((name) => {
    const row = document.createElement('div')
    row.className = 'watchLine'
    row.innerHTML =
      '<b></b><select><option value="default">기본</option><option value="required">필수</option><option value="ignore">제외</option></select>'
    row.firstChild.textContent = name
    const s = row.lastElementChild as HTMLSelectElement
    s.id = 'watch' + $('#watchRows').childElementCount
    s.setAttribute('aria-label', String(name + ' 감시'))
    s.value = cfg.required.includes(name)
      ? 'required'
      : cfg.ignore.includes(name)
        ? 'ignore'
        : 'default'
    $('#watchRows').append(row)
    orbitPicker(s)
    return s
  })
  return { names, modes }
}
function acceptHealth(snapshot) {
  if (!monitoring) return
  if (snapshot) {
    report = snapshot
    paintProtection(snapshot.sensors?.ops)
    downSince = 0
    downEvent = null
  } else {
    downSince ||= Date.now()
    if (!downEvent && Date.now() - downSince >= 15000)
      downEvent = {
        key: 'offline',
        id: 'offline' + downSince,
        time: downSince / 1000,
        level: 2,
        title: '대시보드 연결 지연',
        reason: '최근 상태를 확인할 수 없습니다',
        advice:
          '현재 기기의 네트워크와 NAS 접속 상태를 확인하세요. 다른 알림은 마지막 수신 기준입니다.',
      }
  }
  paintHealth()
}
function noteDetail(x, fromScore = false) {
  markNotes([x])
  openBox(
    '알림 상세',
    '<div class="healthDetail"><strong></strong><h3></h3><small></small><p></p><b></b></div>',
  )
  noteBack()
  if (fromScore) {
    const back = $('#toNotes')
    back.textContent = '‹ 건강 점수'
    back.onclick = () => $('#scoreBtn').click()
  }
  const box = $('.healthDetail')
  box.dataset.level = x.level
  box.querySelector('strong').textContent = severity[x.level]
  box.querySelector('h3').textContent = x.title
  const changed = x.start && x.start !== x.time
  const prefix = changed ? '최초 감지 ' + stamp({ time: x.start }) + ' · ' : ''
  const label = !x.level ? '해제 ' : changed ? '단계 변경 ' : ''
  box.querySelector('small').textContent = prefix + label + stamp(x)
  box.querySelector('p').textContent = x.reason
  box.querySelector('b').textContent = x.level
    ? x.advice
    : '현재 감지 기준에서 벗어나 알림이 해제되었습니다.'
  if (x.key?.startsWith('fleet:')) {
    fleetAction(box, '통합 모니터링', showFleet)
    return
  }
  if (x.level && x.key !== 'offline') {
    box.dataset.alert = String(x.id)
    make('section', 'diagnosis', null, box).hidden = true
    refreshGuide()
  }
}
const diskSlots = () => {
  const n = Object.keys(report?.sensors?.smart || {}).sort((a, b) => Number(a) - Number(b))
  return n.length ? n : ['1', '2']
}
function smartDetails(initialSlot = '') {
  if (!admin) return
  openBox(
    '디스크 S.M.A.R.T.',
    '<p>5분마다 저장된 진단 결과를 읽습니다. 절전 중에는 마지막 수신값을 표시합니다.</p><div class="options" id="smartTabs">' +
      diskSlots()
        .map((n) => '<button>디스크 ' + n + '</button>')
        .join('') +
      '</div><div id="smartData"></div>',
  )
  noteBack()
  detail.scrollTop = 0
  const buttons = [...$('#smartTabs').querySelectorAll('button')]
  function draw(slot) {
    buttons.forEach((b, i) =>
      b.setAttribute('aria-pressed', String(String(slot) === String(diskSlots()[i]))),
    )
    const curr = report?.sensors?.smart?.[slot]
    const box = $('#smartData')
    box.replaceChildren()
    if (!curr) {
      box.textContent = '디스크 진단 수신 대기 중'
      return
    }
    const r = curr.last || curr,
      a = r.attrs
    const statuses = {
      passed: '통과',
      unknown: '확인 불가',
      failed: '실패',
      sleep: '절전 중',
      missing: '수집 지연',
      none: '기록 없음',
      aborted: '중단됨',
      running: '진행 중',
    }
    const display = (v, unit = '') => (v == null ? '—' : v.toLocaleString('ko-KR') + unit)
    const issues = alarmList().filter(
      (x) => x.key.split(':').slice(0, 2).join(':') === 'smart:' + slot,
    )
    const intro = document.createElement('p')
    intro.textContent =
      (['sleep', 'missing'].includes(curr.status) ? statuses[curr.status] + ' · ' : '') +
      (r.time ? new Date(r.time * 1000).toLocaleString('ko-KR') + ' 기준' : '수신 기록 없음')
    box.append(intro)
    for (const x of issues) {
      const btn = document.createElement('button')
      btn.className = 'healthRow'
      btn.dataset.level = x.level
      const tag = document.createElement('strong')
      tag.textContent = severity[x.level]
      btn.append(tag, document.createTextNode(x.reason + ' ›'))
      btn.onclick = () => noteDetail(x)
      box.append(btn)
    }
    const values = [
      ['종합 판정', statuses[r.status]],
      [
        '최근 자체 검사',
        statuses[r.test] + (r.testHour != null ? ' · ' + display(r.testHour, 'h') : ''),
      ],
      ['온도', display(a[194] ?? a[190], ' °C')],
      ['누적 가동', display(a[9], '시간')],
      ['재할당 섹터 (05)', display(a[5])],
      ['보류 섹터 (197)', display(a[197])],
      ['복구 불가 섹터 (198)', display(a[198])],
      ['전송 CRC 오류 (199)', display(a[199])],
      ['ATA 오류 기록', display(r.errors)],
    ]
    for (const [name, val] of values) {
      const line = document.createElement('div')
      line.className = 'row smartLine'
      const b = document.createElement('b')
      b.textContent = val
      line.append(document.createTextNode(name), b)
      box.append(line)
    }
    const help = document.createElement('p')
    help.textContent = '— 표시는 미수신 항목입니다. 검사 시각은 디스크 누적 가동 시간 기준입니다.'
    box.append(help)
  }
  const slots = diskSlots()
  buttons.forEach((btn, i) => (btn.onclick = () => draw(slots[i])))
  draw(slots.includes(initialSlot) ? initialSlot : slots[0])
}
function healthCenter() {
  openBox('알림 센터', '')
  timelineTabs(false)
  const head = make('div', 'st-head', null, detail),
    mark = brandMark()
  if (mark) head.append(mark)
  const title = make('div', '', null, head)
  make('b', '', '', title).id = 'noteTitle'
  make('small', '', '', title).id = 'noteSub'
  make('span', 'st-pill', '', head).id = 'notePill'
  make('span', 'st-title', '설정', detail)
  const card = make('div', 'st-card', null, detail)
  for (const [id, label, run] of [
    ['notePush', '휴대폰 알림 설정', () => pushSettings()],
    ...(admin
      ? [
          ['noteSmart', '디스크 S.M.A.R.T. 상세 진단', () => smartDetails()],
          ['noteWatch', '감지 설정', () => healthSettings()],
        ]
      : []),
  ] as [string, string, () => void][]) {
    const row = make('button', 'st-row', null, card)
    row.type = 'button'
    row.id = id
    make('b', '', label, row)
    make('i', '', '›', row)
    row.onclick = run
  }
  make('div', '', null, detail).id = 'healthItems'
  make(
    'p',
    'st-foot',
    'NAS에 최근 변경 이력 100건을 보관합니다. 읽음 표시는 이 브라우저의 계정별로 저장됩니다.',
    detail,
  )
  fillHealth()
  detail.scrollTop = 0
}
function fillHealth() {
  const items = allNotes(),
    live = alarmList(),
    box = $('#healthItems')
  const key =
    items.map((x) => x.id + ':' + x.reason + ':' + seen.includes(x.id)).join(',') +
    '|' +
    live.length +
    '|' +
    !!report
  if (box.dataset.key === key) return
  box.dataset.key = key
  box.replaceChildren()
  const unread = items.filter((x) => !seen.includes(x.id)).length
  $('#noteTitle').textContent = live.length
    ? '확인할 알림이 있습니다'
    : report
      ? '모두 정상입니다'
      : 'NAS 상태 확인 중'
  $('#noteSub').textContent = live.length
    ? '현재 알림 ' + live.length + '건'
    : report
      ? '현재 발생한 알림이 없습니다'
      : '잠시만 기다려 주세요'
  const pill = $('#notePill')
  pill.textContent = live.length ? live.length + '건' : report ? '정상' : '대기'
  pill.className = 'st-pill' + (live.length ? ' new' : '')
  let card
  function group(text) {
    const line = make('div', 'st-line', null, box)
    make('span', 'st-title', text, line)
    if (unread && !box.querySelector('#allRead')) {
      const all = make('button', 'st-small', '모두 읽음', line)
      all.type = 'button'
      all.id = 'allRead'
      all.onclick = () => markNotes(allNotes())
    }
    card = make('div', 'st-card', null, box)
  }
  items.forEach((x, i) => {
    if (i === 0 && live.length) group('현재 알림')
    if (i === live.length) group('최근 이력')
    const b = make('button', 'healthRow', null, card)
    b.type = 'button'
    b.dataset.level = x.level
    b.innerHTML = '<strong></strong><span><b></b><small></small></span><i></i>'
    b.querySelector('strong').textContent = severity[x.level]
    b.querySelector('b').textContent = x.title
    b.querySelector('small').textContent = stamp(x) + ' · ' + x.reason
    if (!seen.includes(x.id)) b.querySelector('i').textContent = '●'
    b.onclick = () => noteDetail(x)
  })
}
function healthSettings() {
  if (!admin) return
  const cfg = report?.config,
    h = report?.sensors || {}
  if (!cfg) return openBox('감지 설정', '<p>NAS 상태 수신 후 다시 시도해 주세요.</p>')
  const fields = {
    cpu: 'CPU',
    memory: '메모리',
    volume1: '볼륨 {{vol1}}',
    storage: '볼륨 {{vol2}}',
    temp: 'CPU 온도',
  }
  openBox(
    '감지 설정',
    '<form id="limits"><p>모든 모니터링 계정에 적용됩니다.</p><div class="limit"><b>사용률 (%)</b><b>주의</b><b>위험</b></div>' +
      Object.entries(fields)
        .map(
          ([k, n]) =>
            '<div class="limit"><span>' +
            n +
            (k === 'temp' ? ' (°C)' : '') +
            '</span>' +
            cfg[k]
              .map(
                (v, i) =>
                  '<input required type="number" min="1" max="100" aria-label="' +
                  n +
                  ' ' +
                  severity[i + 1] +
                  '" name="' +
                  k +
                  i +
                  '" value="' +
                  v +
                  '">',
              )
              .join('') +
            '</div>',
        )
        .join('') +
      '<label class="row">CPU 지속 시간 (분)<input required name="minutes" type="number" min="1" max="60" value="' +
      cfg.minutes +
      '"></label><p id="sensorInfo"></p><button class="link smartLink" type="button" onclick="smartDetails()">디스크 S.M.A.R.T. 상세 진단　›</button><h3>Docker 감시 대상</h3><p>기본은 오류·비정상 종료, 반복 재시작, 상태 검사 연속 3회 실패, CPU 80% 이상 5분 지속, 메모리 제한의 90% 이상 사용을 알립니다. 필수로 지정하면 중지되거나 목록에서 사라져도 위험으로 표시합니다.</p><div id="watchRows"></div><p role="alert" id="limitMsg"></p><button class="save">설정 저장</button></form>',
  )
  $('#sensorInfo').textContent =
    '센서 수신 · CPU ' +
    (h.temp == null ? '온도 미지원' : h.temp + '°C') +
    ' · RAID ' +
    Object.keys(h.raid || {}).length +
    '개 · 디스크 연결 ' +
    Object.keys(h.disk || {}).length +
    '개. 미수신 항목은 DSM에서 확인하세요.'
  noteBack()
  const { names, modes } = renderContainerWatch(cfg)
  detail.scrollTop = 0
  const form = $('#limits'),
    msg = $('#limitMsg')
  form.onsubmit = async (e) => {
    e.preventDefault()
    const next = {
      minutes: +(form.elements.namedItem('minutes') as HTMLInputElement).value,
      required: [],
      ignore: [],
    }
    for (const [k, n] of Object.entries(fields)) {
      next[k] = [0, 1].map((i) => +form.elements[k + i].value)
      if (next[k][0] >= next[k][1]) {
        msg.textContent = n + ' 위험 기준을 주의보다 높게 설정하세요.'
        return
      }
    }
    modes.forEach((s, i) => {
      if (s.value !== 'default') next[s.value].push(names[i])
    })
    form.querySelector<HTMLButtonElement>('.save').disabled = true
    try {
      await accountPost('health', next)
      report.config = next
      if (form.isConnected && dlg.open) healthCenter()
    } catch (err) {
      msg.textContent = err.message
      form.querySelector<HTMLButtonElement>('.save').disabled = false
    }
  }
}
