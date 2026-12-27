// 두 테마에서 회사 지정 색상의 대비를 확보하고 원래 로고를 보존합니다.
function brandColors(hex: string) {
  const rgb = hex
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16))
  function tone(dark: boolean) {
    for (let i = 0; i <= 100; i++) {
      const a = rgb.map((c) => Math.round(c + ((dark ? 255 - c : -c) * i) / 100))
      const y = a.reduce(
        (s, c, j) =>
          s +
          [0.2126, 0.7152, 0.0722][j] *
            (c / 255 <= 0.04045 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4),
        0,
      )
      if (dark ? y > 0.49 : y < 0.15)
        return '#' + a.map((c) => c.toString(16).padStart(2, '0')).join('')
    }
  }
  return [tone(false), tone(true)]
}
const brandHost = document.querySelector<HTMLElement>('.brand'),
  originalMark = brandHost.innerHTML
function paintBrand(el: Element, b: BrandSettings) {
  el.innerHTML = originalMark
  if (b.logo) {
    const img = document.createElement('img')
    img.alt = ''
    img.src = b.logo
    el.querySelector('svg').replaceWith(img)
  }
  if (b.name) {
    const word = el.querySelector<HTMLElement>('.wordmark')
    word.textContent = b.name
    word.title = b.name
  }
}
