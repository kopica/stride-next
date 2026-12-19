/* ===========================================================================
   STRIDE Next UI v2 — Workout HUD Plugin 1: `track` (Minimalist Apple-style).
   - Elevator ▲ / ▼ triangle steppers above & below Incline and Speed/Pace
   - Live 10-minute SVG area progress charts under Incline (orange) & Speed (cyan)
   - Interactive center: 400 m Track oval <-> Configurable HR Zones (3, 4, or 5)
     * Long-press a zone segment to lock target zone (>10s above -> soft amber pulse)
     * Smooth 300 ms transitions on zone badge, tile border & active segment
     * Bluetooth loss keeps 10-min curve & zone timers visible with greyed cursor
   - Bottom metrics strip including estimated Power (Watts)
   - Clean bottom bar with 2 target bubbles: Selected Speed intentionally kept
     in MPH (even on metric profiles) to match the console's physical quick-speed
     buttons, plus Incline %
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var els = null;
  var overlays = null;
  var trackGeom = null;
  var startedAtStr = '';
  var currentProfile = null;
  var centerMode = 'track'; // 'track' | 'hr' | 'hr_chart'

  // Rolling 10-minute history sampled every 2 seconds (300 points max)
  var SAMPLE_MS = 2000;
  var MAX_SAMPLES = 300;
  var lastSampleAt = 0;
  var lastTickAt = 0;
  var speedSamples = [];
  var inclineSamples = [];
  var hrSamples = [];

  // HR zone state
  var hrConfig = null;
  var zoneDefs = [];
  var zoneBounds = [];
  var maxHrRef = 190;
  var zoneSecs = [0, 0, 0, 0, 0];
  var hrSmoothWindow = []; // { ts, bpm } over last 5 seconds for optical watch smoothing
  var HR_SMOOTH_ZONE_MS = 5000;
  var HR_SMOOTH_DISP_MS = 3000;
  var ZONE_HYST_BPM = 2;
  var ZONE_DWELL_MS = 3000;
  var stableZoneIdx = -1;
  var pendingZoneIdx = -1;
  var pendingZoneSince = 0;
  var lockedZoneIdx = -1;
  var overLockedSince = 0;
  var suppressCenterTapUntil = 0;
  var longPressClears = [];

  var TRI_UP_SVG =
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" stroke="none">' +
      '<path d="M12 6.5 L20.5 17.5 Q21.2 18.5 20 18.5 L4 18.5 Q2.8 18.5 3.5 17.5 Z"/>' +
    '</svg>';

  var TRI_DOWN_SVG =
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" stroke="none">' +
      '<path d="M12 17.5 L20.5 6.5 Q21.2 5.5 20 5.5 L4 5.5 Q2.8 5.5 3.5 6.5 Z"/>' +
    '</svg>';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function resolveHrConfig(profile) {
    var HZ = global.STRIDE_HR_ZONES;
    var cfg = HZ.normalizeConfig(profile);
    var bounds = HZ.computeBoundsBpm(cfg);
    var lang = (profile && profile.language === 'en') ? 'en' : 'fr';
    return {
      config: cfg,
      count: cfg.zoneCount,
      bounds: bounds,
      maxHr: HZ.effectiveMaxHr(cfg),
      zones: HZ.zonesFor(cfg, lang)
    };
  }

  function pushHrSample(now, currentBpm) {
    if (currentBpm > 0) {
      hrSmoothWindow.push({ ts: now, bpm: currentBpm });
    }
    var cutoff = now - HR_SMOOTH_ZONE_MS;
    while (hrSmoothWindow.length && hrSmoothWindow[0].ts < cutoff) {
      hrSmoothWindow.shift();
    }
  }

  function avgHrWindow(now, windowMs, fallbackBpm) {
    if (!hrSmoothWindow.length) return fallbackBpm;
    var cutoff = now - windowMs;
    var sum = 0;
    var cnt = 0;
    for (var i = hrSmoothWindow.length - 1; i >= 0; i--) {
      if (hrSmoothWindow[i].ts < cutoff) break;
      sum += hrSmoothWindow[i].bpm;
      cnt++;
    }
    return cnt > 0 ? (sum / cnt) : fallbackBpm;
  }

  /**
   * Anti-flicker HR zone resolver for optical wrist watches:
   * - Uses 5 s smoothed BPM
   * - Applies +/-2 bpm hysteresis around zone boundaries
   * - Requires 3 s dwell time before switching active zone (first reading locks immediately)
   */
  function stabilizeZoneIndex(now, smoothBpm) {
    if (!smoothBpm || smoothBpm <= 0 || !zoneDefs.length) return -1;
    var maxIdx = zoneDefs.length - 1;
    if (stableZoneIdx < 0 || stableZoneIdx > maxIdx) {
      stableZoneIdx = activeZoneIndex(smoothBpm);
      pendingZoneIdx = -1;
      pendingZoneSince = 0;
      return stableZoneIdx;
    }

    var cand = stableZoneIdx;
    while (cand < maxIdx && smoothBpm >= zoneBounds[cand] + ZONE_HYST_BPM) {
      cand++;
    }
    while (cand > 0 && smoothBpm < zoneBounds[cand - 1] - ZONE_HYST_BPM) {
      cand--;
    }

    if (cand === stableZoneIdx) {
      pendingZoneIdx = -1;
      pendingZoneSince = 0;
    } else {
      if (pendingZoneIdx !== cand) {
        pendingZoneIdx = cand;
        pendingZoneSince = now;
      } else if (now - pendingZoneSince >= ZONE_DWELL_MS) {
        stableZoneIdx = cand;
        pendingZoneIdx = -1;
        pendingZoneSince = 0;
      }
    }
    return stableZoneIdx;
  }

  function estimateWatts(speedKph, inclinePct) {
    if (!speedKph || speedKph <= 0.1) return 0;
    var massKg = 70;
    var v = speedKph / 3.6;
    var grade = Math.max(0, Number(inclinePct) || 0) / 100;
    return Math.round(massKg * v * 1.02 + massKg * 9.81 * v * grade);
  }

  function formatMmssPad(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function activeZoneIndex(bpm) {
    if (!bpm || bpm <= 0) return -1;
    for (var i = 0; i < zoneBounds.length; i++) {
      if (bpm < zoneBounds[i]) return i;
    }
    return zoneDefs.length - 1;
  }

  function hrBarPercent(bpm) {
    if (!bpm || bpm <= 0) return 50;
    var n = zoneDefs.length;
    if (!n) return 50;
    var segW = 100 / n;
    var zIdx = activeZoneIndex(bpm);
    var lo = zIdx === 0 ? Math.max(60, zoneBounds[0] - 22) : zoneBounds[zIdx - 1];
    var hi = zIdx === n - 1 ? Math.max(maxHrRef, zoneBounds[n - 2] + 20) : zoneBounds[zIdx];
    var frac = (bpm - lo) / Math.max(1, hi - lo);
    if (frac < 0.05) frac = 0.05;
    if (frac > 0.95) frac = 0.95;
    return zIdx * segW + frac * segW;
  }

  function updateSparkline(samples, minVal, maxVal, lineEl, areaEl, dotEl, W, H) {
    if (!lineEl) return;
    W = W || 228;
    H = H || 64;
    var padTop = 8;
    var padBot = 6;
    var padX = 5;
    var usableW = W - padX * 2;
    var usableH = H - padTop - padBot;

    var arr = samples.length ? samples : [minVal, minVal];
    if (arr.length === 1) arr = [arr[0], arr[0]];

    var hi = maxVal;
    for (var k = 0; k < arr.length; k++) {
      if (arr[k] > hi) hi = arr[k];
    }
    var span = Math.max(0.5, hi - minVal);

    var pts = [];
    var n = arr.length;
    for (var i = 0; i < n; i++) {
      var x = (n === 1) ? (W - padX) : (padX + (i / (n - 1)) * usableW);
      var norm = (arr[i] - minVal) / span;
      if (norm < 0) norm = 0;
      if (norm > 1) norm = 1;
      var y = padTop + (1 - norm) * usableH;
      pts.push({ x: x, y: y });
    }

    var dLine = 'M' + pts[0].x.toFixed(1) + ',' + pts[0].y.toFixed(1);
    for (var j = 1; j < pts.length; j++) {
      dLine += ' L' + pts[j].x.toFixed(1) + ',' + pts[j].y.toFixed(1);
    }
    var last = pts[pts.length - 1];
    lineEl.setAttribute('d', dLine);
    if (areaEl) {
      var dArea = dLine + ' L' + last.x.toFixed(1) + ',' + H + ' L' + pts[0].x.toFixed(1) + ',' + H + ' Z';
      areaEl.setAttribute('d', dArea);
    }
    if (dotEl) {
      dotEl.setAttribute('cx', last.x.toFixed(1));
      dotEl.setAttribute('cy', last.y.toFixed(1));
    }
  }

  function buildHrChartParts() {
    var n = zoneDefs.length;
    var W = 520;
    var H = 144;
    var bandH = H / Math.max(1, n);
    var bands = '';
    var dividers = '';
    var zLabels = '';
    var gradStops = '';
    var timers = '';
    var pills = '';

    for (var i = 0; i < n; i++) {
      var z = zoneDefs[i];
      // Z1 at bottom (i = 0 -> y = H - bandH), Zn at top (i = n-1 -> y = 0)
      var yTop = H - (i + 1) * bandH;
      bands += '<rect data-hcband="' + i + '" x="0" y="' + yTop.toFixed(2) + '" width="' + W +
        '" height="' + bandH.toFixed(2) + '" fill="' + z.color + '" fill-opacity="0.26"/>';
      var yMid = yTop + bandH * 0.5 + 4;
      zLabels += '<text x="10" y="' + yMid.toFixed(1) + '" fill="' + z.color +
        '" fill-opacity="0.92" font-size="12" font-weight="700" font-family="Helvetica Neue,Arial,sans-serif">Z' + z.z + '</text>';
      var stopPct = n === 1 ? 50 : Math.round((i / (n - 1)) * 100);
      gradStops += '<stop offset="' + stopPct + '%" stop-color="' + z.color + '"/>';

      timers +=
        '<div class="hc-tm" data-hctm="' + i + '">' +
          '<div class="hc-tm-k"><span class="hc-tm-dot" style="background:' + z.color + '"></span>Z' + z.z + '</div>' +
          '<div class="hc-tm-v" data-hctmv="' + i + '">00:00</div>' +
        '</div>';
    }

    // Horizontal divider lines + floating threshold pills at boundaries between zones
    for (var b = 0; b < zoneBounds.length; b++) {
      var yLine = H - (b + 1) * bandH;
      dividers += '<line x1="0" y1="' + yLine.toFixed(2) + '" x2="' + W + '" y2="' + yLine.toFixed(2) +
        '" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>';
      var topPct = (yLine / H) * 100;
      pills += '<div class="hc-bound-pill" data-hcbound="' + b + '" style="top:' + topPct.toFixed(2) + '%">' +
        esc(zoneBounds[b]) + '</div>';
    }

    // Vertical 2-minute grid lines (-8, -6, -4, -2 min)
    var vGrid = '';
    for (var g = 1; g <= 4; g++) {
      var gx = (g / 5) * W;
      vGrid += '<line x1="' + gx.toFixed(1) + '" y1="0" x2="' + gx.toFixed(1) + '" y2="' + H +
        '" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>';
    }

    return {
      bands: bands,
      dividers: dividers,
      vGrid: vGrid,
      zLabels: zLabels,
      gradStops: gradStops,
      timers: timers,
      pills: pills
    };
  }

  function hrChartY(bpm, H) {
    var n = zoneDefs.length;
    if (!n || !bpm || bpm <= 0) return H * 0.5;
    var bandH = H / n;
    var zi = activeZoneIndex(bpm);
    var lo = zi === 0 ? Math.max(55, zoneBounds[0] - 25) : zoneBounds[zi - 1];
    var hi = zi === n - 1 ? Math.max(maxHrRef, zoneBounds[n - 2] + 20) : zoneBounds[zi];
    var frac = (bpm - lo) / Math.max(1, hi - lo);
    if (frac < 0.06) frac = 0.06;
    if (frac > 0.94) frac = 0.94;
    return H - (zi + frac) * bandH;
  }

  function updateHrZoneChart(samples, activeColor, liveBpm, hasHr) {
    if (!els || !els.hcLine) return;
    var W = 520;
    var H = 144;
    if (!samples || !samples.length) {
      els.hcLine.setAttribute('d', '');
      els.hcGlow.setAttribute('d', '');
      els.hcDot.setAttribute('opacity', '0');
      els.hcDotGlow.setAttribute('opacity', '0');
      els.hcDotVal.textContent = '';
      return;
    }

    var arr = samples.length === 1 ? [samples[0], samples[0]] : samples;
    var n = arr.length;
    var xLeft = 4;
    var xRight = W - 10;
    var spanW = xRight - xLeft;
    var pts = [];
    for (var i = 0; i < n; i++) {
      var x = xLeft + (i / (n - 1)) * spanW;
      var y = hrChartY(arr[i], H);
      pts.push({ x: x, y: y });
    }

    // Smooth quadratic curve through midpoints (fast & crisp on Chromium 51)
    var d = 'M' + pts[0].x.toFixed(1) + ',' + pts[0].y.toFixed(1);
    if (pts.length === 2) {
      d += ' L' + pts[1].x.toFixed(1) + ',' + pts[1].y.toFixed(1);
    } else {
      for (var j = 1; j < pts.length - 1; j++) {
        var mx = (pts[j].x + pts[j + 1].x) * 0.5;
        var my = (pts[j].y + pts[j + 1].y) * 0.5;
        d += ' Q' + pts[j].x.toFixed(1) + ',' + pts[j].y.toFixed(1) + ' ' + mx.toFixed(1) + ',' + my.toFixed(1);
      }
      var lastPt = pts[pts.length - 1];
      d += ' L' + lastPt.x.toFixed(1) + ',' + lastPt.y.toFixed(1);
    }

    els.hcGlow.setAttribute('d', d);
    els.hcLine.setAttribute('d', d);

    var endPt = pts[pts.length - 1];
    var dotColor = hasHr ? (activeColor || '#ff9f0a') : '#7d8394';
    els.hcDotGlow.setAttribute('cx', endPt.x.toFixed(1));
    els.hcDotGlow.setAttribute('cy', endPt.y.toFixed(1));
    els.hcDotGlow.setAttribute('fill', dotColor);
    els.hcDotGlow.setAttribute('opacity', hasHr ? '0.35' : '0.15');

    els.hcDot.setAttribute('cx', endPt.x.toFixed(1));
    els.hcDot.setAttribute('cy', endPt.y.toFixed(1));
    els.hcDot.setAttribute('stroke', dotColor);
    els.hcDot.setAttribute('opacity', '1');

    var labelY = endPt.y - 12;
    if (labelY < 16) labelY = endPt.y + 20;
    els.hcDotVal.setAttribute('x', (endPt.x - 2).toFixed(1));
    els.hcDotVal.setAttribute('y', labelY.toFixed(1));
    els.hcDotVal.textContent = hasHr && liveBpm > 0 ? String(liveBpm) : '--';
  }

  function buildHrCardParts() {
    var n = zoneDefs.length;
    var segs = '';
    var lbls = '';
    var boundsHtml = '';
    var timers = '';

    for (var i = 0; i < n; i++) {
      var z = zoneDefs[i];
      segs +=
        '<div class="hz-seg" data-zseg="' + i + '" style="background:' + z.color + '">' +
          '<span class="hz-lock-pin" data-zpin="' + i + '"></span>' +
        '</div>';
      lbls +=
        '<div class="hz-lbl" data-zlbl="' + i + '" style="color:' + z.color + '">' +
          '<span class="hz-lbl-num">' + z.z + '</span>' +
          '<span class="hz-lbl-name" data-zlbln="' + i + '"></span>' +
        '</div>';
      timers +=
        '<div class="hz-tm" data-ztm="' + i + '">' +
          '<div class="hz-tm-k"><span class="hz-tm-dot" style="background:' + z.color + '"></span>Z' + z.z + '</div>' +
          '<div class="hz-tm-track"><div class="hz-tm-fill" data-ztmf="' + i + '" style="background:' + z.color + ';width:0%"></div></div>' +
          '<div class="hz-tm-v" data-ztmv="' + i + '">00:00</div>' +
        '</div>';
    }

    for (var b = 0; b < zoneBounds.length; b++) {
      var leftPct = ((b + 1) / n) * 100;
      boundsHtml +=
        '<div class="hz-bound" data-zbound="' + b + '" style="left:' + leftPct.toFixed(2) + '%">' +
          esc(zoneBounds[b]) +
        '</div>';
    }

    return { segs: segs, lbls: lbls, bounds: boundsHtml, timers: timers };
  }

  function clearAllLongPressTimers() {
    for (var i = 0; i < longPressClears.length; i++) {
      try { longPressClears[i](); } catch (e) {}
    }
    longPressClears = [];
  }

  function bindSegmentLongPress(segEl, idx) {
    var timer = null;
    function clearT() {
      if (timer) { clearTimeout(timer); timer = null; }
    }
    longPressClears.push(clearT);
    function startHold(e) {
      clearT();
      timer = setTimeout(function () {
        timer = null;
        suppressCenterTapUntil = Date.now() + 700;
        lockedZoneIdx = (lockedZoneIdx === idx) ? -1 : idx;
        overLockedSince = 0;
        updateLockedVisuals();
      }, 550);
    }
    segEl.addEventListener('touchstart', startHold, { passive: true });
    segEl.addEventListener('touchmove', clearT, { passive: true });
    segEl.addEventListener('touchend', clearT);
    segEl.addEventListener('touchcancel', clearT);
    segEl.addEventListener('mousedown', startHold);
    segEl.addEventListener('mouseup', clearT);
    segEl.addEventListener('mouseleave', clearT);
  }

  function updateLockedVisuals() {
    if (!els) return;
    var segs = els.hzSegs.querySelectorAll('.hz-seg');
    for (var i = 0; i < segs.length; i++) {
      if (i === lockedZoneIdx) segs[i].classList.add('locked');
      else segs[i].classList.remove('locked');
    }
  }

  function applyCenterMode() {
    if (!els) return;
    var isTrack = centerMode === 'track';
    var isHr = centerMode === 'hr';
    var isChart = centerMode === 'hr_chart';
    els.trackView.style.display = isTrack ? 'flex' : 'none';
    els.hrView.style.display = isHr ? 'flex' : 'none';
    if (els.hrChartView) els.hrChartView.style.display = isChart ? 'flex' : 'none';
    els.centerHint.textContent = isTrack ? t('tap_hr_zones') : (isHr ? t('tap_hr_chart') : t('tap_track'));
    if (isTrack && els.centerStage) {
      els.centerStage.style.borderColor = '';
    }
  }

  function mount(container, actions, ctx) {
    var g = (ctx && ctx.global) || {};
    var p = (ctx && ctx.appState && ctx.appState.activeProfile) || { name: 'Guest', color: '#39e0ff', unitSystem: 'metric', speedMode: 'speed', centerView: 'track' };
    currentProfile = p;
    centerMode = (p.centerView === 'hr' || p.centerView === 'hr_chart') ? p.centerView : 'track';
    speedSamples = [];
    inclineSamples = [];
    hrSamples = [];
    hrSmoothWindow = [];
    stableZoneIdx = -1;
    pendingZoneIdx = -1;
    pendingZoneSince = 0;
    zoneSecs = [0, 0, 0, 0, 0];
    lockedZoneIdx = -1;
    overLockedSince = 0;
    lastSampleAt = 0;
    lastTickAt = 0;

    var cfg = resolveHrConfig(p);
    hrConfig = cfg.config;
    zoneDefs = cfg.zones;
    zoneBounds = cfg.bounds;
    maxHrRef = cfg.maxHr;
    var hzParts = buildHrCardParts();
    var hcParts = buildHrChartParts();

    global.STRIDE_HR_SNAPSHOT = function () {
      var secs = [];
      for (var si = 0; si < zoneDefs.length; si++) secs.push(Math.round(zoneSecs[si] || 0));
      return {
        method: hrConfig ? hrConfig.calculationMethod : 'PERCENT_MAX',
        boundsBpm: zoneBounds.slice(),
        zoneSecs: secs
      };
    };

    startedAtStr = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    trackGeom = STRIDE_TOUCH.track({ straight: 210, radius: 132, cx: 300, cy: 175, squash: 0.9, lapMetres: 400 });

    var outerD = trackGeom.pathD(-12);
    var mainD = trackGeom.pathD(0);
    var innerD = trackGeom.pathD(12);
    var whoName = p.isGuest ? t('guest_name') : p.name;

    var root = document.createElement('div');
    root.className = 'hud-root trk-v3';
    root.innerHTML =
      '<div class="hud-top">' +
        '<div class="hud-top-l">' +
          '<div class="hud-who" style="margin-left:0"><span class="hud-who-dot" style="background:' + esc(p.color || '#39e0ff') + '"></span><span>' + esc(whoName) + '</span></div>' +
          '<div class="hud-start-at">' + esc(t('started_at', { t: startedAtStr })) + '</div>' +
        '</div>' +
        '<div class="v2-clock v2-clock-center" data-el="clock"></div>' +
        '<div class="hud-top-r">' +
          '<div class="hud-mode" data-el="mode">' + esc(t('mode_ready')) + '</div>' +
        '</div>' +
      '</div>' +

      '<div class="trk-main">' +
        /* LEFT COLUMN: INCLINE + ELEVATOR ▲/▼ + ORANGE CHART */
        '<div class="trk-elev-col">' +
          '<button type="button" class="trk-elev-btn inc" data-el="incUp" aria-label="Incline up">' + TRI_UP_SVG + '</button>' +
          '<div class="trk-card">' +
            '<div class="trk-lbl">' + esc(t('incline')) + '</div>' +
            '<div class="trk-num-row">' +
              '<span class="trk-val" data-el="incVal">0.0</span>' +
              '<span class="trk-unit inc">%</span>' +
            '</div>' +
            '<div class="trk-sub" data-el="incSub">' + esc(t('target')) + ' 0.0%</div>' +
            '<div class="trk-chart">' +
              '<svg viewBox="0 0 228 64" preserveAspectRatio="none">' +
                '<defs>' +
                  '<linearGradient id="trkIncGrad" x1="0" y1="0" x2="0" y2="1">' +
                    '<stop offset="0%" stop-color="#ff9f0a" stop-opacity="0.38"/>' +
                    '<stop offset="100%" stop-color="#ff9f0a" stop-opacity="0.02"/>' +
                  '</linearGradient>' +
                '</defs>' +
                '<path data-el="incArea" d="" fill="url(#trkIncGrad)"/>' +
                '<path data-el="incLine" d="" fill="none" stroke="#ff9f0a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
                '<circle data-el="incDot" cx="222" cy="58" r="4" fill="#ff9f0a"/>' +
              '</svg>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="trk-elev-btn inc" data-el="incDown" aria-label="Incline down">' + TRI_DOWN_SVG + '</button>' +
        '</div>' +

        /* CENTER STAGE: CLICKABLE 400m TRACK <-> CONFIGURABLE HR ZONES */
        '<div class="trk-stage trk-stage-v3" data-el="centerTap">' +
          '<div class="trk-track-view" data-el="trackView">' +
            '<svg viewBox="0 0 600 350">' +
              '<path d="' + outerD + '" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="2"></path>' +
              '<path d="' + innerD + '" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="2"></path>' +
              '<path d="' + mainD + '" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="14" stroke-linecap="round"></path>' +
              '<path data-el="progPath" d="' + mainD + '" fill="none" stroke="#32d2ff" stroke-width="14" stroke-linecap="round" pathLength="1000" stroke-dasharray="0 1000"></path>' +
              '<circle data-el="dot" cx="195" cy="56" r="11" fill="#ffffff" stroke="#32d2ff" stroke-width="4"></circle>' +
            '</svg>' +
            '<div class="trk-lap-center">' +
              '<div class="trk-lap-num" data-el="laps">0</div>' +
              '<div class="trk-lap-cap">' + esc(t('laps_cap')) + '</div>' +
            '</div>' +
          '</div>' +

          '<div class="trk-hr-view" data-el="hrView" style="display:none">' +
            '<div class="hz-top">' +
              '<div class="hz-head-l"><span class="hz-heart">\u2665</span><span>' + esc(t('hr_card_title')) + '</span></div>' +
              '<div class="hz-badge" data-el="hzBadge"><span data-el="hzBadgeName">--</span><span class="hz-badge-sep">|</span><span data-el="hzBadgeTime">00:00</span></div>' +
            '</div>' +
            '<div class="hz-hero">' +
              '<div class="hz-bpm-row"><span class="hz-bpm" data-el="hzBpm">--</span><span class="hz-bpm-u">BPM</span></div>' +
              '<div class="hz-pct" data-el="hzPct">--% FC max</div>' +
            '</div>' +
            '<div class="hz-gauge-wrap">' +
              '<div class="hz-marker lost" data-el="hzMarker" style="left:50%">' +
                '<div class="hz-marker-val" data-el="hzMarkerVal">--</div>' +
                '<div class="hz-marker-dot"></div>' +
              '</div>' +
              '<div class="hz-segs" data-el="hzSegs">' + hzParts.segs + '</div>' +
              '<div class="hz-bounds" data-el="hzBounds">' + hzParts.bounds + '</div>' +
              '<div class="hz-lbls" data-el="hzLbls">' + hzParts.lbls + '</div>' +
            '</div>' +
            '<div class="hz-bottom">' +
              '<div class="hz-curve-box">' +
                '<div class="hz-curve-lbl">' + esc(t('last_10_min')) + '</div>' +
                '<svg viewBox="0 0 240 52" preserveAspectRatio="none">' +
                  '<defs>' +
                    '<linearGradient id="hzCurveGrad" x1="0" y1="0" x2="1" y2="0">' +
                      '<stop offset="0%" stop-color="#30d158"/>' +
                      '<stop offset="60%" stop-color="#ff9f0a"/>' +
                      '<stop offset="100%" stop-color="#ff453a"/>' +
                    '</linearGradient>' +
                    '<linearGradient id="hzAreaGrad" x1="0" y1="0" x2="0" y2="1">' +
                      '<stop offset="0%" stop-color="#ff9f0a" stop-opacity="0.28"/>' +
                      '<stop offset="100%" stop-color="#ff9f0a" stop-opacity="0.0"/>' +
                    '</linearGradient>' +
                  '</defs>' +
                  '<path data-el="hzArea" d="" fill="url(#hzAreaGrad)"/>' +
                  '<path data-el="hzLine" d="" fill="none" stroke="url(#hzCurveGrad)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
                '</svg>' +
              '</div>' +
              '<div class="hz-timers" data-el="hzTimers">' + hzParts.timers + '</div>' +
            '</div>' +
          '</div>' +

          '<div class="trk-hc-view" data-el="hrChartView" style="display:none">' +
            '<div class="hc-top">' +
              '<div class="hz-head-l"><span class="hz-heart">\u2665</span><span>' + esc(t('hr_card_title')) + '</span></div>' +
              '<div class="hc-badge" data-el="hcBadge"><span data-el="hcBadgeName">--</span><span class="hz-badge-sep">|</span><span data-el="hcBadgeTime">00:00</span></div>' +
            '</div>' +
            '<div class="hc-mid">' +
              '<div class="hc-hero">' +
                '<div class="hc-bpm-row"><span class="hc-bpm" data-el="hcBpm">--</span><span class="hc-bpm-u">BPM</span></div>' +
                '<div class="hc-pct" data-el="hcPct">--</div>' +
              '</div>' +
              '<div class="hc-timers" data-el="hcTimers">' + hcParts.timers + '</div>' +
            '</div>' +
            '<div class="hc-chart-wrap">' +
              '<div class="hc-chart-lbl">' + esc(t('last_10_min')) + '</div>' +
              '<div class="hc-plot">' +
                '<svg viewBox="0 0 520 144" preserveAspectRatio="none">' +
                  '<defs>' +
                    '<linearGradient id="hcStrokeGrad" x1="0" y1="1" x2="0" y2="0">' +
                      hcParts.gradStops +
                    '</linearGradient>' +
                  '</defs>' +
                  hcParts.bands +
                  hcParts.vGrid +
                  hcParts.dividers +
                  hcParts.zLabels +
                  '<path data-el="hcGlow" d="" fill="none" stroke="url(#hcStrokeGrad)" stroke-width="7" stroke-opacity="0.28" stroke-linecap="round" stroke-linejoin="round"/>' +
                  '<path data-el="hcLine" d="" fill="none" stroke="url(#hcStrokeGrad)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
                  '<circle data-el="hcDotGlow" cx="510" cy="72" r="10" fill="#ff9f0a" opacity="0"/>' +
                  '<circle data-el="hcDot" cx="510" cy="72" r="4.5" fill="#ffffff" stroke="#ff9f0a" stroke-width="2.5" opacity="0"/>' +
                  '<text data-el="hcDotVal" x="508" y="56" text-anchor="end" fill="#ffffff" font-size="16" font-weight="700" font-family="Helvetica Neue,Arial,sans-serif"></text>' +
                '</svg>' +
                '<div class="hc-pills" data-el="hcPills">' + hcParts.pills + '</div>' +
              '</div>' +
              '<div class="hc-axis">' +
                '<span>-10 MIN</span><span>-8 MIN</span><span>-6 MIN</span><span>-4 MIN</span><span>-2 MIN</span><span>' + esc(t('hz_now')) + '</span>' +
              '</div>' +
            '</div>' +
          '</div>' +

          '<div class="trk-center-hint" data-el="centerHint">' + esc(t('tap_hr_zones')) + '</div>' +

          '<div class="trk-phase" data-el="phaseBox">' +
            '<div class="trk-phase-name" data-el="phaseName"></div>' +
            '<div class="trk-phase-clock" data-el="phaseClock">0:00</div>' +
            '<div class="trk-phase-note" data-el="phaseNote"></div>' +
            '<button type="button" class="v2-btn pri trk-phase-skip" data-el="phaseSkip">' + esc(t('btn_skip')) + '</button>' +
          '</div>' +
        '</div>' +

        /* RIGHT COLUMN: SPEED / PACE / BOTH + ELEVATOR ▲/▼ + CYAN CHART */
        '<div class="trk-elev-col">' +
          '<button type="button" class="trk-elev-btn spd" data-el="spdUp" aria-label="Speed up">' + TRI_UP_SVG + '</button>' +
          '<button type="button" class="trk-card tappable" data-el="spdTap">' +
            '<div class="trk-lbl" data-el="spdLbl">' + esc(t('speed')) + '</div>' +
            '<div class="trk-spd-stack" data-el="spdStack">' +
              '<div class="trk-val" data-el="spdVal">0.0</div>' +
              '<div class="trk-unit spd" data-el="spdUnit">km/h</div>' +
            '</div>' +
            '<div class="trk-sub" data-el="spdSub">--:--</div>' +
            '<div class="trk-both-box" data-el="spdBoth" style="display:none">' +
              '<div class="trk-both-row"><span class="trk-both-val" data-el="bothSpd">0.0</span><span class="trk-both-u" data-el="bothSpdU">km/h</span></div>' +
              '<div class="trk-both-row"><span class="trk-both-val pace" data-el="bothPace">--:--</span><span class="trk-both-u" data-el="bothPaceU">min/km</span></div>' +
            '</div>' +
            '<div class="trk-chart">' +
              '<svg viewBox="0 0 228 64" preserveAspectRatio="none">' +
                '<defs>' +
                  '<linearGradient id="trkSpdGrad" x1="0" y1="0" x2="0" y2="1">' +
                    '<stop offset="0%" stop-color="#32d2ff" stop-opacity="0.38"/>' +
                    '<stop offset="100%" stop-color="#32d2ff" stop-opacity="0.02"/>' +
                  '</linearGradient>' +
                '</defs>' +
                '<path data-el="spdArea" d="" fill="url(#trkSpdGrad)"/>' +
                '<path data-el="spdLine" d="" fill="none" stroke="#32d2ff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
                '<circle data-el="spdDot" cx="222" cy="58" r="4" fill="#32d2ff"/>' +
              '</svg>' +
            '</div>' +
          '</button>' +
          '<button type="button" class="trk-elev-btn spd" data-el="spdDown" aria-label="Speed down">' + TRI_DOWN_SVG + '</button>' +
        '</div>' +
      '</div>' +

      /* 4-METRIC STRIP (Temps, Distance, Cardio, Puissance — Calories removed for clean UI) */
      '<div class="trk-strip trk-strip-4">' +
        '<div class="trk-metric"><div class="trk-metric-k">' + esc(t('elapsed')) + '</div><div class="trk-metric-v" data-el="mTime">0:00</div></div>' +
        '<div class="trk-metric"><div class="trk-metric-k">' + esc(t('distance')) + '</div><div class="trk-metric-v"><span data-el="mDist">0.00</span><small data-el="mDistUnit">km</small></div></div>' +
        '<div class="trk-metric hr"><div class="trk-metric-k">\u2665 ' + esc(t('heart_rate')) + '</div><div class="trk-metric-v"><span data-el="mHr">--</span><small>bpm</small></div></div>' +
        '<div class="trk-metric pwr"><div class="trk-metric-k">' + esc(t('power')) + '</div><div class="trk-metric-v"><span data-el="mWatts">0</span><small>W</small></div></div>' +
      '</div>' +

      /* CLEAN BOTTOM BAR: 2 TARGET BUBBLES (CONSOLE MPH MATCHING PHYSICAL KEYS + INCLINE) + FAN + STOP */
      '<div class="hud-bar">' +
        '<div class="trk-targets">' +
          '<div class="trk-target-pill spd">' +
            '<span class="trk-tp-k">' + esc(t('chosen_speed_mph')) + '</span>' +
            '<span class="trk-tp-v" data-el="selMph">0.0 <small>MPH</small></span>' +
          '</div>' +
          '<div class="trk-target-pill inc">' +
            '<span class="trk-tp-k">' + esc(t('chosen_incline')) + '</span>' +
            '<span class="trk-tp-v" data-el="selInc">0.0 <small>%</small></span>' +
          '</div>' +
        '</div>' +
        '<div class="hud-bar-right">' +
          '<button type="button" class="hud-fan-btn" data-el="btnFan"></button>' +
          '<button type="button" class="hud-stop-btn" data-el="btnStop">' + esc(t('btn_stop')) + '</button>' +
        '</div>' +
      '</div>';

    container.appendChild(root);

    function q(name) { return root.querySelector('[data-el="' + name + '"]'); }
    els = {
      clock: q('clock'), mode: q('mode'),
      incVal: q('incVal'), incSub: q('incSub'),
      incLine: q('incLine'), incArea: q('incArea'), incDot: q('incDot'),
      spdLbl: q('spdLbl'), spdStack: q('spdStack'), spdVal: q('spdVal'), spdUnit: q('spdUnit'), spdSub: q('spdSub'),
      spdBoth: q('spdBoth'), bothSpd: q('bothSpd'), bothSpdU: q('bothSpdU'), bothPace: q('bothPace'), bothPaceU: q('bothPaceU'),
      spdLine: q('spdLine'), spdArea: q('spdArea'), spdDot: q('spdDot'),
      centerStage: q('centerTap'),
      trackView: q('trackView'), hrView: q('hrView'), hrChartView: q('hrChartView'), centerHint: q('centerHint'),
      hzBadge: q('hzBadge'), hzBadgeName: q('hzBadgeName'), hzBadgeTime: q('hzBadgeTime'),
      hzBpm: q('hzBpm'), hzPct: q('hzPct'),
      hzMarker: q('hzMarker'), hzMarkerVal: q('hzMarkerVal'),
      hzSegs: q('hzSegs'), hzBounds: q('hzBounds'), hzLbls: q('hzLbls'),
      hzLine: q('hzLine'), hzArea: q('hzArea'), hzTimers: q('hzTimers'),
      hcBadge: q('hcBadge'), hcBadgeName: q('hcBadgeName'), hcBadgeTime: q('hcBadgeTime'),
      hcBpm: q('hcBpm'), hcPct: q('hcPct'), hcTimers: q('hcTimers'), hcPills: q('hcPills'),
      hcGlow: q('hcGlow'), hcLine: q('hcLine'), hcDotGlow: q('hcDotGlow'), hcDot: q('hcDot'), hcDotVal: q('hcDotVal'),
      progPath: q('progPath'), dot: q('dot'), laps: q('laps'),
      phaseBox: q('phaseBox'), phaseName: q('phaseName'), phaseClock: q('phaseClock'), phaseNote: q('phaseNote'),
      mTime: q('mTime'), mDist: q('mDist'), mDistUnit: q('mDistUnit'), mCal: q('mCal'), mHr: q('mHr'), mWatts: q('mWatts'),
      selMph: q('selMph'), selInc: q('selInc'), btnFan: q('btnFan')
    };

    var segNodes = els.hzSegs.querySelectorAll('.hz-seg');
    for (var si = 0; si < segNodes.length; si++) {
      bindSegmentLongPress(segNodes[si], si);
    }

    STRIDE_TOUCH.stepper(q('incUp'), function (d) { actions.stepIncline(d); }, 0.5, 1.0);
    STRIDE_TOUCH.stepper(q('incDown'), function (d) { actions.stepIncline(d); }, -0.5, -1.0);
    STRIDE_TOUCH.stepper(q('spdUp'), function (isCoarse) {
      var st = STRIDE_UNITS.speedStepsKph(currentProfile);
      actions.stepSpeed(isCoarse ? st.coarse : st.fine);
    }, false, true);
    STRIDE_TOUCH.stepper(q('spdDown'), function (isCoarse) {
      var st = STRIDE_UNITS.speedStepsKph(currentProfile);
      actions.stepSpeed(-(isCoarse ? st.coarse : st.fine));
    }, false, true);

    STRIDE_TOUCH.tap(q('spdTap'), function () { actions.toggleSpeedMode(); });
    STRIDE_TOUCH.tap(q('centerTap'), function () {
      if (Date.now() < suppressCenterTapUntil) return;
      if (els.phaseBox && els.phaseBox.classList.contains('open')) return;
      centerMode = (centerMode === 'track') ? 'hr' : (centerMode === 'hr' ? 'hr_chart' : 'track');
      applyCenterMode();
      if (actions && actions.setCenterView) actions.setCenterView(centerMode);
    });
    applyCenterMode();
    STRIDE_TOUCH.tap(q('btnFan'), function () { actions.cycleFan(); });
    (STRIDE_TOUCH.tapInstant || STRIDE_TOUCH.tap)(q('btnStop'), function () { actions.pause(); });
    STRIDE_TOUCH.tap(q('phaseSkip'), function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (els.phaseBox.classList.contains('cooldown')) actions.skipCooldown();
      else actions.skipWarmup();
    });

    updateSparkline([], 0, 12, els.spdLine, els.spdArea, els.spdDot, 228, 64);
    updateSparkline([], 0, 10, els.incLine, els.incArea, els.incDot, 228, 64);
    updateSparkline([], 60, 185, els.hzLine, els.hzArea, null, 240, 52);
    overlays = STRIDE_HUD_COMMON.attachOverlays(root, actions);
  }

  function render(rawState, profile, ctx) {
    if (!els) return;
    currentProfile = profile || currentProfile;
    var s = STRIDE_HUD_COMMON.normalize(rawState);
    var g = (ctx && ctx.global) || {};
    var now = Date.now();

    els.clock.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);

    var mb = STRIDE_HUD_COMMON.modeBadge(s);
    els.mode.textContent = mb.text;
    els.mode.className = 'hud-mode' + (mb.cls ? ' ' + mb.cls : '');

    // Incline
    els.incVal.textContent = s.inclinePct.toFixed(1);
    els.incSub.textContent = t('target') + ' ' + s.targetInclinePct.toFixed(1) + '%';

    // Speed / Pace / Both (2-line value + unit)
    var modeSpd = (profile && profile.speedMode) || 'speed';
    if (modeSpd === 'both') {
      var imp = STRIDE_UNITS.isImperial(profile);
      els.spdLbl.textContent = t('speed') + ' \u00b7 ' + t('pace');
      els.spdStack.style.display = 'none';
      els.spdSub.style.display = 'none';
      els.spdBoth.style.display = 'flex';
      els.bothSpd.textContent = STRIDE_UNITS.speedNumber(s.speedKph, profile);
      els.bothSpdU.textContent = imp ? 'mph' : 'km/h';
      els.bothPace.textContent = STRIDE_UNITS.paceNumber(s.speedKph, profile);
      els.bothPaceU.textContent = imp ? 'min/mi' : 'min/km';
    } else {
      var dsp = STRIDE_UNITS.displaySpeed(s.speedKph, profile);
      els.spdLbl.textContent = dsp.isPace ? t('pace') : t('speed');
      els.spdStack.style.display = 'flex';
      els.spdSub.style.display = '';
      els.spdBoth.style.display = 'none';
      els.spdVal.textContent = dsp.primary;
      els.spdVal.className = 'trk-val' + (dsp.isPace ? ' pace' : '');
      els.spdUnit.textContent = dsp.unit;
      els.spdSub.textContent = dsp.secondary;
    }

    // Accumulate time in stabilized HR zone (5s smoothing + +/-2 bpm hysteresis + 3s dwell)
    var hasHr = s.pulseBpm > 0;
    var smoothZoneBpm = 0;
    var displayBpm = 0;
    var zIdx = -1;
    if (hasHr) {
      pushHrSample(now, s.pulseBpm);
      smoothZoneBpm = avgHrWindow(now, HR_SMOOTH_ZONE_MS, s.pulseBpm);
      displayBpm = Math.round(avgHrWindow(now, HR_SMOOTH_DISP_MS, s.pulseBpm));
      zIdx = stabilizeZoneIndex(now, smoothZoneBpm);
    } else {
      pendingZoneIdx = -1;
      pendingZoneSince = 0;
    }
    if (lastTickAt > 0 && hasHr && zIdx >= 0 && !s.awaitingStart && !s.dmk &&
        (s.mode === 'running' || s.mode === 'warmup' || s.mode === 'cooldown')) {
      var dtSec = (now - lastTickAt) / 1000;
      if (dtSec > 0 && dtSec < 2) {
        zoneSecs[zIdx] = (zoneSecs[zIdx] || 0) + dtSec;
      }
    }
    lastTickAt = now;

    // Sample progress charts every 2 seconds (preserve HR curve on Bluetooth loss)
    if (now - lastSampleAt >= SAMPLE_MS || speedSamples.length === 0) {
      lastSampleAt = now;
      speedSamples.push(s.speedKph);
      inclineSamples.push(s.inclinePct);
      if (speedSamples.length > MAX_SAMPLES) speedSamples.shift();
      if (inclineSamples.length > MAX_SAMPLES) inclineSamples.shift();
      updateSparkline(speedSamples, 0, 14, els.spdLine, els.spdArea, els.spdDot, 228, 64);
      updateSparkline(inclineSamples, 0, 10, els.incLine, els.incArea, els.incDot, 228, 64);

      if (hasHr) {
        hrSamples.push(displayBpm || s.pulseBpm);
        if (hrSamples.length > MAX_SAMPLES) hrSamples.shift();
        updateSparkline(hrSamples, 60, maxHrRef, els.hzLine, els.hzArea, null, 240, 52);
      }
      var curZColor = (hasHr && zIdx >= 0 && zoneDefs[zIdx]) ? zoneDefs[zIdx].color : '#7d8394';
      updateHrZoneChart(hrSamples, curZColor, displayBpm, hasHr);
    }

    // 400 m Track oval & laps
    var laps = trackGeom.laps(s.distanceM);
    var frac = trackGeom.lapFraction(s.distanceM);
    var dash = trackGeom.dashFraction(frac);
    var pt = trackGeom.atFraction(frac);
    els.laps.textContent = String(laps);
    els.progPath.setAttribute('stroke-dasharray', dash.toFixed(1) + ' 1000');
    els.dot.setAttribute('cx', pt.x.toFixed(1));
    els.dot.setAttribute('cy', pt.y.toFixed(1));

    // ---- HR Zones Cards Update (dynamic 3/4/5 zones + 5s smoothing + hysteresis + 3s dwell) ----
    if (hasHr && zIdx >= 0) {
      var zDef = zoneDefs[zIdx];
      var pctRes = global.STRIDE_HR_ZONES.displayPercent(displayBpm, hrConfig, profile && profile.language);
      var badgeLabel = t('hz_zone_prefix') + ' ' + zDef.z + ' \u00b7 ' + zDef.label.toUpperCase();
      var badgeTime = formatMmssPad(zoneSecs[zIdx]);

      els.hzBpm.textContent = String(displayBpm);
      els.hzPct.textContent = pctRes.text;
      els.hzMarker.className = 'hz-marker';
      els.hzMarker.style.left = hrBarPercent(smoothZoneBpm).toFixed(1) + '%';
      els.hzMarkerVal.textContent = String(displayBpm);
      els.hzBadgeName.textContent = badgeLabel;
      els.hzBadgeTime.textContent = badgeTime;
      els.hzBadge.style.borderColor = zDef.color;
      els.hzBadge.style.color = zDef.color;

      if (els.hcBpm) {
        els.hcBpm.textContent = String(displayBpm);
        els.hcPct.textContent = pctRes.text;
        els.hcBadgeName.textContent = badgeLabel;
        els.hcBadgeTime.textContent = badgeTime;
        els.hcBadge.style.borderColor = zDef.color;
        els.hcBadge.style.color = zDef.color;
        els.hcBadge.style.boxShadow = '0 0 18px ' + zDef.color + '44';
      }
      if (centerMode === 'hr' || centerMode === 'hr_chart') {
        els.centerStage.style.borderColor = zDef.color;
      }
    } else {
      // Bluetooth signal lost: show -- and greyed cursor/badge, keep curve & timers visible
      var lostPct = global.STRIDE_HR_ZONES.displayPercent(0, hrConfig, profile && profile.language);
      els.hzBpm.textContent = '--';
      els.hzPct.textContent = '--' + lostPct.suffix;
      els.hzMarker.className = 'hz-marker lost';
      els.hzMarkerVal.textContent = '--';
      els.hzBadgeName.textContent = t('hz_zone_prefix') + ' --';
      els.hzBadgeTime.textContent = '--:--';
      els.hzBadge.style.borderColor = 'rgba(255,255,255,0.16)';
      els.hzBadge.style.color = 'rgba(245,246,248,0.48)';

      if (els.hcBpm) {
        els.hcBpm.textContent = '--';
        els.hcPct.textContent = '--' + lostPct.suffix;
        els.hcBadgeName.textContent = t('hz_zone_prefix') + ' --';
        els.hcBadgeTime.textContent = '--:--';
        els.hcBadge.style.borderColor = 'rgba(255,255,255,0.16)';
        els.hcBadge.style.color = 'rgba(245,246,248,0.48)';
        els.hcBadge.style.boxShadow = 'none';
      }
      if (centerMode === 'hr' || centerMode === 'hr_chart') {
        els.centerStage.style.borderColor = 'rgba(255,255,255,0.12)';
      }
    }

    // Active segment thickness & label highlight (smooth 300ms CSS transition)
    var totalZoneSec = 0;
    for (var zt = 0; zt < zoneDefs.length; zt++) {
      totalZoneSec += (zoneSecs[zt] || 0);
    }
    var segNodes = els.hzSegs.querySelectorAll('.hz-seg');
    var lblNodes = els.hzLbls.querySelectorAll('.hz-lbl');
    var tmNodes = els.hzTimers.querySelectorAll('.hz-tm');
    var hcTmNodes = els.hcTimers ? els.hcTimers.querySelectorAll('.hc-tm') : [];
    var hcBandNodes = els.hrChartView ? els.hrChartView.querySelectorAll('[data-hcband]') : [];
    for (var zi = 0; zi < zoneDefs.length; zi++) {
      var isAct = hasHr && zi === zIdx;
      if (segNodes[zi]) {
        if (isAct) segNodes[zi].classList.add('active');
        else segNodes[zi].classList.remove('active');
      }
      if (lblNodes[zi]) {
        var nameSpan = lblNodes[zi].querySelector('[data-zlbln="' + zi + '"]');
        if (nameSpan) nameSpan.textContent = isAct ? (' ' + zoneDefs[zi].label.toUpperCase()) : '';
        if (isAct) lblNodes[zi].classList.add('active');
        else lblNodes[zi].classList.remove('active');
      }
      var secVal = zoneSecs[zi] || 0;
      var secStr = formatMmssPad(secVal);
      if (tmNodes[zi]) {
        var vEl = tmNodes[zi].querySelector('[data-ztmv="' + zi + '"]');
        var fEl = tmNodes[zi].querySelector('[data-ztmf="' + zi + '"]');
        if (vEl) vEl.textContent = secStr;
        if (fEl) {
          var pctFill = totalZoneSec > 0 ? Math.round((secVal / totalZoneSec) * 100) : 0;
          if (secVal > 0 && pctFill < 6) pctFill = 6;
          fEl.style.width = pctFill + '%';
        }
        if (isAct) {
          tmNodes[zi].classList.add('active');
          if (vEl) vEl.style.color = zoneDefs[zi].color;
        } else {
          tmNodes[zi].classList.remove('active');
          if (vEl) vEl.style.color = '';
        }
      }
      if (hcTmNodes[zi]) {
        var hvEl = hcTmNodes[zi].querySelector('[data-hctmv="' + zi + '"]');
        if (hvEl) {
          hvEl.textContent = secStr;
          hvEl.style.color = isAct ? zoneDefs[zi].color : '';
        }
        if (isAct) hcTmNodes[zi].classList.add('active');
        else hcTmNodes[zi].classList.remove('active');
      }
      if (hcBandNodes[zi]) {
        hcBandNodes[zi].setAttribute('fill-opacity', isAct ? '0.38' : '0.24');
      }
    }

    // Show ONLY the 2 BPM thresholds flanking the active zone (plus locked overshoot warning)
    var boundNodes = els.hzBounds.querySelectorAll('.hz-bound');
    var hcPillNodes = els.hcPills ? els.hcPills.querySelectorAll('.hc-bound-pill') : [];
    var warnBoundIdx = -1;
    if (lockedZoneIdx >= 0 && lockedZoneIdx < zoneBounds.length && hasHr) {
      var upperLimit = zoneBounds[lockedZoneIdx];
      if (smoothZoneBpm >= upperLimit) {
        if (!overLockedSince) overLockedSince = now;
        if (now - overLockedSince >= 10000) warnBoundIdx = lockedZoneIdx;
      } else {
        overLockedSince = 0;
      }
    } else {
      overLockedSince = 0;
    }
    for (var bi = 0; bi < boundNodes.length; bi++) {
      var flanksActive = hasHr && (bi === zIdx - 1 || bi === zIdx);
      var isWarn = bi === warnBoundIdx;
      if (hcPillNodes[bi]) {
        if (flanksActive) hcPillNodes[bi].classList.add('show');
        else hcPillNodes[bi].classList.remove('show');
      }
      boundNodes[bi].style.opacity = (flanksActive || isWarn) ? '1' : '0';
      if (isWarn) boundNodes[bi].classList.add('warn-pulse');
      else boundNodes[bi].classList.remove('warn-pulse');
    }

    // Warm-up / Cool-down phase view
    if ((s.mode === 'warmup' || s.mode === 'cooldown') && !s.awaitingStart && s.phaseLeftSec > 0) {
      var isCd = s.mode === 'cooldown';
      els.phaseBox.className = 'trk-phase open' + (isCd ? ' cooldown' : '');
      els.phaseName.textContent = isCd ? t('phase_cooldown') : t('phase_warmup');
      els.phaseClock.textContent = STRIDE_UNITS.mmss(s.phaseLeftSec);
      els.phaseNote.textContent = isCd ? t('phase_cooldown_skip') : t('phase_warmup_skip');
    } else {
      els.phaseBox.className = 'trk-phase';
    }

    // Bottom 4 metrics + Watts (Calories removed)
    var dist = STRIDE_UNITS.distance(s.distanceM, profile);
    els.mTime.textContent = STRIDE_UNITS.mmss(s.elapsedSec);
    els.mDist.textContent = dist.value;
    els.mDistUnit.textContent = dist.unit;
    els.mHr.textContent = hasHr ? String(s.pulseBpm) : '--';
    els.mWatts.textContent = String(estimateWatts(s.speedKph, s.inclinePct));

    // Bottom 2 target bubbles: Speed is intentionally displayed in MPH (even on metric profiles)
    // so it matches the treadmill console's physical quick-speed buttons (1..10 MPH).
    var selMph = (s.selectedSpeedKph / STRIDE_UNITS.KM_PER_MI).toFixed(1);
    els.selMph.innerHTML = esc(selMph) + ' <small>MPH</small>';
    els.selInc.innerHTML = esc(s.targetInclinePct.toFixed(1)) + ' <small>%</small>';

    // Fan
    els.btnFan.textContent = t('btn_fan') + ' \u00b7 ' + STRIDE_HUD_COMMON.fanLabel(s.fanLevel);
    els.btnFan.className = 'hud-fan-btn' + (s.fanLevel > 0 ? ' on' : '');

    if (overlays) overlays.update(s, profile);
  }

  function unmount() {
    clearAllLongPressTimers();
    if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.stopAllSteppers) {
      global.STRIDE_TOUCH.stopAllSteppers();
    }
    global.STRIDE_HR_SNAPSHOT = null;
    els = null;
    overlays = null;
    trackGeom = null;
    lastSampleAt = 0;
    lastTickAt = 0;
    speedSamples = [];
    inclineSamples = [];
    hrSamples = [];
    hrSmoothWindow = [];
    stableZoneIdx = -1;
    pendingZoneIdx = -1;
    pendingZoneSince = 0;
    zoneSecs = [0, 0, 0, 0, 0];
    lockedZoneIdx = -1;
    overLockedSince = 0;
    suppressCenterTapUntil = 0;
  }

  STRIDE_HUDS.register({
    id: 'track',
    nameKey: 'hud_track_name',
    descKey: 'hud_track_desc',
    theme: 'dark',
    previewHtml:
      '<div class="hud-prev hud-prev-track">' +
        '<div class="hp-col"><div class="hp-bar"></div><div class="hp-bar sm"></div></div>' +
        '<div class="hp-oval"><div class="hp-num">4</div></div>' +
        '<div class="hp-col"><div class="hp-bar hi"></div><div class="hp-bar sm"></div></div>' +
      '</div>',
    mount: mount,
    render: render,
    unmount: unmount
  });
})(window);
