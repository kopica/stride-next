/* ===========================================================================
   STRIDE Next UI v2 — Native Bridge Wrapper + Full PC Browser Simulator.
   - On Android console: calls `window.Stride` (`AppBridge.kt`) cleanly.
   - In a desktop browser (no `window.Stride`): installs a full 5 Hz simulated
     treadmill + localStorage profile store + fake BLE straps so the entire UI
     can be designed and tested without touching hardware.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var GUEST_ID = '__guest__';
  var STORAGE_KEY = 'stride_next_v2_mock';
  var PALETTE = ['#39e0ff', '#5dff9b', '#ff9d3c', '#b388ff', '#ff5c7a', '#ffd54f'];

  function safeParse(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

  function clone(obj) {
    return safeParse(JSON.stringify(obj), null);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // ---------------------------------------------------------------------------
  // Built-in Browser Simulator (installed ONLY when `window.Stride` is absent)
  // ---------------------------------------------------------------------------
  function installBrowserSimulator() {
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
    var samples = 0;

    function findProfile(id) {
      if (id === GUEST_ID) return doc.global.allowGuest ? guest : null;
      for (var i = 0; i < doc.profiles.length; i++) {
        if (doc.profiles[i].id === id) return doc.profiles[i];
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
          if (eng.pulseBpm > 0) hrSum += eng.pulseBpm;
          eng.avgSpeedKph = speedSum / samples;
          eng.maxSpeedKph = Math.max(eng.maxSpeedKph, eng.speedKph);
          eng.avgInclinePct = incSum / samples;
          eng.maxInclinePct = Math.max(eng.maxInclinePct, eng.actualInclinePct);
          if (hrSum > 0) eng.avgPulseBpm = Math.round(hrSum / samples);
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
        var patch = safeParse(patchJson, {}) || {};
        for (var k in patch) {
          if (patch.hasOwnProperty(k)) doc.global[k] = patch[k];
        }
        saveDoc();
        return JSON.stringify(buildState());
      },
      resetGlobal: function (keepProfiles) {
        doc.global = clone(defaultDoc.global);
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
        if (patch.color) p.color = patch.color;
        if (patch.icon !== undefined) p.icon = String(patch.icon || '').slice(0, 24);
        if (patch.language) p.language = patch.language;
        if (patch.unitSystem) p.unitSystem = patch.unitSystem;
        if (patch.speedMode) p.speedMode = patch.speedMode;
        if (patch.hudId) p.hudId = patch.hudId;
        if (patch.centerView) p.centerView = patch.centerView;
        if (patch.hrSource) p.hr.source = patch.hrSource;
        if (patch.hrZoneConfig && typeof patch.hrZoneConfig === 'object') {
          var curZc = p.hr.zoneConfig || {};
          var nextZc = {};
          var keys = ['age', 'maxHrFormula', 'customMaxHr', 'restingHr', 'lthr', 'calculationMethod', 'zoneCount', 'manualBoundsBpm'];
          for (var ki = 0; ki < keys.length; ki++) {
            var k = keys[ki];
            nextZc[k] = (patch.hrZoneConfig[k] !== undefined) ? patch.hrZoneConfig[k] : curZc[k];
          }
          p.hr.zoneConfig = nextZc;
        }
        if (patch.warmupMin != null) p.workout.warmupMin = clamp(Number(patch.warmupMin) || 0, 0, 5);
        if (patch.warmupKph != null) p.workout.warmupKph = clamp(Number(patch.warmupKph) || 3.0, 1.6, 6.0);
        if (patch.cooldownMin != null) p.workout.cooldownMin = clamp(Number(patch.cooldownMin) || 0, 0, 5);
        if (!p.isGuest) saveDoc();
        return JSON.stringify({ ok: true, profile: clone(p), state: buildState() });
      },
      hrScan: function () {
        scanning = true;
        setTimeout(function () { scanning = false; }, 4000);
      },
      hrStopScan: function () { scanning = false; },
      hrReconnect: function () { return true; },
      hrFound: function () { return JSON.stringify(scanning ? fakeStraps : fakeStraps); },
      hrPairForProfile: function (id, addr, name) {
        var p = findProfile(id);
        if (!p) return JSON.stringify({ ok: false, state: buildState() });
        scanning = false;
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
      hrStatus: function () { return mockStride.hrStatusForProfile(activeId); },
      startWorkout: function () {
        if (eng.dmk) return;
        var p = activeProfile() || guest;
        var wMin = p.workout.warmupMin;
        var wKph = p.workout.warmupKph;
        speedSum = 0; incSum = 0; hrSum = 0; samples = 0;
        eng.distanceM = 0; eng.elapsedSec = 0; eng.caloriesKcal = 0;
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
      choose: function () { mockStride.startWorkout(); },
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
        eng.ramping = 'resume';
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
        var p = activeProfile() || guest;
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
      end: function () { mockStride.endWorkout(); },
      home: function () {
        eng.mode = 'welcome'; eng.hasActiveSession = false; eng.speedKph = 0; eng.targetSpeedKph = 0;
        countdownUntil = 0; phaseEnd = 0;
        emitEngine();
      },
      speed: function (d) { mockStride.setSpeed(eng.selectedSpeedKph + Number(d || 0)); },
      setSpeed: function (k) {
        var v = clamp(Number(k) || eng.minKph, eng.minKph, eng.maxKph);
        eng.selectedSpeedKph = v; eng.targetSpeedKph = v;
      },
      setResumeSpeed: function (k) { eng.resumeKph = clamp(Number(k) || eng.minKph, eng.minKph, eng.maxKph); },
      incline: function (d) { eng.targetInclinePct = clamp(eng.targetInclinePct + Number(d || 0), eng.minGrade, eng.maxGrade); },
      fan: function () { eng.fanLevel = (eng.fanLevel + 1) % 4; },
      setFan: function (l) { eng.fanLevel = clamp(Number(l) || 0, 0, 3); },
      ackDmk: function () { eng.dmk = false; eng.boardMode = 1; emitEngine(); },
      wakeState: function () { return 'awake'; },
      wakeBoard: function () {},
      dumpFlightBox: function () { return '/mock/flightbox/sim.jsonl'; },
      dim: function () {},
      quitApp: function () {},
      boardLimits: function () { return JSON.stringify({ minKph: eng.minKph, maxKph: eng.maxKph, minGrade: eng.minGrade, maxGrade: eng.maxGrade }); },
      about: function () { return JSON.stringify({ version: '2.0.0-sim', build: 1, board: 'FitPro Simulator', coreHash: 'browser-sim', engineHash: 'browser-sim', android: 'Browser' }); },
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
      },
      labScenarios: function () { return '{"scenarios":[]}'; },
      labBuild: function () { return '{"version":"2.0.0-sim","commit":"sim","maxTestKph":16}'; },
      labAutostart: function () { return ''; },
      labStartRun: function () { return 'sim-run'; },
      labBegin: function () {},
      labMark: function () {},
      labEnd: function () {},
      labFinish: function () { return '/mock/lab/report.json'; },
      labReports: function () { return '[]'; }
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
  }

  var isSimulated = false;
  if (!global.Stride) {
    isSimulated = true;
    installBrowserSimulator();
  }

  function native() { return global.Stride || {}; }

  function callJson(methodName, args, fallback) {
    try {
      var fn = native()[methodName];
      if (typeof fn !== 'function') return fallback;
      var res = fn.apply(native(), args || []);
      return safeParse(res, fallback);
    } catch (e) {
      return fallback;
    }
  }

  function callVoid(methodName, args) {
    try {
      var fn = native()[methodName];
      if (typeof fn === 'function') return fn.apply(native(), args || []);
    } catch (e) {}
    return '';
  }

  global.STRIDE_BRIDGE = {
    GUEST_ID: GUEST_ID,
    isSimulated: isSimulated,

    // App State & Global
    getAppState: function () { return callJson('appStateJson', [], { global: {}, profiles: [] }); },
    saveGlobal: function (patch) { return callJson('saveGlobalJson', [JSON.stringify(patch || {})], null); },
    resetGlobal: function (keepProfiles) { return callJson('resetGlobal', [keepProfiles !== false], null); },

    // People CRUD
    createProfile: function (name, color) { return callJson('createProfile', [String(name || ''), String(color || '')], { ok: false }); },
    renameProfile: function (id, newName) { return callJson('renameProfile', [String(id || ''), String(newName || '')], { ok: false }); },
    deleteProfile: function (id) { return callJson('deleteProfile', [String(id || '')], { ok: false }); },

    // Active profile & exclusive per-person settings
    selectProfile: function (id) { return callJson('selectProfile', [String(id || '')], { ok: false }); },
    clearActiveProfile: function (resetGuest) { return callJson('clearActiveProfile', [resetGuest !== false], { ok: false }); },
    saveProfile: function (id, patch) { return callJson('saveProfileJson', [String(id || ''), JSON.stringify(patch || {})], { ok: false }); },

    // Personal Heart Rate BLE
    hrScan: function () { callVoid('hrScan'); },
    hrStopScan: function () { callVoid('hrStopScan'); },
    hrReconnect: function (profileId) { return callVoid('hrReconnect', [String(profileId || '')]); },
    hrFound: function () { return callJson('hrFound', [], []); },
    hrPairForProfile: function (profileId, address, name) {
      return callJson('hrPairForProfile', [String(profileId || ''), String(address || ''), String(name || '')], { ok: false });
    },
    hrForgetForProfile: function (profileId) {
      return callJson('hrForgetForProfile', [String(profileId || '')], { ok: false });
    },
    hrStatusForProfile: function (profileId) {
      return callJson('hrStatusForProfile', [String(profileId || '')], { available: false, scanning: false, connected: false, bpm: 0, battery: -1 });
    },

    // Safe Treadmill commands
    startWorkout: function () { callVoid('startWorkout'); },
    skipWarmup: function () { callVoid('skipWarmup'); },
    skipCooldown: function () { callVoid('skipCooldown'); },
    pause: function () { callVoid('pause'); },
    resume: function () { callVoid('resume'); },
    endWorkout: function () { callVoid('endWorkout'); },
    recordSession: function (durationSec, distanceM, mode, hrSnapshotJson) {
      return callJson('recordSession', [Math.round(Number(durationSec) || 0), Number(distanceM) || 0, String(mode || 'free'), String(hrSnapshotJson || '')], { ok: false });
    },
    home: function () { callVoid('home'); },
    stepSpeed: function (deltaKph) { callVoid('speed', [Number(deltaKph) || 0]); },
    setSpeed: function (kph) { callVoid('setSpeed', [Number(kph) || 0]); },
    setResumeSpeed: function (kph) { callVoid('setResumeSpeed', [Number(kph) || 0]); },
    stepIncline: function (deltaPct) { callVoid('incline', [Number(deltaPct) || 0]); },
    cycleFan: function () { callVoid('fan'); },
    setFan: function (level) { callVoid('setFan', [Number(level) || 0]); },
    ackDmk: function () { callVoid('ackDmk'); },
    wakeState: function () { return String(callVoid('wakeState') || 'awake'); },
    wakeBoard: function () { callVoid('wakeBoard'); },
    dim: function (on) { callVoid('dim', [!!on]); },
    quitApp: function () { callVoid('quitApp'); },

    // Diagnostics & Developer Inspector
    boardLimits: function () { return callJson('boardLimits', [], { minKph: 1.6, maxKph: 16, minGrade: 0, maxGrade: 10 }); },
    about: function () { return callJson('about', [], {}); },
    inspector: function () { return callJson('inspectorJson', [], {}); },
    dumpFlightBox: function () { return String(callVoid('dumpFlightBox') || ''); }
  };
})(window);
