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
worker.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(
    worker.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((list) => (list.length ? list[0].focus() : worker.clients.openWindow('/'))),
  )
})
