const brandMeta = document.querySelector<HTMLMetaElement>('meta[name="branding"]').content
const brandConfig: BrandSettings = brandMeta.startsWith('{{')
  ? { name: '', color: '#175acc', logo: '' }
  : JSON.parse(brandMeta)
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
      'body{--blue:var(--accent)}form button{background:var(--accent)}button:hover{background:color-mix(in srgb,var(--accent) 84%,black)}input{accent-color:var(--accent)}@media(prefers-color-scheme:dark){body{--blue:' +
      night +
      '}}'
  document.head.append(theme)
}
