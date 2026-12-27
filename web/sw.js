// Generated from frontend/src/sw.ts — npm run build
const worker = self;
worker.addEventListener("install", () => worker.skipWaiting());
worker.addEventListener("activate", (e) => e.waitUntil(worker.clients.claim()));
worker.addEventListener("push", (e) => {
  let note = {};
  try {
    note = e.data?.json() ?? {};
  } catch {
  }
  e.waitUntil(
    worker.registration.showNotification(note.title || "Orbit Hub 알림", {
      body: note.body || "대시보드에서 NAS 상태를 확인하세요.",
      tag: note.tag || "orbit",
      renotify: true,
      icon: "/icon-192.png",
      badge: "/badge-96.png"
    })
  );
});
worker.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    worker.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => list.length ? list[0].focus() : worker.clients.openWindow("/"))
  );
});
