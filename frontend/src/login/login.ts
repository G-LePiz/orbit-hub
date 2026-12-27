const modeText = '{{modes}}',
  options: { dsm: boolean; local: boolean } = modeText.startsWith('{{')
    ? { dsm: true, local: false }
    : JSON.parse(modeText),
  modes = document.querySelectorAll<HTMLButtonElement>('.switch button'),
  localPanel = document.querySelector<HTMLFieldSetElement>('#local')
const form = document.querySelector('form'),
  btn = form.querySelector('button'),
  hint = document.querySelector('aside')
const [uid, pass, next, repeatPass] = localPanel.querySelectorAll('input')
const strip = document.querySelector<HTMLElement>('.switch'),
  bodyPanel = document.querySelector('#credentials')
const dsmInfo = bodyPanel.querySelector('p'),
  foot = document.querySelector('footer')
const still = matchMedia('(prefers-reduced-motion: reduce)')
const easing = 'cubic-bezier(.22,.8,.22,1)'
let motion: Animation[] = []
function choose(local: boolean, animate = false) {
  const mode = local ? 'local' : 'dsm'
  if (strip.dataset.selected === mode || !options[mode]) return
  const before = bodyPanel.getBoundingClientRect().height
  motion.forEach((a) => a.cancel())
  motion = []
  if (animate) hint.textContent = ''
  strip.dataset.selected = mode
  modes.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)))
  localPanel.hidden = localPanel.disabled = !local
  dsmInfo.hidden = local
  next.hidden = next.disabled = repeatPass.hidden = repeatPass.disabled = true
  pass.value = next.value = repeatPass.value = ''
  btn.firstChild.nodeValue = local ? 'Orbit Hub 계정으로 로그인' : 'DSM 계정으로 로그인'
  foot.lastChild.nodeValue = local
    ? '계정 문의는 관리자에게 해주세요.'
    : '비밀번호는 Synology에서만 입력합니다.'
  if (!animate || still.matches || !bodyPanel.animate) return
  const after = bodyPanel.getBoundingClientRect().height
  motion.push(
    bodyPanel.animate(
      [
        { height: before + 'px', overflow: 'clip' },
        { height: after + 'px', overflow: 'clip' },
      ],
      { duration: 340, easing },
    ),
  )
  const panel = local ? localPanel : dsmInfo
  motion.push(
    panel.animate(
      [
        { opacity: 0, transform: 'translateX(' + (local ? -9 : 9) + 'px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 270, easing },
    ),
  )
  for (const el of [btn, foot])
    motion.push(el.animate([{ opacity: 0.48 }, { opacity: 1 }], { duration: 300, easing }))
}
modes.forEach((b) => {
  b.hidden = !options[b.dataset.mode as keyof typeof options]
  b.onclick = () => choose(b.dataset.mode === 'local', true)
})
strip.classList.toggle('single', !options.local || !options.dsm)
choose(options.local)
strip.classList.add('ready')
const entryKey = 'orbitHub.entry.v1'
function markEntry(kind?: string) {
  try {
    if (kind) sessionStorage.setItem(entryKey, JSON.stringify({ kind, at: Date.now() }))
    else sessionStorage.removeItem(entryKey)
  } catch {}
}
markEntry()
window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    markEntry()
    btn.disabled = false
    modes.forEach((b) => (b.disabled = false))
  }
})
let exiting = false
function rejectMotion() {
  if (still.matches || !form.animate) return
  const target = localPanel.hidden ? form : localPanel
  target.animate(
    [0, -5, 4, -3, 2, 0].map((x) => ({ transform: 'translateX(' + x + 'px)' })),
    { duration: 320, easing: 'ease-out' },
  )
}
if (hint.textContent.trim() && /[?&](failed|denied)=/.test(location.search))
  requestAnimationFrame(rejectMotion)
async function enterOrbit() {
  exiting = true
  markEntry('local')
  try {
    if (still.matches || !btn.animate || document.hidden) return
    hint.textContent = ''
    pass.value = next.value = repeatPass.value = ''
    document.querySelector('article').inert = true
    btn.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" stroke-dasharray="1" d="M4 12l5 5L20 6"/></svg>로그인 성공'
    btn.style.opacity = '1'
    btn.style.background = '#087b69'
    btn.style.borderColor = 'transparent'
    btn.querySelector('path').animate([{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }], {
      duration: 205,
      easing: 'ease-out',
    })
    const ease = 'cubic-bezier(.25,.72,.24,1)'
    document.querySelector('article').animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'scale(.95) translateY(8px)' },
      ],
      { duration: 285, delay: 185, easing: ease, fill: 'forwards' },
    )
    alignMoons()
    for (const el of document.querySelectorAll('#planet')) {
      const rect = el.getBoundingClientRect(),
        dx = innerWidth / 2 - rect.left - rect.width / 2,
        dy = innerHeight / 2 - rect.top - rect.height / 2
      el.animate(
        [
          { translate: '0px 0px', scale: '1' },
          {
            translate: dx + 'px ' + dy + 'px',
            scale: String(Math.min(264, Math.max(158, innerWidth * 0.21)) / rect.width),
          },
        ],
        { duration: 480, delay: 160, fill: 'forwards', easing: ease },
      )
    }
    const light = document.createElement('div')
    light.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:10;opacity:0;background:radial-gradient(circle at center,#fff 0%,#eff7ff 54%,#dceafa)'
    let dark = matchMedia('(prefers-color-scheme:dark)').matches
    try {
      const last = localStorage.getItem('orbitHub.dark')
      if (last) dark = last === '1'
    } catch {}
    // The dashboard's own theme, so the page it opens into has the same brightness.
    if (dark)
      light.style.background = 'radial-gradient(circle at center,#335986,#10223e 62%,#091727)'
    light.className = 'orbitBridge'
    light.append(orbitEmblem('bridge'))
    document.body.append(light)
    light.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 230, delay: 425, fill: 'forwards' })
    await new Promise((resolve) => setTimeout(resolve, 650))
  } catch {
  } finally {
    location.replace('/')
  }
}
form.addEventListener('submit', async (e) => {
  e.preventDefault()
  if (btn.disabled) return
  btn.disabled = true
  modes.forEach((b) => (b.disabled = true))
  try {
    if (!localPanel.disabled) {
      if (!next.disabled && next.value !== repeatPass.value) {
        rejectMotion()
        hint.textContent = '새 비밀번호가 일치하지 않습니다.'
        repeatPass.focus()
        return
      }
      hint.textContent = '계정을 확인하고 있습니다.'
      const r = await fetch('/auth/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: uid.value,
          password: pass.value,
          new: next.value,
          remember: (form.elements.namedItem('remember') as HTMLInputElement).checked,
        }),
      })
      if (r.status === 204) {
        await enterOrbit()
        return
      }
      if (r.status === 428) {
        next.hidden = next.disabled = repeatPass.hidden = repeatPass.disabled = false
        next.focus()
        hint.textContent =
          '임시 비밀번호를 변경해 주세요. 8~128자로 서로 다른 문자 5개 이상을 사용하세요.'
        return
      }
      rejectMotion()
      hint.textContent =
        r.status === 429
          ? '시도 횟수가 많습니다. 5분 후 다시 시도하세요.'
          : r.status === 400
            ? '새 비밀번호의 길이와 문자 조합을 확인하세요.'
            : r.status === 401
              ? '아이디 또는 비밀번호를 확인하세요.'
              : '로그인할 수 없습니다. 관리자에게 문의하세요.'
      return
    }
    hint.textContent = 'Synology 인증 서버에 연결 중입니다.'
    const r = await fetch('/auth/start', {
      method: 'POST',
      headers: { 'X-Orbit-Login': 'start' },
      body: new URLSearchParams(Array.from(new FormData(form), ([k, v]) => [k, String(v)])),
    })
    if (!r.ok) throw Error()
    const dest = new URL((await r.json()).target)
    if (dest.origin !== '{{sso}}') throw Error()
    markEntry('dsm')
    location.assign(dest.href)
  } catch {
    markEntry()
    rejectMotion()
    hint.textContent = '로그인 서버 연결을 확인하세요.'
  } finally {
    if (!exiting) {
      btn.disabled = false
      modes.forEach((b) => (b.disabled = false))
    }
  }
})
