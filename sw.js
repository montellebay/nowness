// Keeps the app shell on the phone so it opens instantly and offline.
const CACHE = 'nowness-2026.12.20.25';
const SHELL = ['./', 'index.html', 'styles.css', 'js/main.js', 'js/db.js', 'js/session.js', 'js/reclog.js', 'js/sky.js', 'js/templates.js', 'js/vibes.js', 'js/maker.js', 'js/camera.js', 'js/media.js', 'js/claude.js', 'js/export/ui.js', 'js/export/build.js', 'js/format.js', 'js/zip.js', 'js/drive/ui.js', 'js/drive/sync.js', 'js/drive/drive.js', 'js/drive/auth.js', 'js/drive/print.js', 'js/drive/md5.js', 'js/versions.js', 'js/vendor/anthropic-sdk.js', 'js/version.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Photos and videos shared into Nowness from another app (Android, once Nowness is on the home screen; see the manifest's
// share_target). They wait in a small inbox on the phone, and the app opens at #shared, which takes them into a new card.
const INBOX_DB = 'nowness-share';   // also named in js/main.js
function toInbox(files) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(INBOX_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('inbox', { autoIncrement: true });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction('inbox', 'readwrite');
      for (const f of files) t.objectStore('inbox').add(f);
      t.oncomplete = () => { open.result.close(); resolve(); };
      t.onerror = () => reject(t.error);
    };
  });
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share-in')) {
    e.respondWith((async () => {
      let ok = true;
      try {
        const files = (await e.request.formData()).getAll('media').filter(f => f instanceof File && f.size);
        await toInbox(files);
      } catch { ok = false; }
      return Response.redirect(new URL(ok ? './#shared' : './#share-failed', self.registration.scope).href, 303);
    })());
    return;
  }
  // Network first for our own files (so updates arrive), cache as the fallback.
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/version.json')) return; // always ask the network
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
