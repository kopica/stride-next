/* ===========================================================================
   STRIDE Next UI v2 — Native Bridge Wrapper (`STRIDE_BRIDGE`).
   Calls `window.Stride` (`AppBridge.kt`) on Android, or the optional
   desktop browser simulator (`core/bridge-sim.js`) when previewing on PC.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var GUEST_ID = '__guest__';

  function safeParse(raw, fallback) {
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.safeParse) return global.STRIDE_UTIL.safeParse(raw, fallback);
    if (!raw || typeof raw !== 'string') return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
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
    isSimulated: !!(global.STRIDE_MOCK && global.STRIDE_MOCK.isSimulated),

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
    setIncline: function (gradePct) { callVoid('setIncline', [Number(gradePct) || 0]); },
    cycleFan: function () { callVoid('fan'); },
    ackDmk: function () { callVoid('ackDmk'); },
    wakeState: function () { return String(callVoid('wakeState') || 'awake'); },
    wakeBoard: function () { callVoid('wakeBoard'); },
    dim: function (on) { callVoid('dim', [!!on]); },
    quitApp: function () { callVoid('quitApp'); },

    // Diagnostics & Developer Inspector
    boardLimits: function () { return callJson('boardLimits', [], { minKph: 1.6, maxKph: 19, minGrade: -3, maxGrade: 12 }); },
    inspector: function () { return callJson('inspectorJson', [], {}); },
    recentLogs: function (limit, filter) {
      return callJson('recentLogsJson', [Number(limit) || 60, String(filter || 'ALL')], { path: '', lines: [] });
    },
    dumpFlightBox: function () { return String(callVoid('dumpFlightBox') || ''); }
  };
})(window);
