function createOrbitPicker(select: HTMLSelectElement) {
  const arrow = document.querySelector('.periodPicker svg')
  let wrap = select.closest('.periodPicker')
  if (!wrap) {
    wrap = document.createElement('span')
    select.before(wrap)
    wrap.append(select, arrow.cloneNode(true))
  }
  wrap.classList.add('orbitPick')
  const trigger = document.createElement('button'),
    list = document.createElement('div')
  const name = select.getAttribute('aria-label')
  trigger.type = 'button'
  trigger.className = 'link'
  trigger.setAttribute('role', 'combobox')
  trigger.setAttribute('aria-label', String(name))
  trigger.setAttribute('aria-expanded', 'false')
  list.id = (select.id || 'trafficRange') + 'Choices'
  list.popover = 'auto'
  list.className = 'orbitList'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', String(name))
  trigger.setAttribute('aria-controls', String(list.id))
  select.hidden = true
  select.after(trigger)
  ;(wrap.closest('label') || wrap).after(list)
  return { trigger, list }
}
function positionOrbitList(trigger: HTMLElement, list: HTMLElement) {
  const r = trigger.getBoundingClientRect(),
    below = innerHeight - r.bottom - 16,
    above = r.top - 16
  list.style.minWidth = Math.max(154, r.width) + 'px'
  list.style.maxHeight = Math.max(above, below) + 'px'
  list.style.left = Math.max(8, Math.min(r.right, innerWidth - 8) - list.offsetWidth) + 'px'
  list.style.top =
    (below >= list.offsetHeight || below >= above ? r.bottom + 8 : r.top - list.offsetHeight - 8) +
    'px'
}
function renderPickerOptions(
  select: HTMLSelectElement,
  trigger: HTMLElement,
  list: HTMLElement,
  highlight: (i: number) => void,
  choose: (i: number) => void,
) {
  ;[...select.options].forEach((option, i) => {
    const label = document.createElement('span'),
      row = document.createElement('div')
    label.textContent = row.textContent = option.label
    row.id = list.id + i
    row.setAttribute('role', 'option')
    row.onpointermove = () => highlight(i)
    row.onclick = (e) => {
      e.preventDefault()
      choose(i)
    }
    trigger.append(label)
    list.append(row)
  })
}
function orbitPicker(select: HTMLSelectElement) {
  if (!HTMLElement.prototype.showPopover || select.hidden || select.multiple) return
  const { trigger, list } = createOrbitPicker(select)
  let index
  const open = () => list.matches(':popover-open')
  function sync() {
    ;[...trigger.children].forEach((label, i) => {
      ;(label as HTMLElement).style.visibility = i === select.selectedIndex ? 'visible' : 'hidden'
      list.children[i].setAttribute('aria-selected', String(i === select.selectedIndex))
    })
  }
  function highlight(i) {
    index = Math.min(list.children.length - 1, Math.max(0, i))
    ;[...list.children].forEach((row, j) => row.classList.toggle('active', index === j))
    trigger.setAttribute('aria-activedescendant', String(list.children[index].id))
  }
  function close() {
    if (open()) list.hidePopover()
  }
  const position = () => positionOrbitList(trigger, list)
  function show() {
    trigger.focus({ preventScroll: true })
    list.showPopover()
    position()
    highlight(select.selectedIndex)
    trigger.setAttribute('aria-expanded', 'true')
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
  }
  list.onbeforetoggle = (e) => {
    if (e.newState === 'closed') {
      trigger.setAttribute('aria-expanded', 'false')
      trigger.removeAttribute('aria-activedescendant')
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }
  function choose(i) {
    close()
    trigger.focus({ preventScroll: true })
    if (select.selectedIndex === i) return
    select.selectedIndex = i
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
  renderPickerOptions(select, trigger, list, highlight, choose)
  select.addEventListener('change', sync)
  sync()
  list.onmousedown = (e) => e.preventDefault()
  trigger.setAttribute('popovertarget', String(list.id))
  trigger.onclick = (e) => {
    e.preventDefault()
    if (open()) close()
    else show()
  }

  trigger.onkeydown = (e) => {
    if (e.key === 'Tab') {
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(e.key)) return
    if (e.key === 'Escape' && !open()) return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') return close()
    if (e.key === 'Enter' || e.key === ' ') return open() ? choose(index) : show()
    if (!open()) show()
    highlight(
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? list.children.length - 1
          : index + (e.key === 'ArrowDown' ? 1 : -1),
    )
    list.children[index].scrollIntoView({ block: 'nearest' })
  }
}
document.querySelectorAll('select').forEach(orbitPicker)
