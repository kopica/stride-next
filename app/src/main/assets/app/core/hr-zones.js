/* ===========================================================================
   STRIDE Next UI v2 — Configurable Heart Rate Zones Engine (`STRIDE_HR_ZONES`).
   Supports 3, 4, or 5 zones; FOX / TANAKA / MANUAL maxHR; PERCENT_MAX /
   KARVONEN_HRR / PERCENT_LTHR / MANUAL calculation methods.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var ZONE_META = {
    3: [
      { z: 1, fr: 'Facile',        en: 'Easy',      color: '#38BDF8' },
      { z: 2, fr: 'Mod\u00e9r\u00e9', en: 'Moderate', color: '#10B981' },
      { z: 3, fr: 'Intense',       en: 'Intense',   color: '#F97316' }
    ],
    4: [
      { z: 1, fr: 'L\u00e9g\u00e8re', en: 'Light',     color: '#38BDF8' },
      { z: 2, fr: 'Mod\u00e9r\u00e9e', en: 'Moderate', color: '#10B981' },
      { z: 3, fr: 'Intense',       en: 'Vigorous',  color: '#F59E0B' },
      { z: 4, fr: 'Maximum',       en: 'Peak',      color: '#EF4444' }
    ],
    5: [
      { z: 1, fr: 'R\u00e9cup\u00e9ration', en: 'Recovery',  color: '#38BDF8' },
      { z: 2, fr: 'Endurance',     en: 'Endurance', color: '#10B981' },
      { z: 3, fr: 'Tempo',         en: 'Tempo',     color: '#F59E0B' },
      { z: 4, fr: 'Seuil',         en: 'Threshold', color: '#F97316' },
      { z: 5, fr: 'Maximal',       en: 'Maximum',   color: '#EF4444' }
    ]
  };

  var PRESETS = [
    { id: 'google',   labelFr: 'Google Health',        labelEn: 'Google Health',        zoneCount: 4, calculationMethod: 'KARVONEN_HRR' },
    { id: 'polar',    labelFr: 'Samsung / Polar',      labelEn: 'Samsung / Polar',      zoneCount: 5, calculationMethod: 'PERCENT_MAX' },
    { id: 'garmin',   labelFr: 'Garmin / Performance', labelEn: 'Garmin / Performance', zoneCount: 5, calculationMethod: 'PERCENT_LTHR' },
    { id: 'polar80',  labelFr: 'Polaris\u00e9 (80/20)', labelEn: 'Polarized (80/20)',   zoneCount: 3, calculationMethod: 'KARVONEN_HRR' }
  ];

  function clamp(v, lo, hi) {
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.clamp) return global.STRIDE_UTIL.clamp(v, lo, hi);
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function hexToRgba(hex, alpha) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    if (h.length !== 6) return 'rgba(255,159,10,' + alpha + ')';
    var n = parseInt(h, 16);
    if (isNaN(n)) return 'rgba(255,159,10,' + alpha + ')';
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
  }

  function isStrictlyIncreasing(arr) {
    if (!arr || !arr.length) return false;
    var first = Number(arr[0]);
    if (isNaN(first) || first < 40) return false;
    var prev = first;
    for (var i = 1; i < arr.length; i++) {
      var cur = Number(arr[i]);
      if (isNaN(cur) || prev >= cur) return false;
      prev = cur;
    }
    return prev <= 230;
  }

  function normalizeConfig(profile) {
    var hr = (profile && profile.hr) || {};
    var raw = hr.zoneConfig || {};
    var cnt = Number(raw.zoneCount || hr.zoneCount || 5);
    cnt = (cnt === 3 || cnt === 4 || cnt === 5) ? cnt : 5;
    var age = clamp(Math.round(Number(raw.age) || 35), 10, 100);
    var formula = String(raw.maxHrFormula || 'FOX').toUpperCase();
    if (formula !== 'TANAKA' && formula !== 'MANUAL') formula = 'FOX';
    var customMax = clamp(Math.round(Number(raw.customMaxHr || hr.maxHr) || 190), 120, 230);
    var rest = clamp(Math.round(Number(raw.restingHr) || 60), 30, 120);
    var lthr = Number(raw.lthr) > 0 ? clamp(Math.round(Number(raw.lthr)), 80, 220) : 0;
    var method = String(raw.calculationMethod || 'PERCENT_MAX').toUpperCase();
    if (method !== 'KARVONEN_HRR' && method !== 'PERCENT_LTHR' && method !== 'MANUAL') method = 'PERCENT_MAX';
    var manual = (raw.manualBoundsBpm && raw.manualBoundsBpm.length === cnt - 1 && isStrictlyIncreasing(raw.manualBoundsBpm))
      ? raw.manualBoundsBpm.map(function (x) { return Math.round(Number(x)); })
      : [];
    if (method === 'MANUAL' && !manual.length) method = 'PERCENT_MAX';

    return {
      age: age,
      maxHrFormula: formula,
      customMaxHr: customMax,
      restingHr: rest,
      lthr: lthr,
      calculationMethod: method,
      zoneCount: cnt,
      manualBoundsBpm: manual
    };
  }

  function effectiveMaxHr(cfg) {
    if (cfg.maxHrFormula === 'TANAKA') return clamp(Math.round(208 - 0.7 * cfg.age), 120, 230);
    if (cfg.maxHrFormula === 'MANUAL') return clamp(cfg.customMaxHr, 120, 230);
    return clamp(220 - cfg.age, 120, 230);
  }

  function effectiveRestingHr(cfg) {
    return clamp(cfg.restingHr, 30, effectiveMaxHr(cfg) - 20);
  }

  function effectiveLthr(cfg) {
    var m = effectiveMaxHr(cfg);
    return cfg.lthr > 0 ? clamp(cfg.lthr, 80, m) : Math.round(m * 0.88);
  }

  function percentageThresholds(zoneCount, method) {
    if (zoneCount === 3) {
      if (method === 'KARVONEN_HRR') return [0.65, 0.83];
      if (method === 'PERCENT_LTHR') return [0.85, 1.00];
      return [0.75, 0.88];
    }
    if (zoneCount === 4) {
      if (method === 'KARVONEN_HRR') return [0.40, 0.60, 0.85];
      if (method === 'PERCENT_LTHR') return [0.81, 0.90, 1.00];
      return [0.60, 0.75, 0.90];
    }
    if (method === 'KARVONEN_HRR') return [0.60, 0.70, 0.80, 0.90];
    if (method === 'PERCENT_LTHR') return [0.81, 0.90, 0.94, 1.00];
    return [0.60, 0.70, 0.80, 0.90];
  }

  function computeBoundsBpm(cfg) {
    if (cfg.calculationMethod === 'MANUAL' && cfg.manualBoundsBpm.length === cfg.zoneCount - 1 && isStrictlyIncreasing(cfg.manualBoundsBpm)) {
      return cfg.manualBoundsBpm.slice();
    }
    var maxHr = effectiveMaxHr(cfg);
    var restHr = effectiveRestingHr(cfg);
    var lthr = effectiveLthr(cfg);
    var pcts = percentageThresholds(cfg.zoneCount, cfg.calculationMethod);
    var out = [];
    for (var i = 0; i < pcts.length; i++) {
      var p = pcts[i];
      if (cfg.calculationMethod === 'KARVONEN_HRR') {
        out.push(Math.round(((maxHr - restHr) * p) + restHr));
      } else if (cfg.calculationMethod === 'PERCENT_LTHR') {
        out.push(Math.round(lthr * p));
      } else {
        out.push(Math.round(maxHr * p));
      }
    }
    return out;
  }

  function zonesFor(cfg, lang) {
    var list = ZONE_META[cfg.zoneCount] || ZONE_META[5];
    var isEn = lang === 'en';
    var out = [];
    for (var i = 0; i < list.length; i++) {
      out.push({
        z: list[i].z,
        label: isEn ? list[i].en : list[i].fr,
        color: list[i].color
      });
    }
    return out;
  }

  function zoneIndexForBpm(bpm, boundsBpm) {
    if (!bpm || bpm <= 0) return -1;
    for (var i = 0; i < boundsBpm.length; i++) {
      if (bpm < boundsBpm[i]) return i;
    }
    return boundsBpm.length;
  }

  function displayPercent(bpm, cfg, lang) {
    var effLang = lang || (global.STRIDE_I18N && typeof global.STRIDE_I18N.lang === 'function' ? global.STRIDE_I18N.lang() : 'fr');
    var isEn = effLang === 'en';
    var hrrSfx = isEn ? '% HRR' : '% FCR';
    var maxSfx = isEn ? '% Max HR' : '% FC max';
    if (!bpm || bpm <= 0) {
      return {
        text: '--',
        suffix: cfg.calculationMethod === 'KARVONEN_HRR' ? hrrSfx : (cfg.calculationMethod === 'PERCENT_LTHR' ? '% LTHR' : maxSfx)
      };
    }
    var maxHr = effectiveMaxHr(cfg);
    var restHr = effectiveRestingHr(cfg);
    var lthr = effectiveLthr(cfg);
    var pct, sfx;
    if (cfg.calculationMethod === 'KARVONEN_HRR') {
      pct = Math.max(0, Math.round(((bpm - restHr) / Math.max(1, maxHr - restHr)) * 100));
      sfx = hrrSfx;
    } else if (cfg.calculationMethod === 'PERCENT_LTHR') {
      pct = Math.max(0, Math.round((bpm / Math.max(1, lthr)) * 100));
      sfx = '% LTHR';
    } else {
      pct = Math.max(0, Math.round((bpm / Math.max(1, maxHr)) * 100));
      sfx = maxSfx;
    }
    return { text: pct + sfx, pct: pct, suffix: sfx };
  }

  global.STRIDE_HR_ZONES = {
    PRESETS: PRESETS,
    hexToRgba: hexToRgba,
    isStrictlyIncreasing: isStrictlyIncreasing,
    normalizeConfig: normalizeConfig,
    effectiveMaxHr: effectiveMaxHr,
    effectiveRestingHr: effectiveRestingHr,
    effectiveLthr: effectiveLthr,
    computeBoundsBpm: computeBoundsBpm,
    zonesFor: zonesFor,
    zoneIndexForBpm: zoneIndexForBpm,
    displayPercent: displayPercent
  };
})(window);
