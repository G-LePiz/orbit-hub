let appInfo = null,
  appBusy = false
// "1.4.0" is shown as "1.4"; the three parts stay in the files, which older installs require.
const shortVer = (v) => String(v).replace(/^(\d+\.\d+)\.0$/, '$1')
const verNumber = (v) =>
  String(v)
    .split('.')
    .reduce((a, n) => a * 10000 + Number(n), 0)
// Release text is inserted as text only.
function changeList(box, entries) {
  box.replaceChildren()
  const put = (tag, text, parent = box) => {
    const el = document.createElement(tag)
    el.textContent = text
    parent.append(el)
    return el
  }
  for (const e of entries) {
    put('h3', shortVer(e.version)).style.margin = '14px 0 4px'
    for (const [title, items] of Object.entries<string[]>(e.sections || {})) {
      put('b', title).style.cssText = 'display:block;margin-top:6px;color:var(--act)'
      const list = put('ul', '')
      list.style.cssText = 'margin:4px 0;padding-left:18px'
      for (const item of items) put('li', item, list)
    }
  }
}
// Everything between the installed version and the new one, including skipped releases.
function newChanges(info, box) {
  const entries = (info.history || []).filter(
    (e) =>
      verNumber(e.version) > verNumber(info.current) &&
      verNumber(e.version) <= verNumber(info.latest),
  )
  if (entries.length) changeList(box, entries)
  else {
    box.style.whiteSpace = 'pre-wrap'
    box.textContent = info.notes
  }
}
function showChanges() {
  openBox('변경 내역', '<div id="changeLog"></div>')
  const box = $('#changeLog'),
    entries = (appInfo?.history || []).filter(
      (e) => verNumber(e.version) <= verNumber(appInfo.current),
    )
  if (entries.length) changeList(box, entries)
  else box.textContent = '아직 받은 변경 내역이 없습니다. 설정의 업데이트 확인을 눌러 주세요.'
}
function paintApp(info) {
  appInfo = info
  $('#appUpdate').hidden = !info?.available && !info?.error
  $('#appUpdate').lastChild.textContent = info?.error ? '확인 실패 ›' : '새 버전 ›'
  offerUpdate()
}
// Never over another window, and only once for a version: "later" means closing it.
function offerUpdate() {
  if (
    !appInfo?.available ||
    appInfo.scheduled ||
    (appInfo.auto && !appInfo.held && !appInfo.error) ||
    appBusy ||
    document.querySelector('dialog[open]')
  )
    return
  try {
    if (localStorage.getItem('orbitHub.offered') === appInfo.latest) return
    localStorage.setItem('orbitHub.offered', appInfo.latest)
  } catch {
    return
  }
  openUpdate()
}
// Progress bar. Each step may creep up to the next one, so the bar never looks stuck.
const UPDATE_STEPS = {
  wait: ['NAS가 요청을 받는 중', 8],
  download: ['새 버전 받는 중', 38],
  verify: ['파일 확인 중', 48],
  backup: ['현재 버전 보관 중', 60],
  copy: ['새 파일 설치 중', 73],
  restart: ['대시보드 다시 켜는 중', 86],
  confirm: ['정상 작동 확인 중', 97],
  rollback: ['이전 버전으로 되돌리는 중', 97],
}
async function watchUpdate(id, message) {
  const hero = message.parentElement.querySelector('.up-hero')
  const panel = document.createElement('div')
  panel.className = 'up-progress'
  panel.innerHTML =
    '<div class="up-label"><b></b><span></span></div><div class="up-track" role="progressbar" aria-label="업데이트 진행" aria-valuemin="0" aria-valuemax="100"><i></i></div>'
  message.before(panel)
  const actions = message.parentElement.querySelector('.up-actions')
  if (actions) actions.hidden = true
  const state = detail.querySelector('.up-state'),
    earlier = state?.textContent
  if (state) state.textContent = '업데이트를 설치하는 중입니다'
  const label = panel.querySelector('b'),
    number = panel.querySelector('span'),
    track = panel.querySelector('.up-track'),
    bar = track.firstElementChild as HTMLElement
  let shown = 0,
    step = 'wait'
  const paint = () => {
    const value = step === 'done' ? 100 : Math.min(99, Math.floor(shown))
    paintUpdateArt(hero, step, value)
    bar.style.width = value + '%'
    number.textContent = value + '%'
    track.setAttribute('aria-valuenow', String(value))
    label.textContent =
      step === 'done' ? '업데이트 완료' : (UPDATE_STEPS[step] || UPDATE_STEPS.wait)[0]
  }
  paint()
  message.textContent = '1~2분 걸립니다. 창을 닫지 말고 기다려 주세요.'
  for (const end = Date.now() + 600000; Date.now() < end;) {
    let p = null
    try {
      const r = await fetch('/api/update-progress?id=' + id, {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      })
      if (r.ok) p = await r.json()
    } catch {}
    // No answer means the dashboard itself is restarting.
    if (!p) {
      if (step !== 'wait') step = step === 'rollback' ? step : 'restart'
    } else {
      if (p.done) {
        if (!p.ok) {
          if (hero) hero.dataset.phase = 'error'
          panel.remove()
          if (actions) actions.hidden = false
          if (state) state.textContent = earlier
          message.textContent = p.message
          return false
        }
        step = 'done'
        shown = 100
        paint()
        if (state) state.textContent = '업데이트를 마쳤습니다'
        message.textContent = p.message + ' 잠시 후 다시 로그인합니다.'
        setTimeout(() => (location.href = '/login'), 2500)
        return true
      }
      step = p.step
      shown = Math.max(shown, p.percent)
    }
    shown = Math.min(shown + 0.7, Math.max(shown, (UPDATE_STEPS[step] || UPDATE_STEPS.wait)[1]))
    paint()
    // A request the NAS turned down never reports progress, only a result.
    if (step === 'wait') {
      try {
        const r = await controlCall('result', { id })
        if (!r.pending && !r.ok) {
          if (hero) hero.dataset.phase = 'error'
          panel.remove()
          if (actions) actions.hidden = false
          if (state) state.textContent = earlier
          message.textContent = r.message
          return false
        }
      } catch {}
    }
    await new Promise((done) => setTimeout(done, 1000))
  }
  if (hero) hero.dataset.phase = 'error'
  message.textContent = '아직 결과가 없습니다. 잠시 후 새로고침해 확인하세요.'
  return true
}
// The dashboard's own "are you sure?" window, in place of the browser's.
function ask(title: string, text: string, yes: string, danger = false) {
  return new Promise((done) => {
    const box = document.createElement('dialog')
    box.className = 'ask' + (danger ? ' danger' : '')
    box.setAttribute('aria-labelledby', 'askTitle')
    box.setAttribute('aria-describedby', 'askText')
    const add = (tag, cls, value, parent) => {
      const el = document.createElement(tag)
      el.className = cls
      el.textContent = value
      parent.append(el)
      return el
    }
    const mark = $('.brand svg')?.cloneNode(true) as SVGElement
    if (mark) {
      mark.removeAttribute('id')
      add('div', 'ask-mark', '', box).append(mark)
    }
    add('h2', '', title, box).id = 'askTitle'
    add('p', '', text, box).id = 'askText'
    const row = add('div', 'ask-actions', '', box),
      no = add('button', '', '취소', row),
      ok = add('button', 'main', yes, row)
    no.type = ok.type = 'button'
    no.onclick = () => box.close()
    ok.onclick = () => box.close('yes')
    box.onclose = () => {
      box.remove()
      done(box.returnValue === 'yes')
    }
    document.body.append(box)
    box.showModal()
    no.focus()
  })
}
async function uploadRelease(file: File) {
  const response = await fetch('/api/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/vnd.orbit.update' },
    body: file,
  })
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => ({}))).error ||
        '파일을 전송하지 못했습니다. 업로드 제한과 연결을 확인하세요.',
    )
  return response.json()
}
async function appUpdate(button, message, file?: File) {
  const other = $('#schedule') || $('#unschedule')
  if (
    !(await ask(
      file ? file.name + ' 파일을 검증하고 설치할까요?' : 'Orbit Hub를 업데이트할까요?',
      '1~2분 동안 접속이 끊기고, 다시 로그인해야 합니다. NAS는 재부팅되지 않습니다.',
      '지금 설치',
    ))
  )
    return
  button.disabled = true
  if (other) other.disabled = true
  message.textContent = '업데이트를 요청하는 중…'
  try {
    const { id } = file
      ? await uploadRelease(file)
      : await controlCall('run', { command: 'update' })
    appBusy = true
    window.hubUpdating = true
    if (await watchUpdate(id, message)) return
    appBusy = false
    window.hubUpdating = false
    button.disabled = false
    if (other) other.disabled = false
  } catch (err) {
    message.textContent = err.message
    button.disabled = false
    appBusy = false
    window.hubUpdating = false
  }
}
function paintDsm(info) {
  if (info) dsmInfo = info
  // The banner has little room: leave the build number to the dialog.
  $('#dsmVer').textContent = dsmName().replace(/-\d+/, '')
  const badge = $('#dsmUpdate'),
    score = $('#scoreBtn')
  // The health score button is moved around by layout code, so follow it.
  if (badge.previousElementSibling !== score) score.after(badge)
  badge.hidden = !dsmInfo?.available
}
$('#dsmUpdate').onclick = () => {
  openBox(
    'DSM 업데이트',
    '<div id="dsmDetail"></div><p>설치하면 NAS가 재부팅됩니다. 릴리스 노트를 확인한 뒤 DSM의 제어판 → 업데이트 및 복원에서 진행하세요.</p><a class="link" target="_blank" rel="noopener">DSM에서 열기　›</a>',
  )
  const box = $('#dsmDetail')
  // Version names come from the NAS; insert them as text only.
  for (const [k, v] of [
    ['현재 버전', dsmName()],
    ['새 버전', dsmInfo.latest || 'DSM에서 확인'],
    [
      '확인한 시각',
      dsmInfo.checked ? new Date(dsmInfo.checked * 1000).toLocaleString('ko-KR') : '—',
    ],
  ]) {
    const row = document.createElement('div'),
      key = document.createElement('span'),
      value = document.createElement('b')
    row.className = 'row'
    key.className = 'dim'
    key.textContent = k
    value.textContent = v
    row.append(key, value)
    box.append(row)
  }
  $('#detail a').href = dsm
}
