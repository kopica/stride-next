/* ===========================================================================
   STRIDE Next UI v2 — Desktop Browser Simulator (`bridge-sim.js`).
   Loaded ONLY when `window.Stride` is absent (desktop browser preview).
   Never loaded or parsed on the Android treadmill console.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';
  if (global.Stride) return;

  var GUEST_ID = '__guest__';
  var STORAGE_KEY = 'stride_next_v2_mock';
  var PALETTE = (global.STRIDE_ICONS && global.STRIDE_ICONS.PALETTE) ||
    ['#39e0ff', '#5dff9b', '#ff9d3c', '#b388ff', '#ff5c7a', '#ffd54f', '#4dd0e1', '#81c784'];

  function safeParse(raw, fallback) {
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.safeParse) return global.STRIDE_UTIL.safeParse(raw, fallback);
    if (!raw || typeof raw !== 'string') return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

  function clone(obj) { return safeParse(JSON.stringify(obj), null); }
  function clamp(v, lo, hi) {
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.clamp) return global.STRIDE_UTIL.clamp(v, lo, hi);
    return v < lo ? lo : (v > hi ? hi : v);
  }

  var HUD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
  var PREF_KEY_RE = /^[a-zA-Z0-9_-]{1,32}$/;
  var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

  function normStr(v) { return v == null ? '' : String(v).trim(); }
  function normalizeLanguage(raw) { return normStr(raw).toLowerCase() === 'en' ? 'en' : 'fr'; }
  function normalizeUnitSystem(raw) { return normStr(raw).toLowerCase() === 'imperial' ? 'imperial' : 'metric'; }
  function normalizeSpeedMode(raw) {
    var s = normStr(raw).toLowerCase();
    return (s === 'pace' || s === 'both') ? s : 'speed';
  }
  function normalizeCenterView(raw) {
    var s = normStr(raw).toLowerCase();
    return (s === 'hr' || s === 'hr_chart') ? s : 'track';
  }
  function normalizeHudId(raw) {
    var s = normStr(raw).toLowerCase();
    return HUD_ID_RE.test(s) ? s : 'track';
  }
  function normalizeHrSource(raw) {
    var s = normStr(raw).toLowerCase();
    return (s === 'strap' || s === 'grips') ? s : 'auto';
  }
  function normalizeColor(raw, fallback) {
    var s = normStr(raw);
    return HEX_COLOR_RE.test(s) ? s.toLowerCase() : (fallback || '#39e0ff');
  }
  function normalizeName(raw) {
    return normStr(raw).replace(/\s+/g, ' ').slice(0, 20);
  }
  function isStrictlyIncreasingBounds(arr) {
    if (!arr || !arr.length) return false;
    if (arr[0] < 40 || arr[arr.length - 1] > 230) return false;
    for (var i = 0; i < arr.length - 1; i++) {
      if (!(arr[i] < arr[i + 1])) return false;
    }
    return true;
  }
  function normalizeHrZoneConfig(zc) {
    var src = zc || {};
    var cntNum = parseInt(src.zoneCount, 10);
    var cnt = clamp(isNaN(cntNum) ? 5 : cntNum, 3, 5);
    var ageNum = parseInt(src.age, 10);
    var age = clamp(isNaN(ageNum) ? 35 : ageNum, 10, 100);
    var fRaw = normStr(src.maxHrFormula).toUpperCase();
    var formula = (fRaw === 'TANAKA' || fRaw === 'MANUAL') ? fRaw : 'FOX';
    var cmNum = parseInt(src.customMaxHr, 10);
    var customMaxHr = clamp(isNaN(cmNum) ? 190 : cmNum, 120, 230);
    var rNum = parseInt(src.restingHr, 10);
    var restingHr = clamp(isNaN(rNum) ? 60 : rNum, 30, 120);
    var lNum = parseInt(src.lthr, 10);
    var lthr = (!isNaN(lNum) && lNum > 0) ? clamp(lNum, 80, 220) : 0;
    var mRaw = normStr(src.calculationMethod).toUpperCase();
    var method = (mRaw === 'KARVONEN_HRR' || mRaw === 'PERCENT_LTHR' || mRaw === 'MANUAL') ? mRaw : 'PERCENT_MAX';
    var rawManual = Array.isArray(src.manualBoundsBpm) ? src.manualBoundsBpm : [];
    var parsedManual = [];
    for (var i = 0; i < rawManual.length; i++) {
      var bv = parseInt(rawManual[i], 10);
      if (!isNaN(bv)) parsedManual.push(bv);
    }
    var cleanManual = (parsedManual.length === cnt - 1 && isStrictlyIncreasingBounds(parsedManual)) ? parsedManual : [];
    if (method === 'MANUAL' && !cleanManual.length) method = 'PERCENT_MAX';
    return {
      age: age,
      maxHrFormula: formula,
      customMaxHr: customMaxHr,
      restingHr: restingHr,
      lthr: lthr,
      calculationMethod: method,
      zoneCount: cnt,
      manualBoundsBpm: cleanManual
    };
  }
  function mergeHudPrefs(existingExt, hudPrefsPatch) {
    var extOut = clone(existingExt || {}) || {};
    var all = (extOut.hudPrefs && typeof extOut.hudPrefs === 'object') ? extOut.hudPrefs : {};
    for (var rawHud in hudPrefsPatch) {
      if (!hudPrefsPatch.hasOwnProperty(rawHud)) continue;
      var hudKey = normStr(rawHud).toLowerCase();
      if (!HUD_ID_RE.test(hudKey)) continue;
      var subPatch = hudPrefsPatch[rawHud];
      if (!subPatch || typeof subPatch !== 'object' || Array.isArray(subPatch)) continue;
      var target = (all[hudKey] && typeof all[hudKey] === 'object') ? all[hudKey] : {};
      for (var rk in subPatch) {
        if (!subPatch.hasOwnProperty(rk)) continue;
        var k = normStr(rk);
        if (!PREF_KEY_RE.test(k)) continue;
        var rv = subPatch[rk];
        if (rv === null) {
          delete target[k];
        } else if (typeof rv === 'boolean') {
          target[k] = rv;
        } else if (typeof rv === 'number' && isFinite(rv)) {
          target[k] = rv;
        } else if (typeof rv === 'string') {
          target[k] = normStr(rv).slice(0, 32);
        }
      }
      if (Object.keys(target).length) all[hudKey] = target;
      else delete all[hudKey];
    }
    if (Object.keys(all).length) extOut.hudPrefs = all;
    else delete extOut.hudPrefs;
    return extOut;
  }

  var defaultDoc = {
    schemaVersion: 1,
    global: {
      language: 'fr',
      allowGuest: true,
      brightness: 'normal',
      sleepMin: 5,
      uiScale: 100,
      clock24h: true
    },
    profiles: [
      {
        id: 'alice',
        name: 'Alice',
        color: '#39e0ff',
        language: 'fr',
        unitSystem: 'metric',
        speedMode: 'speed',
        hudId: 'track',
        isGuest: false,
        hr: { source: 'auto', address: 'AA:11:22:33:44:01', name: 'Polar H10' },
        workout: { warmupMin: 2, warmupKph: 3.0, cooldownMin: 2 },
        history: [
          { timestampMs: Date.now() - 86400000, durationSec: 1680, distanceM: 5200, mode: 'free' },
          { timestampMs: Date.now() - 259200000, durationSec: 1320, distanceM: 3800, mode: 'free' }
        ]
      },
      {
        id: 'bob',
        name: 'Bob',
        color: '#5dff9b',
        language: 'en',
        unitSystem: 'imperial',
        speedMode: 'speed',
        hudId: 'pacer',
        isGuest: false,
        hr: { source: 'auto', address: '', name: '' },
        workout: { warmupMin: 1, warmupKph: 3.2, cooldownMin: 1 }
      }
    ]
  };

  var doc = defaultDoc;
  try {
    var saved = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      var parsed = safeParse(saved, null);
      if (parsed && parsed.global && parsed.profiles) doc = parsed;
    }
  } catch (e) {}

  function saveDoc() {
    try {
      if (global.localStorage) global.localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
    } catch (e) {}
  }

  function freshGuest() {
    return {
      id: GUEST_ID,
      name: 'Guest',
      color: '#7f92c4',
      language: doc.global.language || 'fr',
      unitSystem: 'metric',
      speedMode: 'speed',
      hudId: 'track',
      isGuest: true,
      hr: { source: 'auto', address: '', name: '' },
      workout: { warmupMin: 2, warmupKph: 3.0, cooldownMin: 2 }
    };
  }

  var guest = freshGuest();
  var activeId = null;
  var scanning = false;
  var scanTimer = null;
  var usbState = 'CONNECTED';
  var fakeStraps = [
    { address: 'AA:11:22:33:44:01', name: 'Polar H10', rssi: -48 },
    { address: 'BB:55:66:77:88:02', name: 'Garmin HRM-Pro', rssi: -61 },
    { address: 'CC:99:AA:BB:CC:03', name: 'Wahoo TICKR', rssi: -70 }
  ];

  var eng = {
    mode: 'welcome',
    hasActiveSession: false,
    awaitingStart: false,
    startInSec: 0,
    phaseLeftSec: 0,
    ramping: '',
    speedKph: 0,
    targetSpeedKph: 0,
    selectedSpeedKph: 0,
    resumeKph: 3.0,
    actualInclinePct: 0,
    targetInclinePct: 0,
    distanceM: 0,
    elapsedSec: 0,
    caloriesKcal: 0,
    pulseBpm: 0,
    avgSpeedKph: 0,
    maxSpeedKph: 0,
    avgInclinePct: 0,
    maxInclinePct: 0,
    avgPulseBpm: 0,
    maxPulseBpm: 0,
    dmk: false,
    fanLevel: 0,
    boardOk: true,
    boardLocked: false,
    boardMode: 1,
    deviceId: 0x02,
    minKph: 1.6,
    maxKph: 16.0,
    minGrade: 0.0,
    maxGrade: 10.0
  };

  var countdownUntil = 0;
  var phaseEnd = 0;
  var speedSum = 0;
  var incSum = 0;
  var hrSum = 0;
  var hrSampleCount = 0;
  var samples = 0;

  function ensureProfileShape(p) {
    if (!p) return p;
    if (!p.hr) p.hr = { source: 'auto', address: '', name: '' };
    if (!p.workout) p.workout = { warmupMin: 2, warmupKph: 3.0, cooldownMin: 2 };
    return p;
  }

  function findProfile(id) {
    if (id === GUEST_ID) return doc.global.allowGuest ? ensureProfileShape(guest) : null;
    for (var i = 0; i < doc.profiles.length; i++) {
      if (doc.profiles[i].id === id) return ensureProfileShape(doc.profiles[i]);
    }
    return null;
  }

  function activeProfile() {
    return activeId ? findProfile(activeId) : null;
  }

  function activeLang() {
    var p = activeProfile();
    return p ? p.language : (doc.global.language || 'fr');
  }

  function buildState() {
    var p = activeProfile();
    var out = {
      schemaVersion: 1,
      global: clone(doc.global),
      profiles: clone(doc.profiles),
      activeProfileId: p ? p.id : null,
      activeProfile: p ? clone(p) : null,
      activeLanguage: activeLang(),
      usbState: usbState,
      usbError: ''
    };
    if (doc.global.allowGuest) out.guest = clone(guest);
    return out;
  }

  function emitEngine() {
    if (typeof global.render !== 'function') return;
    var p = activeProfile();
    var payload = {
      mode: eng.mode,
      speed: eng.speedKph,
      targetSpeed: eng.targetSpeedKph,
      selectedSpeed: eng.selectedSpeedKph,
      incline: eng.actualInclinePct,
      targetIncline: eng.targetInclinePct,
      distance: Math.round(eng.distanceM),
      elapsed: Math.round(eng.elapsedSec),
      calories: Math.round(eng.caloriesKcal),
      pulse: eng.pulseBpm,
      fan: eng.fanLevel,
      dmk: eng.dmk,
      ramping: eng.ramping,
      phaseLeft: Math.round(eng.phaseLeftSec),
      awaitingStart: eng.awaitingStart,
      startIn: eng.startInSec,
      resumeKph: eng.resumeKph,
      avgSpeed: eng.avgSpeedKph,
      maxSpeed: eng.maxSpeedKph,
      avgIncline: eng.avgInclinePct,
      maxIncline: eng.maxInclinePct,
      avgPulse: eng.avgPulseBpm,
      maxPulse: eng.maxPulseBpm,
      boardMode: eng.boardMode,
      boardOk: eng.boardOk,
      boardLocked: eng.boardLocked,
      who: p ? p.name : '',
      speedUnit: p ? (p.speedMode === 'pace' ? 'pace' : (p.unitSystem === 'imperial' ? 'mph' : 'kph')) : 'kph'
    };
    global.render(payload, usbState);
  }

  setInterval(function () {
    var now = Date.now();
    var moving = eng.mode === 'warmup' || eng.mode === 'running' || eng.mode === 'cooldown';
    var p = activeProfile();
    var hasStrap = !!(p && p.hr && p.hr.address && p.hr.source !== 'grips');

    if (moving && !eng.dmk) {
      if (countdownUntil > now) {
        eng.awaitingStart = true;
        eng.startInSec = Math.max(1, Math.ceil((countdownUntil - now) / 1000));
      } else {
        eng.awaitingStart = false;
        eng.startInSec = 0;
        var dt = 0.2;
        var diff = eng.targetSpeedKph - eng.speedKph;
        if (Math.abs(diff) > 0.05) {
          eng.speedKph += (diff > 0 ? 1 : -1) * Math.min(Math.abs(diff), 0.35);
        } else {
          eng.speedKph = eng.targetSpeedKph;
          eng.ramping = '';
        }
        var idiff = eng.targetInclinePct - eng.actualInclinePct;
        if (Math.abs(idiff) > 0.05) {
          eng.actualInclinePct += (idiff > 0 ? 1 : -1) * Math.min(Math.abs(idiff), 0.2);
        } else {
          eng.actualInclinePct = eng.targetInclinePct;
        }
        eng.distanceM += (eng.speedKph / 3.6) * dt;
        eng.elapsedSec += dt;
        eng.caloriesKcal += eng.speedKph * 0.022 * dt;
        eng.pulseBpm = hasStrap ? Math.round(92 + eng.speedKph * 5.5 + Math.sin(now / 1500) * 3) : 0;
        samples++;
        speedSum += eng.speedKph;
        incSum += eng.actualInclinePct;
        if (eng.pulseBpm > 0) {
          hrSum += eng.pulseBpm;
          hrSampleCount++;
        }
        eng.avgSpeedKph = speedSum / samples;
        eng.maxSpeedKph = Math.max(eng.maxSpeedKph, eng.speedKph);
        eng.avgInclinePct = incSum / samples;
        eng.maxInclinePct = Math.max(eng.maxInclinePct, eng.actualInclinePct);
        if (hrSampleCount > 0) eng.avgPulseBpm = Math.round(hrSum / hrSampleCount);
        eng.maxPulseBpm = Math.max(eng.maxPulseBpm, eng.pulseBpm);

        if (eng.mode === 'warmup' && phaseEnd > 0) {
          if (now >= phaseEnd) {
            eng.mode = 'running';
            eng.phaseLeftSec = 0;
            eng.ramping = '';
            phaseEnd = 0;
          } else {
            eng.phaseLeftSec = (phaseEnd - now) / 1000;
          }
        } else if (eng.mode === 'cooldown' && phaseEnd > 0) {
          if (now >= phaseEnd) {
            eng.mode = 'summary';
            eng.hasActiveSession = false;
            eng.speedKph = 0;
            eng.targetSpeedKph = 0;
            eng.phaseLeftSec = 0;
            eng.ramping = '';
            phaseEnd = 0;
          } else {
            eng.phaseLeftSec = (phaseEnd - now) / 1000;
          }
        }
      }
    } else {
      eng.pulseBpm = hasStrap ? Math.round(68 + Math.sin(now / 1800) * 2) : 0;
    }
    emitEngine();
  }, 200);

  function slugify(name) {
    var base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'walker';
    var id = base;
    var n = 2;
    while (findProfile(id)) { id = base + '_' + n; n++; }
    return id;
  }

  var mockStride = {
    appStateJson: function () { return JSON.stringify(buildState()); },
    saveGlobalJson: function (patchJson) {
      var prevLang = doc.global.language || 'fr';
      var patch = safeParse(patchJson, {}) || {};
      for (var k in patch) {
        if (patch.hasOwnProperty(k)) doc.global[k] = patch[k];
      }
      if (doc.global.language !== prevLang && guest.language === prevLang) {
        guest.language = doc.global.language;
      }
      if (doc.global.allowGuest === false && activeId === GUEST_ID) {
        activeId = null;
      }
      saveDoc();
      return JSON.stringify(buildState());
    },
    resetGlobal: function (keepProfiles) {
      if (!keepProfiles && eng.hasActiveSession) return JSON.stringify(buildState());
      doc.global = clone(defaultDoc.global);
      guest = freshGuest();
      if (!keepProfiles) { doc.profiles = []; activeId = null; }
      saveDoc();
      return JSON.stringify(buildState());
    },
    createProfile: function (name, color) {
      var clean = String(name || '').trim().slice(0, 20);
      if (!clean) return JSON.stringify({ ok: false, error: 'invalid_or_duplicate', state: buildState() });
      for (var i = 0; i < doc.profiles.length; i++) {
        if (doc.profiles[i].name.toLowerCase() === clean.toLowerCase()) {
          return JSON.stringify({ ok: false, error: 'invalid_or_duplicate', state: buildState() });
        }
      }
      var p = {
        id: slugify(clean),
        name: clean,
        color: color || PALETTE[doc.profiles.length % PALETTE.length],
        icon: '',
        language: doc.global.language || 'fr',
        unitSystem: 'metric',
        speedMode: 'speed',
        hudId: 'track',
        isGuest: false,
        hr: { source: 'auto', address: '', name: '' },
        workout: { warmupMin: 2, warmupKph: 3.0, cooldownMin: 2 }
      };
      doc.profiles.push(p);
      saveDoc();
      return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
    },
    renameProfile: function (id, newName) {
      var clean = String(newName || '').trim().slice(0, 20);
      var p = findProfile(id);
      if (!p || p.isGuest || !clean) return JSON.stringify({ ok: false, error: 'invalid_or_duplicate', state: buildState() });
      for (var i = 0; i < doc.profiles.length; i++) {
        if (doc.profiles[i].id !== id && doc.profiles[i].name.toLowerCase() === clean.toLowerCase()) {
          return JSON.stringify({ ok: false, error: 'invalid_or_duplicate', state: buildState() });
        }
      }
      p.name = clean;
      saveDoc();
      return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
    },
    deleteProfile: function (id) {
      if (eng.hasActiveSession && activeId === id) {
        return JSON.stringify({ ok: false, error: 'workout_active', state: buildState() });
      }
      var next = [];
      var removed = false;
      for (var i = 0; i < doc.profiles.length; i++) {
        if (doc.profiles[i].id === id) removed = true;
        else next.push(doc.profiles[i]);
      }
      doc.profiles = next;
      if (activeId === id) activeId = null;
      saveDoc();
      return JSON.stringify({ ok: removed, state: buildState() });
    },
    selectProfile: function (id) {
      if (eng.hasActiveSession && activeId && activeId !== id) {
        return JSON.stringify({ ok: false, error: 'cannot_select', state: buildState() });
      }
      var p = findProfile(id);
      if (!p) return JSON.stringify({ ok: false, error: 'cannot_select', state: buildState() });
      activeId = p.id;
      return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
    },
    clearActiveProfile: function (resetGuest) {
      if (eng.hasActiveSession) return JSON.stringify({ ok: false, error: 'workout_active', state: buildState() });
      if (activeId === GUEST_ID && resetGuest) guest = freshGuest();
      activeId = null;
      return JSON.stringify({ ok: true, state: buildState() });
    },
    saveProfileJson: function (id, patchJson) {
      var p = findProfile(id);
      var patch = safeParse(patchJson, null);
      if (!p || !patch) return JSON.stringify({ ok: false, error: 'not_found', state: buildState() });
      if (patch.name !== undefined && !p.isGuest) {
        var nextName = normalizeName(patch.name);
        if (nextName) p.name = nextName;
      }
      if (patch.color !== undefined) p.color = normalizeColor(patch.color, p.color);
      if (patch.icon !== undefined) p.icon = normStr(patch.icon).slice(0, 24);
      if (patch.language !== undefined) p.language = normalizeLanguage(patch.language);
      if (patch.unitSystem !== undefined) p.unitSystem = normalizeUnitSystem(patch.unitSystem);
      if (patch.speedMode !== undefined) p.speedMode = normalizeSpeedMode(patch.speedMode);
      if (patch.hudId !== undefined) p.hudId = normalizeHudId(patch.hudId);
      if (patch.centerView !== undefined) p.centerView = normalizeCenterView(patch.centerView);
      if (patch.hrSource !== undefined) p.hr.source = normalizeHrSource(patch.hrSource);
      if (patch.hrZoneConfig && typeof patch.hrZoneConfig === 'object') {
        var curZc = p.hr.zoneConfig || {};
        var mergedZc = {};
        var keys = ['age', 'maxHrFormula', 'customMaxHr', 'restingHr', 'lthr', 'calculationMethod', 'zoneCount', 'manualBoundsBpm'];
        for (var ki = 0; ki < keys.length; ki++) {
          var k = keys[ki];
          mergedZc[k] = (patch.hrZoneConfig[k] !== undefined) ? patch.hrZoneConfig[k] : curZc[k];
        }
        p.hr.zoneConfig = normalizeHrZoneConfig(mergedZc);
      }
      if (patch.warmupMin != null) {
        var wm = Number(patch.warmupMin);
        if (!isNaN(wm)) p.workout.warmupMin = Math.round(clamp(wm, 0, 5));
      }
      if (patch.warmupKph != null) {
        var wk = Number(patch.warmupKph);
        p.workout.warmupKph = (isFinite(wk) && wk > 0) ? clamp(wk, 1.6, 6.0) : 3.0;
      }
      if (patch.cooldownMin != null) {
        var cm = Number(patch.cooldownMin);
        if (!isNaN(cm)) p.workout.cooldownMin = Math.round(clamp(cm, 0, 5));
      }
      if (patch.hudPrefs && typeof patch.hudPrefs === 'object') {
        p.extensions = mergeHudPrefs(p.extensions, patch.hudPrefs);
      }
      if (!p.isGuest) saveDoc();
      return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
    },
    hrScan: function () {
      clearTimeout(scanTimer);
      scanning = true;
      scanTimer = setTimeout(function () { scanning = false; scanTimer = null; }, 4000);
    },
    hrStopScan: function () {
      clearTimeout(scanTimer);
      scanTimer = null;
      scanning = false;
    },
    hrReconnect: function () { return true; },
    hrFound: function () { return JSON.stringify(fakeStraps); },
    hrPairForProfile: function (id, addr, name) {
      var p = findProfile(id);
      if (!p) return JSON.stringify({ ok: false, state: buildState() });
      mockStride.hrStopScan();
      p.hr.address = addr;
      p.hr.name = name || addr;
      if (p.hr.source === 'grips') p.hr.source = 'auto';
      if (!p.isGuest) saveDoc();
      return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
    },
    hrForgetForProfile: function (id) {
      var p = findProfile(id);
      if (!p) return JSON.stringify({ ok: false, state: buildState() });
      p.hr.address = '';
      p.hr.name = '';
      if (!p.isGuest) saveDoc();
      return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
    },
    hrStatusForProfile: function (id) {
      var p = findProfile(id || activeId);
      var bound = !!(p && activeId === p.id && p.hr.address && p.hr.source !== 'grips');
      return JSON.stringify({
        available: true,
        scanning: scanning,
        connected: bound,
        bpm: bound ? (eng.pulseBpm || 71) : 0,
        battery: bound ? 86 : -1,
        source: p ? p.hr.source : 'auto',
        name: p ? p.hr.name : '',
        address: p ? p.hr.address : ''
      });
    },
    startWorkout: function () {
      if (eng.dmk) return;
      var p = activeProfile() || ensureProfileShape(guest);
      var wMin = p.workout.warmupMin;
      var wKph = p.workout.warmupKph;
      speedSum = 0; incSum = 0; hrSum = 0; hrSampleCount = 0; samples = 0;
      eng.distanceM = 0; eng.elapsedSec = 0; eng.caloriesKcal = 0;
      eng.actualInclinePct = 0; eng.targetInclinePct = 0;
      eng.avgSpeedKph = 0; eng.maxSpeedKph = 0; eng.avgInclinePct = 0; eng.maxInclinePct = 0;
      eng.avgPulseBpm = 0; eng.maxPulseBpm = 0;
      eng.mode = wMin > 0 ? 'warmup' : 'running';
      eng.hasActiveSession = true;
      eng.selectedSpeedKph = wKph;
      eng.targetSpeedKph = wKph;
      eng.ramping = 'warmup';
      countdownUntil = Date.now() + 3000;
      phaseEnd = wMin > 0 ? (countdownUntil + wMin * 60000) : 0;
      eng.phaseLeftSec = wMin * 60;
      emitEngine();
    },
    skipWarmup: function () { if (eng.mode === 'warmup') { eng.mode = 'running'; phaseEnd = 0; eng.phaseLeftSec = 0; eng.ramping = ''; } },
    skipCooldown: function () { if (eng.mode === 'cooldown') { eng.mode = 'summary'; eng.hasActiveSession = false; eng.speedKph = 0; eng.targetSpeedKph = 0; phaseEnd = 0; } },
    pause: function () {
      if (!eng.hasActiveSession) return;
      countdownUntil = 0;
      eng.resumeKph = eng.selectedSpeedKph || 3.0;
      eng.mode = 'paused';
      eng.speedKph = 0; eng.targetSpeedKph = 0; eng.awaitingStart = false; eng.startInSec = 0; eng.ramping = '';
      emitEngine();
    },
    resume: function () {
      if (eng.mode !== 'paused' || eng.dmk) return;
      eng.mode = 'running';
      eng.selectedSpeedKph = eng.resumeKph;
      eng.targetSpeedKph = eng.resumeKph;
      eng.ramping = 'resuming';
      countdownUntil = Date.now() + 3000;
      emitEngine();
    },
    recordSession: function (durationSec, distanceM, mode, hrSnapshotJson) {
      var p = findProfile(activeId);
      if (!p || p.isGuest || (Number(durationSec) || 0) < 10) {
        return JSON.stringify({ ok: false, error: 'ignored', state: buildState() });
      }
      var snap = safeParse(hrSnapshotJson, null);
      if (!p.history) p.history = [];
      p.history.unshift({
        timestampMs: Date.now(),
        durationSec: Math.round(Number(durationSec) || 0),
        distanceM: Number(distanceM) || 0,
        mode: String(mode || 'free'),
        hrMethod: (snap && snap.method) || '',
        hrBoundsBpm: (snap && snap.boundsBpm) || [],
        hrZoneSecs: (snap && snap.zoneSecs) || []
      });
      if (p.history.length > 30) p.history = p.history.slice(0, 30);
      saveDoc();
      return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
    },
    endWorkout: function () {
      var p = activeProfile() || ensureProfileShape(guest);
      var cd = p.workout.cooldownMin;
      if (eng.mode === 'paused' || cd <= 0 || eng.dmk) {
        eng.mode = 'summary'; eng.hasActiveSession = false; eng.speedKph = 0; eng.targetSpeedKph = 0; phaseEnd = 0;
      } else {
        eng.mode = 'cooldown';
        eng.selectedSpeedKph = p.workout.warmupKph;
        eng.targetSpeedKph = p.workout.warmupKph;
        eng.targetInclinePct = 0;
        eng.ramping = 'cooldown';
        phaseEnd = Date.now() + cd * 60000;
        eng.phaseLeftSec = cd * 60;
      }
      emitEngine();
    },
    home: function () {
      eng.mode = 'welcome'; eng.hasActiveSession = false; eng.speedKph = 0; eng.targetSpeedKph = 0;
      countdownUntil = 0; phaseEnd = 0;
      emitEngine();
    },
    speed: function (d) {
      var delta = Number(d);
      if (!isFinite(delta) || delta === 0) return;
      var moving = eng.mode === 'warmup' || eng.mode === 'running' || eng.mode === 'cooldown';
      var base = eng.targetSpeedKph > 0 ? eng.targetSpeedKph : (eng.speedKph > 0 ? eng.speedKph : (eng.selectedSpeedKph > 0 ? eng.selectedSpeedKph : eng.minKph));
      if (eng.awaitingStart || eng.dmk || !moving) {
        mockStride.setSpeed(eng.selectedSpeedKph + delta);
        return;
      }
      var p = activeProfile();
      var imperial = !!(p && p.unitSystem === 'imperial');
      var kmPerMi = 1.609344;
      var rawNext = imperial
        ? (Math.round(((base + delta) / kmPerMi) * 10) / 10) * kmPerMi
        : Math.round((base + delta) * 10) / 10;
      var clamped = clamp(rawNext, eng.minKph, eng.maxKph);
      var rounded = clamp(Math.round(clamped * 100) / 100, eng.minKph, eng.maxKph);
      mockStride.setSpeed(rounded);
    },
    setSpeed: function (k) {
      var v = clamp(Number(k) || eng.minKph, eng.minKph, eng.maxKph);
      eng.selectedSpeedKph = v; eng.targetSpeedKph = v;
    },
    setResumeSpeed: function (k) { eng.resumeKph = clamp(Number(k) || eng.minKph, eng.minKph, eng.maxKph); },
    incline: function (d) { eng.targetInclinePct = clamp(eng.targetInclinePct + Number(d || 0), eng.minGrade, eng.maxGrade); },
    fan: function () { eng.fanLevel = (eng.fanLevel + 1) % 4; },
    ackDmk: function () { eng.dmk = false; eng.boardMode = 1; emitEngine(); },
    wakeState: function () { return 'awake'; },
    wakeBoard: function () {},
    dumpFlightBox: function () { return '/mock/flightbox/sim.jsonl'; },
    dim: function () {},
    quitApp: function () {},
    boardLimits: function () { return JSON.stringify({ minKph: eng.minKph, maxKph: eng.maxKph, minGrade: eng.minGrade, maxGrade: eng.maxGrade }); },
    inspectorJson: function () {
      return JSON.stringify({
        version: '2.0.0-sim', build: 1, commit: 'sim', dirty: false, android: 'Browser',
        usbState: usbState, usbError: '', session: eng.mode, hasActiveSession: eng.hasActiveSession,
        boardOk: eng.boardOk, boardLocked: eng.boardLocked, boardMode: eng.boardMode,
        deviceId: '0x02', dmk: eng.dmk, ramping: eng.ramping,
        speedKph: eng.speedKph, targetSpeedKph: eng.targetSpeedKph,
        actualInclinePct: eng.actualInclinePct, targetInclinePct: eng.targetInclinePct,
        pulseBpm: eng.pulseBpm, minKph: eng.minKph, maxKph: eng.maxKph,
        minGrade: eng.minGrade, maxGrade: eng.maxGrade,
        coreHash: 'browser-sim', engineHash: 'browser-sim', activeProfileId: activeId
      });
    }
  };

  global.Stride = mockStride;
  global.STRIDE_MOCK = {
    isSimulated: true,
    toggleDmk: function () {
      eng.dmk = !eng.dmk;
      if (eng.dmk && eng.hasActiveSession) { eng.mode = 'paused'; eng.speedKph = 0; eng.targetSpeedKph = 0; }
      emitEngine();
    },
    setUsbState: function (s) { usbState = s || 'CONNECTED'; emitEngine(); }
  };
})(window);
