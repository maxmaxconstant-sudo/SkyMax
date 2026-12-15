// Service worker : permet d'ouvrir l'appli même sans réseau.
// Les données, elles, sont gérées hors-ligne par Firebase.
const VERSION = 'skymax-v1';
const COQUILLE = [
  './', 'index.html', 'style.css', 'app.js', 'donnees.js', 'firebase-config.js',
  'manifest.webmanifest', 'icones/icone.svg', 'icones/icone-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(COQUILLE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Fichiers de l'appli : réseau d'abord (pour avoir la dernière version), cache si hors-ligne.
  if (url.origin === location.origin) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' }) // toujours vérifier auprès du serveur
        .then((rep) => { const copie = rep.clone(); caches.open(VERSION).then((c) => c.put(req, copie)); return rep; })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
    );
    return;
  }

  // Bibliothèque Firebase (version figée) et polices : cache d'abord.
  const statique = (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/'))
    || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (statique) {
    e.respondWith(
      caches.match(req).then((r) => r || fetch(req).then((rep) => {
        const copie = rep.clone(); caches.open(VERSION).then((c) => c.put(req, copie)); return rep;
      }))
    );
  }
});
