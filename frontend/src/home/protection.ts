function paintProtection(o) {
  if (!admin) return
  const tasks = o?.tasks,
    s = o?.security
  const date = (t) =>
    t
      ? new Date(t * 1000).toLocaleString('ko-KR', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : '시각 미확인'
  const count = tasks?.filter((x) => x.status === '성공').length
  const backup = $('#backupOps'),
    security = $('#loginOps')
  function card(el, label, caption, attention) {
    el.querySelector('strong').textContent = label
    el.querySelector('small').textContent = caption
    el.classList.toggle('attention', !!attention)
  }
  card(
    backup,
    tasks?.length
      ? count + ' / ' + tasks.length + ' 성공'
      : tasks
        ? '작업 없음'
        : o?.sample
          ? '수집 지연'
          : '연동 대기',
    tasks?.length
      ? '최근 백업 · ' + date(Math.max(...tasks.map((x) => x.end || x.start)))
      : 'Hyper Backup · DSM',
    tasks && (!tasks.length || count < tasks.length),
  )
  card(
    security,
    s ? '실패·거부 ' + s.failed + '건' : '수집 대기',
    s ? '24시간 · 성공 ' + s.success + '건' + (s.limited ? ' (일부)' : '') : 'Orbit Hub · DSM SSO',
    s?.recent >= 5,
  )
  const box = $('#opsDetail')
  if (!box || !dlg.open) return
  const isBackup = box.dataset.view === 'backup'
  const row = (a, b) => {
    const line = document.createElement('div'),
      title = document.createElement('b'),
      value = document.createElement('span')
    title.textContent = a
    value.textContent = b
    line.append(title, value)
    box.append(line)
  }
  box.replaceChildren()
  if (isBackup) {
    row('Hyper Backup', o?.sample ? '수집 ' + date(o.sample) : 'DSM 수집 대기')
    if (!tasks?.length)
      row('작업 목록', tasks ? '등록된 작업 없음' : '최신 결과를 확인할 수 없습니다.')
    for (const t of tasks || []) {
      const duration =
        t.end && t.start
          ? ' · ' + Math.floor((t.end - t.start) / 60) + '분 ' + ((t.end - t.start) % 60) + '초'
          : ''
      row(
        t.name + ' · ' + t.status,
        (t.end ? '완료 ' : t.start ? '시작 ' : '') + date(t.end || t.start) + duration,
      )
    }
    row('지연 기준', 'Synology Photo 및 사진 백업은 마지막 성공 기록이 48시간을 넘으면 알립니다.')
  } else {
    row('Orbit Hub 로그인', s ? '최근 10분 실패·거부 ' + s.recent + '건' : '기록 수집 대기')
    row('DSM 차단 IP', o?.blocked == null ? '수집 대기' : o.blocked + '개 · ' + date(o.sample))
    row(
      '최근 24시간' + (s?.limited ? ' · 보관 기록 일부' : ''),
      'Hub 계정과 DSM SSO 로그인 중 최근 10건입니다. DSM 직접 로그인은 제외됩니다.',
    )
    for (const e of s?.events || [])
      row(e.source === 'DSM' ? 'DSM SSO' : 'Orbit Hub', date(e.at) + ' · ' + e.result)
    row('반복 실패 알림', '10분 동안 5건 이상이면 주의, 10건 이상이면 위험으로 표시합니다.')
  }
}
function showProtection(kind) {
  if (!admin) return
  openBox(kind === 'backup' ? '백업 모니터' : '보안 모니터', '<div id="opsDetail"></div>')
  $('#opsDetail').dataset.view = kind
  paintProtection(report?.sensors?.ops)
}
