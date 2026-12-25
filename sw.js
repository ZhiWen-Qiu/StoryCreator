// 離線也能打開：先試網路（拿到最新版），沒網路才用快取。Google 的請求不經過這裡。
const CACHE = 'story-v3';   // 和 Schedule 同一個網域：只清 story- 開頭的舊快取
const FILES = ['./', 'index.html', 'store.js', 'backup.js', 'sync.js', 'richtext.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f, {cache: 'no-cache'})))).catch(()=>{}));
  self.skipWaiting();
});
self.addEventListener('activate', e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('story-') && k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch', e=>{
  const req = e.request, url = new URL(req.url);
  if(req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(req.mode === 'navigate' ? req.url : req, {cache: 'no-cache'}).then(res=>{
      if(res.ok){ const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c=>c.put(req, copy))); }
      return res;
    }).catch(async ()=>{
      const c = await caches.open(CACHE);
      return await c.match(req, {ignoreSearch: true}) || (req.mode === 'navigate' ? await c.match('index.html') : null) || Response.error();
    })
  );
});
