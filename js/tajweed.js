/* ================================================================
   tajweed.js — عرض نص الآية مع تلوين أحكام التجويد
   البيانات: data/surah/{n}.json → { n, ayahs:[{ n, t, a:[[rule,start,end],…] }] }
   ================================================================ */
'use strict';

const Tajweed = (() => {
  let rules = [];          // من data/rules.json
  let cache = new Map();   // رقم السورة → البيانات

  async function loadRules() {
    if (rules.length) return rules;
    const res = await fetch('data/rules.json');
    rules = (await res.json()).rules;
    return rules;
  }

  async function loadSurah(n) {
    if (cache.has(n)) return cache.get(n);
    const res = await fetch(`data/surah/${n}.json`);
    if (!res.ok) throw new Error('تعذر تحميل السورة ' + n);
    const data = await res.json();
    cache.set(n, data);
    return data;
  }

  function ruleOf(idx) { return rules[idx] || null; }

  /**
   * بناء خريطة قواعد لكل حرف في الآية.
   * عند التداخل يفوز الحكم ذو الأولوية الأعلى (pri الأكبر).
   */
  function charRules(text, annotations) {
    const map = new Array(text.length).fill(-1);
    for (const [rid, start, end] of annotations) {
      const r = ruleOf(rid);
      if (!r) continue;
      for (let i = start; i < end && i < text.length; i++) {
        const prev = ruleOf(map[i]);
        if (map[i] === -1 || r.pri > prev.pri) map[i] = rid;
      }
    }
    return map;
  }

  /**
   * تقسيم الآية إلى كلمات مع الحفاظ على مواضع الحروف.
   * يعيد: [{ start, end, html }]  — html فيه تلوين التجويد.
   */
  function buildWords(text, annotations) {
    const cmap = charRules(text, annotations);
    const words = [];
    let i = 0;
    const n = text.length;

    while (i < n) {
      if (/\s/.test(text[i])) { i++; continue; }
      const start = i;
      while (i < n && !/\s/.test(text[i])) i++;
      const end = i;

      // بناء الـ html للكلمة: مجموعات حروف متتالية بنفس الحكم
      let html = '';
      let j = start;
      while (j < end) {
        const rid = cmap[j];
        let k = j + 1;
        while (k < end && cmap[k] === rid) k++;
        const seg = text.slice(j, k);
        const esc = seg.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        if (rid === -1) html += esc;
        else html += `<span class="tw tw-${ruleOf(rid).id}" data-rule="${rid}">${esc}</span>`;
        j = k;
      }
      words.push({ start, end, text: text.slice(start, end), html });
    }
    return words;
  }

  /** القواعد المطبقة على نطاق حروف داخل الآية */
  function rulesInRange(text, annotations, start, end) {
    const found = new Map();
    for (const [rid, s, e] of annotations) {
      if (s < end && e > start) {
        const r = ruleOf(rid);
        if (r && !found.has(r.id)) found.set(r.id, r);
      }
    }
    return [...found.values()].sort((a, b) => b.pri - a.pri);
  }

  /** كل القواعد الموجودة في الآية (لتقرير الخطأ) */
  function rulesOfWord(word) {
    return word.rules || [];
  }

  return { loadRules, loadSurah, buildWords, rulesInRange, ruleOf };
})();
