/* 最小限のPWA用ワーカー（オフライン対応は限定） */
const CACHE = 'court-v2-v3';
const CORE = ['/court-app-v2', '/manifest-court-v2.webmanifest'];
// 常に最新を取りに行くパス（認証系は古い画面を出さない）
const FRESH_PATHS = ['/login', '/register', '/logout'];
// 管理系は保存しない（削除・編集の直後に古い一覧が出るのを防ぐ）
const LIVE_PATHS = ['/admin', '/profile', '/group'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // APIと認証系は常にネットワーク優先（保存しない）
  if (url.pathname.startsWith('/api/')) return;
  if (FRESH_PATHS.some((p) => url.pathname === p || url.pathname.startsWith(p + '/'))) return;
  // 管理系は保存も参照もしない（常に最新の表示にする）
  if (LIVE_PATHS.some((p) => url.pathname === p || url.pathname.startsWith(p + '/'))) return;
  // 共有画面はネットワーク優先・失敗時のみ保存分を使う（検証中の古い表示を防ぐ）
  if (CORE.includes(url.pathname)) {
    event.respondWith(
      fetch(request).then((res) => {
        // 転送・エラーは保存しない（古い転送の再生を防ぐ）
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return res;
      }).catch(() => caches.match(request))
    );
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((res) => {
      // 転送・エラーは保存しない（古い転送の再生を防ぐ）
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return res;
    }).catch(() => cached))
  );
});
