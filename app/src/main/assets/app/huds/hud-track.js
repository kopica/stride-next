/* ===========================================================================
   STRIDE Next UI v2 — Workout HUD Plugin 1: `track` (Minimalist Apple-style).
   - Elevator ▲ / ▼ triangle steppers above & below Incline and Speed/Pace
   - Live 10-minute SVG area progress charts under Incline (orange) & Speed (cyan)
   - Interactive center: 400 m Track oval <-> HR Zones bar <-> 10-min HR Curve
     * Long-press a zone segment to lock target zone (>10s above -> amber pulse)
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
  var cache = null;
  var overlays = null;
  var hrTracker = null;
  var trackGeom = null;
  var currentProfile = null;
  var centerMode = 'track'; // 'track' | 'hr' | 'hr_chart'
  var boardMinGrade = 0;

  // Rolling 10-minute history for side/sparkline charts (300 points max)
  // Full session HR history kept for 10m / 30m / all hr_chart (up to 6 hours)
  var SAMPLE_MS = 2000;
  var MAX_SAMPLES = 300;
  var HR_SPARK_WINDOW_MS = 10 * 60 * 1000;
  var MAX_HR_SAMPLES = 10800;
  var HR_GAP_MS = 16000;
  var HC_SVG_W = 520;
  var HC_SVG_H = 220;
  var lastSampleAt = 0;
  var sessionStartAt = 0;
  var hcRange = '10m'; // '10m' | '30m' | 'all'
  var ignoreCenterTapUntil = 0;
  var speedSamples = [];
  var inclineSamples = [];
  var hrSamples = []; // { ts, bpm } full session history

  var BRIGHT_ZONE_MAP = {
    '#38bdf8': '#38BDF8',
    '#10b981': '#34D399',
    '#f59e0b': '#FBBF24',
    '#f97316': '#FB923C',
    '#ef4444': '#F87171'
  };

  function brightZoneColor(hex) {
    var key = String(hex || '').toLowerCase();
    return BRIGHT_ZONE_MAP[key] || hex || '#38BDF8';
  }

  // HR zone state
  var lockedZoneIdx = -1;
  var overLockedSince = 0;
  var longPressConsumed = false;
  var longPressClears = [];
  var lastRenderArgs = null;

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

  /**
   * Computes normalized position `(zi, frac)` inside the configured HR zones.
   * When `forcedZoneIdx` is provided, keeps `frac` clamped within that stabilized zone
   * so marker & active zone never disagree during hysteresis/3s dwell.
   */
  function hrZonePosition(bpm, forcedZoneIdx) {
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
    var frac = (bpm - lo) / Math.max(1, hi - lo);
    if (frac < 0.06) frac = 0.06;
    if (frac > 0.94) frac = 0.94;
    return { zi: zi, frac: frac, n: n };
  }

  function hrBarPercent(bpm, forcedZoneIdx) {
    var pos = hrZonePosition(bpm, forcedZoneIdx);
    return ((pos.zi + pos.frac) / pos.n) * 100;
  }

  function hrChartY(bpm, H) {
    var pos = hrZonePosition(bpm, null);
    return H - ((pos.zi + pos.frac) / pos.n) * H;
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

    if (!samples || !samples.length) {
      if (dotEl) {
        var baseY = (padTop + usableH).toFixed(1);
        lineEl.setAttribute('d', 'M' + padX + ',' + baseY + ' L' + (W - padX) + ',' + baseY);
        if (areaEl) areaEl.setAttribute('d', '');
        dotEl.setAttribute('cx', (W - padX).toFixed(1));
        dotEl.setAttribute('cy', baseY);
      } else {
        lineEl.setAttribute('d', '');
        if (areaEl) areaEl.setAttribute('d', '');
      }
      return;
    }

    var arr = samples.length === 1 ? [samples[0], samples[0]] : samples;
    var lo = minVal;
    var hi = maxVal;
    for (var k = 0; k < arr.length; k++) {
      if (arr[k] < lo) lo = arr[k];
      if (arr[k] > hi) hi = arr[k];
    }
    var span = Math.max(0.5, hi - lo);

    var pts = [];
    var n = arr.length;
    for (var i = 0; i < n; i++) {
      var x = padX + (i / (n - 1)) * usableW;
      var norm = (arr[i] - lo) / span;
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
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    var n = zones.length;
    var W = HC_SVG_W;
    var H = HC_SVG_H;
    var bandH = H / Math.max(1, n);
    var bands = '';
    var locks = '';
    var dividers = '';
    var zRows = '';
    var lockTags = '';
    var gradStops = '';
    var pills = '';
    var elevTicks = '';

    for (var i = 0; i < n; i++) {
      var z = zones[i];
      var yTop = H - (i + 1) * bandH;
      bands += '<rect data-hcband="' + i + '" x="0" y="' + yTop.toFixed(2) + '" width="' + W +
        '" height="' + bandH.toFixed(2) + '" fill="' + z.color + '" fill-opacity="0.10"/>';
      locks += '<rect data-hclock="' + i + '" x="1.5" y="' + (yTop + 1.5).toFixed(2) + '" width="' + (W - 3) +
        '" height="' + Math.max(2, bandH - 3).toFixed(2) + '" fill="none" stroke="' + z.color +
        '" stroke-width="1.5" stroke-dasharray="6 4" opacity="0"/>';

      var midPct = (((yTop + bandH * 0.5) / H) * 100).toFixed(2);
      zRows +=
        '<div class="hc-zrow" data-hczrow="' + i + '" style="top:' + midPct + '%">' +
          '<span class="hc-zdot" style="background:' + z.color + '"></span>' +
          '<span class="hc-zname" style="color:' + z.color + '">Z' + z.z + '</span>' +
          '<span class="hc-ztime" data-hctmv="' + i + '">00:00</span>' +
        '</div>';
      lockTags += '<div class="hc-lock-tag" data-hclocktxt="' + i + '" style="top:' + midPct + '%;color:' + z.color + '">\u25cf ' + esc(t('hc_locked_tag')) + '</div>';

      // Stepped userSpaceOnUse gradient stops so every point matches its exact zone band color
      var strokeCol = brightZoneColor(z.color);
      var s0 = (i / Math.max(1, n)) * 100 + (i === 0 ? 0 : 1.2);
      var s1 = ((i + 1) / Math.max(1, n)) * 100 - (i === n - 1 ? 0 : 1.2);
      gradStops += '<stop offset="' + s0.toFixed(2) + '%" stop-color="' + strokeCol + '"/>';
      gradStops += '<stop offset="' + s1.toFixed(2) + '%" stop-color="' + strokeCol + '"/>';
    }

    for (var b = 0; b < bounds.length; b++) {
      var yLine = H - (b + 1) * bandH;
      dividers += '<line x1="0" y1="' + yLine.toFixed(2) + '" x2="' + W + '" y2="' + yLine.toFixed(2) +
        '" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>';
      var topPct = ((yLine / H) * 100).toFixed(2);
      pills += '<div class="hc-bound-pill" data-hcbound="' + b + '" style="top:' + topPct + '%">' +
        esc(bounds[b]) + '</div>';
      elevTicks += '<div class="hc-elev-tick" style="top:' + topPct + '%"></div>';
    }

    var vGrid = '';
    for (var g = 1; g <= 4; g++) {
      var gx = (g / 5) * W;
      vGrid += '<line x1="' + gx.toFixed(1) + '" y1="0" x2="' + gx.toFixed(1) + '" y2="' + H +
        '" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>';
    }

    return {
      bands: bands,
      locks: locks,
      dividers: dividers,
      vGrid: vGrid,
      zRows: zRows,
      lockTags: lockTags,
      gradStops: gradStops,
      pills: pills,
      elevTicks: elevTicks
    };
  }

  function resolveHcWindow(samples, nowTs) {
    if (hcRange === '30m') {
      return { winMin: 30, winMs: 30 * 60000, title: t('last_30_min') };
    }
    if (hcRange === 'all') {
      var originTs = sessionStartAt || nowTs;
      if (samples && samples.length && samples[0].ts < originTs) originTs = samples[0].ts;
      var elapsedMin = Math.max(0, (nowTs - originTs) / 60000);
      var winMin = Math.max(5, Math.ceil(Math.max(0.1, elapsedMin) / 5) * 5);
      return { winMin: winMin, winMs: winMin * 60000, title: t('hc_full_session') };
    }
    return { winMin: 10, winMs: 10 * 60000, title: t('last_10_min') };
  }

  function syncHcHeaderAndAxis(winInfo) {
    if (!els || !cache) return;
    if (els.hcChartLbl) els.hcChartLbl.textContent = winInfo.title;
    var stepMin = winInfo.winMin / 5;
    for (var k = 0; k < cache.hcAxisSpans.length; k++) {
      if (k < 5) {
        cache.hcAxisSpans[k].textContent = '-' + ((5 - k) * stepMin) + ' MIN';
      } else {
        cache.hcAxisSpans[k].textContent = t('hc_now_short');
      }
    }
    for (var r = 0; r < cache.hcRangeBtns.length; r++) {
      var btn = cache.hcRangeBtns[r];
      if (btn.getAttribute('data-hcrange') === hcRange) btn.classList.add('on');
      else btn.classList.remove('on');
    }
  }

  function smoothSegmentBuckets(rawSeg, winMs) {
    if (!rawSeg || !rawSeg.length) return [];
    if (rawSeg.length === 1) return [{ ts: rawSeg[0].ts, bpm: rawSeg[0].bpm }];
    var bucketMs = Math.max(6000, Math.round(winMs / 60));
    var buckets = [];
    var curIdx = -1;
    var sumTs = 0;
    var sumBpm = 0;
    var cnt = 0;
    var t0 = rawSeg[0].ts;

    for (var i = 0; i < rawSeg.length; i++) {
      var smp = rawSeg[i];
      var bi = Math.floor((smp.ts - t0) / bucketMs);
      if (bi !== curIdx) {
        if (cnt > 0) buckets.push({ ts: sumTs / cnt, bpm: sumBpm / cnt });
        curIdx = bi;
        sumTs = smp.ts;
        sumBpm = smp.bpm;
        cnt = 1;
      } else {
        sumTs += smp.ts;
        sumBpm += smp.bpm;
        cnt++;
      }
    }
    if (cnt > 0) buckets.push({ ts: sumTs / cnt, bpm: sumBpm / cnt });

    var m = buckets.length;
    buckets[0].ts = rawSeg[0].ts;
    buckets[m - 1].ts = rawSeg[rawSeg.length - 1].ts;

    if (m >= 3) {
      var vals = new Array(m);
      for (var vi = 0; vi < m; vi++) vals[vi] = buckets[vi].bpm;
      for (var pass = 0; pass < 4; pass++) {
        var next = new Array(m);
        next[0] = 0.75 * vals[0] + 0.25 * vals[1];
        for (var j = 1; j < m - 1; j++) {
          next[j] = 0.25 * vals[j - 1] + 0.5 * vals[j] + 0.25 * vals[j + 1];
        }
        next[m - 1] = 0.30 * vals[m - 2] + 0.70 * vals[m - 1];
        vals = next;
      }
      for (var vo = 0; vo < m; vo++) buckets[vo].bpm = vals[vo];
    }
    return buckets;
  }

  function buildSmoothSubpath(pts) {
    if (!pts.length) return '';
    if (pts.length === 1) {
      var p = pts[0];
      return 'M' + Math.max(0, p.x - 2).toFixed(1) + ',' + p.y.toFixed(1) +
        ' L' + p.x.toFixed(1) + ',' + (p.y + 0.06).toFixed(2);
    }
    var minY = pts[0].y;
    var maxY = pts[0].y;
    for (var k = 1; k < pts.length; k++) {
      if (pts[k].y < minY) minY = pts[k].y;
      if (pts[k].y > maxY) maxY = pts[k].y;
    }
    var y0 = (maxY - minY < 0.05) ? (pts[0].y + 0.06) : pts[0].y;
    var d = 'M' + pts[0].x.toFixed(1) + ',' + y0.toFixed(2);
    if (pts.length === 2) {
      return d + ' L' + pts[1].x.toFixed(1) + ',' + pts[1].y.toFixed(1);
    }
    for (var j = 1; j < pts.length - 1; j++) {
      var mx = (pts[j].x + pts[j + 1].x) * 0.5;
      var my = (pts[j].y + pts[j + 1].y) * 0.5;
      d += ' Q' + pts[j].x.toFixed(1) + ',' + pts[j].y.toFixed(1) + ' ' + mx.toFixed(1) + ',' + my.toFixed(1);
    }
    var lastPt = pts[pts.length - 1];
    return d + ' L' + lastPt.x.toFixed(1) + ',' + lastPt.y.toFixed(1);
  }

  function updateHrZoneChart(samples, nowTs) {
    if (!els || !els.hcLine) return;
    var winInfo = resolveHcWindow(samples, nowTs);
    syncHcHeaderAndAxis(winInfo);

    if (!samples || !samples.length) {
      els.hcLine.setAttribute('d', '');
      els.hcGlow.setAttribute('d', '');
      if (els.hcStats) els.hcStats.textContent = '';
      return;
    }

    var W = HC_SVG_W;
    var H = HC_SVG_H;
    var winMs = winInfo.winMs;
    var cutoffTs = nowTs - winMs;
    var gapThresholdMs = Math.max(HR_GAP_MS, winMs * 0.04);

    var rawSegments = [];
    var curSeg = [];
    var prevTs = 0;
    var lastBefore = null;
    var firstAnchorChecked = false;
    var sumBpm = 0;
    var cntBpm = 0;
    var maxBpm = 0;

    for (var i = 0; i < samples.length; i++) {
      var smp = samples[i];
      if (smp.ts < cutoffTs) {
        lastBefore = smp;
        continue;
      }
      if (smp.ts > nowTs) continue;

      if (!firstAnchorChecked) {
        firstAnchorChecked = true;
        if (lastBefore && (smp.ts - lastBefore.ts) <= gapThresholdMs) {
          var ratio = (cutoffTs - lastBefore.ts) / Math.max(1, smp.ts - lastBefore.ts);
          var edgeBpm = lastBefore.bpm + (smp.bpm - lastBefore.bpm) * ratio;
          curSeg.push({ ts: cutoffTs, bpm: edgeBpm });
          prevTs = cutoffTs;
        }
      }

      if (prevTs > 0 && (smp.ts - prevTs) > gapThresholdMs && curSeg.length) {
        rawSegments.push(curSeg);
        curSeg = [];
      }
      curSeg.push({ ts: smp.ts, bpm: smp.bpm });
      prevTs = smp.ts;
      sumBpm += smp.bpm;
      cntBpm++;
      if (smp.bpm > maxBpm) maxBpm = smp.bpm;
    }
    if (curSeg.length) rawSegments.push(curSeg);

    if (!cntBpm || !rawSegments.length) {
      els.hcLine.setAttribute('d', '');
      els.hcGlow.setAttribute('d', '');
      if (els.hcStats) els.hcStats.textContent = '';
      return;
    }

    var dParts = [];
    for (var sIdx = 0; sIdx < rawSegments.length; sIdx++) {
      var smoothed = smoothSegmentBuckets(rawSegments[sIdx], winMs);
      var pts = [];
      for (var pIdx = 0; pIdx < smoothed.length; pIdx++) {
        var b = smoothed[pIdx];
        var ageMs = nowTs - b.ts;
        if (ageMs < 0) ageMs = 0;
        if (ageMs > winMs) ageMs = winMs;
        pts.push({
          x: W - (ageMs / winMs) * W,
          y: hrChartY(b.bpm, H)
        });
      }
      dParts.push(buildSmoothSubpath(pts));
    }
    var d = dParts.join(' ');
    els.hcGlow.setAttribute('d', d);
    els.hcLine.setAttribute('d', d);

    if (els.hcStats) {
      var avgBpm = Math.round(sumBpm / cntBpm);
      els.hcStats.textContent =
        t('hc_avg_short') + ' ' + avgBpm + ' \u00b7 ' + t('hc_max_short') + ' ' + Math.round(maxBpm);
    }
  }

  function syncHrElevatorDom(rawPulseBpm, hasHr) {
    if (!els || !els.hcElevFill || !hrTracker) return;
    var HZ = global.STRIDE_HR_ZONES;
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    if (hasHr && rawPulseBpm > 0 && zones.length) {
      var instIdx = HZ.zoneIndexForBpm(rawPulseBpm, bounds);
      if (instIdx < 0) instIdx = 0;
      if (instIdx >= zones.length) instIdx = zones.length - 1;
      var instZone = zones[instIdx];
      var instCol = brightZoneColor(instZone.color);
      var pos = hrZonePosition(rawPulseBpm, null);
      var bottomPct = ((pos.zi + pos.frac) / pos.n) * 100;
      var knobPct = Math.max(3.5, Math.min(96.5, bottomPct));
      var topPct = Math.max(10, Math.min(90, 100 - knobPct));

      els.hcElevFill.style.height = knobPct.toFixed(1) + '%';
      els.hcElevFill.style.backgroundColor = instCol;
      els.hcElevFill.style.boxShadow = '0 0 12px ' + HZ.hexToRgba(instCol, 0.55);
      els.hcElevFill.style.opacity = '1';

      els.hcElevKnob.style.bottom = knobPct.toFixed(1) + '%';
      els.hcElevKnob.style.borderColor = instCol;
      els.hcElevKnob.style.backgroundColor = '#ffffff';
      els.hcElevKnob.style.boxShadow = '0 0 14px ' + HZ.hexToRgba(instCol, 0.80);
      els.hcElevKnob.style.opacity = '1';

      els.hcElevCap.textContent = 'Z' + instZone.z;
      els.hcElevCap.style.color = instCol;

      els.hcDotVal.textContent = String(rawPulseBpm);
      els.hcDotVal.style.top = topPct.toFixed(1) + '%';
      els.hcDotVal.style.borderColor = HZ.hexToRgba(instCol, 0.50);
      els.hcDotVal.style.opacity = '1';
      return;
    }

    els.hcElevCap.textContent = '--';
    els.hcElevCap.style.color = '#7d8394';
    if (hrSamples.length > 0) {
      var lastBpm = hrSamples[hrSamples.length - 1].bpm;
      var lPos = hrZonePosition(lastBpm, null);
      var lBottom = ((lPos.zi + lPos.frac) / lPos.n) * 100;
      var lKnob = Math.max(3.5, Math.min(96.5, lBottom));
      var lTop = Math.max(10, Math.min(90, 100 - lKnob));

      els.hcElevFill.style.height = lKnob.toFixed(1) + '%';
      els.hcElevFill.style.backgroundColor = '#6e7382';
      els.hcElevFill.style.boxShadow = 'none';
      els.hcElevFill.style.opacity = '0.65';

      els.hcElevKnob.style.bottom = lKnob.toFixed(1) + '%';
      els.hcElevKnob.style.borderColor = '#6e7382';
      els.hcElevKnob.style.backgroundColor = '#9aa0ae';
      els.hcElevKnob.style.boxShadow = 'none';
      els.hcElevKnob.style.opacity = '0.75';

      els.hcDotVal.textContent = '--';
      els.hcDotVal.style.top = lTop.toFixed(1) + '%';
      els.hcDotVal.style.borderColor = 'rgba(255,255,255,0.18)';
      els.hcDotVal.style.opacity = '0.8';
    } else {
      els.hcElevFill.style.opacity = '0';
      els.hcElevKnob.style.opacity = '0';
      els.hcDotVal.style.opacity = '0';
    }
  }

  function buildHrCardParts() {
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    var n = zones.length;
    var segW = 100 / Math.max(1, n);
    var segs = '';
    var lbls = '';
    var timers = '';
    for (var i = 0; i < n; i++) {
      var z = zones[i];
      segs += '<div class="hz-seg" data-zidx="' + i + '" style="background:' + z.color + '"></div>';
      lbls += '<div class="hz-lbl" data-zlbl="' + i + '"><span class="hz-lbl-z">Z' + z.z + '</span><span class="hz-lbl-name" data-zlbln="' + i + '"></span></div>';
      timers +=
        '<div class="hz-tm" data-ztm="' + i + '">' +
          '<div class="hz-tm-k"><span class="hz-tm-dot" style="background:' + z.color + '"></span>Z' + z.z + '</div>' +
          '<div class="hz-tm-v" data-ztmv="' + i + '">00:00</div>' +
          '<div class="hz-tm-bar"><div class="hz-tm-fill" data-ztmf="' + i + '" style="background:' + z.color + ';width:0%"></div></div>' +
        '</div>';
    }
    var bHtml = '';
    for (var b = 0; b < bounds.length; b++) {
      var pct = ((b + 1) * segW).toFixed(2);
      bHtml += '<div class="hz-bound" data-bidx="' + b + '" style="left:' + pct + '%">' + esc(bounds[b]) + '</div>';
    }
    return { segs: segs, bounds: bHtml, lbls: lbls, timers: timers };
  }

  function clearAllLongPressTimers() {
    for (var i = 0; i < longPressClears.length; i++) {
      try { longPressClears[i](); } catch (e) {}
    }
    longPressClears = [];
  }

  function bindSegmentLongPress(segEl, idx) {
    var timer = null;
    var startX = 0;
    var startY = 0;
    function clearT() {
      if (timer) { clearTimeout(timer); timer = null; }
    }
    longPressClears.push(clearT);
    function startHold(e) {
      clearT();
      if (e && e.touches && e.touches[0]) {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      }
      timer = setTimeout(function () {
        timer = null;
        longPressConsumed = true;
        lockedZoneIdx = (lockedZoneIdx === idx) ? -1 : idx;
        overLockedSince = 0;
        updateLockedVisuals();
      }, 550);
    }
    function onMove(e) {
      if (!timer || !e || !e.touches || !e.touches[0]) return;
      var dx = e.touches[0].clientX - startX;
      var dy = e.touches[0].clientY - startY;
      if (dx * dx + dy * dy > 196) clearT(); // 14px tolerance
    }
    segEl.addEventListener('touchstart', startHold, { passive: true });
    segEl.addEventListener('touchmove', onMove, { passive: true });
    segEl.addEventListener('touchend', clearT);
    segEl.addEventListener('touchcancel', clearT);
    segEl.addEventListener('mousedown', startHold);
    segEl.addEventListener('mouseup', clearT);
    segEl.addEventListener('mouseleave', clearT);
  }

  function updateLockedVisuals() {
    if (!cache) return;
    for (var i = 0; i < cache.segNodes.length; i++) {
      if (i === lockedZoneIdx) cache.segNodes[i].classList.add('locked');
      else cache.segNodes[i].classList.remove('locked');
    }
    for (var k = 0; k < cache.hcLockRects.length; k++) {
      var on = (k === lockedZoneIdx);
      cache.hcLockRects[k].setAttribute('opacity', on ? '0.85' : '0');
      if (cache.hcLockTxts[k]) {
        if (on) cache.hcLockTxts[k].classList.add('show');
        else cache.hcLockTxts[k].classList.remove('show');
      }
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
      els.centerStage.style.boxShadow = '';
    } else {
      if (isChart) updateHrZoneChart(hrSamples, Date.now());
      if (lastRenderArgs) {
        syncHrCardsDom(lastRenderArgs.now, lastRenderArgs.hr, lastRenderArgs.profile, lastRenderArgs.rawBpm);
      }
    }
  }

  function syncHrCardsDom(now, hr, profile, rawPulseBpm) {
    if (!els || !cache || !hrTracker) return;
    var HZ = global.STRIDE_HR_ZONES;
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    var zoneSecs = hrTracker.zoneSecs;
    var hasHr = hr.hasHr;
    var zIdx = hr.zIdx;
    var zDef = hr.zoneDef;

    if (hasHr && zDef) {
      var pctRes = HZ.displayPercent(hr.displayBpm, hrTracker.config, profile && profile.language);
      var badgeLabel = t('hz_zone_prefix') + ' ' + zDef.z + ' \u00b7 ' + zDef.label.toUpperCase();
      var badgeTime = formatMmssPad(zoneSecs[zIdx]);
      var glow26 = HZ.hexToRgba(zDef.color, 0.27);
      var glow22 = HZ.hexToRgba(zDef.color, 0.22);
      var glow11 = HZ.hexToRgba(zDef.color, 0.11);
      var glow08 = HZ.hexToRgba(zDef.color, 0.08);

      if (centerMode === 'hr') {
        els.hzBpm.textContent = String(hr.displayBpm);
        els.hzPct.textContent = pctRes.text;
        els.hzMarker.className = 'hz-marker';
        els.hzMarker.style.left = hrBarPercent(hr.displayBpm, zIdx).toFixed(1) + '%';
        els.hzMarkerVal.textContent = String(hr.displayBpm);
        els.hzBadgeName.textContent = badgeLabel;
        els.hzBadgeTime.textContent = badgeTime;
        els.hzBadge.style.borderColor = zDef.color;
        els.hzBadge.style.color = zDef.color;
      } else if (centerMode === 'hr_chart') {
        els.hcBpm.textContent = String(hr.displayBpm);
        els.hcPct.textContent = pctRes.text;
        els.hcBadgeName.textContent = badgeLabel;
        els.hcBadgeTime.textContent = badgeTime;
        els.hcBadge.style.borderColor = zDef.color;
        els.hcBadge.style.color = zDef.color;
        els.hcBadge.style.boxShadow = '0 0 18px ' + glow26;
        els.hcPlot.style.borderColor = zDef.color;
        els.hcPlot.style.boxShadow = '0 0 16px ' + glow22 + ', inset 0 0 12px ' + glow08;
      }
      els.centerStage.style.borderColor = zDef.color;
      els.centerStage.style.boxShadow = '0 0 24px ' + glow26 + ', inset 0 0 20px ' + glow11;
    } else {
      var lostPct = HZ.displayPercent(0, hrTracker.config, profile && profile.language);
      if (centerMode === 'hr') {
        els.hzBpm.textContent = '--';
        els.hzPct.textContent = '--' + lostPct.suffix;
        els.hzMarker.className = 'hz-marker lost';
        els.hzMarkerVal.textContent = '--';
        els.hzBadgeName.textContent = t('hz_zone_prefix') + ' --';
        els.hzBadgeTime.textContent = '--:--';
        els.hzBadge.style.borderColor = 'rgba(255,255,255,0.16)';
        els.hzBadge.style.color = 'rgba(245,246,248,0.48)';
      } else if (centerMode === 'hr_chart') {
        els.hcBpm.textContent = '--';
        els.hcPct.textContent = '--' + lostPct.suffix;
        els.hcBadgeName.textContent = t('hz_zone_prefix') + ' --';
        els.hcBadgeTime.textContent = '--:--';
        els.hcBadge.style.borderColor = 'rgba(255,255,255,0.16)';
        els.hcBadge.style.color = 'rgba(245,246,248,0.48)';
        els.hcBadge.style.boxShadow = 'none';
        els.hcPlot.style.borderColor = 'rgba(255,255,255,0.10)';
        els.hcPlot.style.boxShadow = '';
      }
      els.centerStage.style.borderColor = 'rgba(255,255,255,0.12)';
      els.centerStage.style.boxShadow = '';
    }

    var totalZoneSec = 0;
    for (var zt = 0; zt < zones.length; zt++) totalZoneSec += (zoneSecs[zt] || 0);

    for (var zi = 0; zi < zones.length; zi++) {
      var isAct = hasHr && zi === zIdx;
      var secVal = zoneSecs[zi] || 0;
      var secStr = formatMmssPad(secVal);
      if (centerMode === 'hr') {
        if (cache.segNodes[zi]) {
          if (isAct) cache.segNodes[zi].classList.add('active');
          else cache.segNodes[zi].classList.remove('active');
        }
        if (cache.lblNodes[zi]) {
          if (cache.lblNameSpans[zi]) cache.lblNameSpans[zi].textContent = isAct ? (' ' + zones[zi].label.toUpperCase()) : '';
          if (isAct) cache.lblNodes[zi].classList.add('active');
          else cache.lblNodes[zi].classList.remove('active');
        }
        if (cache.tmNodes[zi]) {
          if (cache.tmVals[zi]) {
            cache.tmVals[zi].textContent = secStr;
            cache.tmVals[zi].style.color = isAct ? zones[zi].color : '';
          }
          if (cache.tmFills[zi]) {
            var pctFill = totalZoneSec > 0 ? Math.round((secVal / totalZoneSec) * 100) : 0;
            if (secVal > 0 && pctFill < 6) pctFill = 6;
            cache.tmFills[zi].style.width = pctFill + '%';
          }
          if (isAct) cache.tmNodes[zi].classList.add('active');
          else cache.tmNodes[zi].classList.remove('active');
        }
      } else if (centerMode === 'hr_chart') {
        if (cache.hcTmVals[zi]) {
          cache.hcTmVals[zi].textContent = secStr;
        }
        if (cache.hcZRowNodes[zi]) {
          if (isAct) cache.hcZRowNodes[zi].classList.add('active');
          else cache.hcZRowNodes[zi].classList.remove('active');
        }
        if (cache.hcBandNodes[zi]) {
          cache.hcBandNodes[zi].setAttribute('fill-opacity', isAct ? '0.30' : '0.10');
        }
      }
    }

    if (centerMode === 'hr_chart') {
      syncHrElevatorDom(rawPulseBpm, hasHr);
      var rangeCol = (hasHr && zDef) ? zDef.color : '';
      for (var ri = 0; ri < cache.hcRangeBtns.length; ri++) {
        var rBtn = cache.hcRangeBtns[ri];
        if (rBtn.classList.contains('on') && rangeCol) {
          rBtn.style.borderColor = HZ.hexToRgba(rangeCol, 0.65);
          rBtn.style.backgroundColor = HZ.hexToRgba(rangeCol, 0.18);
        } else {
          rBtn.style.borderColor = '';
          rBtn.style.backgroundColor = '';
        }
      }
    }

    // Show ONLY the 2 BPM thresholds flanking the active zone (plus locked overshoot warning)
    var warnBoundIdx = -1;
    if (lockedZoneIdx >= 0 && lockedZoneIdx < bounds.length && hasHr) {
      if (hr.smoothZoneBpm >= bounds[lockedZoneIdx]) {
        if (!overLockedSince) overLockedSince = now;
        if (now - overLockedSince >= 10000) warnBoundIdx = lockedZoneIdx;
      } else {
        overLockedSince = 0;
      }
    } else {
      overLockedSince = 0;
    }

    for (var bi = 0; bi < cache.boundNodes.length; bi++) {
      var flanksActive = hasHr && (bi === zIdx - 1 || bi === zIdx);
      var isWarn = bi === warnBoundIdx;
      var show = flanksActive || isWarn;
      if (centerMode === 'hr' && cache.boundNodes[bi]) {
        if (show) cache.boundNodes[bi].classList.add('show');
        else cache.boundNodes[bi].classList.remove('show');
        if (isWarn) cache.boundNodes[bi].classList.add('warn-pulse');
        else cache.boundNodes[bi].classList.remove('warn-pulse');
      } else if (centerMode === 'hr_chart' && cache.hcPillNodes[bi]) {
        if (show) cache.hcPillNodes[bi].classList.add('show');
        else cache.hcPillNodes[bi].classList.remove('show');
        if (isWarn) cache.hcPillNodes[bi].classList.add('warn-pulse');
        else cache.hcPillNodes[bi].classList.remove('warn-pulse');
      }
    }
  }

  function mount(container, actions, ctx) {
    var g = (ctx && ctx.global) || {};
    var p = (ctx && ctx.appState && ctx.appState.activeProfile) || { name: 'Guest', color: '#39e0ff', unitSystem: 'metric', speedMode: 'speed', centerView: 'track' };
    currentProfile = p;
    centerMode = (p.centerView === 'hr' || p.centerView === 'hr_chart') ? p.centerView : 'track';
    hcRange = '10m';
    sessionStartAt = Date.now();
    ignoreCenterTapUntil = 0;
    speedSamples = [];
    inclineSamples = [];
    hrSamples = [];
    lockedZoneIdx = -1;
    overLockedSince = 0;
    longPressConsumed = false;
    lastSampleAt = 0;
    lastRenderArgs = null;

    var lim = STRIDE_BRIDGE.boardLimits();
    boardMinGrade = Math.min(0, Number(lim.minGrade) || 0);

    hrTracker = STRIDE_HUD_COMMON.createHrTracker(p);
    var hzParts = buildHrCardParts();
    var hcParts = buildHrChartParts();

    var startedAtStr = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    trackGeom = STRIDE_TOUCH.track({ straight: 210, radius: 132, cx: 300, cy: 175, squash: 0.9, lapMetres: 400 });

    var outerD = trackGeom.pathD(-12);
    var mainD = trackGeom.pathD(0);
    var innerD = trackGeom.pathD(12);

    var root = document.createElement('div');
    root.className = 'hud-root trk-v3';
    root.innerHTML =
      STRIDE_HUD_COMMON.headerHtml(p, '<div class="hud-start-at">' + esc(t('started_at', { t: startedAtStr })) + '</div>') +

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

        /* CENTER STAGE: CLICKABLE 400m TRACK <-> HR ZONES BAR <-> 10-MIN HR CURVE */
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
              '<div class="hz-pct" data-el="hzPct">--</div>' +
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
                    '<linearGradient id="hzCurveGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="240" y2="0">' +
                      '<stop offset="0%" stop-color="#30d158"/>' +
                      '<stop offset="60%" stop-color="#ff9f0a"/>' +
                      '<stop offset="100%" stop-color="#ff453a"/>' +
                    '</linearGradient>' +
                    '<linearGradient id="hzAreaGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="52">' +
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
                '<span class="hc-bpm" data-el="hcBpm">--</span>' +
                '<span class="hc-bpm-u">BPM</span>' +
                '<span class="hc-hero-sep">\u00b7</span>' +
                '<span class="hc-pct" data-el="hcPct">--</span>' +
              '</div>' +
              '<div class="hc-range-seg" data-el="hcRangeSeg">' +
                '<button type="button" class="hc-range-btn on" data-hcrange="10m">' + esc(t('hc_range_10m')) + '</button>' +
                '<button type="button" class="hc-range-btn" data-hcrange="30m">' + esc(t('hc_range_30m')) + '</button>' +
                '<button type="button" class="hc-range-btn" data-hcrange="all">' + esc(t('hc_range_all')) + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="hc-chart-wrap">' +
              '<div class="hc-chart-head">' +
                '<div class="hc-chart-lbl" data-el="hcChartLbl">' + esc(t('last_10_min')) + '</div>' +
                '<div class="hc-chart-stats" data-el="hcStats"></div>' +
              '</div>' +
              '<div class="hc-plot" data-el="hcPlot">' +
                '<div class="hc-plot-main">' +
                  '<svg viewBox="0 0 ' + HC_SVG_W + ' ' + HC_SVG_H + '" preserveAspectRatio="none">' +
                    '<defs>' +
                      '<linearGradient id="hcStrokeGrad" gradientUnits="userSpaceOnUse" x1="0" y1="' + HC_SVG_H + '" x2="0" y2="0">' +
                        hcParts.gradStops +
                      '</linearGradient>' +
                    '</defs>' +
                    hcParts.bands +
                    hcParts.locks +
                    hcParts.vGrid +
                    hcParts.dividers +
                    '<path data-el="hcGlow" d="" fill="none" stroke="url(#hcStrokeGrad)" stroke-width="7.5" stroke-opacity="0.26" stroke-linecap="round" stroke-linejoin="round"/>' +
                    '<path data-el="hcLine" d="" fill="none" stroke="url(#hcStrokeGrad)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>' +
                  '</svg>' +
                  '<div class="hc-pills" data-el="hcPills">' +
                    hcParts.zRows +
                    hcParts.lockTags +
                    hcParts.pills +
                    '<div class="hc-dot-val" data-el="hcDotVal"></div>' +
                  '</div>' +
                '</div>' +
                '<div class="hc-elev">' +
                  hcParts.elevTicks +
                  '<div class="hc-elev-groove">' +
                    '<div class="hc-elev-fill" data-el="hcElevFill"></div>' +
                    '<div class="hc-elev-knob" data-el="hcElevKnob"></div>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<div class="hc-axis-row">' +
                '<div class="hc-axis" data-el="hcAxis">' +
                  '<span>-10 MIN</span><span>-8 MIN</span><span>-6 MIN</span><span>-4 MIN</span><span>-2 MIN</span><span>' + esc(t('hc_now_short')) + '</span>' +
                '</div>' +
                '<div class="hc-elev-cap" data-el="hcElevCap">--</div>' +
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
          '<div role="button" class="trk-card tappable" data-el="spdTap">' +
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
          '</div>' +
          '<button type="button" class="trk-elev-btn spd" data-el="spdDown" aria-label="Speed down">' + TRI_DOWN_SVG + '</button>' +
        '</div>' +
      '</div>' +

      /* 4-METRIC STRIP (Temps, Distance, Cardio, Puissance) */
      '<div class="trk-strip trk-strip-4">' +
        '<div class="trk-metric"><div class="trk-metric-k">' + esc(t('elapsed')) + '</div><div class="trk-metric-v" data-el="mTime">0:00</div></div>' +
        '<div class="trk-metric"><div class="trk-metric-k">' + esc(t('distance')) + '</div><div class="trk-metric-v"><span data-el="mDist">0.00</span><small data-el="mDistUnit">km</small></div></div>' +
        '<div class="trk-metric hr"><div class="trk-metric-k">\u2665 ' + esc(t('heart_rate')) + '</div><div class="trk-metric-v"><span data-el="mHr">--</span><small>bpm</small></div></div>' +
        '<div class="trk-metric pwr"><div class="trk-metric-k">' + esc(t('power')) + '</div><div class="trk-metric-v"><span data-el="mWatts">0</span><small>W</small></div></div>' +
      '</div>' +

      /* CLEAN BOTTOM BAR: 2 TARGET BUBBLES (CONSOLE MPH + INCLINE) + FAN + STOP */
      '<div class="hud-bar">' +
        '<div class="trk-targets">' +
          '<div class="trk-target-pill spd">' +
            '<span class="trk-tp-k">' + esc(t('chosen_speed_mph')) + '</span>' +
            '<span class="trk-tp-v"><span data-el="selMphNum">0.0</span> <small>MPH</small></span>' +
          '</div>' +
          '<div class="trk-target-pill inc">' +
            '<span class="trk-tp-k">' + esc(t('chosen_incline')) + '</span>' +
            '<span class="trk-tp-v"><span data-el="selIncNum">0.0</span> <small>%</small></span>' +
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
      hcBpm: q('hcBpm'), hcPct: q('hcPct'), hcRangeSeg: q('hcRangeSeg'), hcChartLbl: q('hcChartLbl'),
      hcPills: q('hcPills'), hcPlot: q('hcPlot'), hcStats: q('hcStats'),
      hcGlow: q('hcGlow'), hcLine: q('hcLine'), hcDotVal: q('hcDotVal'),
      hcElevFill: q('hcElevFill'), hcElevKnob: q('hcElevKnob'), hcElevCap: q('hcElevCap'), hcAxis: q('hcAxis'),
      progPath: q('progPath'), dot: q('dot'), laps: q('laps'),
      phaseBox: q('phaseBox'), phaseName: q('phaseName'), phaseClock: q('phaseClock'), phaseNote: q('phaseNote'),
      mTime: q('mTime'), mDist: q('mDist'), mDistUnit: q('mDistUnit'), mHr: q('mHr'), mWatts: q('mWatts'),
      selMphNum: q('selMphNum'), selIncNum: q('selIncNum'), btnFan: q('btnFan')
    };

    // Cache repeating HR DOM nodes once at mount (zero querySelector per 200ms tick)
    var segNodes = els.hzSegs.querySelectorAll('.hz-seg');
    var lblNodes = els.hzLbls.querySelectorAll('.hz-lbl');
    var tmNodes = els.hzTimers.querySelectorAll('.hz-tm');
    var hcZRowNodes = els.hcPills.querySelectorAll('.hc-zrow');
    var hcRangeBtns = els.hcRangeSeg.querySelectorAll('.hc-range-btn');
    var hcAxisSpans = els.hcAxis.querySelectorAll('span');
    var lblNameSpans = [];
    var tmVals = [];
    var tmFills = [];
    var hcTmVals = [];
    for (var ci = 0; ci < hrTracker.zones.length; ci++) {
      lblNameSpans.push(lblNodes[ci] ? lblNodes[ci].querySelector('[data-zlbln="' + ci + '"]') : null);
      tmVals.push(tmNodes[ci] ? tmNodes[ci].querySelector('[data-ztmv="' + ci + '"]') : null);
      tmFills.push(tmNodes[ci] ? tmNodes[ci].querySelector('[data-ztmf="' + ci + '"]') : null);
      hcTmVals.push(hcZRowNodes[ci] ? hcZRowNodes[ci].querySelector('[data-hctmv="' + ci + '"]') : null);
    }
    cache = {
      segNodes: segNodes,
      lblNodes: lblNodes,
      lblNameSpans: lblNameSpans,
      tmNodes: tmNodes,
      tmVals: tmVals,
      tmFills: tmFills,
      hcZRowNodes: hcZRowNodes,
      hcTmVals: hcTmVals,
      hcRangeBtns: hcRangeBtns,
      hcAxisSpans: hcAxisSpans,
      hcBandNodes: els.hrChartView.querySelectorAll('[data-hcband]'),
      hcLockRects: els.hrChartView.querySelectorAll('[data-hclock]'),
      hcLockTxts: els.hrChartView.querySelectorAll('[data-hclocktxt]'),
      boundNodes: els.hzBounds.querySelectorAll('.hz-bound'),
      hcPillNodes: els.hcPills.querySelectorAll('.hc-bound-pill')
    };

    for (var si = 0; si < segNodes.length; si++) {
      bindSegmentLongPress(segNodes[si], si);
    }

    function stopBubble(e) {
      if (e && e.stopPropagation) e.stopPropagation();
    }
    els.hcRangeSeg.addEventListener('touchstart', stopBubble, { passive: true });
    els.hcRangeSeg.addEventListener('touchend', stopBubble, { passive: false });
    els.hcRangeSeg.addEventListener('mousedown', stopBubble);
    els.hcRangeSeg.addEventListener('click', stopBubble);
    for (var rbi = 0; rbi < hcRangeBtns.length; rbi++) {
      (function (btn) {
        STRIDE_TOUCH.tap(btn, function (e) {
          stopBubble(e);
          ignoreCenterTapUntil = Date.now() + 350;
          var nextRange = btn.getAttribute('data-hcrange') || '10m';
          if (nextRange !== hcRange) {
            hcRange = nextRange;
            updateHrZoneChart(hrSamples, Date.now());
            if (lastRenderArgs) {
              syncHrCardsDom(lastRenderArgs.now, lastRenderArgs.hr, lastRenderArgs.profile, lastRenderArgs.rawBpm);
            }
          }
        });
      })(hcRangeBtns[rbi]);
    }

    STRIDE_HUD_COMMON.bindControls(
      root,
      actions,
      function () { return currentProfile; },
      function () { return !!(els && els.phaseBox && els.phaseBox.classList.contains('cooldown')); }
    );

    STRIDE_TOUCH.tap(q('centerTap'), function () {
      if (Date.now() < ignoreCenterTapUntil) return;
      if (longPressConsumed) {
        longPressConsumed = false;
        return;
      }
      if (els.phaseBox && els.phaseBox.classList.contains('open')) return;
      centerMode = (centerMode === 'track') ? 'hr' : (centerMode === 'hr' ? 'hr_chart' : 'track');
      applyCenterMode();
      if (actions && actions.setCenterView) actions.setCenterView(centerMode);
    });
    applyCenterMode();

    updateSparkline([], 0, 12, els.spdLine, els.spdArea, els.spdDot, 228, 64);
    updateSparkline([], boardMinGrade, 10, els.incLine, els.incArea, els.incDot, 228, 64);
    updateSparkline([], 60, hrTracker.maxHr, els.hzLine, els.hzArea, null, 240, 52);
    overlays = STRIDE_HUD_COMMON.attachOverlays(root, actions);
  }

  function render(rawState, profile, ctx) {
    if (!els || !hrTracker) return;
    currentProfile = profile || currentProfile;
    var p = currentProfile;
    var s = STRIDE_HUD_COMMON.normalize(rawState);
    var g = (ctx && ctx.global) || {};
    var now = Date.now();

    STRIDE_HUD_COMMON.updateHeader(els, s, g);

    // Incline
    els.incVal.textContent = s.inclinePct.toFixed(1);
    els.incSub.textContent = t('target') + ' ' + s.targetInclinePct.toFixed(1) + '%';

    // Speed / Pace / Both
    var modeSpd = (p && p.speedMode) || 'speed';
    if (modeSpd === 'both') {
      els.spdLbl.textContent = t('speed') + ' \u00b7 ' + t('pace');
      els.spdStack.style.display = 'none';
      els.spdSub.style.display = 'none';
      els.spdBoth.style.display = 'flex';
      els.bothSpd.textContent = STRIDE_UNITS.speedNumber(s.speedKph, p);
      els.bothSpdU.textContent = STRIDE_UNITS.speedUnit(p);
      els.bothPace.textContent = STRIDE_UNITS.paceNumber(s.speedKph, p);
      els.bothPaceU.textContent = STRIDE_UNITS.paceUnit(p);
    } else {
      var dsp = STRIDE_UNITS.displaySpeed(s.speedKph, p);
      els.spdLbl.textContent = dsp.isPace ? t('pace') : t('speed');
      els.spdStack.style.display = 'flex';
      els.spdSub.style.display = '';
      els.spdBoth.style.display = 'none';
      els.spdVal.textContent = dsp.primary;
      els.spdVal.className = 'trk-val' + (dsp.isPace ? ' pace' : '');
      els.spdUnit.textContent = dsp.unit;
      els.spdSub.textContent = dsp.secondary;
    }

    // Stabilized HR zone & timer accumulation
    var hr = hrTracker.update(now, s);
    lastRenderArgs = { now: now, hr: hr, profile: p, rawBpm: s.pulseBpm };

    // Sample progress charts every 2 seconds (skip speed/incline zeros during pause/DMK)
    if (now - lastSampleAt >= SAMPLE_MS || lastSampleAt === 0) {
      lastSampleAt = now;
      if (s.isMoving && !s.awaitingStart && !s.dmk) {
        speedSamples.push(s.speedKph);
        inclineSamples.push(s.inclinePct);
        if (speedSamples.length > MAX_SAMPLES) speedSamples.shift();
        if (inclineSamples.length > MAX_SAMPLES) inclineSamples.shift();
        updateSparkline(speedSamples, 0, 14, els.spdLine, els.spdArea, els.spdDot, 228, 64);
        updateSparkline(inclineSamples, boardMinGrade, 10, els.incLine, els.incArea, els.incDot, 228, 64);
      }

      if (hr.hasHr) {
        hrSamples.push({ ts: now, bpm: s.pulseBpm });
        if (hrSamples.length > MAX_HR_SAMPLES) hrSamples.shift();
      }
      var hrSparkVals = [];
      for (var hi = 0; hi < hrSamples.length; hi++) {
        if ((now - hrSamples[hi].ts) <= HR_SPARK_WINDOW_MS) {
          hrSparkVals.push(hrSamples[hi].bpm);
        }
      }
      updateSparkline(hrSparkVals, 60, hrTracker.maxHr, els.hzLine, els.hzArea, null, 240, 52);
      updateHrZoneChart(hrSamples, now);
    }

    // 400 m Track oval & laps (only when visible)
    if (centerMode === 'track') {
      var laps = trackGeom.laps(s.distanceM);
      var frac = trackGeom.lapFraction(s.distanceM);
      var dash = trackGeom.dashFraction(frac);
      var pt = trackGeom.atFraction(frac);
      els.laps.textContent = String(laps);
      els.progPath.setAttribute('stroke-dasharray', dash.toFixed(1) + ' 1000');
      els.dot.setAttribute('cx', pt.x.toFixed(1));
      els.dot.setAttribute('cy', pt.y.toFixed(1));
    } else {
      syncHrCardsDom(now, hr, p, s.pulseBpm);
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

    // Bottom 4 metrics + Watts
    var dist = STRIDE_UNITS.distance(s.distanceM, p);
    els.mTime.textContent = STRIDE_UNITS.mmss(s.elapsedSec);
    els.mDist.textContent = dist.value;
    els.mDistUnit.textContent = dist.unit;
    els.mHr.textContent = hr.hasHr ? String(hr.displayBpm || s.pulseBpm) : '--';
    els.mWatts.textContent = String(estimateWatts(s.speedKph, s.inclinePct));

    // Bottom 2 target bubbles (Speed intentionally in MPH matching physical console keys)
    els.selMphNum.textContent = (s.selectedSpeedKph / STRIDE_UNITS.KM_PER_MI).toFixed(1);
    els.selIncNum.textContent = s.targetInclinePct.toFixed(1);

    // Fan
    STRIDE_HUD_COMMON.updateFan(els.btnFan, s.fanLevel);

    if (overlays) overlays.update(s, p);
  }

  function unmount() {
    clearAllLongPressTimers();
    if (hrTracker) {
      hrTracker.destroy();
      hrTracker = null;
    }
    if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.stopAllSteppers) {
      global.STRIDE_TOUCH.stopAllSteppers();
    }
    els = null;
    cache = null;
    overlays = null;
    trackGeom = null;
    currentProfile = null;
    lastSampleAt = 0;
    sessionStartAt = 0;
    hcRange = '10m';
    ignoreCenterTapUntil = 0;
    lastRenderArgs = null;
    speedSamples = [];
    inclineSamples = [];
    hrSamples = [];
    lockedZoneIdx = -1;
    overLockedSince = 0;
    longPressConsumed = false;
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
