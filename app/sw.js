/* Youmy service worker — offline cache for the app shell (http/https only) */
var CACHE = 'youmy-v2';
var ASSETS = ['./', './index.html', './css/app.css', './js/i18n.js', './js/store.js',
  './js/google-config.js', './js/firebase-config.js', './js/cloud-sync.js', './js/ui.js',
  './js/pages/core.js', './js/pages/pages.js', './js/pages/life.js', './js/pages/worship.js',
  './js/pages/books.js', './js/pages/add.js', './js/app.js', './manifest.webmanifest',
  './icon.svg', './icon-192.png', './icon-512.png',
  './data/adhkar.js', './data/languages.js', './data/quran.js'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.map(function (k) { return k === CACHE ? null : caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; /* APIs/CDN: network only */
  e.respondWith(caches.match(e.request).then(function (hit) {
    var net = fetch(e.request).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); }
      return res;
    }).catch(function () { return hit; });
    return hit || net;
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(function (cs) {
    if (cs.length) return cs[0].focus();
    return clients.openWindow('./index.html');
  }));
});
