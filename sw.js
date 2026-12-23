/* sw.js — Service Worker: تخزين التطبيق للعمل دون إنترنت */
const CACHE = 'muharri-v13';

/* فشل سريع للطلبات المعلقة: الشبكة صباح التشغيل قد "تتعلق" دقائق بلا استجابة،
   وهكذا تُحوَّل إلى فشل خلال ثوانٍ لتعمل إعادة المحاولة فعليًا */
function fetchTimeout(req, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  return fetch(req, { signal: ctl.signal }).finally(() => clearTimeout(t));
}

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
  // متقبل: فشل أي ملف واحد لا يمنع تحديث الخدمة (كانت تجعل المستخدم عالقًا على نسخة قديمة)
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.allSettled(SHELL.map(f =>
      fetch(f, { cache: 'reload' }).then(r => { if (r.ok) return c.put(f, r); })
    ))).then(() => self.skipWaiting())
  );
});

/* كاشات دائمة: بيانات التنزيل وصوت القارئ — لا تُحذف مع تحديثات البرنامج */
const KEEP = ['quran-data-v1', 'quran-audio-v1'];

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && !KEEP.includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  const isAudio = url.hostname.endsWith('everyayah.com');
  const isData = url.pathname.includes('/data/surah/') || url.pathname.includes('/data/tafsir/') ||
                 url.pathname.includes('/data/search.json');

  // بيانات السور + التفسير + فهرس البحث: الكاش أولًا (يعمل فورًا بدون إنترنت)
  // مع تحديث خلفي من الشبكة — يُخزَّن في الكاش الدائم فلا يُحذف مع تحديثات البرنامج
  if (isData) {
    e.respondWith((async () => {
      const hit = await caches.match(e.request).catch(() => null);
      if (hit) {
        // تحديث خلفي: يُجريه المتصفح في الخلفية دون تأخير العرض
        e.waitUntil(fetchTimeout(e.request, 8000).then(res => {
          if (res.ok) {
            const copy = res.clone();
            return caches.open('quran-data-v1').then(c => c.put(e.request, copy));
          }
        }).catch(() => {}));
        return hit;
      }
      const res = await fetchTimeout(e.request, 8000);
      // لا تُخزَّن إلا الاستجابات الناجحة (لا صفحات الخطأ404/500)
      if (res.ok) {
        const copy = res.clone();
        caches.open('quran-data-v1').then(c => c.put(e.request, copy)).catch(() => {});
      }
      return res;
    })().catch(() => caches.match(e.request)));
    return;
  }

  // صوت القارئ: كاش دائم مستقل (يُحفظ بعد أول تشغيل ولا يُحذف مع تحديثات البرنامج)
  if (isAudio) {
    // خلفيًا: حفظ نسخة كاملة نظيفة (طلب الصفحة قد يكون Range أو بلا CORS)
    const range = e.request.headers.get('Range') || '';
    if (!range || range.indexOf('bytes=0-') === 0) {
      e.waitUntil(
        caches.match(e.request.url).then(hit => hit || fetchTimeout(e.request.url, 30000).then(r => {
          if (r.status !== 200) return;
          return caches.open('quran-audio-v1').then(c => c.put(e.request.url, r));
        }).catch(() => {}))
      );
    }
    // التشغيل: من الكاش إن وُجد، وإلا من الشبكة (مع فشل سريع بدل التعليق الطويل)
    e.respondWith(
      caches.match(e.request)
        .then(hit => hit || fetchTimeout(e.request, 10000))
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
