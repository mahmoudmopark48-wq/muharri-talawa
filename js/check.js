/* ================================================================
   check.js — محرك تصويب التلاوة الصوتية
   يستمع للميكروفون عبر Web Speech API، يقارن كلامك بالنص المتوقع
   كلمة كلمة، وعند الخطأ يصدر صوتًا + نطق "أخطأت" ويبين الحكم.
   ================================================================ */
'use strict';

const Checker = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supported = !!SR;

  let rec = null;
  let active = false;
  let words = [];        // [{ text, norm, ayahNum, rules }]
  let idx = 0;           // الكلمة المتوقعة الحالية
  let queue = [];        // كلمات سُمعت ولم تُحسم بعد
  let okCount = 0, errCount = 0;
  let report = [];
  let erroredAyahs = new Set();
  let cb = {};
  let opts = { sens: 'normal', voice: true, sound: true };
  let restartTimer = null;
  let flushTimer = null;
  let fatal = false;
  let started = false; // هل توجد جلسة مفتوحة حتى لو توقف الاستماع؟

  /* ================= تطبيع النص العربي =================
     madd=true يحوّل الألف الخنجرية إلى ألف (القيامة، مالك)
     والافتراضي يحذفها (الرحمن، ذلك) — والمقارنة تجرب النسختين */
  function normalize(s, madd) {
    return (s || '')
      .replace(/\u0649\u0670/g, '\u0649')                          // ىٰ → ى (موسى، على، إلى — بلا ألف زائدة)
      .replace(/\u0648\u0670\u0627/g, '\u0627')                    // وٰا → ا (الرِّبَوٰا → الربا)
      .replace(/\u0648\u0670/g, '\u0627')                          // وٰ → ا (الصَّلَوٰة → الصلاة، الزكاة، الحياة)
      .replace(/\u0670/g, madd ? '\u0627' : '')                    // ٰ → ألف أو حذفها
      .replace(/[\u064B-\u065F\u06D6-\u06ED\u0640\u08F0-\u08F3]/g, '')
      .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')   // آ أ إ ٱ → ا
      .replace(/\u0649/g, '\u064A')                       // ى → ي
      .replace(/\u0629/g, '\u0647')                       // ة → ه
      .replace(/\u0624/g, '\u0648')                       // ؤ → و
      .replace(/\u0626/g, '\u064A')                       // ئ → ي
      .replace(/\u0621/g, '')                             // إزالة الهمزة المفردة
      .replace(/[^\u0621-\u064A\u066E-\u06D3\s]/g, ' ')  // الاحتفاظ بالحروف العربية فقط
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* ================= مطابقة قريبة (لتحمّل أخطاء التعرّف) ================= */
  function levenshtein(a, b, cap) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > cap) return cap + 1;
    const m = a.length, n = b.length;
    let prev = new Array(n + 1), cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      let rowMin = cur[0];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > cap) return cap + 1;
      [prev, cur] = [cur, prev];
    }
    return prev[n];
  }

  function threshold(len) {
    if (opts.sens === 'strict') return 0;
    if (opts.sens === 'lenient') return (len >= 3 ? 1 : 0) + (len >= 7 ? 1 : 0);
    return (len >= 4 ? 1 : 0) + (len >= 9 ? 1 : 0); // عادي
  }

  function match(heard, expected) {
    if (heard === expected) return true;
    if (!heard || !expected) return false;
    return levenshtein(heard, expected, threshold(expected.length)) <= threshold(expected.length);
  }

  /* مطابقة مرنة للكلمات المتداخلة: "كذنب" ≈ "ذنب" (يُستخدم في البحث
     عن الكلمة التالية لتفسير تخطي كلمة بدل خطأ فيها) */
  function weakMatch(heard, expected) {
    if (match(heard, expected)) return true;
    if (!heard || !expected) return false;
    const s = heard.length <= expected.length ? heard : expected;
    const l = heard.length <= expected.length ? expected : heard;
    return s.length >= 3 && (l.length - s.length) <= 2 && l.includes(s);
  }

  /* ================= أصوات التنبيه ================= */
  let actx = null;
  function ac() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) actx = new AC();
    }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }

  function buzz() {
    if (!opts.sound) return;
    try {
      const ctx = ac(); if (!ctx) return;
      const t = ctx.currentTime;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(330, t);
      o.frequency.setValueAtTime(220, t + 0.13);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + 0.34);
    } catch (e) { /* تجاهل */ }
  }

  function chime() {
    if (!opts.sound) return;
    try {
      const ctx = ac(); if (!ctx) return;
      const t = ctx.currentTime;
      [880, 1174.7].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * 0.12);
        g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.12 + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.5);
        o.connect(g).connect(ctx.destination);
        o.start(t + i * 0.12); o.stop(t + i * 0.12 + 0.55);
      });
    } catch (e) { /* تجاهل */ }
  }

  function say(msg) {
    if (!opts.voice || !('speechSynthesis' in window)) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(msg);
      u.lang = 'ar-SA';
      u.rate = 1;
      const v = speechSynthesis.getVoices().find(v => /^ar/i.test(v.lang));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (e) { /* تجاهل */ }
  }

  /* ================= المعالجة ================= */
  const BASMALA = normalize('بسم الله الرحمن الرحيم');
  const AWUDH = normalize('اعوذ بالله من الشيطان الرجيم');

  function preprocess(transcript) {
    let t = normalize(transcript);
    // إزالة الاستعاذة/البسملة في البداية متى لم تكن هي النص المتوقع
    if (t.startsWith(AWUDH)) t = t.slice(AWUDH.length).trim();
    const expNow = words[idx] ? words[idx].norm : '';
    if (t.startsWith(BASMALA) && !expNow.startsWith('بسم')) {
      t = t.slice(BASMALA.length).trim();
    }
    return t;
  }

  function markOk(i) {
    okCount++;
    cb.onCorrect && cb.onCorrect(i, words[i]);
  }

  function markErr(i, heard, type) {
    const w = words[i];
    errCount++;
    erroredAyahs.add(w.ayahNum);
    report.push({ ayah: w.ayahNum, expected: w.text, heard: heard || '—', type });
    cb.onError && cb.onError({ index: i, expected: w, heard, type });
    buzz();
    say('أخطأت');
  }

  function chimeIfAyahClean(prevIdx) {
    // إذا انتهت آية وكلماتها صحيحة → نغمة نجاح
    const prevAyah = words[prevIdx] && words[prevIdx].ayahNum;
    if (prevAyah != null && !erroredAyahs.has(prevAyah)) chime();
  }

  function drain(force) {
    while (queue.length) {
      if (idx >= words.length) { queue = []; break; }
      const hw = queue[0];
      const exp = words[idx].norm;

      // 1) مطابقة مباشرة مع الكلمة الحالية (تجرب النسختين: بالخنجرية/بلاها)
      const exp2 = words[idx].norm2;
      if (match(hw, exp) || (exp2 && match(hw, exp2))) {
        queue.shift();
        markOk(idx);
        const prevIdx = idx;
        idx++;
        if (idx < words.length && words[idx].ayahNum !== words[prevIdx].ayahNum) chimeIfAyahClean(prevIdx);
        continue;
      }

      // 2) هل سُمعت كلمات لاحقة؟ (تجاوز كلمات لم تُقرأ أو لم يلتقطها الميكروفون)
      let found = -1;
      const lim = Math.min(idx + 10, words.length - 1);
      for (let k = idx + 1; k <= lim; k++) {
        const w2 = words[k].norm2;
        if (weakMatch(hw, words[k].norm) || (w2 && weakMatch(hw, w2))) { found = k; break; }
      }
      if (found > 0) {
        queue.shift();
        for (let j = idx; j < found; j++) markErr(j, null, 'miss');
        markOk(found);
        idx = found + 1;
        continue;
      }

      // 3) لم تُحسم: ننتظر كلمة أخرى لنفرق بين خطأ حقيقي وضجيج
      //    (force=true عند انتهاء المؤقّت: نحسم الكلمة المعلّقة خطأً)
      if (force || queue.length >= 2) {
        queue.shift();
        markErr(idx, hw, 'wrong');
        idx++;
        continue;
      }
      break;
    }
    cb.onProgress && cb.onProgress(okCount, errCount, idx, words.length);
    if (idx >= words.length && active) { finish(); return; }
    scheduleFlush();
  }

  /* ================= حسم الكلمة المعلّقة بعد سكتة ================= */
  function scheduleFlush() {
    clearTimeout(flushTimer);
    if (!active || !queue.length) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (active && queue.length) drain(true);
    }, 1600);
  }

  /* ================= التعرّف الصوتي ================= */
  function startRecognition() {
    if (!supported) return;
    try { rec && rec.stop(); } catch (e) {}
    rec = new SR();
    rec.lang = 'ar-SA';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;

    rec.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) {
          const t = preprocess(res[0].transcript);
          if (t) t.split(' ').filter(Boolean).forEach(w => queue.push(w));
          drain();
        } else {
          cb.onLive && cb.onLive(res[0].transcript);
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        fatal = true; active = false;
        cb.onFatal && cb.onFatal('لم يُسمح باستخدام الميكروفون. اضغط على أيقونة القفل في المتصفح واسمح بالصوت.');
      } else if (ev.error === 'network') {
        fatal = true; active = false;
        cb.onFatal && cb.onFatal('التعرّف الصوتي يحتاج اتصالًا بالإنترنت. تحقق من الشبكة.');
      } else if (ev.error === 'no-speech' || ev.error === 'aborted') {
        cb.onLive && cb.onLive('');
      }
    };

    rec.onend = () => {
      if (active && !fatal) {
        clearTimeout(restartTimer);
        restartTimer = setTimeout(() => { if (active && !fatal) { try { rec.start(); } catch (e) {} } }, 350);
      }
    };

    try { rec.start(); } catch (e) {}
  }

  function finish() {
    active = false;
    started = false;
    clearTimeout(restartTimer);
    clearTimeout(flushTimer);
    try { rec && rec.stop(); } catch (e) {}
    const accuracy = words.length ? Math.round((okCount / words.length) * 100) : 0;
    if (errCount === 0 && okCount > 0) { chime(); say('أحسنت'); }
    cb.onEnd && cb.onEnd({ ok: okCount, err: errCount, accuracy, report: report.slice() });
    resetState();
  }

  function resetState() {
    words = []; idx = 0; queue = [];
    okCount = 0; errCount = 0; report = []; erroredAyahs = new Set();
  }

  /* ================= الواجهة العامة ================= */
  function start(wordList, callbacks, options) {
    if (!supported) { callbacks.onFatal && callbacks.onFatal('متصفحك لا يدعم التعرّف الصوتي. استخدم Chrome أو Edge.'); return false; }
    resetState();
    words = wordList;
    cb = callbacks || {};
    if (options) opts = Object.assign(opts, options);
    active = true; fatal = false; started = true;
    clearTimeout(flushTimer);
    ac(); // تفعيل الصوت ضمن نقرة المستخدم
    startRecognition();
    cb.onProgress && cb.onProgress(0, 0, 0, words.length);
    return true;
  }

  function stop() {
    if (!started) return null;
    active = false;
    started = false;
    clearTimeout(restartTimer);
    clearTimeout(flushTimer);
    try { rec && rec.stop(); } catch (e) {}
    const accuracy = words.length ? Math.round((okCount / words.length) * 100) : 0;
    const result = { ok: okCount, err: errCount, accuracy, report: report.slice(), finished: idx >= words.length };
    cb.onEnd && cb.onEnd(result);
    resetState();
    return result;
  }

  function setOpts(o) { opts = Object.assign(opts, o); }

  // تحميل الأصوات العربية مبكرًا لنطق "أخطأت"
  if ('speechSynthesis' in window) {
    speechSynthesis.getVoices();
    speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
  }

  return { supported, start, stop, setOpts, normalize, version: 7,
    debug: () => ({ idx, queue: queue.slice(), nWords: words.length, active, started }) };
})();
