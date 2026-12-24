// =============================================================================
// ኮራ ስቶክ — DevOps Network-First Cache Controller (sw.js — v35)
// =============================================================================
const SHELL_CACHE = 'korastock-shell-v35';
const CDN_CACHE = 'korastock-cdn-v35';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './kora-api.js',
  './kora-analytics.js',
  './kora-pro.js',
  './kora-tally-pro.js',
  './kora-enterprise.js',
  './kora-erp-guard.js',
  './kora-nextgen.js',
  './kora-theme-pro.js',
  './kora-stage2.js',
  './kora-stage3-transport.js',
  './kora-design-system.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.all(
        SHELL_ASSETS.map((url) =>
          fetch(url, { cache: 'no-store' })
            .then((res) => (res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== CDN_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (!url.protocol.startsWith('http')) return;

  // የቀጥታ API እና የመንገድ ካርታ ጥያቄዎችን ሳይሸጉጥ ወደ ኔትወርክ ማሳለፍ
  if (
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('project-osrm.org') ||
    url.pathname.includes('/rest/v1/') ||
    url.pathname.includes('/functions/v1/')
  ) {
    return;
  }

  // የውጭ CDN ፋይሎች (Stale-While-Revalidate)
  if (url.origin !== self.location.origin) {
    event.respondWith(
      caches.open(CDN_CACHE).then((cache) =>
        cache.match(req).then((hit) => {
          const netFetch = fetch(req)
            .then((res) => {
              if (res && res.ok) cache.put(req, res.clone());
              return res;
            })
            .catch(() => hit || new Response('', { status: 503, statusText: 'Offline' }));
          return hit || netFetch;
        })
      )
    );
    return;
  }

  // የራሱ የአፑ ፋይሎች (Network-First — ሁልጊዜ አዲሱን ቨርዢን እንዲጭን)
  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          if (req.mode === 'navigate') return caches.match('./index.html');
          return new Response('', { status: 503, statusText: 'Offline' });
        })
      )
  );
});
