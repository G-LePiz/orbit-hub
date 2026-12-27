// A new installation shows account creation instead of the login form.
if (String('{{setup}}') === '1') {
  const first = document.querySelector<HTMLFormElement>('#setup'),
    warn = first.querySelector('aside'),
    go = first.querySelector('button')
  document.querySelector<HTMLFormElement>('form[action="/auth/start"]').hidden = true
  document.querySelector<HTMLElement>('.switch').hidden = true
  document.querySelector('h1').textContent = 'Orbit Hub 계정 만들기'
  document.title = 'Orbit Hub · 계정 만들기'
  document.querySelector('footer').lastChild.nodeValue = '이 계정이 대시보드의 소유자가 됩니다.'
  first.hidden = false
  // The browser shows its own bubbles for a novalidate form only when asked.
  first.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (go.disabled || !first.reportValidity()) return
    const v = Object.fromEntries(new FormData(first))
    if (v.password !== v.again) {
      warn.textContent = '비밀번호가 일치하지 않습니다.'
      ;(first.elements.namedItem('again') as HTMLInputElement).focus()
      return
    }
    go.disabled = true
    warn.textContent = '계정을 만들고 있습니다.'
    try {
      const r = await fetch('/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: v.code, name: v.name, password: v.password }),
      })
      if (r.status === 204) {
        location.replace('/')
        return
      }
      const body = await r.json().catch(() => ({}))
      warn.textContent =
        body.error ||
        (r.status === 429
          ? '시도 횟수가 많습니다. 5분 후 다시 시도하세요.'
          : '계정을 만들 수 없습니다. 새로고침해 다시 확인하세요.')
    } catch {
      warn.textContent = '서버 연결을 확인하세요.'
    }
    go.disabled = false
  })
}
