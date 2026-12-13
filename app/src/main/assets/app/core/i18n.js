/* ===========================================================================
   STRIDE Next UI v2 — Internationalisation Engine (`STRIDE_I18N`).
   Loads per-language dictionaries from `window.STRIDE_LANGS` (fr, en, ...).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var currentLang = 'fr';

  function dicts() {
    return global.STRIDE_LANGS || {};
  }

  function hasLang(code) {
    return !!(code && dicts()[code]);
  }

  function setLang(code) {
    var next = hasLang(code) ? code : 'fr';
    if (next !== currentLang) {
      currentLang = next;
      if (global.document && global.document.documentElement) {
        global.document.documentElement.lang = currentLang;
      }
    }
    return currentLang;
  }

  function lang() {
    return currentLang;
  }

  function availableLanguages() {
    var d = dicts();
    var out = [];
    for (var k in d) {
      if (d.hasOwnProperty(k)) out.push(k);
    }
    return out;
  }

  function t(key, vars) {
    var d = dicts();
    var table = d[currentLang] || d.fr || {};
    var fallback = d.fr || d.en || {};
    var s = table.hasOwnProperty(key) ? table[key]
      : (fallback.hasOwnProperty(key) ? fallback[key] : key);
    if (vars) {
      for (var k in vars) {
        if (vars.hasOwnProperty(k)) {
          s = s.split('{' + k + '}').join(String(vars[k]));
        }
      }
    }
    return s;
  }

  function greeting(name, date) {
    var h = (date || new Date()).getHours();
    var key = h < 12 ? 'greet_morning' : (h < 18 ? 'greet_afternoon' : 'greet_evening');
    return t(key, { name: name || t('guest_name') });
  }

  function formatClock(date, clock24h) {
    var d = date || new Date();
    var h = d.getHours();
    var m = d.getMinutes();
    var mm = m < 10 ? '0' + m : '' + m;
    if (clock24h === false) {
      var suffix = h >= 12 ? ' PM' : ' AM';
      var h12 = h % 12;
      if (h12 === 0) h12 = 12;
      return h12 + ':' + mm + suffix;
    }
    var hh = h < 10 ? '0' + h : '' + h;
    return hh + ':' + mm;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  global.STRIDE_I18N = {
    lang: lang,
    setLang: setLang,
    availableLanguages: availableLanguages,
    t: t,
    greeting: greeting,
    formatClock: formatClock,
    esc: esc
  };
})(window);
