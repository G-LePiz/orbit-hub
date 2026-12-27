const worker = self as unknown as ServiceWorkerGlobalScope
// Orbit Hub service worker: shows NAS alerts. It caches nothing, so the dashboard is always live.
worker.addEventListener('install', () => worker.skipWaiting())
worker.addEventListener('activate', (e) => e.waitUntil(worker.clients.claim()))
worker.addEventListener('push', (e) => {
  let note: { title?: string; body?: string; tag?: string } = {}
  try {
    note = e.data?.json() ?? {}
  } catch {}
  // A notification must always be shown, or browsers revoke the permission.
  e.waitUntil(
    worker.registration.showNotification(note.title || 'Orbit Hub 알림', {
      body: note.body || '대시보드에서 NAS 상태를 확인하세요.',
      tag: note.tag || 'orbit',
      renotify: true,
      icon: '/icon-192.png',
      badge: '/badge-96.png',
    } as NotificationOptions & { renotify: boolean }),
  )
})
// 대시보드와 인증 응답은 저장하지 않습니다. 첫 화면의 네트워크 오류에만 안내합니다.
const disconnectedPage = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orbit Hub · 연결 대기</title><style>
body{margin:0;display:grid;place-items:center;min-height:100vh;background:radial-gradient(ellipse at top,#164562,#081628 70%);color:#f2f8ff;font:16px system-ui;text-align:center;word-break:keep-all}
main{margin:22px;padding:38px 24px;border:1px solid #ffffff28;background:#ffffff0c;border-radius:28px;max-width:320px}
b{color:#9bceff}h1{font-size:23px}p{color:#b5cce1;line-height:1.65;font-size:14px}
button{font:inherit;font-weight:600;border:0;border-radius:16px;padding:14px 24px;background:#a4d6ff;color:#08213f}
svg{display:block;margin:0 auto 16px;width:72px}
@media(prefers-reduced-motion:no-preference){svg{animation:float 4s ease-in-out infinite alternate}@keyframes float{to{transform:translateY(-6px)}}}
</style><main><svg viewBox="0 0 90 64" aria-hidden="true">
<defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#81f1d8"/><stop offset="1" stop-color="#527aff"/></linearGradient></defs>
<g transform="rotate(-22 45 32)" fill="none"><ellipse cx="45" cy="32" rx="43" ry="12" stroke="#68b9df" stroke-width="3"/>
<circle cx="45" cy="32" r="24" fill="url(#sky)"/><path d="M2 32a43 12 0 0 0 86 0" stroke="#69e4ce" stroke-width="3"/><circle cx="76" cy="40" r="4" fill="#94cfff"/></g></svg>
<b>Orbit Hub</b><h1>연결을 기다리고 있습니다</h1>
<p>기기의 네트워크와 NAS 연결을 확인하세요. 연결이 돌아오면 자동으로 다시 시도합니다.</p>
<button>다시 연결</button></main><script>
const retry=()=>location.reload()
document.querySelector('button').onclick=retry
addEventListener('online',retry)
setTimeout(retry,15000)
</script></html>`
worker.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (
    req.method !== 'GET' ||
    req.mode !== 'navigate' ||
    url.origin !== worker.location.origin ||
    url.pathname !== '/' ||
    url.search
  )
    return
  event.respondWith(
    fetch(req).catch(
      () =>
        new Response(disconnectedPage, {
          status: 503,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy':
              "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
          },
        }),
    ),
  )
})
async function focusAlerts() {
  const clients = await worker.clients.matchAll({ type: 'window' })
  const page = clients.find((c) => new URL(c.url).pathname === '/')
  if (!page) return worker.clients.openWindow('/#alerts')
  try {
    await page.focus()
    page.postMessage({ type: 'orbit-alerts' })
  } catch {
    return worker.clients.openWindow('/#alerts')
  }
}
worker.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(focusAlerts())
})
