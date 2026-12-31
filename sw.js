// Garde l'application sur le téléphone pour qu'elle s'ouvre sans réseau.
// À chaque mise en ligne : augmenter VERSION, sinon les téléphones gardent l'ancienne page.
const VERSION = 2, PREFIXE = 'seances-v2-', CACHE = PREFIXE + VERSION, IMAGES = PREFIXE + 'images';
const FICHIERS = ['./', 'style.css', 'app.js', 'vignettes.js', 'police.woff2', 'manifest.webmanifest', 'icone-192.png', 'icone-512.png'];
self.addEventListener('install', ev => ev.waitUntil(caches.open(CACHE)
  .then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
// Ne supprime que nos anciens caches : d'autres pages peuvent partager la même adresse
self.addEventListener('activate', ev => ev.waitUntil(caches.keys()
  .then(l => Promise.all(l.filter(n => n.startsWith(PREFIXE) && n !== CACHE && n !== IMAGES).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', ev => {
  const q = ev.request, u = new URL(q.url);
  if (q.method !== 'GET' || !u.href.startsWith(self.registration.scope)) return;
  ev.respondWith((async () => {
    const garde = await caches.match(q.mode === 'navigate' ? './' : q, { ignoreSearch: q.mode === 'navigate' });
    if (garde) return garde;
    const r = await fetch(q);
    if (r.ok && u.pathname.includes('/vignettes/')) (await caches.open(IMAGES)).put(q, r.clone());
    return r;
  })());
});
