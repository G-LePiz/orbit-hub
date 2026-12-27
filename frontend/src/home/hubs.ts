interface HubDestination {
  name: string
  origin: string
}
interface HubDirectory {
  local: string
  links: HubDestination[]
}
const hubPref = 'nasDirectory.v1'
const hubName = (s: unknown) => (typeof s === 'string' ? s.trim().slice(0, 36) : '')
function hubOrigin(raw: unknown) {
  if (typeof raw !== 'string' || !/^https:\/\/[^\\/?#@\s]+\/?$/i.test(raw.trim())) return ''
  try {
    const url = new URL(raw.trim())
    return url.hostname && url.origin !== location.origin ? url.origin : ''
  } catch {
    return ''
  }
}
function readHubs(): HubDirectory {
  const result: HubDirectory = { local: '', links: [] }
  try {
    const saved = JSON.parse(loadPref(hubPref) || '{}')
    result.local = hubName(saved?.local)
    if (Array.isArray(saved?.links)) {
      for (const item of saved.links) {
        const name = hubName(item?.name),
          origin = hubOrigin(item?.origin)
        if (name && origin && !result.links.some((row) => row.origin === origin))
          result.links.push({ name, origin })
      }
    }
  } catch {}
  return result
}
let hubs = readHubs()
const currentHub = () => hubs.local || $('#sky h1').textContent
const hubButton = $('#hubSwitch')
function paintHubSwitch() {
  hubButton.hidden = !hubs.links.length
  hubButton.querySelector('b').textContent = currentHub()
  hubButton.querySelector('small').textContent = String(hubs.links.length + 1)
  hubButton.setAttribute('aria-label', currentHub() + ' · NAS 전환')
  hubButton.title = currentHub() + ' · NAS 전환'
}
function storeHubs(next: HubDirectory) {
  try {
    savePref(hubPref, JSON.stringify(next))
  } catch {
    $('#hubError').textContent =
      '저장할 수 없습니다. 이 브라우저에서 사이트 데이터 저장을 허용해 주세요.'
    return
  }
  hubs = next
  syncFleet(next)
  paintHubSwitch()
  showHubs()
}
function hubField(
  form: HTMLFormElement,
  label: string,
  value: string,
  placeholder: string,
  limit: number,
) {
  const box = make('label', 'hubField', label, form)
  const field = make('input', '', null, box)
  field.value = value
  field.placeholder = placeholder
  field.autocomplete = 'off'
  field.maxLength = limit
  field.spellcheck = false
  field.required = true
  return field
}
function editHub(item?: HubDestination, local = false) {
  openBox(local ? '현재 NAS 이름' : item ? 'NAS 주소 편집' : 'NAS 추가', '')
  const form = make('form', 'hubForm', null, detail)
  const name = hubField(
    form,
    '표시 이름',
    local ? currentHub() : item?.name || '',
    '예시 · 사무실 NAS',
    36,
  )
  const address = local
    ? null
    : hubField(form, 'Orbit Hub HTTPS 주소', item?.origin || '', 'https://hub.example.com', 300)
  if (address) address.inputMode = 'url'
  make(
    'p',
    'hubHint',
    local
      ? '이 브라우저에서만 사용하는 이름입니다.'
      : '신뢰하는 NAS의 Orbit Hub 주소를 입력하세요. DSM 관리 주소와 로그인 정보는 입력하지 마세요.',
    form,
  )
  const note = make('small', 'hubError', '', form)
  note.id = 'hubError'
  note.setAttribute('role', 'alert')
  const actions = make('div', 'hubActions', null, form)
  const cancel = make('button', 'link', '취소', actions)
  cancel.type = 'button'
  cancel.onclick = showHubs
  make('button', 'save', item || local ? '저장' : '추가', actions).type = 'submit'
  form.onsubmit = (e) => {
    e.preventDefault()
    const label = hubName(name.value)
    if (!label) {
      note.textContent = '표시 이름을 입력하세요.'
      name.focus()
      return
    }
    if (!address) {
      storeHubs({ ...hubs, local: label })
      return
    }
    const origin = hubOrigin(address.value)
    if (!origin || hubs.links.some((row) => row !== item && row.origin === origin)) {
      note.textContent =
        '현재 NAS와 다른 HTTPS 주소가 필요합니다. 중복 주소와 경로는 사용할 수 없습니다.'
      address.focus()
      return
    }
    const next = { name: label, origin }
    storeHubs({
      ...hubs,
      links: item ? hubs.links.map((row) => (row === item ? next : row)) : [...hubs.links, next],
    })
  }
  if (item) {
    const remove = make('button', 'hubRemove', '목록에서 삭제', form)
    remove.type = 'button'
    remove.onclick = () => {
      remove.textContent = '한 번 더 누르면 바로가기가 삭제됩니다'
      remove.onclick = () => storeHubs({ ...hubs, links: hubs.links.filter((row) => row !== item) })
    }
  }
  name.focus()
}
function visitHub(event: MouseEvent, anchor: HTMLAnchorElement) {
  if (window.hubUpdating) {
    event.preventDefault()
    $('#hubError').textContent = '업데이트를 마친 후 전환해 주세요.'
    return
  }
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || entryReduced.matches)
    return
  if (!event.isTrusted || !anchor.animate) return
  event.preventDefault()
  const list = anchor.closest('.hubList')
  if (!list || list.classList.contains('moving')) return
  list.classList.add('moving')
  const face = anchor.querySelector('.hubGlyph')
  const dot = make('i', 'hubTransit', null, anchor)
  dot.append(orbitEmblem('transit'))
  const from = list.querySelector('.here .hubGlyph').getBoundingClientRect()
  const to = face.getBoundingClientRect()
  const end = () => {
    dot.remove()
    list.classList.remove('moving')
  }
  face.animate([{ opacity: 1 }, { opacity: 0.16, offset: 0.65 }, { opacity: 1 }], { duration: 380 })
  dot
    .animate(
      [
        { transform: 'translateY(' + (from.top - to.top) + 'px) scale(.8)' },
        {
          transform:
            'translate(16px,' + (from.top - to.top) * 0.42 + 'px) scale(1.12) rotate(12deg)',
        },
        { transform: 'translateY(0) scale(1)' },
      ],
      { duration: 380, easing: 'cubic-bezier(.2,.75,.25,1)' },
    )
    .finished.then(() => {
      end()
      // 원래 링크의 referrerPolicy를 유지합니다. 닫힌 대화상자에서는 이동하지 않습니다.
      if (dlg.open && anchor.isConnected && !window.hubUpdating) anchor.click()
    }, end)
}
function hubRow(list: HTMLElement, item?: HubDestination) {
  const row = make('div', item ? 'hubCard' : 'hubCard here', null, list)
  const target = item ? make('a', 'hubTarget', null, row) : make('div', 'hubTarget', null, row)
  if (target instanceof HTMLAnchorElement) {
    target.href = item.origin + '/'
    target.rel = 'noreferrer noopener'
    target.referrerPolicy = 'no-referrer'
    target.onclick = (e) => visitHub(e, target)
  }
  const face = make('span', 'hubGlyph', null, target)
  face.setAttribute('aria-hidden', 'true')
  if (!item) face.append(orbitEmblem('directory'))
  else face.innerHTML = icon('M5 3h14v18H5zM9 7v9m4-9v9m3 1h.2')
  const info = make('span', 'hubText', null, target)
  make('b', '', item?.name || currentHub(), info)
  make('small', '', item ? new URL(item.origin).host : location.host, info)
  if (item) make('span', 'hubArrow', '↗', target).setAttribute('aria-hidden', 'true')
  else make('small', 'hubHere', '현재', target)
  const edit = make('button', 'hubEdit', null, row)
  edit.setAttribute('aria-label', (item?.name || currentHub()) + ' 편집')
  edit.innerHTML = icon('M4 16 16 4l4 4L8 20H4zM14 6l4 4')
  edit.onclick = () => editHub(item, !item)
}
function showHubs() {
  openBox('NAS 전환', '')
  const list = make('div', 'hubList', null, detail)
  hubRow(list)
  for (const item of hubs.links) hubRow(list, item)
  const add = make('button', 'hubAdd', '＋ NAS 추가', detail)
  add.onclick = () => editHub()
  if (account.dbOwner) make('button', 'hubAdd', '통합 모니터링', detail).onclick = showFleet
  const error = make('small', 'hubError', '', detail)
  error.id = 'hubError'
  error.setAttribute('role', 'alert')
  make(
    'p',
    'hubHint',
    '목록은 이 브라우저의 내 계정에 저장됩니다. 다른 NAS로 이동하면 해당 Orbit Hub에서 로그인이 필요할 수 있습니다.',
    detail,
  )
}
hubButton.onclick = showHubs
paintHubSwitch()
