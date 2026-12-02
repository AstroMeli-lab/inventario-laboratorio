/* Service worker: guarda la app en el teléfono para que abra sin internet.
   Al publicar cambios en la app, sube el número de VERSION para que los teléfonos se actualicen. */
var VERSION = 'inv-v4';
var ARCHIVOS = [
  './',
  'index.html',
  'css/app.css',
  'js/config.js',
  'js/almacen.js',
  'js/app.js',
  'js/escaner.js',
  'vendor/qrcode.js',
  'vendor/jsQR.js',
  'manifest.webmanifest',
  'icons/logo-colegio.png',
  'icons/icono-192.png',
  'icons/icono-512.png',
  'icons/favicon-64.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(ARCHIVOS); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // el servidor (Google) siempre va directo
  var raiz = new URL('./', self.registration.scope).pathname;
  if (req.mode === 'navigate' && (url.pathname === raiz || url.pathname === raiz + 'index.html')) {
    // ?codigo=QMA-001 y cualquier página abren la app guardada
    e.respondWith(caches.match('index.html').then(function (r) { return r || fetch(req); }));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (r) {
    return r || fetch(req).then(function (resp) {
      if (resp.ok) { var copia = resp.clone(); caches.open(VERSION).then(function (c) { c.put(req, copia); }); }
      return resp;
    });
  }));
});
