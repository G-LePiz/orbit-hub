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
  let cycle = 0,
    timer,
    days = 7
  function api(action: 'status'): Promise<DatabaseReport>
  function api(action: 'settings', payload: { config: DatabaseConfig }): Promise<{ saved: boolean }>
  function api(action: 'settings' | 'status', payload = {}) {
    return accountPost('database', { action, ...payload })
  }
  const live = (id) => dlg.open && root.isConnected && cycle === id
  function graph(canvas: HTMLCanvasElement, report: DatabaseReport, mode?: ChartMode) {
    settle(canvas)
    const now = report.info.at,
      start = now - days * 86400
    const pts = [
      ...report.samples.filter(([t]) => t >= start && t < now),
      [now, report.info.total] as [number, number],
    ]
    const values = pts.map((p) => p[1] / 1048576),
      min = Math.min(...values),
      max = Math.max(...values)
    const step = Math.max(0.1, Math.ceil(((max - min) * 10) / 3) / 10),
      base = Math.max(0, Math.floor(min / step) * step - step * 0.2)
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      r = devicePixelRatio || 1
    const animate = mode && canMove(canvas)
    const previous = animate && mode !== 'enter' ? document.createElement('canvas') : null
    if (previous) {
      previous.width = canvas.width
      previous.height = canvas.height
      previous.getContext('2d').drawImage(canvas, 0, 0)
    }
    canvas.width = w * r
    canvas.height = h * r
    const ctx = canvas.getContext('2d'),
      style = getComputedStyle(root),
      accent = style.getPropertyValue('--act')
    ctx.scale(r, r)
    ctx.font = '11px Pretendard,sans-serif'
    const left = ctx.measureText((base + step * 4).toFixed(1) + ' MB').width + 10,
      right = w - 6,
      bottom = h - 24
    const x = (t) => left + ((t - start) / (now - start)) * (right - left),
      y = (v) => bottom - ((v - base) / (step * 4)) * (bottom - 10)
    ctx.fillStyle = style.getPropertyValue('--dim')
    ctx.strokeStyle = style.getPropertyValue('--line')
    ctx.setLineDash([3, 4])
    for (let i = 0; i <= 4; i++) {
      const val = base + step * i
      ctx.fillText(val.toFixed(1) + ' MB', 0, y(val) + 4)
      ctx.beginPath()
      ctx.moveTo(left, y(val))
      ctx.lineTo(right, y(val))
      ctx.stroke()
    }
    const count = w < 400 ? 3 : 6
    for (let i = 0; i <= count; i++) {
      const t = start + ((now - start) * i) / count,
        date = new Date(t * 1000)
      ctx.textAlign = i === 0 ? 'left' : i === count ? 'right' : 'center'
      ctx.fillText(
        i === count
          ? '현재'
          : days === 1
            ? date.toTimeString().slice(0, 5)
            : date.getMonth() + 1 + '.' + String(date.getDate()).padStart(2, '0'),
        x(t),
        h - 3,
      )
    }
    // Cache the grid and the final plot once. Each frame just composites pixels.
    const grid = animate && !previous ? document.createElement('canvas') : null
    if (grid) {
      grid.width = canvas.width
      grid.height = canvas.height
      grid.getContext('2d').drawImage(canvas, 0, 0)
    }
    ctx.setLineDash([])
    ctx.strokeStyle = accent
    ctx.fillStyle = accent
    ctx.beginPath()
    pts.forEach(([t], i) => ctx.lineTo(x(t), y(values[i])))
    ctx.lineWidth = 2.4
    ctx.lineJoin = 'round'
    ctx.stroke()
    ctx.lineTo(right, bottom)
    ctx.lineTo(x(pts[0][0]), bottom)
    ctx.closePath()
    const fade = ctx.createLinearGradient(0, 0, 0, bottom)
    fade.addColorStop(0, accent)
    fade.addColorStop(1, 'transparent')
    ctx.save()
    ctx.globalAlpha = 0.33
    ctx.fillStyle = fade
    ctx.fill()
    ctx.restore()
    ctx.beginPath()
    ctx.arc(right, y(values.at(-1)), 4, 0, Math.PI * 2)
    ctx.fill()
    if (pts.length < 3) {
      ctx.textAlign = 'center'
      ctx.fillStyle = style.getPropertyValue('--dim')
      ctx.fillText('시간별 용량 기록을 수집하고 있습니다', (left + right) / 2, h * 0.44)
    }
    if (!animate) return
    const plot = document.createElement('canvas')
    plot.width = canvas.width
    plot.height = canvas.height
    plot.getContext('2d').drawImage(canvas, 0, 0)
    ctx.resetTransform()
    glide(canvas, previous ? 320 : 700, (t) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.save()
      if (previous) {
        ctx.globalAlpha = 1 - t
        ctx.drawImage(previous, 0, 0)
        ctx.globalAlpha = t
        ctx.globalCompositeOperation = 'lighter'
      } else {
        const edge = Math.round((left + (right - left + 6) * t) * r)
        ctx.drawImage(grid, 0, 0)
        ctx.clearRect(0, 0, edge, canvas.height)
        ctx.beginPath()
        ctx.rect(0, 0, edge, canvas.height)
        ctx.clip()
      }
      ctx.drawImage(plot, 0, 0)
      ctx.restore()
    })
  }
  function status(id: number) {
    view.innerHTML = `<div class="dbEngine"><span class="dbMark"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></svg></span><strong>PostgreSQL</strong><b>확인 중</b><small></small><button class="icon" aria-label="연결 다시 확인" title="연결 다시 확인"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/></svg></button></div>
  <div class="dbNumbers">${['DB 용량', '사용 중인 연결', '응답 시간', '캐시 적중률'].map((k) => '<div>' + k + '<strong>—</strong></div>').join('')}</div>
  <div class="dbGraph"><div class="dbLine"><b>데이터베이스 용량 변화</b><select id="dbRange" aria-label="용량 조회 기간"><option value="1">최근 24시간</option><option value="7">최근 7일</option><option value="30">최근 30일</option></select></div><canvas role="img" aria-label="시간별 데이터베이스 용량"></canvas></div>
  <div class="dbLine"><span>연속 가동 시간</span><b id="dbUptime">—</b></div>
  <div class="dbLine"><span>최근 자동 백업</span><b id="dbDaily">—</b></div>
  <div role="status" class="dbMessage"></div><button class="link dbMore">백업·복구 관리　›</button>`
    const range = $('#dbRange'),
      canvas = view.querySelector('canvas'),
      label = view.querySelector<HTMLElement>('.dbEngine b'),
      test = view.querySelector<HTMLButtonElement>('.dbEngine button')
    let data: DatabaseReport
    range.value = String(days)
    orbitPicker(range)
    const draw = (mode?: ChartMode) => {
      if (live(id) && data) graph(canvas, data, mode)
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
      days = +range.value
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
      clearTimeout(timer)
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
        data = await api('status')
        if (!live(id)) return
        const s = data.info
        view.querySelector('.dbEngine strong').textContent = 'PostgreSQL ' + s.version
        badge(['정상', '주의', '위험'][data.level], data.level)
        view.querySelector('.dbEngine small').textContent =
          '마지막 확인 ' + new Date(s.at * 1000).toTimeString().slice(0, 8)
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
        daily.style.color = data.failures ? '#e88750' : data.daily && data.config.auto ? 'var(--mint)' : ''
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
          else spin.effect.updateTiming({ iterations: Math.ceil(Number(spin.currentTime || 1) / 650) })
        }
        test.disabled = false
        if (live(id)) timer = setTimeout(refresh, 30000)
      }
    }
    test.onclick = refresh
    refresh()
  }
  async function settings(id: number) {
    const { config: c } = await api('status')
    if (!live(id)) return
    const num = (k, v, max) =>
      `<input type="number" min="1" max="${max}" required aria-label="${k}" value="${v}">`
    const thresholds: [keyof Pick<DatabaseConfig, 'connections' | 'latency' | 'age'>, string, number][] = [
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
        await api('settings', { config: cfg })
        msg.textContent = '설정을 저장했습니다.'
      } catch (e) {
        msg.textContent = e.message
      } finally {
        btn.disabled = false
      }
    }
  }
  async function choose(i: number) {
    clearTimeout(timer)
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
      await [() => status(id), () => backupTab(view), () => settings(id)][i]()
    } catch (e) {
      if (live(id)) view.textContent = e.message
    }
  }
  tabs.forEach((b, i) => (b.onclick = () => choose(i)))
  choose(0)
}
