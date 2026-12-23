/* ===========================================================================
   STRIDE Next UI v2 — Core Micro-Utilities (`STRIDE_UTIL`).
   Zero-dependency ES5 helpers shared across core, shell, and HUD plugins.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function nowMs() {
    return (global.performance && typeof global.performance.now === 'function')
      ? global.performance.now()
      : Date.now();
  }

  function safeParse(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

  function stopBubble(e) {
    if (e && e.stopPropagation) e.stopPropagation();
  }

  global.STRIDE_UTIL = {
    clamp: clamp,
    nowMs: nowMs,
    safeParse: safeParse,
    stopBubble: stopBubble
  };
})(window);
