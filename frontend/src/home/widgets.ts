type HomeScreen = 'desktop' | 'mobile'
interface WidgetRow {
  id: string
  hidden: boolean
  size: 'normal' | 'wide' | 'compact'
}

const widgetNames = new Map([
  ['overview', 'NAS 상태'],
  ['launcher', '자주 쓰는 앱'],
  ['traffic', '네트워크 트래픽'],
  ['backupOps', '백업 모니터'],
  ['loginOps', '보안 모니터'],
  ['docker', 'Docker 컨테이너'],
])
function createWidgetDialog() {
  const box = document.createElement('dialog')
  box.id = 'widgetEditor'
  box.setAttribute('aria-labelledby', 'widgetHeading')
  box.innerHTML = `
    <div class="row"><h2 id="widgetHeading">홈 위젯 편집</h2>
      <button class="icon" aria-label="닫기" data-close>✕</button></div>
    <p class="widgetHint"></p>
    <div class="widgetList"></div>
    <small role="status"></small>
    <div class="widgetFoot">
      <button class="link" data-reset>기본값 복원</button>
      <button class="link" data-close>취소</button>
      <button class="link" data-save>저장</button>
    </div>`
  document.body.append(box)
  const list = box.querySelector<HTMLElement>('.widgetList')
  const message = box.querySelector('small')
  const save = box.querySelector<HTMLButtonElement>('[data-save]')
  return { box, list, message, save }
}
type WidgetDialog = ReturnType<typeof createWidgetDialog>
interface WidgetDraft {
  current: HomeScreen
  draft: WidgetRow[]
  busy: boolean
}
// 한 줄에 짝이 없는 위젯은 빈칸을 남기지 않고 넓게 표시합니다.
function fullWidgetRows(rows: WidgetRow[]) {
  const wide = new Set<string>()
  let pending = ''
  for (const { id, size, hidden } of rows) {
    if (hidden) continue
    if (id === 'overview' || id === 'docker' || size === 'wide') {
      if (pending) wide.add(pending)
      pending = ''
    } else pending = pending ? '' : id
    if (size === 'wide') wide.add(id)
  }
  if (pending) wide.add(pending)
  return wide
}
function animateWidgetMove(row: HTMLElement, from: number) {
  if (!entryReduced.matches)
    row.animate(
      [
        { transform: 'translateY(' + (from - row.getBoundingClientRect().top) + 'px)' },
        { transform: 'none' },
      ],
      { duration: 180, easing: 'ease-out' },
    )
}

function dragWidget(
  list: HTMLElement,
  state: WidgetDraft,
  move: (from: number, to: number) => void,
  event: PointerEvent,
  item: WidgetRow,
  row: HTMLElement,
) {
  const { draft, busy } = state
  if (busy || event.button !== 0 || !event.isPrimary) return
  const grip = event.currentTarget as HTMLElement
  grip.setPointerCapture(event.pointerId)
  row.classList.add('dragging')
  let target = draft.indexOf(item)
  grip.onpointermove = (e) => {
    const bounds = list.getBoundingClientRect()
    if (e.clientY < bounds.top + 22) list.scrollTop -= 12
    if (e.clientY > bounds.bottom - 22) list.scrollTop += 12
    const first = list.firstElementChild.getBoundingClientRect()
    target = Math.min(
      draft.length - 1,
      Math.max(0, Math.floor((e.clientY - first.top) / first.height)),
    )
    for (const el of list.children) el.classList.toggle('dropHere', el === list.children[target])
  }
  const clear = () => {
    grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null
    row.classList.remove('dragging')
    for (const el of list.children) el.classList.remove('dropHere')
  }
  grip.onlostpointercapture = clear
  grip.onpointerup = () => {
    clear()
    move(draft.indexOf(item), target)
  }
}

function bindWidgetRows(ui: WidgetDialog, state: WidgetDraft) {
  const { list, message, save } = ui
  function canCompact(id: string) {
    return state.current === 'mobile' || id === 'overview' || id === 'docker'
  }
  function move(from: number, to: number) {
    const { draft, busy } = state
    if (busy || from === to || to < 0 || to >= draft.length) return
    const positions = new Map([...list.children].map((el) => [el, el.getBoundingClientRect().top]))
    const moved = draft.splice(from, 1)[0]
    draft.splice(to, 0, moved)
    const row = list.children[from]
    list.insertBefore(row, list.children[to + (from < to ? 1 : 0)] ?? null)
    for (const el of list.children) animateWidgetMove(el as HTMLElement, positions.get(el))
    refresh()
    message.textContent = widgetNames.get(moved.id) + ' · ' + (to + 1) + '번째'
  }

  function refresh() {
    const { draft, busy } = state
    const total = draft.filter((x) => !x.hidden).length
    save.disabled = busy || !total
    message.textContent = total
      ? total + '개 표시 · 저장하면 이 계정에 적용됩니다.'
      : '위젯을 하나 이상 표시해 주세요.'
    draft.forEach((item, i) => {
      const row = list.children[i]
      row.classList.toggle('isOff', item.hidden)
      const [up, down, size, show] = row.querySelectorAll('button')
      up.disabled = i === 0
      down.disabled = i === draft.length - 1
      size.disabled = item.hidden
      size.textContent = item.size === 'normal' ? '기본' : item.size === 'wide' ? '넓게' : '간결'
      size.setAttribute('aria-pressed', String(item.size !== 'normal'))
      size.setAttribute(
        'aria-label',
        widgetNames.get(item.id) +
          ' 크기 · ' +
          size.textContent +
          ' · ' +
          (canCompact(item.id) ? '간결 모드' : '전체 너비') +
          ' 전환',
      )
      show.setAttribute('aria-pressed', String(!item.hidden))
    })
  }
  function renderList() {
    const { draft } = state
    list.replaceChildren()
    for (const item of draft) {
      const row = document.createElement('div')
      const name = widgetNames.get(item.id)
      row.innerHTML = `<span class="grip" aria-hidden="true">⠿</span><b></b>
      <button>↑</button><button>↓</button><button class="widgetSize"></button>
      <button class="widgetSwitch"></button>`
      row.querySelector('b').textContent = name
      row.querySelector<HTMLElement>('.grip').onpointerdown = (e) =>
        dragWidget(list, state, move, e, item, row)
      const [up, down, size, show] = row.querySelectorAll('button')
      for (const button of [up, down]) {
        const delta = button === up ? -1 : 1
        button.setAttribute('aria-label', name + (delta < 0 ? ' 위로' : ' 아래로'))
        button.onclick = () => {
          const i = draft.indexOf(item)
          move(i, i + delta)
          ;(button.disabled ? (button === up ? down : up) : button).focus()
        }
      }
      size.onclick = () => {
        item.size = item.size === 'normal' ? (canCompact(item.id) ? 'compact' : 'wide') : 'normal'
        refresh()
      }
      show.setAttribute('aria-label', name + ' 표시')
      show.onclick = () => {
        item.hidden = !item.hidden
        refresh()
      }
      list.append(row)
    }
    refresh()
  }
  return renderList
}

function bindWidgetSave(
  ui: WidgetDialog,
  state: WidgetDraft,
  onSaved: (screen: HomeScreen, rows: WidgetRow[]) => void,
) {
  const { save, box, list, message } = ui
  function lockEditor(locked: boolean) {
    state.busy = locked
    if (locked) box.setAttribute('aria-busy', 'true')
    else box.removeAttribute('aria-busy')
    list.inert = locked
    box
      .querySelectorAll<HTMLButtonElement>('.widgetFoot button, [data-close]')
      .forEach((b) => (b.disabled = locked))
  }
  box.oncancel = (e) => {
    if (state.busy) e.preventDefault()
  }
  save.onclick = async () => {
    const { busy, draft, current } = state
    if (busy || !draft.some((x) => !x.hidden)) return
    lockEditor(true)
    message.textContent = '저장 중…'
    try {
      const res = await fetch('/api/layout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ screen: current, rows: draft, account: account.key }),
        signal: AbortSignal.timeout(10000),
      })
      if (res.status !== 204) {
        message.textContent = [401, 409].includes(res.status)
          ? '로그인 정보를 확인하고 새로고침하세요.'
          : '저장하지 못했습니다. 다시 시도하세요.'
        return
      }
      onSaved(current, draft)

      box.close()
      if (!entryReduced.matches)
        $('main').animate(
          [
            { opacity: 0.55, transform: 'translateY(6px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 240 },
        )
    } catch {
      message.textContent = '연결을 확인한 뒤 다시 저장하세요.'
    } finally {
      lockEditor(false)
    }
  }
}
const homeWidgets = (() => {
  const ids = ['overview', 'launcher']
  if (monitoring) ids.push('traffic')
  if (admin) ids.push('backupOps', 'loginOps', 'docker')
  const defaults = (): WidgetRow[] => ids.map((id) => ({ id, hidden: false, size: 'normal' }))
  const saved = account.layouts ?? {}
  const mobile = matchMedia('(max-width: 780px)')
  const screen = (): HomeScreen => (mobile.matches ? 'mobile' : 'desktop')
  const edit = $('#layoutEdit')
  const main = $('main')
  let home = false
  const ui = createWidgetDialog()
  const { box, list } = ui
  const state: WidgetDraft = { current: screen(), draft: [], busy: false }
  const renderList = bindWidgetRows(ui, state)
  function apply() {
    const selected = home ? saved[screen()] : undefined
    const rows = selected?.some(
      (row, i) => row.id !== ids[i] || row.hidden || row.size !== 'normal',
    )
      ? selected
      : undefined
    const wide = fullWidgetRows(rows ?? [])
    main.classList.toggle('widgetGrid', !!rows)
    for (const id of ids) {
      const widget = document.getElementById(id)
      const row = rows?.find((item) => item.id === id)
      widget.classList.toggle('widgetOff', !!row?.hidden)
      widget.classList.toggle('widgetWide', wide.has(id))
      widget.classList.toggle('widgetCompact', row?.size === 'compact')
      widget.style.order = row ? String(rows.indexOf(row) + 1) : ''
    }
  }
  mobile.addEventListener('change', apply)
  edit.onclick = () => {
    state.current = screen()
    state.draft = (saved[state.current] ?? defaults()).map((item) => ({ ...item }))
    box.querySelector('.widgetHint').textContent =
      (state.current === 'mobile' ? '모바일' : 'PC') +
      ' 홈 · 손잡이를 끌거나 화살표로 이동하세요. ‘기본’을 누르면 크기가 바뀝니다.'
    renderList()
    box.showModal()
    list.scrollTop = 0
  }
  box.querySelector<HTMLButtonElement>('[data-reset]').onclick = () => {
    state.draft = defaults()
    renderList()
  }
  box
    .querySelectorAll<HTMLButtonElement>('[data-close]')
    .forEach((b) => (b.onclick = () => box.close()))
  bindWidgetSave(ui, state, (target, rows) => {
    saved[target] = rows
    apply()
  })
  return {
    setHome(active: boolean) {
      home = active
      edit.hidden = !home
      apply()
    },
  }
})()
