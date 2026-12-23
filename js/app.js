/* ================================================================
   app.js — منطق التطبيق الرئيسي
   مُصحِّي التلاوة — إعداد الراجي عفو ربه محمود مبارك — 01027775348
   ================================================================ */
'use strict';

const RECITER = 'mahmoud_ali_al_banna_32kbps'; // محمود على البنا
const RECITER_NAME = 'محمود على البنا';

const $ = (id) => document.getElementById(id);
const state = {
  meta: null,
  surah: null,        // { n, ayahs:[…] }
  surahMeta: null,    // بيانات السورة من meta
  fontSize: parseInt(localStorage.getItem('fontSize') || '30', 10),
  checking: false,
  playingAyah: null,
  playQueue: [],
  recordMode: false,
  recorder: null,
  chunks: [],
  lastRecording: null,
  settings: {
    sens: localStorage.getItem('sens') || 'normal',
    voice: localStorage.getItem('voice') !== '0',
    sound: localStorage.getItem('sound') !== '0',
    plain: localStorage.getItem('plain') === '1',
    reciter: localStorage.getItem('reciter') || RECITER,
    reciterName: localStorage.getItem('reciterName') || RECITER_NAME,
  },
};

/* ================================================================
   أدوات عامة
   ================================================================ */
function toast(msg, isErr = false) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function arNum(n) {
  const d = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  return String(n).replace(/\d/g, x => d[x]);
}

/* ================================================================
   شريط الخطأ الثابت — يبقى ظاهرًا مع إعادة محاولة تلقائية كل ٥ ثوانٍ
   حتى تعود الشبكة (حل مشكلة الصباح بعد تشغيل الجهاز)
   ================================================================ */
let netRetryTimer = null;
let netRetryFn = null;
let netAttempts = 0;

function showNetError(msg, retryFn) {
  netRetryFn = retryFn || null;
  netAttempts++;
  let el = $('netErrBanner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'netErrBanner';
    el.className = 'net-banner';
    document.body.appendChild(el);
  }
  el.hidden = false;
  el.innerHTML = `<span class="net-banner-text">📡 ${msg} — المحاولة ${arNum(netAttempts)}</span>` +
                 `<span class="net-banner-actions">` +
                 `<button class="net-banner-btn" id="netRetryBtn">إعادة المحاولة الآن</button>` +
                 `<button class="net-banner-btn net-diag-btn" id="netDiagBtn">🔧 تشخيص</button>` +
                 `</span>`;
  $('netRetryBtn').onclick = () => { clearNetError(); if (netRetryFn) netRetryFn(); };
  $('netDiagBtn').onclick = () => showDiagPanel();
  // إعادة محاولة تلقائية كل ٥ ثوانٍ حتى يعود الاتصال
  clearInterval(netRetryTimer);
  netRetryTimer = setInterval(() => {
    const fn = netRetryFn;
    clearNetError();
    if (fn) fn();
  }, 5000);
}

function clearNetError(resetCount = false) {
  clearInterval(netRetryTimer);
  netRetryTimer = null;
  if (resetCount) netAttempts = 0;
  const el = $('netErrBanner');
  if (el) el.hidden = true;
}

/* إعادة محاولة فورية — تُستدعى لحظة عودة النت أو رجوع المستخدم للنافذة */
function retryNow() {
  const el = $('netErrBanner');
  if (!el || el.hidden || !netRetryFn) return;
  const fn = netRetryFn;
  clearNetError();
  fn();
}

/* ================================================================
   لوحة التشخيص والإصلاح الذاتي — تعرض حالة كل شيء وتعيد الضبط
   ================================================================ */
async function showDiagPanel() {
  let p = $('netDiagPanel');
  if (!p) {
    p = document.createElement('div');
    p.id = 'netDiagPanel';
    p.className = 'diag-panel';
    p.hidden = true;
    document.body.appendChild(p);
  }
  p.hidden = false;
  p.innerHTML =
    `<div class="diag-title">🔧 تشخيص الاتصال</div>` +
    `<div class="diag-body">جاري الفحص…</div>` +
    `<div class="diag-actions">` +
      `<button class="net-banner-btn" id="diagRepairBtn">🧹 إعادة ضبط كاملة وتحميل</button>` +
      `<button class="net-banner-btn diag-close" id="diagCloseBtn">إغلاق</button>` +
    `</div>`;
  $('diagCloseBtn').onclick = () => { p.hidden = true; };
  $('diagRepairBtn').onclick = repairAndReload;

  const rows = [];
  rows.push(['الاتصال حسب النظام', navigator.onLine ? '✅ متصل' : '❌ منقطع']);
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    rows.push(['خدمة التخزين (SW)',
      reg && reg.active ? '✅ ' + reg.active.scriptURL.split('/').pop() + ' — ' + reg.active.state
                        : '❌ غير مفعّلة']);
  } catch (e) { rows.push(['خدمة التخزين (SW)', '❌ خطأ']); }
  try {
    const keys = await caches.keys();
    const dataN = keys.includes('quran-data-v1') ? (await (await caches.open('quran-data-v1')).keys()).length : 0;
    const audioN = keys.includes('quran-audio-v1') ? (await (await caches.open('quran-audio-v1')).keys()).length : 0;
    rows.push(['كاش البيانات', arNum(dataN) + ' ملف (الهدف ٢٢٩)']);
    rows.push(['كاش الصوت', arNum(audioN) + ' ملف']);
    rows.push(['الكاشات الموجودة', keys.join('، ') || 'لا شيء']);
    rows.push(['اكتمل التنزيل', localStorage.getItem('autoCached') === '1' ? '✅ نعم' : '❌ لا (يُستأنف تلقائيًا)']);
  } catch (e) {}
  // فحص حي للشبكة بإلغاء الكاش (؟diag يمنع المطابقة مع الكاش)
  try {
    const t0 = performance.now();
    const res = await fetch(`data/meta.json?diag=${Date.now()}`, { cache: 'no-store' });
    rows.push(['اختبار موقع التطبيق',
      res.ok ? `✅ ناجح (${Math.round(performance.now() - t0)}ms)` : `⚠️ استجابة ${res.status}`]);
  } catch (e) {
    rows.push(['اختبار موقع التطبيق', '❌ فشل الوصول لموقع التطبيق']);
  }
  try {
    // فحص حقيقي للشبكة: رابط ملف حقيقي بمعامل يمنع الكاش (يأتي مع CORS)
    const t1 = performance.now();
    const res2 = await fetch(`https://everyayah.com/data/mahmoud_ali_al_banna_32kbps/002001.mp3?diag=${Date.now()}`);
    rows.push(['اختبار موقع الصوت',
      res2.ok ? `✅ متصل (${Math.round(performance.now() - t1)}ms)` : `⚠️ استجابة ${res2.status}`]);
  } catch (e) {
    rows.push(['اختبار موقع الصوت', '❌ غير متصل']);
  }
  p.querySelector('.diag-body').innerHTML =
    rows.map(r => `<div class="diag-row"><b>${r[0]}:</b> ${r[1]}</div>`).join('');
}

/* إعادة ضبط كاملة: إلغاء خدمات التخزين + مسح كل الكاشات + تحميل نظيف
   (تحتفظ بإعداداتك وموضع القراءة) */
async function repairAndReload() {
  const btn = $('diagRepairBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'جاري الإصلاح…'; }
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map(r => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
    localStorage.removeItem('autoCached');
    localStorage.removeItem('offlineAsked');
  } catch (e) {}
  location.reload();
}

/* علامات الوقف والابتداء — المعنى المختصر للنقر والشرح الكامل في مفتاح الألوان */
const WAQF = {
  'ۖ': { name: 'صلى',  color: '#1E8A6C', toast: 'صلى — الأفضل الوصل',   desc: 'وقف جائز — والأفضل أن تواصل القراءة (الوصل أولى)' },
  'ۗ': { name: 'قلى',  color: '#D97706', toast: 'قلى — الأفضل الوقف',    desc: 'وقف جائز — والأفضل أن توقف (الوقف أولى)' },
  'ۘ': { name: 'م',    color: '#C62828', toast: 'م — وقف لازم',          desc: 'وقف لازم — يجب الوقوف هنا ولا يجوز الوصل بعدها' },
  'ۙ': { name: 'لا',   color: '#7C3AED', toast: 'لا — لا وقف عليها',     desc: 'لا يجوز الوقف عليها — أكمل قراءتك حتى كلمة الوصل التالية' },
  'ۚ': { name: 'ج',    color: '#2563EB', toast: 'ج — جائز الوقف والوصل', desc: 'جائز الوقف والوصل — وقف على كلمة الوصل التالية كما تيسر لك' },
  'ۛ': { name: '∴',    color: '#DB2777', toast: '∴ — وقف أحدهما يلزم الآخر', desc: 'علامتان متقابلتان — وقف أحدهما يلزم الآخر، ولا يصح أحدهما دون الثاني' },
  '۩': { name: 'سجود', color: '#0F766E', toast: 'سجود — آية سجود',      desc: 'آية سجود — يُستحب السجود عند قراءتها' },
};

function saveProgress(surahN, ayahN) {
  localStorage.setItem('lastPos', JSON.stringify({ s: surahN, a: ayahN, t: Date.now() }));
}

/* ================================================================
   الصفحة الرئيسية — قائمة السور
   ================================================================ */
async function initHome() {
  // بيانات القائمة: مع محاولة تلقائية عند فشل الشبكة صباح التشغيل
  try {
    const res = await fetch('data/meta.json');
    state.meta = (await res.json()).surahs;
  } catch (e) {
    showNetError('تعذر تحميل قائمة السور — سيتم إعادة المحاولة تلقائيًا', () => initHome());
    return;
  }
  clearNetError(true);
  renderSurahList('');
  updateContinueCard();
  prefetchLastSurah();
  askOfflineOnce();
  autoCacheAll(); // تنزيل تلقائي صامت لكل البيانات في الخلفية
}

/* تدفّق مسبق خلفي لآخر سورة مفتوحة — لتكون جاهزة فور النقر */
function prefetchLastSurah() {
  try {
    const raw = localStorage.getItem('lastPos');
    if (!raw) return;
    const p = JSON.parse(raw);
    const url = `data/surah/${p.s}.json`;
    caches.match(url).then(hit => { if (!hit) fetch(url).catch(() => {}); }).catch(() => {});
  } catch (e) {}
}

/* دعوة واحدة فقط لحفظ المصحف كاملًا دون إنترنت */
function askOfflineOnce() {
  if (localStorage.getItem('offlineAsked')) return;
  localStorage.setItem('offlineAsked', '1');
  setTimeout(() => toast('💡 اضغط «⬇️ أوفلاين» مرة واحدة لحفظ المصحف + التفسير دون إنترنت'), 2500);
}

/* ================================================================
   التخزين التلقائي الكامل في الخلفية — يمنع أي فشل بيانات مستقبلًا
   يُشغَّل صامتًا بعد أول تحميل ناجح، ويستأنف تلقائيًا عند عودة النت
   ================================================================ */
let autoCaching = false;

async function autoCacheAll() {
  if (autoCaching) return;                                  // قيد التنفيذ
  if (navigator.connection && navigator.connection.saveData) return; // وضع توفير البيانات
  if (!navigator.onLine) return;                            // يستأنف عند حدث online
  if (localStorage.getItem('autoCached') === '1') {
    // تحقق أن الكاش موجود فعلًا (قد يُمسح من المتصفح رغم بقاء العلامة)
    try {
      const c = await caches.open('quran-data-v1');
      if ((await c.keys()).length >= 229) return;
    } catch (e) { return; }
  }
  autoCaching = true;
  try {
    const cache = await caches.open('quran-data-v1');
    const grab = async (url) => {
      if (await cache.match(url)) return;
      const res = await fetch(url);
      // أي فشل مؤقت (مثل503) يمنع اعتماد الاكتمال — يُستأنف لاحقًا بدل ترك فجوة
      if (!res.ok) throw new Error('فشل التحميل: ' + res.status);
      await cache.put(url, res);
    };
    for (let n = 1; n <= 114; n++) {
      if (!navigator.onLine) return;                        // انقطع — يُستأنف لاحقًا
      await grab(`data/surah/${n}.json`);
    }
    await grab('data/search.json');
    for (let n = 1; n <= 114; n++) {
      if (!navigator.onLine) return;
      await grab(`data/tafsir/${n}.json`);
    }
    localStorage.setItem('autoCached', '1');
    toast('✅ حُفظ المصحف + التفسير + البحث تلقائيًا — يعمل دون إنترنت الآن');
  } catch (e) {
    // فشل مؤقت — يُستأنف تلقائيًا في التحميل القادم أو مع حدث online
  } finally {
    autoCaching = false;
  }
}

/* ================================================================
   تدفّق مسبق لصوت السورة المفتوحة — بعد أول مرة تُحفظ كل آياتها
   فيشغل صوتها لاحقًا بدون إنترنت إطلاقًا
   ================================================================ */
let audioPrefetchToken = 0;

function prefetchSurahAudio(n) {
  if (navigator.connection && navigator.connection.saveData) return;
  const token = ++audioPrefetchToken;
  (async () => {
    try {
      const cache = await caches.open('quran-audio-v1');
      const ayahs = (state.surah && state.surah.n === n) ? state.surah.ayahs.map(a => a.n) : [];
      for (const a of ayahs) {
        if (token !== audioPrefetchToken) return;           // فُتحت سورة أخرى — أُلغي
        if (!navigator.onLine) return;                      // يستأنف عند عودة النت
        const url = ayahURL(n, a);
        if (await cache.match(url)) continue;
        const res = await fetch(url);
        if (res.ok) await cache.put(url, res);
      }
    } catch (e) { /* توقف صامت — يستأنف لاحقًا */ }
  })();
}

function renderSurahList(filter) {
  const ul = $('surahList');
  ul.innerHTML = '';
  const f = (filter || '').trim();
  const list = state.meta.filter(s =>
    !f || s.short.includes(f) || s.name.includes(f) || String(s.n) === f ||
    Checker.normalize(s.short).includes(Checker.normalize(f))
  );
  for (const s of list) {
    const li = document.createElement('li');
    li.className = 'surah-item';
    li.innerHTML = `
      <span class="surah-num">${arNum(s.n)}</span>
      <span class="surah-meta">
        <span class="surah-name">سورة ${s.short}</span>
        <span class="surah-sub">${arNum(s.ayahs)} آية • ${s.type}</span>
      </span>
      <span class="surah-badge ${s.type === 'مكية' ? 'makki' : 'madani'}">${s.type}</span>`;
    li.onclick = () => openSurah(s.n);
    ul.appendChild(li);
  }
}

function updateContinueCard() {
  const raw = localStorage.getItem('lastPos');
  if (!raw) return;
  try {
    const p = JSON.parse(raw);
    const meta = state.meta.find(s => s.n === p.s);
    if (meta) $('qcContinueSub').textContent = `سورة ${meta.short} — آية ${arNum(p.a)}`;
    $('qcContinue').onclick = () => openSurah(p.s, p.a);
  } catch (e) {}
}

/* ================================================================
   صفحة القراءة
   ================================================================ */
async function openSurah(n, focusAyah = 1) {
  clearNetError(); // أي محاولة جديدة تُوقف إعادة المحاولة التلقائية القديمة
  stopPlayback();
  if (state.checking) stopCheck();

  const meta = state.meta.find(s => s.n === n);
  state.surahMeta = meta;
  $('readerSurahName').textContent = `سورة ${meta.short}`;
  $('readerSurahInfo').textContent = `${arNum(meta.ayahs)} آية • ${meta.type} • الصوت: ${state.settings.reciterName}`;

  try {
    state.surah = await Tajweed.loadSurah(n);
  } catch (e) {
    // محاولة ثانية تلقائية بعد لحظة (لهبّات الشبكة المؤقتة)
    try {
      await new Promise(r => setTimeout(r, 900));
      state.surah = await Tajweed.loadSurah(n);
    } catch (e2) {
      const msg = navigator.onLine === false
        ? 'لا يوجد اتصال بالإنترنت — سيتم إعادة المحاولة تلقائيًا'
        : 'تعذر الوصول إلى البيانات — سيتم إعادة المحاولة تلقائيًا';
      toast(msg, true);
      // شريط ثابت + إعادة محاولة كل ٥ ثوانٍ حتى تعود الشبكة
      showNetError(msg, () => openSurah(n, focusAyah));
      return;
    }
  }
  clearNetError(true);

  $('bismillah').hidden = (n === 1 || n === 9);
  renderAyahs();
  prefetchSurahAudio(n); // خلفيًا: حفظ صوت كل آيات السورة لتشغيلها لاحقًا دون إنترنت

  $('viewHome').hidden = true;
  $('viewReader').hidden = false;
  $('btnBack').hidden = false;
  $('brandHome').style.pointerEvents = 'none';
  window.scrollTo(0, 0);

  saveProgress(n, focusAyah);
  if (focusAyah > 1) {
    const el = document.querySelector(`[data-ayah="${focusAyah}"]`);
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
  }
}

function renderAyahs() {
  const box = $('ayahContainer');
  box.innerHTML = '';
  box.classList.toggle('plain', state.settings.plain);

  for (const a of state.surah.ayahs) {
    const card = document.createElement('div');
    card.className = 'ayah-card';
    card.dataset.ayah = a.n;

    const words = Tajweed.buildWords(a.t, a.a);

    // علامات الوقف والابتداء (a.p = [[رقم الكلمة, العلامة], ...]) — تُلحق بالكلمة السابقة لها
    const marksByWord = {};
    for (const [wi, mk] of (a.p || [])) (marksByWord[wi] = marksByWord[wi] || []).push(mk);

    let spans = '';
    words.forEach((w, i) => {
      if (i) spans += ' ';
      spans += `<span class="word checkable" data-ayah="${a.n}" data-wi="${i}" data-start="${w.start}" data-end="${w.end}">${w.html}</span>`;
      for (const mk of (marksByWord[i] || [])) {
        const info = WAQF[mk];
        const label = info ? `علامة ${info.name} — ${info.desc}` : 'علامة وقف';
        spans += `<span class="waqf-mark" data-mark="${mk}" role="button" tabindex="-1" title="${label}">${mk}</span>`;
      }
    });

    card.innerHTML = `
      <div class="ayah-text">${spans}</div>
      <div class="ayah-footer">
        <span class="ayah-num-badge">${arNum(a.n)}</span>
        <span class="ayah-actions">
          <button class="mini-btn" data-act="play" data-ayah="${a.n}" title="استمع للآية">▶ استماع</button>
          <button class="mini-btn" data-act="playme" data-ayah="${a.n}" title="تشغيل تسجيلي لهذه الآية">🎧 وردي</button>
          <button class="mini-btn" data-act="tafsir" data-ayah="${a.n}" title="تفسير الجلالين">📖 تفسير</button>
          <button class="mini-btn" data-act="check" data-ayah="${a.n}" title="تصويب هذه الآية">🎯 تصويب</button>
        </span>
      </div>`;
    box.appendChild(card);
  }

  // أحداث النقر
  box.querySelectorAll('[data-act]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const n = +btn.dataset.ayah;
      if (btn.dataset.act === 'play') playAyah(n, false);
      else if (btn.dataset.act === 'playme') playMyRecording(n);
      else if (btn.dataset.act === 'tafsir') showTafsir(n);
      else startCheck(n, n);
    };
  });

  box.querySelectorAll('.word').forEach(sp => {
    sp.onclick = () => showWordRules(sp);
  });

  // النقر على علامة وقف → شرح مختصر لها
  box.querySelectorAll('.waqf-mark').forEach(sp => {
    sp.onclick = (e) => {
      e.stopPropagation();
      const info = WAQF[sp.dataset.mark];
      toast(info ? info.toast : 'علامة وقف');
    };
  });

  // النقر على رقم الآية في أسفل البطاقة → تفسيرها
  box.querySelectorAll('.ayah-num-badge').forEach(badge => {
    badge.classList.add('tappable');
    badge.title = 'عرض تفسير الجلالين لهذه الآية';
    badge.onclick = (e) => {
      e.stopPropagation();
      showTafsir(+badge.closest('.ayah-card').dataset.ayah);
    };
  });
}

function goHome() {
  clearNetError(true);
  if (state.checking) stopCheck();
  stopPlayback();
  $('viewReader').hidden = true;
  $('viewHome').hidden = false;
  $('btnBack').hidden = true;
  $('brandHome').style.pointerEvents = '';
  updateContinueCard();
  window.scrollTo(0, 0);
}

/* ================================================================
   عرض قواعد الكلمة عند النقر عليها
   ================================================================ */
function showWordRules(span) {
  const ayahN = +span.dataset.ayah;
  const a = state.surah.ayahs.find(x => x.n === ayahN);
  const start = +span.dataset.start, end = +span.dataset.end;
  const rules = Tajweed.rulesInRange(a.t, a.a, start, end);
  const wordText = a.t.slice(start, end);

  let body = `<p style="font-family:'Amiri Quran',serif;font-size:28px;margin:4px 0 12px">${wordText}</p>`;
  if (!rules.length) {
    body += `<p class="muted">لا يوجد في هذه الكلمة حكم تجويد مُلوَّن — اقرأها كما هي.</p>`;
  } else {
    body += `<div class="legend-grid">` + rules.map(r => `
      <div class="legend-item">
        <span class="legend-swatch" style="background:${r.color}"></span>
        <span>
          <span class="legend-name">${r.ar}</span>
          <div class="legend-desc">${r.desc}</div>
        </span>
      </div>`).join('') + `</div>`;
  }
  body += `<div class="report-actions"><button class="big-btn" id="wordTafsir">📖 تفسير الجلالين لهذه الآية</button></div>`;
  openModal('حكم هذه الكلمة', body);
  $('wordTafsir').onclick = () => showTafsir(ayahN);
}

/* ================================================================
   تفسير الجلالين — data/tafsir/{surah}.json
   ================================================================ */
const tafsirCache = new Map();

async function loadTafsir(surahN) {
  if (tafsirCache.has(surahN)) return tafsirCache.get(surahN);
  const res = await fetch(`data/tafsir/${surahN}.json`);
  if (!res.ok) throw new Error('no tafsir');
  const data = await res.json();
  tafsirCache.set(surahN, data);
  return data;
}

async function showTafsir(ayahN) {
  const surahN = state.surah ? state.surah.n : 1;
  openModal('📖 تفسير الجلالين', '<p class="muted">جارٍ التحميل…</p>');
  try {
    const data = await loadTafsir(surahN);
    const item = data.ayahs.find(x => x.n === ayahN);
    const a = state.surah.ayahs.find(x => x.n === ayahN);
    const meta = state.meta.find(s => s.n === surahN);
    const body = `
      <div class="tafsir-ayah">${a ? a.t : ''}</div>
      <div class="tafsir-ref">سورة ${meta.short} — الآية ${arNum(ayahN)}</div>
      <div class="tafsir-text">${item ? item.t : 'لا يوجد تفسير لهذه الآية.'}</div>
      <p class="muted" style="margin-top:14px;text-align:center">تفسير الجلالين — جلال الدين المحبشي والجلال السيوطي</p>`;
    openModal(`📖 تفسير الجلالين — ${meta.short} ${arNum(ayahN)}`, body);
  } catch (e) {
    openModal('📖 تفسير الجلالين', '<p class="muted">تعذر تحميل التفسير — تأكد من الاتصال بالإنترنت أول مرة.</p>');
  }
}

/* ================================================================
   محرك البحث في آيات المصحف — data/search.json
   ================================================================ */
let searchIndex = null;
let searchLoading = null;

function loadSearchIndex() {
  if (searchIndex) return Promise.resolve(searchIndex);
  if (!searchLoading) {
    searchLoading = fetch('data/search.json').then(r => {
      if (!r.ok) throw new Error('search index missing');
      return r.json();
    }).then(rows => {
      // تطبيع مسبق لكل آية لتسريع البحث (نسختان: بالألف/بلا ألف خنجرية)
      searchIndex = rows.map(([s, a, t]) => ({ s, a, t, n: Checker.normalize(t), n2: Checker.normalize(t, true) }));
      return searchIndex;
    });
  }
  return searchLoading;
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function runAyahSearch(q) {
  const box = $('ayahSearchResults');
  const query = Checker.normalize(q).trim();
  if (query.length < 2) { box.hidden = true; box.innerHTML = ''; return; }

  box.hidden = false;
  box.innerHTML = '<div class="ayr-empty">جارٍ البحث في 6236 آية…</div>';
  try { await loadSearchIndex(); }
  catch (e) { box.innerHTML = '<div class="ayr-empty">تعذر تحميل فهرس البحث</div>'; return; }

  const hits = [];
  const seen = new Set();
  for (const row of searchIndex) {
    const pos = row.n.indexOf(query);
    if (pos >= 0) {
      hits.push({ ...row, pos });
      seen.add(row.s + ':' + row.a);
      if (hits.length >= 40) break;
    }
  }

  // النسخة البديلة (الألف الخنجرية محذوفة): «الرحمن»، «ذلك»، «لكن»، «أولئك»
  if (hits.length < 40) {
    for (const row of searchIndex) {
      if (hits.length >= 40) break;
      const key = row.s + ':' + row.a;
      if (seen.has(key)) continue;
      const pos = row.n2.indexOf(query);
      if (pos >= 0) {
        hits.push({ ...row, pos });
        seen.add(key);
      }
    }
  }

  if (!hits.length) {
    box.innerHTML = `<div class="ayr-empty">لا توجد نتائج للعبارة: «${escapeHtml(q)}»</div>`;
    return;
  }

  box.innerHTML = `<div class="ayr-count">عدد النتائج: ${arNum(hits.length)}${hits.length >= 40 ? ' (أول 40)' : ''}</div>` +
    hits.map(h => {
      // إبراز المطابقة في النص الأصلي عبر موضع التطبيع التقريبي
      const start = Math.max(0, h.pos - 30);
      const snippet = (start > 0 ? '…' : '') + h.t.slice(start, start + 90) + (h.t.length > start + 90 ? '…' : '');
      const meta = state.meta[h.s - 1];
      return `<button class="ayr-item" data-s="${h.s}" data-a="${h.a}">
        <span class="ayr-head"><b>سورة ${meta.short}</b><span class="ayr-num">آية ${arNum(h.a)}</span></span>
        <span class="ayr-text">${escapeHtml(snippet)}</span>
      </button>`;
    }).join('');

  box.querySelectorAll('.ayr-item').forEach(btn => {
    btn.onclick = () => {
      box.hidden = true;
      $('ayahSearch').value = '';
      openSurah(+btn.dataset.s, +btn.dataset.a);
    };
  });
}

/* ================================================================
   الاستماع للقارئ المرجعي
   ================================================================ */
function ayahURL(surahN, ayahN) {
  const s = String(surahN).padStart(3, '0');
  const a = String(ayahN).padStart(3, '0');
  return `https://everyayah.com/data/${state.settings.reciter}/${s}${a}.mp3`;
}

function playAyah(surahN, queueRest = false) {
  const audio = $('refAudio');
  audio.src = ayahURL(surahN, state.surah.ayahs[0].n);
  // البدء من الآية المطلوبة
  const startIdx = state.surah.ayahs.findIndex(x => x.n === surahN);
  state.playQueue = queueRest ? state.surah.ayahs.slice(startIdx).map(x => x.n) : [surahN];
  highlightPlaying(surahN);
  playNextInQueue();
  showPlayerBar();
}

function playSurah() { if (state.surah) playAyah(state.surah.ayahs[0].n, true); }

/* تشغيل السورة السابقة/التالية من شريط المشغّل */
async function playSurahByDelta(delta) {
  if (!state.surah) return;
  const target = state.surah.n + delta;
  if (target < 1) { toast('هذه أول سورة في المصحف'); return; }
  if (target > 114) { toast('هذه آخر سورة في المصحف'); return; }
  await openSurah(target);                       // يوقف التشغيل الحالي ويفتح السورة الجديدة
  if (state.surah && state.surah.n === target) playSurah();   // ثم يشغّلها كاملة
}

function playNextInQueue() {
  if (!state.playQueue.length) { hidePlayerBar(); return; }
  const n = state.playQueue.shift();
  const audio = $('refAudio');
  audio.src = ayahURL(state.surah.n, n);
  state.playingAyah = n;
  highlightPlaying(n);
  $('pbTitle').textContent = `${state.surahMeta.short} — الآية ${arNum(n)} • ${state.settings.reciterName}`;
  audio.play().catch(err => {
    if (err && err.name === 'NotAllowedError') toast('اضغط زر التشغيل مرة أخرى للسماح بتشغيل الصوت', true);
    else toast('تعذر تشغيل الصوت — تحقق من الإنترنت', true);
  });
  saveProgress(state.surah.n, n);
}

function highlightPlaying(n) {
  document.querySelectorAll('.ayah-card').forEach(c => c.classList.remove('playing'));
  const el = document.querySelector(`.ayah-card[data-ayah="${n}"]`);
  if (el) {
    el.classList.add('playing');
    if (state.playQueue.length || state.playingAyah === n) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

function stopPlayback() {
  const audio = $('refAudio');
  audio.pause();
  audio.removeAttribute('src');
  state.playQueue = [];
  state.playingAyah = null;
  document.querySelectorAll('.ayah-card').forEach(c => c.classList.remove('playing'));
  hidePlayerBar();
}

function showPlayerBar() {
  $('playerBar').hidden = false;
  const n = state.surah ? state.surah.n : 1;
  $('pbPrevSurah').disabled = n <= 1;
  $('pbNextSurah').disabled = n >= 114;
}
function hidePlayerBar() { $('playerBar').hidden = true; }

/* ================================================================
   تسجيل قراءتي والاستماع لها
   ================================================================ */
async function toggleRecord() {
  const btn = $('btnRecord');
  if (state.recordMode && state.recorder) {
    state.recorder.stop();
    return;
  }
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    toast('المتصفح لا يدعم التسجيل', true);
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.chunks = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = e => e.data.size && state.chunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      state.recordMode = false;
      btn.classList.remove('recording');
      btn.textContent = '🎙️ تسجيل قراءتي';
      const blob = new Blob(state.chunks, { type: rec.mimeType || 'audio/webm' });
      state.lastRecording = URL.createObjectURL(blob);
      toast('تم حفظ تسجيلك — اضغط 🎧 وردي للاستماع');
    };
    rec.start();
    state.recorder = rec;
    state.recordMode = true;
    btn.classList.add('recording');
    btn.textContent = '⏹ إيقاف التسجيل';
    toast('يسجّل الآن… اقرأ بهدوء');
  } catch (e) {
    toast('تعذر الوصول للميكروفون', true);
  }
}

function playMyRecording(ayahN) {
  if (!state.lastRecording) { toast('لم تسجّل شيئًا بعد — اضغط 🎙️ تسجيل قراءتي أولًا', true); return; }
  const audio = $('myAudio');
  audio.src = state.lastRecording;
  audio.play().catch(() => toast('تعذر تشغيل التسجيل', true));
  $('pbTitle').textContent = `وردي — الآية ${arNum(ayahN)}`;
  showPlayerBar();
}

/* ================================================================
   وضع التصويب
   ================================================================ */
function buildCheckWords(fromAyah, toAyah) {
  const list = [];
  for (const a of state.surah.ayahs) {
    if (a.n < fromAyah || a.n > toAyah) continue;
    const words = Tajweed.buildWords(a.t, a.a);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      list.push({
        text: w.text,
        norm: Checker.normalize(w.text),
        norm2: Checker.normalize(w.text, true),
        ayahNum: a.n,
        wi: i,
        start: w.start,
        end: w.end,
        rules: Tajweed.rulesInRange(a.t, a.a, w.start, w.end),
      });
    }
  }
  return list.filter(w => w.norm.length > 0);
}

function wordSpan(ayahN, wi) {
  return document.querySelector(`.word[data-ayah="${ayahN}"][data-wi="${wi}"]`);
}

function startCheck(fromAyah, toAyah) {
  if (state.checking) { stopCheck(); return; }
  stopPlayback();

  const words = buildCheckWords(fromAyah, toAyah);
  if (!words.length) { toast('لا توجد كلمات للتصويب', true); return; }

  clearWordClasses();
  state.checking = true;
  state._ok = 0;
  state._err = 0;
  $('checkBar').hidden = false;
  $('micDot').classList.remove('off');
  $('checkStatus').textContent = 'يستمع… اقرأ بوضوح';
  $('checkLive').textContent = '';
  $('statOk').textContent = '✓ 0';
  $('statErr').textContent = '✗ 0';
  $('checkProgress').style.width = '0%';
  document.querySelectorAll('[data-act="check"]').forEach(b => b.classList.add('active'));

  const ok = Checker.start(words, {
    onLive: (t) => { $('checkLive').textContent = t; },
    onCorrect: (i, w) => {
      const sp = wordSpan(w.ayahNum, w.wi);
      if (sp) { sp.classList.remove('w-current', 'w-err'); sp.classList.add('w-ok'); }
      $('statOk').textContent = `✓ ${++state._ok}`;
      advanceCurrent(i, words);
    },
    onError: ({ index, expected, heard, type }) => {
      const sp = wordSpan(expected.ayahNum, expected.wi);
      if (sp) {
        sp.classList.remove('w-current', 'w-ok');
        sp.classList.add(type === 'miss' ? 'w-skip' : 'w-err');
        sp.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      $('statErr').textContent = `✗ ${++state._err}`;
      showErrorCard(expected, heard, type);
      advanceCurrent(index, words);
    },
    onProgress: (ok, err, idx, total) => {
      $('checkProgress').style.width = total ? ((idx / total) * 100) + '%' : '0%';
    },
    onEnd: (res) => endCheckUI(res),
    onFatal: (msg) => {
      $('micDot').classList.add('off');
      toast(msg, true);
      setTimeout(() => stopCheck(), 1200);
    },
  }, { sens: state.settings.sens, voice: state.settings.voice, sound: state.settings.sound });

  if (!ok) { state.checking = false; $('checkBar').hidden = true; }
  else { state._ok = 0; state._err = 0; }
}

function advanceCurrent(i, words) {
  document.querySelectorAll('.word.w-current').forEach(s => s.classList.remove('w-current'));
  const next = words[i + 1];
  if (next) {
    const sp = wordSpan(next.ayahNum, next.wi);
    if (sp) {
      sp.classList.add('w-current');
      sp.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

function clearWordClasses() {
  document.querySelectorAll('.word').forEach(s =>
    s.classList.remove('w-current', 'w-ok', 'w-err', 'w-skip'));
}

function showErrorCard(expected, heard, type) {
  const card = $('errorCard');
  $('ecTitle').textContent = type === 'miss' ? 'لم أسمع هذه الكلمة' : 'أخطأت!';
  $('ecExpected').innerHTML = '';
  $('ecExpected').textContent = expected.text;
  $('ecHeard').textContent = heard || '— (لم تُقرأ)';

  const box = $('ecRules');
  box.innerHTML = '';
  if (expected.rules.length) {
    for (const r of expected.rules) {
      const tag = document.createElement('span');
      tag.className = 'rule-tag';
      tag.style.color = r.color;
      tag.innerHTML = `<b>${r.ar}</b> — ${r.desc.slice(0, 60)}${r.desc.length > 60 ? '…' : ''}`;
      box.appendChild(tag);
    }
  } else {
    const tag = document.createElement('span');
    tag.className = 'rule-tag';
    tag.textContent = 'راجع حرفك في هذه الكلمة';
    box.appendChild(tag);
  }
  card.hidden = false;
  clearTimeout(showErrorCard._t);
  showErrorCard._t = setTimeout(() => { card.hidden = true; }, 6000);
}

function stopCheck() {
  if (!state.checking) return;
  Checker.stop(); // يستدعي onEnd → endCheckUI
}

function endCheckUI(res) {
  state.checking = false;
  $('checkBar').hidden = true;
  $('errorCard').hidden = true;
  document.querySelectorAll('[data-act="check"]').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.word.w-current').forEach(s => s.classList.remove('w-current'));
  if (res && (res.ok || res.err)) showReport(res);
}

function showReport(res) {
  const errList = res.report.map(r => `
    <div class="report-item">
      <span class="ri-ayah">آية ${arNum(r.ayah)}</span>
      <span class="ri-word">${r.expected}</span>
      <span>←</span>
      <span class="ri-heard">${r.heard}</span>
      <span class="rule-tag" style="color:${r.type === 'miss' ? '#C62828' : '#9400A8'}">${r.type === 'miss' ? 'لم تُقرأ' : 'نطق خاطئ'}</span>
    </div>`).join('');

  const body = `
    <div class="report-stats">
      <div class="report-stat"><div class="rs-num">${arNum(res.ok)}</div><div class="rs-label">كلمة صحيحة</div></div>
      <div class="report-stat err"><div class="rs-num">${arNum(res.err)}</div><div class="rs-label">خطأ</div></div>
      <div class="report-stat"><div class="rs-num">${arNum(res.accuracy)}٪</div><div class="rs-label">الدقة</div></div>
    </div>
    ${res.err ? `<div class="report-list">${errList}</div>` :
      `<p style="text-align:center;font-size:17px;color:var(--ok);font-weight:700">🎉 تلاوة صحيحة بالكامل — بارك الله فيك!</p>`}
    <div class="report-actions">
      <button class="big-btn" id="repRetry">🔄 إعادة المحاولة</button>
      <button class="big-btn ghost" id="repClose">إغلاق</button>
    </div>`;
  openModal('تقرير التصويب', body);
  $('repClose').onclick = closeModal;
  $('repRetry').onclick = () => {
    closeModal();
    const first = state.surah.ayahs[0].n;
    startCheck(first, state.surah.ayahs[state.surah.ayahs.length - 1].n);
  };
}

/* ================================================================
   النوافذ المنبثقة
   ================================================================ */
function openModal(title, html) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  $('modal').hidden = false;
}
function closeModal() { $('modal').hidden = true; }

async function showLegend() {
  await Tajweed.loadRules();
  const res = await fetch('data/rules.json');
  const { rules } = await res.json();
  const html = `<div class="legend-grid">` + rules.map(r => `
    <div class="legend-item">
      <span class="legend-swatch" style="background:${r.color}"></span>
      <span>
        <span class="legend-name" style="color:${r.color}">${r.ar}</span>
        <div class="legend-desc">${r.desc}</div>
      </span>
    </div>`).join('') + `</div>
    <p class="muted" style="margin-top:14px">اضغط على أي كلمة أثناء القراءة لعرض أحكامها.</p>

    <div class="legend-title">علامات الوقف والابتداء في المصحف</div>
    <div class="legend-grid">` + Object.entries(WAQF).map(([ch, info]) => `
    <div class="legend-item">
      <span class="legend-swatch waqf-swatch" style="color:${info.color}">${ch}</span>
      <span>
        <span class="legend-name" style="color:${info.color}">${info.name}</span>
        <div class="legend-desc">${info.desc}</div>
      </span>
    </div>`).join('') + `</div>
    <p class="muted" style="margin-top:12px">اضغط على أي علامة أثناء القراءة لعرض معناها باختصار.</p>`;
  openModal('🎨 مفتاح الألوان وعلامات الوقف', html);
}

function showSettings() {
  const s = state.settings;
  const html = `
    <div class="setting">
      <span><span class="setting-label">حساسية المطابقة</span><br><span class="setting-hint">كلما زادت قلّت الأخطاء الكاذبة</span></span>
      <select id="setSens">
        <option value="strict" ${s.sens === 'strict' ? 'selected' : ''}>صارمة</option>
        <option value="normal" ${s.sens === 'normal' ? 'selected' : ''}>متوازنة</option>
        <option value="lenient" ${s.sens === 'lenient' ? 'selected' : ''}>مرنة</option>
      </select>
    </div>
    <div class="setting">
      <span><span class="setting-label">نطق "أخطأت"</span><br><span class="setting-hint">صوت بشري عند الخطأ</span></span>
      <label class="switch"><input type="checkbox" id="setVoice" ${s.voice ? 'checked' : ''}><span class="slider"></span></label>
    </div>
    <div class="setting">
      <span><span class="setting-label">صوت التنبيه</span><br><span class="setting-hint">طنين الخطأ ونغمة النجاح</span></span>
      <label class="switch"><input type="checkbox" id="setSound" ${s.sound ? 'checked' : ''}><span class="slider"></span></label>
    </div>
    <div class="setting">
      <span><span class="setting-label">إخفاء ألوان التجويد</span><br><span class="setting-hint">نص أسود بدون تلوين</span></span>
      <label class="switch"><input type="checkbox" id="setPlain" ${s.plain ? 'checked' : ''}><span class="slider"></span></label>
    </div>
    <div class="setting">
      <span><span class="setting-label">القارئ المرجعي</span><br><span class="setting-hint">صوت المقارنة والاستماع</span></span>
      <select id="setReciter">
        <option value="mahmoud_ali_al_banna_32kbps" ${s.reciter.startsWith('mahmoud') ? 'selected' : ''}>محمود على البنا</option>
        <option value="Alafasy_128kbps" ${s.reciter === 'Alafasy_128kbps' ? 'selected' : ''}>مشاري العفاسي</option>
        <option value="Husary_128kbps" ${s.reciter === 'Husary_128kbps' ? 'selected' : ''}>محمود خليل الحصري</option>
        <option value="Abdul_Basit_Murattal_192kbps" ${s.reciter === 'Abdul_Basit_Murattal_192kbps' ? 'selected' : ''}>عبد الباسط</option>
        <option value="Minshawy_Murattal_128kbps" ${s.reciter === 'Minshawy_Murattal_128kbps' ? 'selected' : ''}>محمد صديق المنشاوي</option>
      </select>
    </div>
    <div class="setting">
      <span><span class="setting-label">مسح كل البيانات المحفوظة</span></span>
      <button class="big-btn danger" id="setClear" style="padding:8px 14px;font-size:13px">مسح</button>
    </div>
    <p class="muted" style="margin-top:14px;text-align:center">
      إعداد الراجي عفو ربه محمود مبارك<br>
      <a href="tel:01027775348" dir="ltr" style="color:var(--green-700);font-weight:700">01027775348</a>
    </p>`;
  openModal('⚙️ الإعدادات', html);

  $('setSens').onchange = e => { s.sens = e.target.value; localStorage.setItem('sens', s.sens); Checker.setOpts({ sens: s.sens }); };
  $('setVoice').onchange = e => { s.voice = e.target.checked; localStorage.setItem('voice', s.voice ? '1' : '0'); Checker.setOpts({ voice: s.voice }); };
  $('setSound').onchange = e => { s.sound = e.target.checked; localStorage.setItem('sound', s.sound ? '1' : '0'); Checker.setOpts({ sound: s.sound }); };
  $('setPlain').onchange = e => {
    s.plain = e.target.checked; localStorage.setItem('plain', s.plain ? '1' : '0');
    $('ayahContainer').classList.toggle('plain', s.plain);
  };
  $('setReciter').onchange = e => {
    s.reciter = e.target.value;
    s.reciterName = e.target.selectedOptions[0].textContent;
    localStorage.setItem('reciter', s.reciter);
    localStorage.setItem('reciterName', s.reciterName);
    if (state.surahMeta) $('readerSurahInfo').textContent =
      `${arNum(state.surahMeta.ayahs)} آية • ${state.surahMeta.type} • الصوت: ${s.reciterName}`;
  };
  $('setClear').onclick = () => {
    if (confirm('هل تريد مسح كل البيانات المحفوظة (آخر موضع، الإعدادات)؟')) {
      localStorage.clear();
      location.reload();
    }
  };
}

/* ================================================================
   التحميل الكامل للاستخدام دون إنترنت
   ================================================================ */
async function downloadAll() {
  const btn = $('btnDownloadAll');
  btn.disabled = true;
  let done = 0;
  try {
    const cache = await caches.open('quran-data-v1');
    for (let n = 1; n <= 114; n++) {
      const url = `data/surah/${n}.json`;
      if (!(await cache.match(url))) {
        await cache.add(url);
      }
      done++;
      btn.textContent = `⬇️ ${arNum(done)}/١١٤`;
    }
    // فهرس البحث + تفسير الجلالين للاستخدام دون إنترنت
    btn.textContent = '⬇️ التفسير والبحث…';
    if (!(await cache.match('data/search.json'))) await cache.add('data/search.json');
    for (let n = 1; n <= 114; n++) {
      const url = `data/tafsir/${n}.json`;
      if (!(await cache.match(url))) await cache.add(url);
    }
    toast('تم تحميل المصحف + التفسير والبحث للاستخدام دون إنترنت ✓');
    btn.textContent = '✅ مكتمل';
    localStorage.setItem('autoCached', '1'); // اكتمل — لا حاجة للتنزيل التلقائي
  } catch (e) {
    toast('فشل التحميل — تحقق من الإنترنت', true);
    btn.textContent = '⬇️ أوفلاين';
  }
  btn.disabled = false;
  setTimeout(() => { btn.textContent = '⬇️ أوفلاين'; }, 3000);
}

/* ================================================================
   الأحداث العامة
   ================================================================ */
function wireEvents() {
  /* عودة النت = إعادة محاولة فورية (بدل انتظار الدورة) + استئناف التخزين التلقائي */
  window.addEventListener('online', () => {
    retryNow();
    autoCacheAll();
    if (state.surah) prefetchSurahAudio(state.surah.n);
  });
  window.addEventListener('offline', () => {
    const el = $('netErrBanner');
    if (el && !el.hidden) {
      const txt = el.querySelector('.net-banner-text');
      if (txt) txt.textContent = '📡 انقطع الاتصال — بانتظار عودة الشبكة';
    }
  });
  /* رجوع المستخدم للنافذة = إعادة محاولة فورية (غطّاء تعليق الصباح) */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') retryNow();
  });

  $('brandHome').onclick = goHome;
  $('btnBack').onclick = goHome;
  $('surahSearch').oninput = e => renderSurahList(e.target.value);

  document.querySelectorAll('.quick-card[data-open]').forEach(el => {
    el.onclick = () => openSurah(+el.dataset.open);
  });
  $('qcContinue').onclick = () => {
    const raw = localStorage.getItem('lastPos');
    if (raw) { const p = JSON.parse(raw); openSurah(p.s, p.a); }
    else openSurah(1);
  };

  $('btnFontPlus').onclick = () => setFont(state.fontSize + 2);
  $('btnFontMinus').onclick = () => setFont(state.fontSize - 2);
  $('btnPlaySurah').onclick = playSurah;
  $('btnRecord').onclick = toggleRecord;
  $('btnCheck').onclick = () => {
    const first = state.surah.ayahs[0].n;
    const last = state.surah.ayahs[state.surah.ayahs.length - 1].n;
    startCheck(first, last);
  };
  $('btnCheckRange').onclick = () => {
    // من أول آية لم يُصوَّب إليها بعد — ببساطة: السورة كاملة
    const first = state.surah.ayahs[0].n;
    const last = state.surah.ayahs[state.surah.ayahs.length - 1].n;
    startCheck(first, last);
  };
  $('btnCheckOne').onclick = () => {
    const el = document.querySelector('.ayah-card.current') ||
               document.querySelector('.ayah-card.playing') ||
               document.querySelector('.ayah-card');
    if (el) startCheck(+el.dataset.ayah, +el.dataset.ayah);
  };
  $('btnStopCheck').onclick = stopCheck;
  $('ecClose').onclick = () => { $('errorCard').hidden = true; };

  $('btnLegend').onclick = showLegend;
  $('btnSettings').onclick = showSettings;
  $('modalClose').onclick = closeModal;
  $('modal').onclick = e => { if (e.target === $('modal')) closeModal(); };

  $('btnDownloadAll').onclick = downloadAll;

  // بحث في آيات المصحف (مع تأخير لتحسين الأداء)
  let searchTimer = null;
  $('ayahSearch').oninput = (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value;
    searchTimer = setTimeout(() => runAyahSearch(q), 250);
  };

  // المشغّل
  $('pbPlayPause').onclick = () => {
    const a = $('refAudio');
    if (a.paused) { a.play(); $('pbPlayPause').textContent = '⏸'; }
    else { a.pause(); $('pbPlayPause').textContent = '▶'; }
  };
  $('pbStop').onclick = stopPlayback;
  $('pbPrevSurah').onclick = () => playSurahByDelta(-1);
  $('pbNextSurah').onclick = () => playSurahByDelta(1);

  const refAudio = $('refAudio');
  refAudio.ontimeupdate = () => {
    if (refAudio.duration) $('pbFill').style.width = (refAudio.currentTime / refAudio.duration * 100) + '%';
  };
  refAudio.onended = () => {
    if (state.playQueue.length) playNextInQueue();
    else { hidePlayerBar(); document.querySelectorAll('.ayah-card').forEach(c => c.classList.remove('playing')); }
  };
  refAudio.onerror = () => {
    if (!state.playingAyah) return;
    const failedAyah = state.playingAyah;
    toast('تعذر تحميل صوت الآية — إعادة المحاولة…', true);
    // شريط ثابت + إعادة محاولة تلقائية لتشغيل الآية حتى تعود الشبكة
    showNetError('تعذر تحميل الصوت — سيتم إعادة المحاولة تلقائيًا', () => {
      if (!state.surah) return;
      const audio = $('refAudio');
      audio.src = ayahURL(state.surah.n, failedAyah);
      state.playingAyah = failedAyah;
      highlightPlaying(failedAyah);
      showPlayerBar();
      audio.play().catch(() => {}); // عند الفشل يعيد onerror الشريط من جديد
    });
  };
  refAudio.onplaying = () => clearNetError(true); // نجاح التشغيل يُوقف إعادة المحاولة

  $('myAudio').onended = hidePlayerBar;

  // اختصارات لوحة المفاتيح
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeModal(); $('errorCard').hidden = true; }
    if (e.key === ' ' && state.checking && e.target === document.body) { e.preventDefault(); stopCheck(); }
  });
}

function setFont(px) {
  state.fontSize = Math.min(52, Math.max(20, px));
  localStorage.setItem('fontSize', state.fontSize);
  document.documentElement.style.setProperty('--quran-size', state.fontSize + 'px');
}

/* ================================================================
   التثبيت كتطبيق (PWA)
   ================================================================ */
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $('btnInstall').hidden = false;
});
$('btnInstall').onclick = async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  $('btnInstall').hidden = true;
};

/* ================================================================
   الإقلاع
   ================================================================ */
async function boot() {
  document.documentElement.style.setProperty('--quran-size', state.fontSize + 'px');
  await Tajweed.loadRules();
  await initHome();
  wireEvents();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  if (!Checker.supported) {
    setTimeout(() => toast('متصفحك لا يدعم التعرّف الصوتي — استخدم Chrome أو Edge للتصويب', true), 800);
  }
}

boot();
