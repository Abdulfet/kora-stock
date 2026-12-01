// =============================================================================
// ኮራ ስቶክ — የኦፍላይን መሸጎጫ (sw.js — v32 Clean Unified Build)
// =============================================================================
const SHELL_CACHE = 'korastock-shell-v32';
const CDN_CACHE = 'korastock-cdn-v32';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './kora-core.js',
  './kora-grid.js',
  './kora-modules.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const results = await Promise.allSettled(
        SHELL_ASSETS.map(async (url) => {
          const res = await fetch(url, { cache: 'no-store' });
          if (res && res.ok) await cache.put(url, res.clone());
        })
      );
      return results;
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== CDN_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch { return; }

  // Never cache Supabase REST/RPC/Functions or Telegram API calls
  if (url.hostname.includes('supabase.co') || url.hostname.includes('telegram.org')) {
    return;
  }

  // External CDN assets (html2canvas, jspdf, leaflet): stale-while-revalidate
  if (url.origin !== self.location.origin) {
    event.respondWith(
      caches.open(CDN_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const netPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => null);
        return cached || (await netPromise) || new Response('', { status: 504 });
      })
    );
    return;
  }

  // Same-origin app shell & voice assets: network-first with safe cache fallback
  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        // Return index.html ONLY for page navigations — NEVER for .js/.json/.mp3!
        if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
          return (await caches.match('./index.html')) || new Response('Offline', { status: 503 });
        }
        return new Response('', { status: 503, statusText: 'Offline' });
      })
  );
});
