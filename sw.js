/* Service worker: la app funciona sin conexión.
 * Estrategia: responde desde la caché al instante y actualiza la caché en segundo plano,
 * así una versión nueva se ve la siguiente vez que se abre la app. */
var CACHE = 'regmed-v10';
var ASSETS = [
  './', './index.html', './logic.js', './app.js', './sync.js', './pdf.js', './firebase-config.js',
  './vendor/firebase.js', './vendor/jspdf.umd.min.js', './manifest.webmanifest', './privacidad.html', './aviso-legal.html',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url), scope = self.registration.scope;
  if (url.origin !== location.origin || url.href.indexOf(scope) !== 0) return;
  // Las rutas reservadas de Firebase (inicio de sesión con Google) van siempre directas a la red
  if (url.pathname.indexOf('/__/') === 0) return;
  // Solo se sirven desde la caché los archivos de la app; cualquier otra cosa va directa a la red
  var rel = './' + url.href.slice(scope.length).split('?')[0].split('#')[0];
  if (ASSETS.indexOf(rel) === -1) return;
  e.respondWith(
    caches.open(CACHE).then(function (cache) {
      var key = rel;
      return cache.match(key).then(function (cached) {
        var network = fetch(e.request).then(function (res) {
          if (res && res.ok) cache.put(key, res.clone());
          return res;
        }).catch(function () { return cached || cache.match('./index.html'); });
        return cached || network;
      });
    })
  );
});
