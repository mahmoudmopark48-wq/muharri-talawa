/* sw.js — Service Worker: تخزين التطبيق للعمل دون إنترنت */
const CACHE = 'muharri-v9';

const SHELL = [
  './',
  'index.html',
  'css/styles.css',
  'js/tajweed.js',
  'js/check.js',
  'js/app.js',
  'fonts/fonts.css',
  'fonts/amiri-quran-1.woff2',
  'fonts/amiri-quran-2.woff2',
  'fonts/cairo-arabic.woff2',
  'fonts/cairo-latin.woff2',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'data/meta.json',
  'data/rules.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // بيانات السور + التفسير + فهرس البحث + صوت القارئ: الأولوية للشبكة مع رجوع للتخزين
  if (url.pathname.includes('/data/surah/') || url.pathname.includes('/data/tafsir/') ||
      url.pathname.includes('/data/search.json') || url.hostname.endsWith('everyayah.com')) {
    e.respondWith(
      fetch(e.request)
        .then(res => {
          // لا تُخزَّن إلا الاستجابات الناجحة (لا صفحات الخطأ404/500)
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(e.request))
    );
    return;
  }

  // باقي ملفات التطبيق: الأولوية للتخزين
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok && url.origin === location.origin) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match('index.html')))
  );
});
