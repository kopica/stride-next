/* ===========================================================================
   STRIDE Next UI v2 — Shared HUD Helpers (EngineState normalizer, Pause &
   3-2-1 Countdown safety overlays, shared HR zone tracker + snapshot,
   common header/controls/presets).
   Matches exact JSON keys from `EngineState.toJson()` in `:engine`.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function clamp(v, lo, hi) {
    return (global.STRIDE_UTIL && global.STRIDE_UTIL.clamp)
      ? global.STRIDE_UTIL.clamp(v, lo, hi)
      : (v < lo ? lo : (v > hi ? hi : v));
  }

  // Write-on-change DOM helpers (avoid redundant Chromium 51 repaints/style invalidations at 5 Hz).
  // Do NOT mix `setClassName` and `toggleClass` on the same DOM element.
  function setText(el, val) {
    if (!el) return;
    var s = (val == null) ? '' : String(val);
    if (el.__scTxt === s) return;
    el.__scTxt = s;
    el.textContent = s;
  }

  function setStyle(el, prop, val) {
    if (!el || !el.style) return;
    var s = (val == null) ? '' : String(val);
    var map = el.__scSty;
    if (!map) { map = {}; el.__scSty = map; }
    if (map[prop] === s) return;
    map[prop] = s;
    el.style[prop] = s;
  }

  function setAttr(el, attr, val) {
    if (!el) return;
    var s = (val == null) ? '' : String(val);
    var map = el.__scAtr;
    if (!map) { map = {}; el.__scAtr = map; }
    if (map[attr] === s) return;
    map[attr] = s;
    el.setAttribute(attr, s);
  }

  function setClassName(el, cls) {
    if (!el) return;
    var s = (cls == null) ? '' : String(cls);
    if (el.__scCls === s) return;
    el.__scCls = s;
    el.className = s;
  }

  function toggleClass(el, cls, on) {
    if (!el || !el.classList) return;
    var b = !!on;
    var map = el.__scTog;
    if (!map) { map = {}; el.__scTog = map; }
    if (map[cls] === b) return;
    map[cls] = b;
    if (b) el.classList.add(cls);
    else el.classList.remove(cls);
  }

  function nowMs() {
    return (global.STRIDE_UTIL && global.STRIDE_UTIL.nowMs)
      ? global.STRIDE_UTIL.nowMs()
      : Date.now();
  }

  function safeParse(raw, fallback) {
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.safeParse) return global.STRIDE_UTIL.safeParse(raw, fallback);
    if (!raw || typeof raw !== 'string') return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

  function stopBubble(e) {
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.stopBubble) global.STRIDE_UTIL.stopBubble(e);
    else if (e && e.stopPropagation) e.stopPropagation();
  }

  function formatMmssPad(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function estimateWatts(speedKph, inclinePct) {
    if (!speedKph || speedKph <= 0.1) return 0;
    var massKg = 70;
    var v = speedKph / 3.6;
    var grade = Math.max(0, Number(inclinePct) || 0) / 100;
    return Math.round(massKg * v * 1.02 + massKg * 9.81 * v * grade);
  }

  function hrZonePosition(hrTracker, bpm, forcedZoneIdx) {
    var zones = hrTracker ? hrTracker.zones : [];
    var bounds = hrTracker ? hrTracker.bounds : [];
    var maxHrRef = hrTracker ? hrTracker.maxHr : 190;
    var n = zones.length;
    if (!n || !bpm || bpm <= 0) return { zi: 0, frac: 0.5, n: n || 1 };
    var zi = (forcedZoneIdx != null && forcedZoneIdx >= 0 && forcedZoneIdx < n)
      ? forcedZoneIdx
      : global.STRIDE_HR_ZONES.zoneIndexForBpm(bpm, bounds);
    var lo = zi === 0
      ? Math.min(bounds[0] - 5, Math.max(35, bounds[0] - 25))
      : bounds[zi - 1];
    var hi = zi === n - 1
      ? Math.max(maxHrRef, bounds[n - 2] + 20)
      : bounds[zi];
    var frac = clamp((bpm - lo) / Math.max(1, hi - lo), 0.06, 0.94);
    return { zi: zi, frac: frac, n: n };
  }

  function hrChartY(hrTracker, bpm, H) {
    var pos = hrZonePosition(hrTracker, bpm, null);
    return H - ((pos.zi + pos.frac) / pos.n) * H;
  }

  function createLongPressGroup() {
    var clears = [];
    function bind(el, onFire, holdMs, moveTolPx) {
      var timer = null;
      var startX = 0;
      var startY = 0;
      var delay = holdMs || 550;
      var tol = moveTolPx || 14;
      var tolSq = tol * tol;
      function clearT() {
        if (timer) { clearTimeout(timer); timer = null; }
      }
      clears.push(clearT);
      function startHold(e) {
        clearT();
        if (e && e.touches && e.touches[0]) {
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
        }
        timer = setTimeout(function () {
          timer = null;
          if (onFire) onFire();
        }, delay);
      }
      function onMove(e) {
        if (!timer || !e || !e.touches || !e.touches[0]) return;
        var dx = e.touches[0].clientX - startX;
        var dy = e.touches[0].clientY - startY;
        if (dx * dx + dy * dy > tolSq) clearT();
      }
      el.addEventListener('touchstart', startHold, { passive: true });
      el.addEventListener('touchmove', onMove, { passive: true });
      el.addEventListener('touchend', clearT);
      el.addEventListener('touchcancel', clearT);
      el.addEventListener('mousedown', startHold);
      el.addEventListener('mouseup', clearT);
      el.addEventListener('mouseleave', clearT);
    }
    function clearAll() {
      for (var i = 0; i < clears.length; i++) {
        try { clears[i](); } catch (e) {}
      }
      clears = [];
    }
    return { bind: bind, clearAll: clearAll };
  }

  function num(a, b, fallback) {
    if (a != null && !isNaN(Number(a))) return Number(a);
    if (b != null && !isNaN(Number(b))) return Number(b);
    return fallback || 0;
  }

  var countdownIsResume = false;

  /** Normalizes `EngineState.toJson()` (and simulator payloads) into one clean shape. */
  function normalize(raw) {
    var s = raw || {};
    var mode = s.mode || 'welcome';
    var rawResume = num(s.resumeKph, null, 0);
    var elapsedSec = num(s.elapsed, s.elapsedSec, 0);
    var ramping = s.ramping || '';
    var awaitingStart = !!s.awaitingStart;

    if (mode === 'paused') {
      countdownIsResume = true;
    } else if (mode === 'welcome' || mode === 'summary' || mode === 'warmup') {
      countdownIsResume = false;
    } else if (awaitingStart) {
      if (isResumingRamp(ramping) || (mode === 'running' && elapsedSec > 0 && ramping !== 'warmup')) {
        countdownIsResume = true;
      }
    } else if (mode === 'running') {
      countdownIsResume = false;
    }

    return {
      mode: mode,
      isMoving: mode === 'warmup' || mode === 'running' || mode === 'cooldown',
      hasActiveSession: mode === 'warmup' || mode === 'running' || mode === 'paused' || mode === 'cooldown',
      speedKph: num(s.speed, s.speedKph, 0),
      targetSpeedKph: num(s.targetSpeed, s.targetSpeedKph, 0),
      selectedSpeedKph: num(s.selectedSpeed, s.selectedSpeedKph, 0),
      inclinePct: num(s.incline, s.actualInclinePct, 0),
      targetInclinePct: num(s.targetIncline, s.targetInclinePct, 0),
      distanceM: num(s.distance, s.distanceM, 0),
      elapsedSec: elapsedSec,
      caloriesKcal: num(s.calories, s.caloriesKcal, 0),
      pulseBpm: Math.round(num(s.pulse, s.pulseBpm, 0)),
      fanLevel: Math.round(num(s.fan, s.fanLevel, 0)),
      dmk: !!s.dmk,
      ramping: ramping,
      isResuming: !!(isResumingRamp(ramping) || (awaitingStart && countdownIsResume)),
      phaseLeftSec: num(s.phaseLeft, s.phaseLeftSec, 0),
      awaitingStart: awaitingStart,
      startInSec: Math.round(num(s.startIn, s.startInSec, 0)),
      resumeKph: rawResume > 0 ? rawResume : num(s.selectedSpeed, s.selectedSpeedKph, 3.0),
      avgSpeedKph: num(s.avgSpeed, s.avgSpeedKph, 0),
      maxSpeedKph: num(s.maxSpeed, s.maxSpeedKph, 0),
      avgInclinePct: num(s.avgIncline, s.avgInclinePct, 0),
      maxInclinePct: num(s.maxIncline, s.maxInclinePct, 0),
      avgPulseBpm: Math.round(num(s.avgPulse, s.avgPulseBpm, 0)),
      maxPulseBpm: Math.round(num(s.maxPulse, s.maxPulseBpm, 0)),
      boardMode: num(s.boardMode, null, -1),
      boardOk: s.boardOk !== false,
      boardLocked: !!s.boardLocked
    };
  }

  function fanLabel(level) {
    if (level === 1) return t('fan_low');
    if (level === 2) return t('fan_medium');
    if (level >= 3) return t('fan_high');
    return t('fan_off');
  }

  function isResumingRamp(ramping) {
    return ramping === 'resuming' || ramping === 'resume';
  }

  function modeBadge(s) {
    if (s.awaitingStart) {
      return { text: (s.isResuming || isResumingRamp(s.ramping)) ? t('mode_resuming') : t('phase_starting'), cls: '' };
    }
    if (s.mode === 'warmup') return { text: t('mode_warmup'), cls: '' };
    if (s.mode === 'cooldown') return { text: t('mode_cooldown'), cls: 'cooldown' };
    if (s.mode === 'paused') return { text: t('mode_paused'), cls: 'paused' };
    if (s.mode === 'running') return { text: t('mode_running'), cls: 'running' };
    return { text: t('mode_ready'), cls: '' };
  }

  function headerHtml(profile, extraLeftHtml) {
    var whoName = (profile && profile.isGuest) ? t('guest_name') : ((profile && profile.name) || t('guest_name'));
    var dotColor = (profile && profile.color) || '#39e0ff';
    return '' +
      '<div class="hud-top">' +
        '<div class="hud-top-l">' +
          '<div class="hud-who"><span class="hud-who-dot" style="background:' + esc(dotColor) + '"></span><span>' + esc(whoName) + '</span></div>' +
          (extraLeftHtml || '') +
        '</div>' +
        '<div class="v2-clock v2-clock-center" data-el="clock"></div>' +
        '<div class="hud-top-r">' +
          '<div class="hud-mode" data-el="mode">' + esc(t('mode_ready')) + '</div>' +
        '</div>' +
      '</div>';
  }

  function updateHeader(els, s, g) {
    setText(els.clock, global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false));
    var mb = modeBadge(s);
    setText(els.mode, mb.text);
    setClassName(els.mode, 'hud-mode' + (mb.cls ? ' ' + mb.cls : ''));
  }

  function updateFan(btnEl, fanLevel) {
    if (!btnEl) return;
    setText(btnEl, t('btn_fan') + ' \u00b7 ' + fanLabel(fanLevel));
    setClassName(btnEl, 'hud-fan-btn' + (fanLevel > 0 ? ' on' : ''));
  }

  function bindControls(root, actions, getProfile, isCooldownFn) {
    function q(name) { return root.querySelector('[data-el="' + name + '"]'); }
    STRIDE_TOUCH.stepper(q('incUp'), function (d) { actions.stepIncline(d); }, 0.5, 1.0);
    STRIDE_TOUCH.stepper(q('incDown'), function (d) { actions.stepIncline(d); }, -0.5, -1.0);
    STRIDE_TOUCH.stepper(q('spdUp'), function (isCoarse) {
      var st = STRIDE_UNITS.speedStepsKph(getProfile());
      actions.stepSpeed(isCoarse ? st.coarse : st.fine);
    }, false, true);
    STRIDE_TOUCH.stepper(q('spdDown'), function (isCoarse) {
      var st = STRIDE_UNITS.speedStepsKph(getProfile());
      actions.stepSpeed(-(isCoarse ? st.coarse : st.fine));
    }, false, true);

    STRIDE_TOUCH.tap(q('spdTap'), function () { actions.toggleSpeedMode(); });
    STRIDE_TOUCH.tap(q('btnFan'), function () { actions.cycleFan(); });
    (STRIDE_TOUCH.tapInstant || STRIDE_TOUCH.tap)(q('btnStop'), function () { actions.pause(); });
    var skipEl = q('phaseSkip');
    if (skipEl) {
      STRIDE_TOUCH.tap(skipEl, function (e) {
        if (e && e.stopPropagation) e.stopPropagation();
        if (isCooldownFn && isCooldownFn()) actions.skipCooldown();
        else actions.skipWarmup();
      });
    }
  }

  /**
   * Shared HR Zone tracker for ALL workout HUDs (Track, Pacer, Studio, future plugins).
   * - Median-5 glitch rejection eliminates isolated optical-watch spikes (zero lag on real climbs)
   * - Dual EMA (tau 4 s fast / tau 18 s slow) distinguishes flat noise (110 <-> 112) from a real trend
   *   * Flat regime (|delta| < 2 bpm): strict +/-2 bpm hysteresis + 4 s dwell (no zone flapping)
   *   * Trend regime (|delta| >= 2 bpm in crossing direction): +/-1 bpm hysteresis + 1.5 s dwell
   * - Display BPM uses fast EMA (tau 2 s) for responsive yet steady readout
   * - Accumulates per-zone seconds & registers `window.STRIDE_HR_SNAPSHOT` for session history
   */
  function createHrTracker(profile) {
    var HZ = global.STRIDE_HR_ZONES;
    var cfg = HZ.normalizeConfig(profile);
    var bounds = HZ.computeBoundsBpm(cfg);
    var maxHr = HZ.effectiveMaxHr(cfg);
    var lang = (profile && profile.language === 'en') ? 'en' : 'fr';
    var zones = HZ.zonesFor(cfg, lang);

    var HR_MEDIAN_N = 5;
    var HR_RAW_SAMPLE_GAP_MS = 900;
    var HR_DROPOUT_RESET_MS = 8000;
    var TAU_DISP_S = 2.0;
    var TAU_FAST_S = 4.0;
    var TAU_SLOW_S = 18.0;
    var TREND_THRESH_BPM = 2.0;
    var ZONE_HYST_FLAT = 2.0;
    var ZONE_HYST_TREND = 1.0;
    var ZONE_DWELL_FLAT_MS = 4000;
    var ZONE_DWELL_TREND_MS = 1500;

    var rawBuf = [];
    var lastRawBpm = 0;
    var lastRawPushAt = 0;
    var emaDisp = 0;
    var emaFast = 0;
    var emaSlow = 0;
    var lastEmaAt = 0;

    var zoneSecs = [0, 0, 0, 0, 0];
    var stableZoneIdx = -1;
    var pendingZoneIdx = -1;
    var pendingZoneSince = 0;
    var lastTickAt = 0;
    var lastHrAt = 0;

    function resetFilter() {
      rawBuf = [];
      lastRawBpm = 0;
      lastRawPushAt = 0;
      emaDisp = 0;
      emaFast = 0;
      emaSlow = 0;
      lastEmaAt = 0;
      stableZoneIdx = -1;
      pendingZoneIdx = -1;
      pendingZoneSince = 0;
    }

    function medianOf(buf) {
      var n = buf.length;
      if (!n) return 0;
      var vals = new Array(n);
      for (var i = 0; i < n; i++) vals[i] = buf[i].bpm;
      vals.sort(function (a, b) { return a - b; });
      var mid = Math.floor(n / 2);
      if (n % 2 === 1) return vals[mid];
      return (vals[mid - 1] + vals[mid]) * 0.5;
    }

    function emaStep(prev, x, dtSec, tauSec) {
      var a = 1 - Math.exp(-dtSec / tauSec);
      return prev + a * (x - prev);
    }

    function pushRawSample(now, bpm) {
      var cutoff = now - HR_DROPOUT_RESET_MS;
      while (rawBuf.length && rawBuf[0].ts < cutoff) rawBuf.shift();
      if (!rawBuf.length || bpm !== lastRawBpm || (now - lastRawPushAt) >= HR_RAW_SAMPLE_GAP_MS) {
        rawBuf.push({ ts: now, bpm: bpm });
        lastRawBpm = bpm;
        lastRawPushAt = now;
        while (rawBuf.length > HR_MEDIAN_N) rawBuf.shift();
      }
    }

    function stabilizeZone(now, smoothBpm, trendDelta) {
      if (!smoothBpm || smoothBpm <= 0 || !zones.length) return -1;
      var maxIdx = zones.length - 1;
      if (stableZoneIdx < 0 || stableZoneIdx > maxIdx) {
        stableZoneIdx = HZ.zoneIndexForBpm(smoothBpm, bounds);
        pendingZoneIdx = -1;
        pendingZoneSince = 0;
        return stableZoneIdx;
      }
      var cand = stableZoneIdx;
      var upHyst = (trendDelta >= TREND_THRESH_BPM) ? ZONE_HYST_TREND : ZONE_HYST_FLAT;
      var dnHyst = (trendDelta <= -TREND_THRESH_BPM) ? ZONE_HYST_TREND : ZONE_HYST_FLAT;
      while (cand < maxIdx && smoothBpm >= bounds[cand] + upHyst) cand++;
      while (cand > 0 && smoothBpm < bounds[cand - 1] - dnHyst) cand--;
      if (cand === stableZoneIdx) {
        pendingZoneIdx = -1;
        pendingZoneSince = 0;
      } else {
        var inTrendDir = (cand > stableZoneIdx && trendDelta >= TREND_THRESH_BPM) ||
                         (cand < stableZoneIdx && trendDelta <= -TREND_THRESH_BPM);
        var dwellMs = inTrendDir ? ZONE_DWELL_TREND_MS : ZONE_DWELL_FLAT_MS;
        if (pendingZoneIdx !== cand) {
          pendingZoneIdx = cand;
          pendingZoneSince = now;
        } else if (now - pendingZoneSince >= dwellMs) {
          stableZoneIdx = cand;
          pendingZoneIdx = -1;
          pendingZoneSince = 0;
        }
      }
      return stableZoneIdx;
    }

    var snapshotFn = function () {
      var secs = [];
      for (var i = 0; i < zones.length; i++) secs.push(Math.round(zoneSecs[i] || 0));
      return {
        method: cfg.calculationMethod || 'PERCENT_MAX',
        boundsBpm: bounds.slice(),
        zoneSecs: secs
      };
    };
    global.STRIDE_HR_SNAPSHOT = snapshotFn;

    return {
      config: cfg,
      bounds: bounds,
      maxHr: maxHr,
      zones: zones,
      zoneSecs: zoneSecs,
      update: function (now, s) {
        var hasHr = s.pulseBpm > 0;
        var cleanBpm = 0;
        var smoothZoneBpm = 0;
        var displayBpm = 0;
        var trendDelta = 0;
        var zIdx = -1;

        if (hasHr) {
          if (lastHrAt > 0 && (now - lastHrAt) > HR_DROPOUT_RESET_MS) {
            resetFilter();
          }
          lastHrAt = now;
          pushRawSample(now, s.pulseBpm);
          cleanBpm = medianOf(rawBuf);
          if (lastEmaAt === 0) {
            emaDisp = cleanBpm;
            emaFast = cleanBpm;
            emaSlow = cleanBpm;
          } else {
            var dtEma = (now - lastEmaAt) / 1000;
            if (dtEma < 0.05) dtEma = 0.05;
            if (dtEma > 2.0) dtEma = 2.0;
            emaDisp = emaStep(emaDisp, cleanBpm, dtEma, TAU_DISP_S);
            emaFast = emaStep(emaFast, cleanBpm, dtEma, TAU_FAST_S);
            emaSlow = emaStep(emaSlow, cleanBpm, dtEma, TAU_SLOW_S);
          }
          lastEmaAt = now;
          trendDelta = emaFast - emaSlow;
          smoothZoneBpm = emaFast;
          displayBpm = Math.round(emaDisp);
          zIdx = stabilizeZone(now, smoothZoneBpm, trendDelta);
        } else {
          pendingZoneIdx = -1;
          pendingZoneSince = 0;
          if (lastHrAt > 0 && (now - lastHrAt) > HR_DROPOUT_RESET_MS) {
            resetFilter();
          }
        }

        if (lastTickAt > 0 && hasHr && zIdx >= 0 && !s.awaitingStart && !s.dmk && s.isMoving) {
          var dtSec = (now - lastTickAt) / 1000;
          if (dtSec > 0 && dtSec < 2) {
            zoneSecs[zIdx] = (zoneSecs[zIdx] || 0) + dtSec;
          }
        }
        lastTickAt = now;

        return {
          hasHr: hasHr,
          cleanBpm: cleanBpm,
          smoothZoneBpm: smoothZoneBpm,
          emaFast: emaFast,
          emaSlow: emaSlow,
          trendDelta: trendDelta,
          displayBpm: displayBpm,
          zIdx: zIdx,
          zoneDef: (hasHr && zIdx >= 0) ? zones[zIdx] : null
        };
      },
      destroy: function () {
        if (global.STRIDE_HR_SNAPSHOT === snapshotFn) {
          global.STRIDE_HR_SNAPSHOT = null;
        }
        resetFilter();
      }
    };
  }

  function resolveTimeWindow(rangeKey, samples, sessionStartAt, nowTs) {
    if (rangeKey === '30m') return { winMin: 30, winMs: 30 * 60000 };
    if (rangeKey === 'all') {
      var originTs = sessionStartAt || nowTs;
      if (samples && samples.length && samples[0].ts < originTs) originTs = samples[0].ts;
      var elapsedMin = Math.max(0, (nowTs - originTs) / 60000);
      var winMin = Math.max(5, Math.ceil(Math.max(0.1, elapsedMin) / 5) * 5);
      return { winMin: winMin, winMs: winMin * 60000 };
    }
    return { winMin: 10, winMs: 10 * 60000 };
  }

  function buildHrSegments(samples, nowTs, winMs, baseGapMs) {
    var segments = [];
    if (!samples || !samples.length) {
      return { segments: segments, count: 0, sum: 0, max: 0 };
    }
    var cutoffTs = nowTs - winMs;
    var gapMs = Math.max(baseGapMs || 16000, winMs * 0.04);
    var curSeg = [];
    var prevTs = 0;
    var lastBefore = null;
    var anchored = false;
    var sum = 0;
    var count = 0;
    var max = 0;

    for (var i = 0; i < samples.length; i++) {
      var smp = samples[i];
      if (smp.ts < cutoffTs) {
        lastBefore = smp;
        continue;
      }
      if (smp.ts > nowTs) continue;
      if (!anchored) {
        anchored = true;
        if (lastBefore && (smp.ts - lastBefore.ts) <= gapMs) {
          var ratio = (cutoffTs - lastBefore.ts) / Math.max(1, smp.ts - lastBefore.ts);
          var edgeBpm = lastBefore.bpm + (smp.bpm - lastBefore.bpm) * ratio;
          curSeg.push({ ts: cutoffTs, bpm: edgeBpm });
          prevTs = cutoffTs;
        }
      }
      if (prevTs > 0 && (smp.ts - prevTs) > gapMs && curSeg.length) {
        segments.push(curSeg);
        curSeg = [];
      }
      curSeg.push({ ts: smp.ts, bpm: smp.bpm });
      prevTs = smp.ts;
      sum += smp.bpm;
      count++;
      if (smp.bpm > max) max = smp.bpm;
    }
    if (curSeg.length) segments.push(curSeg);
    return { segments: segments, count: count, sum: sum, max: max };
  }

  /**
   * Shared HR curve smoothing for ALL HUDs (Studio, Track, future plugins).
   * Zoom-independent (identical responsiveness on 10m / 30m / All):
   * 1) Sliding median filter (default 5 pts; 3 pts near edges) kills watch glitches
   * 2) Zero-phase forward+backward EMA (default tau 4.0 s) preserves 30 s excursions
   * 3) LTTB downsampling (default maxPoints 110) retains true peaks & valleys
   * Returns `[{ ts, v }]`.
   */
  function smoothHrSeries(rawSeg, prop, opts) {
    if (!rawSeg || !rawSeg.length) return [];
    prop = prop || 'bpm';
    opts = opts || {};
    var tauSec = (opts.tauSec != null && opts.tauSec > 0) ? Number(opts.tauSec) : 4.0;
    var medWin = (opts.medianWindow != null && opts.medianWindow >= 3) ? Math.round(Number(opts.medianWindow)) : 5;
    if (medWin % 2 === 0) medWin++;
    var maxPoints = (opts.maxPoints != null && opts.maxPoints >= 10) ? Math.round(Number(opts.maxPoints)) : 110;
    var n = rawSeg.length;

    if (n === 1) return [{ ts: rawSeg[0].ts, v: Number(rawSeg[0][prop]) || 0 }];

    var tsArr = new Array(n);
    var rawVals = new Array(n);
    for (var i = 0; i < n; i++) {
      tsArr[i] = rawSeg[i].ts;
      rawVals[i] = Number(rawSeg[i][prop]) || 0;
    }

    // Pass 1: sliding median filter (5 pts interior, 3 pts at borders)
    var med = new Array(n);
    var half = Math.floor(medWin / 2);
    for (var mi = 0; mi < n; mi++) {
      var lo = mi;
      var hi = mi;
      if (n >= medWin && mi >= half && mi <= n - 1 - half) {
        lo = mi - half;
        hi = mi + half;
      } else if (n >= 3) {
        lo = (mi === 0) ? 0 : ((mi === n - 1) ? n - 3 : mi - 1);
        hi = lo + 2;
      } else {
        med[mi] = rawVals[mi];
        continue;
      }
      var tmp = [];
      for (var k = lo; k <= hi; k++) tmp.push(rawVals[k]);
      tmp.sort(function (a, b) { return a - b; });
      med[mi] = tmp[Math.floor(tmp.length / 2)];
    }

    // Pass 2: zero-phase forward + backward EMA with fixed time constant (s)
    var fwd = new Array(n);
    fwd[0] = med[0];
    for (var fi = 1; fi < n; fi++) {
      var fDt = (tsArr[fi] - tsArr[fi - 1]) / 1000;
      if (fDt < 0.2) fDt = 0.2;
      if (fDt > 10.0) fDt = 10.0;
      var fA = 1 - Math.exp(-fDt / tauSec);
      fwd[fi] = fwd[fi - 1] + fA * (med[fi] - fwd[fi - 1]);
    }
    var outVals = new Array(n);
    outVals[n - 1] = fwd[n - 1];
    for (var bi = n - 2; bi >= 0; bi--) {
      var bDt = (tsArr[bi + 1] - tsArr[bi]) / 1000;
      if (bDt < 0.2) bDt = 0.2;
      if (bDt > 10.0) bDt = 10.0;
      var bA = 1 - Math.exp(-bDt / tauSec);
      outVals[bi] = outVals[bi + 1] + bA * (fwd[bi] - outVals[bi + 1]);
    }

    var pts = new Array(n);
    for (var pi = 0; pi < n; pi++) {
      pts[pi] = { ts: tsArr[pi], v: outVals[pi] };
    }

    // Pass 3: Largest-Triangle-Three-Buckets (LTTB) downsampling
    if (n <= maxPoints) return pts;
    var sampled = [{ ts: pts[0].ts, v: pts[0].v }];
    var bucketSize = (n - 2) / (maxPoints - 2);
    var aIdx = 0;
    for (var si = 0; si < maxPoints - 2; si++) {
      var avgRangeStart = Math.floor((si + 1) * bucketSize) + 1;
      var avgRangeEnd = Math.floor((si + 2) * bucketSize) + 1;
      if (avgRangeEnd >= n) avgRangeEnd = n;
      var avgTs = 0;
      var avgV = 0;
      var avgLen = avgRangeEnd - avgRangeStart;
      for (var ai = avgRangeStart; ai < avgRangeEnd; ai++) {
        avgTs += pts[ai].ts;
        avgV += pts[ai].v;
      }
      if (avgLen > 0) {
        avgTs /= avgLen;
        avgV /= avgLen;
      }

      var rangeOffs = Math.floor(si * bucketSize) + 1;
      var rangeTo = Math.floor((si + 1) * bucketSize) + 1;
      if (rangeTo >= n - 1) rangeTo = n - 1;
      var pATs = pts[aIdx].ts;
      var pAV = pts[aIdx].v;
      var maxArea = -1;
      var nextA = rangeOffs;
      for (var ri = rangeOffs; ri < rangeTo; ri++) {
        var area = Math.abs(
          (pATs - avgTs) * (pts[ri].v - pAV) -
          (pATs - pts[ri].ts) * (avgV - pAV)
        ) * 0.5;
        if (area > maxArea) {
          maxArea = area;
          nextA = ri;
        }
      }
      sampled.push(pts[nextA]);
      aIdx = nextA;
    }
    sampled.push(pts[n - 1]);
    return sampled;
  }

  /**
   * Monotone cubic Hermite spline (Fritsch-Carlson) through exact `(x, y)` points.
   * Zero peak flattening and zero overshoot on flat plateaus or zone boundaries.
   */
  function buildTrendPath(pts) {
    if (!pts || !pts.length) return '';
    var n = pts.length;
    if (n === 1) {
      var p = pts[0];
      return 'M' + Math.max(0, p.x - 2).toFixed(1) + ',' + p.y.toFixed(1) +
        ' L' + p.x.toFixed(1) + ',' + (p.y + 0.06).toFixed(2);
    }
    var minY = pts[0].y;
    var maxY = pts[0].y;
    for (var k = 1; k < n; k++) {
      if (pts[k].y < minY) minY = pts[k].y;
      if (pts[k].y > maxY) maxY = pts[k].y;
    }
    var y0 = (maxY - minY < 0.05) ? (pts[0].y + 0.06) : pts[0].y;
    if (n === 2) {
      return 'M' + pts[0].x.toFixed(1) + ',' + y0.toFixed(2) +
        ' L' + pts[1].x.toFixed(1) + ',' + pts[1].y.toFixed(1);
    }

    var dxs = new Array(n - 1);
    var dys = new Array(n - 1);
    var deltas = new Array(n - 1);
    for (var i = 0; i < n - 1; i++) {
      dxs[i] = pts[i + 1].x - pts[i].x;
      dys[i] = pts[i + 1].y - pts[i].y;
      deltas[i] = (dxs[i] > 1e-6) ? (dys[i] / dxs[i]) : 0;
    }

    var m = new Array(n);
    m[0] = deltas[0];
    m[n - 1] = deltas[n - 2];
    for (var j = 1; j < n - 1; j++) {
      if (deltas[j - 1] * deltas[j] <= 0) m[j] = 0;
      else m[j] = (deltas[j - 1] + deltas[j]) * 0.5;
    }

    for (var s = 0; s < n - 1; s++) {
      if (Math.abs(deltas[s]) < 1e-9) {
        m[s] = 0;
        m[s + 1] = 0;
      } else {
        var alpha = m[s] / deltas[s];
        var beta = m[s + 1] / deltas[s];
        var h = alpha * alpha + beta * beta;
        if (h > 9) {
          var tau = 3 / Math.sqrt(h);
          m[s] = tau * alpha * deltas[s];
          m[s + 1] = tau * beta * deltas[s];
        }
      }
    }

    var d = 'M' + pts[0].x.toFixed(1) + ',' + y0.toFixed(2);
    for (var c = 0; c < n - 1; c++) {
      var dx = dxs[c];
      if (dx <= 1e-6) {
        d += ' L' + pts[c + 1].x.toFixed(1) + ',' + pts[c + 1].y.toFixed(1);
        continue;
      }
      var cp1x = pts[c].x + dx / 3;
      var cp1y = pts[c].y + (m[c] * dx) / 3;
      var cp2x = pts[c + 1].x - dx / 3;
      var cp2y = pts[c + 1].y - (m[c + 1] * dx) / 3;
      d += ' C' + cp1x.toFixed(1) + ',' + cp1y.toFixed(1) +
           ' ' + cp2x.toFixed(1) + ',' + cp2y.toFixed(1) +
           ' ' + pts[c + 1].x.toFixed(1) + ',' + pts[c + 1].y.toFixed(1);
    }
    return d;
  }

  /**
   * Builds reusable Countdown (3-2-1) and Pause overlays inside a mounted HUD root.
   * Ensures every HUD plugin shares identical safety-critical STOP, Resume,
   * adjustable Resume Speed (in person's units), and End Workout behavior.
   */
  function attachOverlays(rootEl, actions) {
    var cdOv = document.createElement('div');
    cdOv.className = 'hud-ov';
    cdOv.innerHTML =
      '<div class="hud-cd-title" data-el="cdTitle"></div>' +
      '<div class="hud-cd-num" data-el="cdNum">3</div>' +
      '<div class="hud-cd-note">' + esc(t('phase_starting_stop')) + '</div>' +
      '<button type="button" class="hud-stop-btn" data-el="cdStop">' + esc(t('btn_stop')) + '</button>';
    rootEl.appendChild(cdOv);

    var pauseOv = document.createElement('div');
    pauseOv.className = 'hud-ov';
    pauseOv.innerHTML =
      '<div class="hud-pause-body">' +
        '<div class="hud-pause-title">' + esc(t('workout_paused')) + '</div>' +
        '<div class="hud-pause-sub" data-el="pauseSub"></div>' +
        '<div class="hud-pause-actions">' +
          '<button type="button" class="v2-btn good" data-el="btnResume">\u25b6 ' + esc(t('btn_resume')) + '</button>' +
          '<button type="button" class="v2-btn warn" data-el="btnEnd">' + esc(t('btn_end_workout')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="hud-resume-box">' +
        '<div class="hud-resume-lbl" data-el="resLbl"></div>' +
        '<div class="hud-resume-row">' +
          '<button type="button" class="hud-step-btn" data-el="resDown">\u2212</button>' +
          '<div class="hud-resume-val" data-el="resVal">0.0</div>' +
          '<button type="button" class="hud-step-btn" data-el="resUp">+</button>' +
        '</div>' +
      '</div>';
    rootEl.appendChild(pauseOv);

    // Cache overlay DOM nodes once (zero querySelector calls at 5 Hz)
    var cdTitleEl = cdOv.querySelector('[data-el="cdTitle"]');
    var cdNumEl = cdOv.querySelector('[data-el="cdNum"]');
    var pauseSubEl = pauseOv.querySelector('[data-el="pauseSub"]');
    var resLblEl = pauseOv.querySelector('[data-el="resLbl"]');
    var resValEl = pauseOv.querySelector('[data-el="resVal"]');

    var lastState = null;
    var lastProfile = null;
    var optimisticResumeKph = null;
    var resumeLockUntil = 0;
    var pauseOpen = false;
    var limits = readBoardLimits(true);

    function adjustResume(sign, isCoarse) {
      if (!pauseOpen || !lastState || !lastProfile) return;
      limits = readBoardLimits(false);
      var steps = STRIDE_UNITS.speedStepsKph(lastProfile);
      var delta = sign * (isCoarse ? steps.coarse : steps.fine);
      var base = (optimisticResumeKph != null && Date.now() < resumeLockUntil)
        ? optimisticResumeKph
        : (lastState.resumeKph || limits.minKph || 1.6);
      var next = base + delta;
      var lo = limits.minKph || 1.6;
      var hi = limits.maxKph || 16.0;
      if (next < lo) next = lo;
      if (next > hi) next = hi;
      optimisticResumeKph = next;
      resumeLockUntil = Date.now() + 500;
      lastState.resumeKph = next;
      actions.setResumeSpeed(next);
      if (resValEl) resValEl.textContent = STRIDE_UNITS.speedNumber(next, lastProfile);
    }

    (STRIDE_TOUCH.tapInstant || STRIDE_TOUCH.tap)(cdOv.querySelector('[data-el="cdStop"]'), function () { actions.pause(); });
    STRIDE_TOUCH.tap(pauseOv.querySelector('[data-el="btnResume"]'), function () { actions.resume(); });
    STRIDE_TOUCH.tap(pauseOv.querySelector('[data-el="btnEnd"]'), function () { actions.endWorkout(); });
    STRIDE_TOUCH.stepper(pauseOv.querySelector('[data-el="resDown"]'), function (c) { adjustResume(-1, c); }, false, true);
    STRIDE_TOUCH.stepper(pauseOv.querySelector('[data-el="resUp"]'), function (c) { adjustResume(1, c); }, false, true);

    return {
      update: function (s, profile) {
        lastState = s;
        lastProfile = profile;
        limits = readBoardLimits(false, s.boardOk);

        if (s.awaitingStart && s.startInSec > 0) {
          setText(cdTitleEl, (s.isResuming || isResumingRamp(s.ramping)) ? t('phase_resuming') : t('phase_starting'));
          setText(cdNumEl, String(s.startInSec));
          toggleClass(cdOv, 'open', true);
        } else {
          toggleClass(cdOv, 'open', false);
        }

        if (s.mode === 'paused' && !s.awaitingStart) {
          var dist = STRIDE_UNITS.distance(s.distanceM, profile);
          setText(pauseSubEl,
            t('belt_stopped') + ' · ' + STRIDE_UNITS.mmss(s.elapsedSec) + ' · ' + dist.value + ' ' + dist.unit);
          setText(resLblEl,
            t('resume_speed_note', { unit: STRIDE_UNITS.speedUnit(profile) }));
          var shownResume = (optimisticResumeKph != null && Date.now() < resumeLockUntil)
            ? optimisticResumeKph
            : s.resumeKph;
          setText(resValEl, STRIDE_UNITS.speedNumber(shownResume, profile));
          pauseOpen = true;
          toggleClass(pauseOv, 'open', true);
        } else {
          if (pauseOpen) {
            pauseOpen = false;
            if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.stopAllSteppers) {
              global.STRIDE_TOUCH.stopAllSteppers();
            }
          }
          optimisticResumeKph = null;
          resumeLockUntil = 0;
          toggleClass(pauseOv, 'open', false);
        }
      }
    };
  }

  var BOARD_LIMITS_TTL_MS = 8000;
  var FAST_LIMITS_WINDOW_MS = 3000;
  var FAST_LIMITS_TTL_MS = 500;
  var cachedBoardLimits = null;
  var cachedBoardLimitsAt = 0;
  var lastLimitsBoardOk = false;
  var fastLimitsUntil = 0;
  var lastLimitsUsbState = '';

  function onUsbState(usbState) {
    if (!usbState || usbState === lastLimitsUsbState) return;
    lastLimitsUsbState = usbState;
    if (usbState === 'CONNECTED') {
      cachedBoardLimitsAt = 0;
      lastLimitsBoardOk = false;
      fastLimitsUntil = Date.now() + FAST_LIMITS_WINDOW_MS;
    }
  }

  /** Reads hardware limits from the bridge with a short cache and instant refresh on USB/boardOk rising edge. */
  function readBoardLimits(force, boardOk) {
    var now = Date.now();
    var becameOk = (boardOk === true && !lastLimitsBoardOk);
    if (boardOk !== undefined) lastLimitsBoardOk = !!boardOk;
    var ttl = (now < fastLimitsUntil) ? FAST_LIMITS_TTL_MS : BOARD_LIMITS_TTL_MS;
    if (!cachedBoardLimits || force || becameOk || (now - cachedBoardLimitsAt >= ttl)) {
      var raw = (global.STRIDE_BRIDGE && global.STRIDE_BRIDGE.boardLimits)
        ? (global.STRIDE_BRIDGE.boardLimits() || {})
        : {};
      var rawMinKph = Number(raw.minKph);
      var minKph = (!isNaN(rawMinKph) && rawMinKph > 0) ? rawMinKph : 1.6;
      var rawMaxKph = Number(raw.maxKph);
      var maxKph = (!isNaN(rawMaxKph) && rawMaxKph > minKph) ? rawMaxKph : Math.max(16.0, minKph + 1);
      var rawMinG = Number(raw.minGrade);
      var minGrade = (raw.minGrade != null && !isNaN(rawMinG)) ? rawMinG : 0.0;
      var rawMaxG = Number(raw.maxGrade);
      var maxGrade = (raw.maxGrade != null && !isNaN(rawMaxG) && rawMaxG > minGrade) ? rawMaxG : (minGrade + 10.0);
      cachedBoardLimits = {
        minKph: minKph,
        maxKph: maxKph,
        minGrade: minGrade,
        maxGrade: maxGrade,
        sig: minKph.toFixed(2) + '|' + maxKph.toFixed(2) + '|' + minGrade.toFixed(2) + '|' + maxGrade.toFixed(2)
      };
      cachedBoardLimitsAt = now;
    }
    return cachedBoardLimits;
  }

  /** Builds dynamic quick-speed buttons strictly inside `[minKph..maxKph]` in the person's units. */
  function buildSpeedPresets(container, profile, actions, limitsOverride) {
    var lim = limitsOverride || readBoardLimits(true);
    var presets = STRIDE_UNITS.quickSpeedPresets(lim.minKph, lim.maxKph, profile);
    container.innerHTML = '';
    var buttons = [];
    for (var i = 0; i < presets.length; i++) {
      (function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'hud-preset-btn';
        b.textContent = item.label;
        b.setAttribute('data-kph', String(item.kph));
        STRIDE_TOUCH.tap(b, function () { actions.setSpeed(item.kph); });
        container.appendChild(b);
        buttons.push({ el: b, kph: item.kph });
      })(presets[i]);
    }
    return buttons;
  }

  function highlightPreset(buttons, selectedKph) {
    for (var i = 0; i < buttons.length; i++) {
      var match = Math.abs(buttons[i].kph - selectedKph) < 0.06;
      toggleClass(buttons[i].el, 'on', match);
    }
  }

  global.STRIDE_HUD_COMMON = {
    normalize: normalize,
    clamp: clamp,
    nowMs: nowMs,
    safeParse: safeParse,
    stopBubble: stopBubble,
    setText: setText,
    setStyle: setStyle,
    setAttr: setAttr,
    setClassName: setClassName,
    toggleClass: toggleClass,
    formatMmssPad: formatMmssPad,
    estimateWatts: estimateWatts,
    hrZonePosition: hrZonePosition,
    hrChartY: hrChartY,
    createLongPressGroup: createLongPressGroup,
    fanLabel: fanLabel,
    modeBadge: modeBadge,
    headerHtml: headerHtml,
    updateHeader: updateHeader,
    updateFan: updateFan,
    bindControls: bindControls,
    createHrTracker: createHrTracker,
    resolveTimeWindow: resolveTimeWindow,
    buildHrSegments: buildHrSegments,
    smoothHrSeries: smoothHrSeries,
    buildTrendPath: buildTrendPath,
    attachOverlays: attachOverlays,
    onUsbState: onUsbState,
    readBoardLimits: readBoardLimits,
    buildSpeedPresets: buildSpeedPresets,
    highlightPreset: highlightPreset
  };
})(window);
