function databaseApi(action: 'status'): Promise<DatabaseReport>
function databaseApi(
  action: 'settings',
  payload: { config: DatabaseConfig },
): Promise<{ saved: boolean }>
function databaseApi(action: 'settings' | 'status', payload = {}) {
  return accountPost('database', { action, ...payload })
}
async function editDatabaseSettings(view: HTMLElement, id: number, live: (id: number) => boolean) {
  const { config: c } = await databaseApi('status')
  if (!live(id)) return
  const num = (k, v, max) =>
    `<input type="number" min="1" max="${max}" required aria-label="${k}" value="${v}">`
  const thresholds: [
    keyof Pick<DatabaseConfig, 'connections' | 'latency' | 'age'>,
    string,
    number,
  ][] = [
    ['connections', '연결 사용률 (%)', 100],
    ['latency', '응답 시간 (ms)', 60000],
    ['age', '백업 경과 (시간)', 720],
  ]
  view.innerHTML = `<form id="dbOptions">
   <label class="dbLine">매일 자동 백업<input type="checkbox" name="auto"></label>
   <label class="dbLine">실행 시간 (한국 시간)<input type="time" required name="schedule"></label>
   <label class="dbLine">보관 기간 (1~365일)${num('보관 기간', c.days, 365)}</label>
   <small>다음 백업 성공 시 보관 기간이 지난 파일을 정리합니다. 최초 이관본은 유지합니다.</small>
   <label class="dbLine">관리자 이상 알림<input type="checkbox" name="alerts"></label>
   <div class="dbLimits"><span>감지 항목</span><span>주의</span><span>위험</span>
   ${thresholds.map(([k, n, m]) => '<span>' + n + '</span>' + num(n + ' 주의', c[k][0], m) + num(n + ' 위험', c[k][1], m)).join('')}</div>
   <small>연결 또는 백업 실패는 1회 주의, 연속 2회부터 위험으로 표시합니다.</small>
   <div class="dbMessage" role="status"></div><button class="save dbMore">설정 저장</button></form>`
  const form = $('#dbOptions'),
    inputs = form.querySelectorAll<HTMLInputElement>('input[type=number]'),
    msg = form.querySelector('.dbMessage')
  form.auto.checked = c.auto
  form.alerts.checked = c.alerts
  form.schedule.value = c.schedule
  form.onsubmit = async (e) => {
    e.preventDefault()
    const cfg: DatabaseConfig = {
      ...c,
      auto: form.auto.checked,
      alerts: form.alerts.checked,
      schedule: form.schedule.value,
      days: +inputs[0].value,
    }
    thresholds.forEach(([k], i) => (cfg[k] = [+inputs[i * 2 + 1].value, +inputs[i * 2 + 2].value]))
    const btn = form.querySelector('button')
    btn.disabled = true
    try {
      await databaseApi('settings', { config: cfg })
      msg.textContent = '설정을 저장했습니다.'
    } catch (e) {
      msg.textContent = e.message
    } finally {
      btn.disabled = false
    }
  }
}
function renderDailyBackup(data: DatabaseReport) {
  const daily = $('#dbDaily')
  daily.textContent = data.failures
    ? '백업 오류 · ' + data.failures + '회'
    : !data.config.auto
      ? '자동 백업 꺼짐'
      : data.daily
        ? '✓ 성공　' +
          new Date(data.daily * 1000).toLocaleString('ko-KR', {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '첫 백업 대기'
  daily.style.color = data.failures
    ? '#e88750'
    : data.daily && data.config.auto
      ? 'var(--mint)'
      : ''
}
function renderDbMetrics(
  view: HTMLElement,
  s: DatabaseReport['info'],
  old: DatabaseReport['info'] | undefined,
) {
  const keys = ['total', 'used', 'latency', 'cache'] as const
  const formats = [
    size,
    (v) => Math.round(v) + ' / ' + s.capacity,
    (v) => (+v.toFixed(2) || '< 0.01') + ' ms',
    (v) => (v == null ? '—' : +v.toFixed(2) + '%'),
  ]
  view.querySelectorAll('.dbNumbers strong').forEach((el, i) => {
    const key = keys[i]
    countValue(el, old?.[key], s[key], 480, (v) => (el.textContent = formats[i](v)))
  })
  $('#dbUptime').textContent =
    Math.floor(s.uptime / 86400) +
    '일 ' +
    Math.floor((s.uptime % 86400) / 3600) +
    '시간 ' +
    Math.floor((s.uptime % 3600) / 60) +
    '분'
}
async function backupTab(container: HTMLElement) {
  container.innerHTML =
    '<div id="dbPanel"><p>PostgreSQL · 계정, 로그인 설정, 접속 이력, 사용 통계</p><p>자동 백업 일정과 보관 기간은 설정에서 변경할 수 있습니다. 최초 이관본은 별도 보관합니다.</p><button class="save" id="dbSave">지금 백업</button><p id="dbState" role="status"></p><div id="dbFiles"></div></div>'
  const panel = $('#dbPanel'),
    state = $('#dbState'),
    save = $('#dbSave'),
    files = $('#dbFiles')
  const labels = {
    legacy: 'SQLite 이관',
    manual: '수동',
    daily: '자동',
    before: '복구 직전',
    upgrade: '업데이트 직전',
  }
  let restoring = false
  async function run(action: 'manual' | 'restore', name?: string) {
    save.disabled = true
    files.replaceChildren()
    state.textContent = '요청을 보내고 있습니다.'
    try {
      await accountPost('database', { action, name, confirm: action === 'restore' ? '복구' : '' })
      restoring = action === 'restore'
      await refresh()
    } catch (e) {
      state.textContent = e.message
      save.disabled = false
      setTimeout(refresh, 5000)
    }
  }
  async function confirmRestore(f: DatabaseFile, date: string) {
    if (
      !(await ask(
        '이 백업으로 복구할까요?',
        date +
          ' 시점으로 모든 계정, 권한, 로그인 설정과 통계가 돌아갑니다. 현재 DB를 먼저 백업하며, 성공하면 모든 사용자가 다시 로그인해야 합니다.',
        '계속',
        true,
      ))
    )
      return
    files.replaceChildren()
    save.disabled = true
    state.textContent = '실행하려면 아래에 복구를 입력하세요.'
    const field = make('input', 'field', '', files)
    field.setAttribute('aria-label', '복구 확인')
    const yes = make('button', 'save', '복구 실행', files)
    yes.disabled = true
    field.oninput = () => (yes.disabled = field.value !== '복구')
    yes.onclick = () => run('restore', f.name)
    make('button', 'link', '취소', files).onclick = refresh
    field.focus()
  }
  async function refresh() {
    if (!panel.isConnected || !dlg.open) return
    try {
      const r: DatabaseListing = await accountPost('database', { action: 'list' })
      if (!panel.isConnected || !dlg.open) return
      save.disabled = r.busy
      files.replaceChildren()
      if (r.busy) {
        state.textContent = restoring
          ? '복구 중입니다. 완료 후 다시 로그인하세요.'
          : '데이터베이스 작업 중입니다.'
        setTimeout(refresh, 1800)
        return
      }
      restoring = false
      state.textContent = r.error
        ? '작업 실패 · NAS 로그와 여유 공간을 확인하세요.'
        : '백업 ' + r.files.length + '개 · NAS 내부 저장'
      for (const f of r.files) {
        const row = make('div', 'row', null, files),
          date = new Date(f.at * 1000).toLocaleString('ko-KR')
        const text = make('div', '', null, row)
        make('b', '', labels[f.name.split('-')[0]] + ' · ' + size(f.size), text)
        make('div', 'dim', date, text)
        make('button', 'link', '복구', row).onclick = () => confirmRestore(f, date)
      }
    } catch (e) {
      state.textContent = restoring ? '웹 서비스 재연결 중입니다.' : e.message
      if (restoring) setTimeout(() => location.replace('/'), 3000)
    }
  }
  save.onclick = () => run('manual')
  await refresh()
}

// Uses the same native dialog, period picker and theme tokens as the dashboard.
const DATABASE_REFRESH_MS = 30000
interface DbSession {
  root: HTMLElement
  view: HTMLElement
  days: number
  timer?: number
  live: (id: number) => boolean
  choose: (i: number) => Promise<void>
}

function showDatabaseStatus(id: number, session: DbSession) {
  const { root, view, live, choose } = session
  view.innerHTML = `<div class="dbEngine"><span class="dbMark"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></svg></span><strong>PostgreSQL</strong><b>확인 중</b><small></small><button class="icon" aria-label="연결 다시 확인" title="연결 다시 확인"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/></svg></button></div>
  <div class="dbNumbers">${['DB 용량', '사용 중인 연결', '응답 시간', '캐시 적중률'].map((k) => '<div>' + k + '<strong>—</strong></div>').join('')}</div>
  <div class="dbGraph"><div class="dbLine"><b>데이터베이스 용량 변화</b><select id="dbRange" aria-label="용량 조회 기간"><option value="1">최근 24시간</option><option value="7">최근 7일</option><option value="30">최근 30일</option></select></div><canvas role="img" aria-label="시간별 데이터베이스 용량"></canvas></div>
  <div class="dbLine"><span>연속 가동 시간</span><b id="dbUptime">—</b></div>
  <div class="dbLine"><span>최근 자동 백업</span><b id="dbDaily">—</b></div>
  <div role="status" class="dbMessage"></div><button class="link dbMore">백업·복구 관리 &emsp;›</button>`
  const range = $('#dbRange'),
    canvas = view.querySelector('canvas'),
    label = view.querySelector<HTMLElement>('.dbEngine b'),
    test = view.querySelector<HTMLButtonElement>('.dbEngine button')
  let data: DatabaseReport
  range.value = String(session.days)
  orbitPicker(range)
  const draw = (mode?: ChartMode) => {
    if (live(id) && data) drawDatabaseChart(root, session.days, canvas, data, mode)
  }
  function badge(text: string, level: 0 | 1 | 2) {
    const changed = label.textContent !== text
    label.textContent = text
    label.dataset.level = String(level)
    if (changed && canMove(label))
      label.animate(
        [
          { opacity: 0.55, transform: 'scale(.93)' },
          { opacity: 1, transform: 'scale(1)' },
        ],
        { duration: 280, easing: entryEase },
      )
  }
  range.onchange = () => {
    session.days = +range.value
    draw('period')
  }
  const observer = new ResizeObserver(() => {
    if (live(id)) draw()
    else observer.disconnect()
  })
  observer.observe(canvas)
  view.querySelector<HTMLButtonElement>('.dbMore').onclick = () => choose(1)
  async function refresh() {
    if (!live(id) || test.disabled) return
    clearTimeout(session.timer)
    test.disabled = true
    const old = data?.info
    const icon = test.querySelector('svg')
    icon.getAnimations().forEach((a) => a.cancel())
    const spin = canMove(test)
      ? icon.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], {
          duration: 650,
          iterations: Infinity,
          easing: 'linear',
        })
      : null
    try {
      data = await databaseApi('status')
      if (!live(id)) return
      const s = data.info
      view.querySelector('.dbEngine strong').textContent = 'PostgreSQL ' + s.version
      badge(['정상', '주의', '위험'][data.level], data.level)
      view.querySelector('.dbEngine small').textContent =
        '마지막 확인 ' + new Date(s.at * 1000).toTimeString().slice(0, 8)
      renderDbMetrics(view, s, old)
      renderDailyBackup(data)
      view.querySelector('.dbMessage').textContent = ''
      draw(!old ? 'enter' : old.total !== s.total ? 'update' : null)
    } catch (e) {
      if (live(id)) {
        badge('확인 실패', 2)
        view.querySelector('.dbMessage').textContent = e.message
      }
    } finally {
      if (spin) {
        if (!live(id) || entryReduced.matches) spin.cancel()
        else
          spin.effect.updateTiming({ iterations: Math.ceil(Number(spin.currentTime || 1) / 650) })
      }
      test.disabled = false
      if (live(id)) session.timer = setTimeout(refresh, DATABASE_REFRESH_MS)
    }
  }
  test.onclick = refresh
  refresh()
}

function databasePanel() {
  openBox(
    '데이터베이스 관리',
    `<div id="dbManage">
 <div class="dbTabs" role="group" aria-label="데이터베이스 관리"><button>상태 모니터링</button><button>백업·복구</button><button>설정</button></div>
 <div id="dbView"></div></div>`,
  )
  const root = $('#dbManage'),
    view = $('#dbView'),
    tabs = [...root.querySelectorAll<HTMLButtonElement>('.dbTabs button')]
  let cycle = 0
  // 탭 변경 전에 보낸 응답이 새 화면을 덮지 않도록 요청 세대를 확인합니다.
  const live = (id: number) => dlg.open && root.isConnected && cycle === id
  const session: DbSession = { root, view, days: 7, live, choose }
  async function choose(i: number) {
    clearTimeout(session.timer)
    const id = ++cycle
    root.style.setProperty('--db-index', String(i))
    tabs.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)))
    detail.scrollTop = 0
    view.textContent = '불러오는 중…'
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      view.animate(
        [
          { opacity: 0.4, transform: 'translateY(4px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 180 },
      )
    try {
      await [
        () => showDatabaseStatus(id, session),
        () => backupTab(view),
        () => editDatabaseSettings(view, id, live),
      ][i]()
    } catch (e) {
      if (live(id)) view.textContent = e.message
    }
  }
  tabs.forEach((b, i) => (b.onclick = () => choose(i)))
  choose(0)
}
