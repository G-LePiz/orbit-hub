function update() {
  paintScore()
  if (!monitoring) {
    document.body.classList.add('guest')
    $('.demo').textContent = account.local ? 'Orbit Hub' : 'DSM'
    $('#sky .good').textContent = '로그인됨'
    return
  }
  const online = !!data,
    label = online ? '연결됨' : '연결 대기'
  $('.demo').textContent = online
    ? '실시간 · ' + clockText(new Date(data.time * 1000), true)
    : '수집 대기'
  $('#sky .good').textContent = label
  $('#sky .good').style.color = online ? 'var(--mint)' : 'var(--dim)'
  $('#sky>span b').textContent = online ? uptime(data.uptime) : '—'
  const cpu = data?.cpu,
    mem = data?.memory,
    vol = data?.storage,
    v1 = data?.volume1
  const percent = (a) => (a ? Math.round((100 * a[0]) / a[1]) : null)

  const metrics = [
    ['CPU', cpu, '{{model}}', '#65ead3', '가동 시간', online ? uptime(data.uptime) : '—'],
    ['메모리', percent(mem), fmt(mem), '#a99aff', '사용 가능', mem ? size(mem[1] - mem[0]) : '—'],
    ['볼륨 {{vol1}}', percent(v1), fmt(v1), '#68b6ff', '남은 공간', v1 ? size(v1[1] - v1[0]) : '—'],
    [
      '볼륨 {{vol2}}',
      percent(vol),
      fmt(vol),
      '#ffbf81',
      '남은 공간',
      vol ? size(vol[1] - vol[0]) : '—',
    ],
  ]
  const meters = $('.metrics')
  meters.dataset.volumes = '{{volcount}}'
  metrics.forEach(([n, p, t, c], i) => {
    let b = meters.children[i] as HTMLButtonElement
    if (!b) {
      b = document.createElement('button')
      b.className = 'metric'
      b.innerHTML =
        '<svg viewBox="0 0 44 44" fill="none" stroke-width="4"><circle cx="22" cy="22" r="18" stroke="#29364b"/><circle cx="22" cy="22" r="18" pathLength="100" stroke="' +
        c +
        '" stroke-linecap="round" stroke-dasharray="' +
        (p || 0) +
        ' 100" transform="rotate(-90 22 22)"/></svg><span><span class="dim">' +
        n +
        '</span><strong>' +
        (p == null ? '—' : p + '%') +
        '</strong><small>' +
        t +
        '</small></span>'
      meters.append(b)
    }
    b.querySelector('small').textContent = String(t)
    b.onclick = () => (i < 2 ? showUsage(i) : showVolume(i))
    liveMeter(b, i, p)
  })
}
