// The way back to the alert centre, beside the close button.
function noteBack() {
  const back = document.createElement('button')
  back.type = 'button'
  back.id = 'toNotes'
  back.className = 'icon' // the close button's look in either theme
  back.textContent = '‹ 알림 센터'
  back.onclick = () => healthCenter()
  dlg.querySelector('.row .icon').before(back)
}
function openBox(name: string, html: string) {
  document.getElementById('toNotes')?.remove()
  $('#title').textContent = name
  detail.innerHTML = html
  detail.scrollTop = 0
  if (!dlg.open) dlg.showModal()
}
function lines(a) {
  return a
    .map(([k, v]) => '<div class="row"><span class="dim">' + k + '</span><b>' + v + '</b></div>')
    .join('')
}
const entryReduced = matchMedia('(prefers-reduced-motion:reduce)')
