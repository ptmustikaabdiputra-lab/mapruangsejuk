/* Service worker PT. MUSTIKA ABDI PUTRA: cache aplikasi agar bisa dibuka offline */
const CACHE = 'mustika-abdi-putra-v17';
const CORE = ['./', './index.html', './config.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png', './icons/favicon-48.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Jangan cache panggilan database cloud (Supabase) agar data selalu terbaru
  if (/googleapis.com$|firebaseio.com$|gstatic.com$|openstreetmap.org$/.test(url.hostname) || url.pathname.startsWith('/api/')) return;
  // Halaman: coba jaringan dulu, jika offline pakai cache.
  // Halaman lain (mis. /daftar) disimpan dengan kuncinya sendiri, tidak menimpa index.html
  if (req.mode === 'navigate') {
    const isApp = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
    const key = isApp ? './index.html' : req;
    e.respondWith(fetch(req, { cache: 'no-store' }).then(r => {
      if (r && r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return r;
    }).catch(() => caches.match(key).then(hit => hit || caches.match('./index.html'))));
    return;
  }
  // Aset lain: cache dulu, lalu perbarui di latar belakang
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => {
      if (r && (r.ok || r.type === 'opaque')) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return r;
    }).catch(() => hit);
    return hit || net;
  }));
});

/* Notifikasi push: pendaftaran online baru */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    // Jika aplikasi sedang terbuka, minta aplikasi membunyikan alarm ding-dong
    try {
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      list.forEach(c => c.postMessage({ type: 'booking', nama: d.nama || '' }));
    } catch (_) {}
    await self.registration.showNotification(d.title || 'Pendaftaran service AC baru', {
      body: d.body || 'Buka aplikasi untuk melihat pendaftaran.',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      tag: d.tag || 'booking',
      renotify: true,
      silent: false,
      requireInteraction: true,
      vibrate: [300, 150, 300, 150, 600],
      data: { url: d.url || './index.html?p=bookings' }
    });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './index.html?p=bookings', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if ('focus' in c) { c.postMessage({ type: 'goto', page: 'bookings' }); return c.focus(); }
    }
    return self.clients.openWindow(target);
  }));
});
