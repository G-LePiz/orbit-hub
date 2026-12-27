async function readBrandLogo(f: File) {
  if (f.size > 5242880 || !['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) throw Error()
  const bitmap = await createImageBitmap(f)
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 176 / Math.max(bitmap.width, bitmap.height))
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/png')
}
async function saveBrandDraft(
  draft: () => BrandSettings,
  submit: HTMLButtonElement,
  msg: HTMLElement,
) {
  submit.disabled = true
  msg.textContent = '저장 중…'
  try {
    const r = await fetch('/api/branding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft()),
    })
    if (r.status === 204) {
      location.reload()
      return
    }
    msg.textContent =
      r.status === 401 || r.status === 403
        ? '관리자 계정으로 다시 로그인하세요.'
        : r.status === 503
          ? '설정 저장 공간을 확인하세요.'
          : '회사명과 이미지를 확인하세요.'
  } catch {
    msg.textContent = '저장 결과를 확인하지 못했습니다. 새로고침 후 확인하세요.'
  }
  submit.disabled = false
}
const brandMeta = document.querySelector<HTMLMetaElement>('meta[name="branding"]').content
const brandConfig: BrandSettings = brandMeta.startsWith('{{')
  ? { name: '', color: '#175acc', logo: '' }
  : JSON.parse(brandMeta)
function brandPreview(form: HTMLElement, preview: () => void) {
  let nightMode = document.body.classList.contains('dark')
  const previewMode = make('div', 'tlPeriods brandPreviewMode', null)
  form.querySelector('.brandSample').after(previewMode)
  const switches = ['라이트 미리보기', '다크 미리보기'].map((text, i) => {
    const btn = make('button', '', text, previewMode)
    btn.type = 'button'
    btn.onclick = () => {
      nightMode = i === 1
      preview()
    }
    return btn
  })
  return (b: BrandSettings) => {
    const box = form.querySelector<HTMLElement>('.brandSample')
    paintBrand(box.querySelector<HTMLElement>('.brand'), b)
    const [light, night] = brandColors(b.color)
    box.style.setProperty('--act', nightMode ? night : light)
    box.style.setProperty('--ink', nightMode ? '#e6eeff' : '#112a4b')
    box.style.background = nightMode ? '#13263c' : '#fff'
    switches.forEach((b, i) => b.setAttribute('aria-pressed', String(i === Number(nightMode))))
  }
}
function brandEditor() {
  if (!admin) return
  openBox(
    '회사 브랜딩',
    `<form id="branding">
 <div class="brandSample"><div class="brand"></div><span>NAS Dashboard</span></div>
 <label for="company">회사명</label><input id="company" maxlength="40" placeholder="Orbit Hub" autocomplete="organization">
 <label for="logoUpload">회사 로고</label>
 <div class="brandTools"><label class="link" for="logoUpload">이미지 선택<input id="logoUpload" type="file" accept="image/png,image/jpeg,image/webp"></label><button type="button" id="noLogo">기본 아이콘</button></div>
 <small>PNG, JPG, WebP · 최대 5MB · 정사각형 권장</small>
 <label for="tint">테마 색상</label>
 <div class="brandTools" id="tones">${['#175acc', '#087766', '#663fbc', '#ae3964', '#b65310'].map((c) => '<button type="button" aria-label="' + c + '" data-tint="' + c + '" style="background:' + c + '"></button>').join('')}<input type="color" id="tint" aria-label="직접 색상 선택"></div>
 <small id="tintNote"></small>
 <p>저장하면 이 NAS의 로그인 화면과 모든 사용자의 대시보드에 표시됩니다.</p>
 <div role="status" id="brandMsg"></div>
 <div class="brandTools"><button type="button" id="restore">기본값 복원</button><button class="save">변경 저장</button></div></form>`,
  )
  const form = $('#branding'),
    name = $('#company'),
    color = $('#tint'),
    msg = $('#brandMsg'),
    file = $('#logoUpload'),
    submit = form.querySelector<HTMLButtonElement>('.save')
  let logo = brandConfig.logo,
    loading = false
  name.value = brandConfig.name
  color.value = brandConfig.color
  const draft = () => ({ name: name.value.trim(), color: color.value, logo })
  const paintPreview = brandPreview(form, preview)
  function preview() {
    const b = draft()
    paintPreview(b)
    form
      .querySelectorAll<HTMLButtonElement>('[data-tint]')
      .forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.tint === b.color)))
    $('#tintNote').textContent = b.color.toUpperCase() + ' · 화면 밝기에 맞춰 명도를 조정합니다.'
    $('#noLogo').disabled = !logo || loading
  }
  name.oninput = color.oninput = preview
  form.querySelectorAll<HTMLButtonElement>('[data-tint]').forEach(
    (x) =>
      (x.onclick = () => {
        color.value = x.dataset.tint
        preview()
      }),
  )
  $('#noLogo').onclick = () => {
    logo = ''
    msg.textContent = ''
    preview()
  }
  $('#restore').onclick = () => {
    logo = ''
    name.value = ''
    color.value = '#175acc'
    msg.textContent = '저장하면 Orbit Hub 기본 디자인으로 돌아갑니다.'
    preview()
  }
  function setLogoLoading(busy: boolean) {
    loading = busy
    submit.disabled = busy
    file.disabled = busy
    form.querySelector<HTMLButtonElement>('#restore').disabled = busy
  }
  file.onchange = async () => {
    const f = file.files[0]
    if (!f) return
    file.value = ''
    msg.textContent = ''
    setLogoLoading(true)
    preview()
    try {
      logo = await readBrandLogo(f)
    } catch {
      msg.textContent = '5MB 이하의 PNG, JPG, WebP 이미지를 선택하세요.'
    } finally {
      setLogoLoading(false)
      if (form.isConnected) preview()
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (loading || submit.disabled) return
    await saveBrandDraft(draft, submit, msg)
  }
  preview()
}

paintBrand(brandHost, brandConfig)
if (brandConfig.name) document.title = brandConfig.name + ' · ' + document.title.split(' · ').pop()
if (brandConfig.color !== '#175acc') {
  const [light, night] = brandColors(brandConfig.color)
  const theme = document.createElement('style')
  theme.textContent =
    'body{--act:' +
    light +
    ';--accent:' +
    light +
    ';--track:color-mix(in srgb,' +
    light +
    ' 9%,white);--glow:color-mix(in srgb,' +
    light +
    ' 12%,white)}body.dark{--act:' +
    night +
    ';--track:color-mix(in srgb,' +
    night +
    ' 14%,#11253c);--glow:color-mix(in srgb,' +
    night +
    ' 15%,#091727)}'
  if (document.querySelector('form[action="/auth/start"]'))
    theme.textContent +=
      'body{--blue:var(--accent)}button{background:var(--accent)}button:hover{background:color-mix(in srgb,var(--accent) 84%,black)}input{accent-color:var(--accent)}@media(prefers-color-scheme:dark){body{--blue:' +
      night +
      '}}'
  document.head.append(theme)
}
