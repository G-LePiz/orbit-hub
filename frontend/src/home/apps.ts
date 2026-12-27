const apps: [name: string, start: string, end: string, icon: string, instance?: string][] = [
  [
    'File Station',
    '#ffd16d',
    '#ed891e',
    'M2 19V5h8l2 3h10v11zM2 11h20',
    'SYNO.SDS.App.FileStation3.Instance',
  ],
  [
    'Photos',
    '#ff919d',
    '#cf407c',
    'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 7a1 1 0 1 0 .01 0',
    'SYNO.Foto.AppInstance',
  ],
  ['Docker', '#68caff', '#2062eb', cube],
  [
    'Drive',
    '#58e2c1',
    '#0c9788',
    'M3 14l4-9h10l4 9v5H3zM3 14h18M16 16.5h2',
    'SYNO.SDS.Drive.Application',
  ],
  ['Video', '#bd99ff', '#7542d8', 'M3 5h18v14H3zM10 9l5 3-5 3z'],
  ['DSM', '#98accb', '#47628a', 'M3 4h18v13H3zM8 21h8m-4-4v4M3 8h18'],
  [
    'Download Station',
    '#ae99ff',
    '#6641cb',
    'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    'SYNO.SDS.DownloadStation.Application',
  ],
  [
    'Calendar',
    '#ff9471',
    '#d74055',
    'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2',
    'SYNO.Cal.Application',
  ],
  [
    'Contacts',
    '#56c6ed',
    '#1269b1',
    'M5 3h15v18H5zM3 8h3m-3 8h3m7-9a2.5 2.5 0 1 0 .01 0M9 17c0-4 8-4 8 0',
    'SYNO.Contacts.AppInstance',
  ],
]
const defaults = [0, 1, 3, 6, 7, 5, 8, 2]
let order = [],
  urls = {},
  allApps = false
function validLink(raw) {
  try {
    const u = new URL(raw)
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !/[?&#](synotoken|_?sid|access_token|password)=/i.test(u.href)
    )
  } catch {
    return false
  }
}
try {
  const old = JSON.parse(loadPref('orbitAirDS220'))
  if (old?.urls)
    for (let i = 0; i < apps.length; i++) if (validLink(old.urls[i])) urls[i] = old.urls[i]
  if (Array.isArray(old?.order))
    order = old.order.filter((i) => Number.isInteger(i) && apps[i] && (i !== 4 || urls[4]))
} catch {}
order = [...new Set([...order, ...defaults])].filter(
  (i) => admin || (i !== 2 && (!account.local || account.apps.includes(i))),
)
function target(i) {
  return urls[i] || (apps[i][4] ? dsm + '?launchApp=' + apps[i][4] : i === 5 ? dsm : '')
}
function persist() {
  render()
  try {
    savePref('orbitAirDS220', JSON.stringify({ order, urls }))
    return true
  } catch {
    openBox(
      '저장 제한',
      '<p>현재 창에서만 적용됩니다. 브라우저의 로컬 저장소 설정을 확인하세요.</p>',
    )
    return false
  }
}
function render() {
  $('#launcher h2').textContent = allApps ? '전체 앱' : '자주 쓰는 앱'
  $('#allApps').hidden = allApps
  $('.apps').replaceChildren()
  for (const i of allApps ? order : order.slice(0, 6)) {
    const [n, a, b, d] = apps[i],
      url = target(i),
      el = document.createElement(url ? 'a' : 'button')
    el.className = 'app'
    el.innerHTML =
      '<span class="tile" style="--a:' + a + ';--b:' + b + '">' + icon(d) + '</span>' + n
    if (el instanceof HTMLAnchorElement) {
      el.href = url
      el.target = '_blank'
      el.rel = 'noopener noreferrer'
      el.title = n + ' 새 창에서 열기'
    } else {
      el.onclick = () => view(2)
      el.title = 'Orbit Hub 컨테이너 모니터링'
    }
    $('.apps').append(el)
  }
}
function address(i: number) {
  if (viewer) return
  openBox(
    apps[i][0],
    '<p>이 브라우저에서 사용할 HTTPS 주소를 입력하세요. 비워 두면 기본 연결로 돌아갑니다.</p><form><input type="url" aria-label="앱 주소" placeholder="https://…" maxlength="500"><div class="row"><button class="save">저장</button><button type="button" class="link" onclick="edit()">취소</button></div></form>',
  )
  const f = $('#detail form'),
    u = $('#detail input')
  u.value = urls[i] || ''
  u.placeholder = target(i) || 'Orbit Hub · Docker'
  u.oninput = () => u.setCustomValidity('')
  f.onsubmit = (e) => {
    e.preventDefault()
    if (u.value && !validLink(u.value)) {
      u.setCustomValidity('로그인 정보가 없는 HTTPS 주소를 입력하세요.')
      u.reportValidity()
      return
    }
    if (u.value) urls[i] = u.value
    else {
      delete urls[i]
      if (i === 4) order = order.filter((x) => x !== 4)
    }
    if (persist()) edit()
  }
}
function edit() {
  if (viewer) return
  openBox(
    '앱 편집',
    '<p>위에서부터 6개가 홈에 표시됩니다. 순서와 주소는 이 브라우저에 저장됩니다.</p>' +
      order
        .map(
          (i, j) =>
            (j === 6 ? '<p>전체 앱에서만 표시</p>' : '') +
            '<div class="row appEdit"><b>' +
            apps[i][0] +
            '</b><span><button class="link" onclick="address(' +
            i +
            ')">' +
            (urls[i] ? '내 주소' : '주소 설정') +
            '</button><button class="icon" aria-label="위로" onclick="move(' +
            j +
            ',-1)">↑</button><button class="icon" aria-label="아래로" onclick="move(' +
            j +
            ',1)">↓</button></span></div>',
        )
        .join(''),
  )
}
function move(j, d) {
  const k = (j + d + order.length) % order.length
  ;[order[j], order[k]] = [order[k], order[j]]
  const scroll = detail.scrollTop
  if (persist()) {
    edit()
    detail.scrollTop = scroll
  }
}
$('#edit').onclick = edit
$('#allApps').onclick = () => view(1)
