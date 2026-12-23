// Orbit Hub service worker: shows NAS alerts. It caches nothing, so the dashboard is always live.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
  let note={};
  try{note=e.data.json()}catch{}
  // A notification must always be shown, or browsers revoke the permission.
  e.waitUntil(self.registration.showNotification(note.title||'Orbit Hub 알림',{
    body:note.body||'대시보드에서 NAS 상태를 확인하세요.',
    tag:note.tag||'orbit',renotify:true,icon:'/icon-192.png',badge:'/badge-96.png'
  }));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>list.length?list[0].focus():clients.openWindow('/')));
});
