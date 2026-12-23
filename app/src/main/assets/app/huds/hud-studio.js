/* ===========================================================================
   STRIDE Next UI v2 — Workout HUD Plugin 3: `studio` (Dark Modern Dual-Card).
   - No user name at top-left, no session status badge at top-right, no fan button
   - Top-left clock aligned with raised 5-metric floating telemetry pill bar
   - Side vertical graduated rulers (Incline left, Speed right) with overlaid
     high-contrast sliding pills and invisible tap/hold zones above/below
   - Two equal dark-anthracite cards side-by-side (`#16191F` on `#0F1115`):
     * Left (`Cardio`, 2 pages): Zone pills (1..N) <-> HR Zone Curve with
       hierarchical header, dedicated segmented zone bar, gradient area fill,
       threshold lines, live BPM dot, and segmented vertical right gauge
     * Right (`Vitesse & Pente`, 3 pages): Combined overlay graph <-> Stacked
       Speed/Incline graphs <-> Statistics & Power (Watts, avg/max, time in zones)
   - Bottom row: Console MPH pill + conditional Cool Down pill on the left, and
     standalone red PAUSE pill anchored at bottom-right
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var TICK_COUNT = 29;
  var SAMPLE_MS = 2000;
  var MAX_SAMPLES = 10800; // 6 hours at 0.5 Hz
  var HR_GAP_MS = 16000;
  var HR_DROPOUT_RESET_MS = 8000;
  var SVG_W = 420;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var PLOT_X_MAX = 410; // Leaves 10px margin on right so endpoint glow dot is never clipped
  var HC_H = 200;
  var SP_COMB_H = 200;
  var SP_SUB_H = 76;

  var ZONE_PALETTES = {
    3: ['#2D8CFF', '#22C55E', '#EF4444'],
    4: ['#64748B', '#2D8CFF', '#F59E0B', '#EF4444'],
    5: ['#64748B', '#2D8CFF', '#22C55E', '#F59E0B', '#EF4444']
  };

  var SOFT_ZONE_COLORS = {
    '#64748B': '#94A3B8',
    '#2D8CFF': '#60A5FA',
    '#22C55E': '#4ADE80',
    '#F59E0B': '#FBBF24',
    '#EF4444': '#F87171'
  };

  var els = null;
  var cache = null;
  var overlays = null;
  var hrTracker = null;
  var currentProfile = null;
  var limits = { minKph: 1.6, maxKph: 16.0, minGrade: 0.0, maxGrade: 10.0 };
  var lastLimitsSig = '';

  var leftPage = 0;   // 0: zones, 1: hr curve
  var rightPage = 0;  // 0: combined, 1: stacked, 2: stats
  var hrRange = '10m';
  var hcTimeMode = 'zone'; // 'zone' | 'session'
  var spRange = '10m';

  var sessionStartAt = 0;
  var lastSampleAt = 0;
  var hrSamples = [];
  var motionSamples = [];

  var elevGainM = 0;
  var lastElevDistM = null;

  var zoneStintIdx = -1;
  var zoneStintSec = 0;
  var lastStintTickAt = 0;
  var lastStintHrAt = 0;

  var lockedZoneIdx = -1;
  var overLockedSince = 0;
  var longPressConsumed = false;
  var longPressClears = [];

  var lastIncQuant = -1;
  var lastSpdQuant = -1;
  var lastHcAreaSig = '';
  var lastRenderArgs = null;

  // Crisp inline vector icons (colored functional accents inside dark circular badges)
  var ICO_ROUTE =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#a78bfa" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="6" cy="19" r="2.2"></circle>' +
      '<path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"></path>' +
      '<circle cx="18" cy="5" r="2.2"></circle>' +
    '</svg>';
  var ICO_CLOCK =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#2dd4bf" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="13" r="8"></circle>' +
      '<path d="M12 9v4l2.5 2"></path>' +
      '<path d="M9 2.5h6"></path>' +
    '</svg>';
  var ICO_PACE =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#60a5fa" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 14l4-4"></path>' +
      '<path d="M3.34 19a10 10 0 1 1 17.32 0"></path>' +
    '</svg>';
  var ICO_FLAME =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 2c.5 3.5-2 5.5-2 8.5 0 1.4 1.1 2.5 2.5 2.5S15 11.9 15 10.5c0-1 .4-2 1-2.8 1.9 1.6 3 4 3 6.8A7 7 0 1 1 5 14.5C5 10.2 8.2 5.8 12 2z"></path>' +
    '</svg>';
  var ICO_MOUNTAIN =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#34d399" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="m3 19 6-11 4 6 3-4 5 9z"></path>' +
    '</svg>';
  var ICO_ECG =
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#f43f5e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
      '<polyline points="2 12 6 12 9 5 13 19 16 12 22 12"></polyline>' +
    '</svg>';
  var ICO_HEART_SM =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="none">' +
      '<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>' +
    '</svg>';
  var ICO_GAUGE_HEAD =
    '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="#cfd4dc" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 14l4-4"></path>' +
      '<path d="M3.34 19a10 10 0 1 1 17.32 0"></path>' +
    '</svg>';
  var ICO_BOLT_HEAD =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#cfd4dc" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>' +
    '</svg>';
  var ICO_RANGE_CLOCK =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="9"></circle>' +
      '<path d="M12 7v5l3 2"></path>' +
    '</svg>';
  var ICO_COOLDOWN =
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 2v20"></path>' +
      '<path d="M3.34 7l17.32 10"></path>' +
      '<path d="M20.66 7L3.34 17"></path>' +
      '<path d="M9.5 4.5L12 7l2.5-2.5"></path>' +
      '<path d="M9.5 19.5L12 17l2.5 2.5"></path>' +
      '<path d="M4.5 10.5L7.5 9.4l-.8-3.1"></path>' +
      '<path d="M19.5 13.5l-3 1.1.8 3.1"></path>' +
      '<path d="M17.3 6.3l-.8 3.1 3 1.1"></path>' +
      '<path d="M6.7 17.7l.8-3.1-3-1.1"></path>' +
    '</svg>';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function hasProfileCooldown(profile) {
    if (profile && profile.workout && profile.workout.cooldownMin != null) {
      return Number(profile.workout.cooldownMin) > 0;
    }
    return true;
  }

  function formatLimitNum(v) {
    return (Math.floor(v) === v) ? String(v) : v.toFixed(1);
  }

  function syncLimitsDom(p) {
    if (!els) return;
    var maxSpdDisp = Math.round(STRIDE_UNITS.kphToDisplay(limits.maxKph, p));
    var midSpdDisp = Math.round(maxSpdDisp * 0.5);
    var maxGradeVal = Number(limits.maxGrade) || 10;
    var minGradeVal = Number(limits.minGrade) || 0;
    var midGradeVal = Math.round(((maxGradeVal + minGradeVal) * 0.5) * 10) / 10;
    var maxGradeLbl = formatLimitNum(maxGradeVal);
    var minGradeLbl = formatLimitNum(minGradeVal);
    var midGradeLbl = formatLimitNum(midGradeVal);
    if (els.incRulerMax) els.incRulerMax.textContent = t('stu_max_short') + ' ' + maxGradeLbl + '%';
    if (els.spdRulerMax) els.spdRulerMax.textContent = t('stu_max_short') + ' ' + maxSpdDisp;
    if (els.ySpdTop) els.ySpdTop.textContent = String(maxSpdDisp);
    if (els.ySpdMid) els.ySpdMid.textContent = String(midSpdDisp);
    if (els.yIncTop) els.yIncTop.textContent = maxGradeLbl + '%';
    if (els.yIncMid) els.yIncMid.textContent = midGradeLbl + '%';
    if (els.yIncBot) els.yIncBot.textContent = minGradeLbl + '%';
  }

  function studioPalette(count) {
    return ZONE_PALETTES[count] || ZONE_PALETTES[5];
  }

  function studioZoneColor(idx) {
    var n = (hrTracker && hrTracker.zones) ? hrTracker.zones.length : 5;
    var pal = studioPalette(n);
    if (idx < 0 || idx >= pal.length) return '#cfd4dc';
    return pal[idx];
  }

  function softZoneColor(hex) {
    var key = String(hex || '').toUpperCase();
    return SOFT_ZONE_COLORS[key] || hex || '#E2E8F0';
  }

  function pillTextColor(hex) {
    var h = String(hex || '').toUpperCase();
    return (h === '#F59E0B' || h === '#22C55E') ? '#12151c' : '#ffffff';
  }

  function formatMmssPad(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function formatMmssShort(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var mm = h > 0 ? (m < 10 ? '0' + m : '' + m) : '' + m;
    return (h > 0 ? h + ':' : '') + mm + ':' + (r < 10 ? '0' + r : '' + r);
  }

  function estimateWatts(speedKph, inclinePct) {
    if (!speedKph || speedKph <= 0.1) return 0;
    var massKg = 70;
    var v = speedKph / 3.6;
    var grade = Math.max(0, Number(inclinePct) || 0) / 100;
    return Math.round(massKg * v * 1.02 + massKg * 9.81 * v * grade);
  }

  function zoneRangeText(idx) {
    if (!hrTracker || !hrTracker.zones || !hrTracker.bounds) return '';
    var n = hrTracker.zones.length;
    var b = hrTracker.bounds;
    if (idx <= 0) return '< ' + b[0] + ' bpm';
    if (idx >= n - 1) return '\u2265 ' + b[n - 2] + ' bpm';
    return b[idx - 1] + '\u2013' + (b[idx] - 1) + ' bpm';
  }

  function shortZoneBounds(idx) {
    if (!hrTracker || !hrTracker.zones || !hrTracker.bounds) return '';
    var n = hrTracker.zones.length;
    var b = hrTracker.bounds;
    if (idx <= 0) return '< ' + b[0];
    if (idx >= n - 1) return '\u2265 ' + b[n - 2];
    return b[idx - 1] + '-' + b[idx];
  }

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
    var frac = clamp((bpm - lo) / Math.max(1, hi - lo), 0.06, 0.94);
    return { zi: zi, frac: frac, n: n };
  }

  function hrChartY(bpm, H) {
    var pos = hrZonePosition(bpm, null);
    return H - ((pos.zi + pos.frac) / pos.n) * H;
  }

  function buildTicksHtml() {
    var out = '';
    for (var i = 0; i < TICK_COUNT; i++) {
      out += '<div class="stu-tick"></div>';
    }
    return out;
  }

  function updateRuler(tickNodes, pillNode, valNode, upZone, downZone, frac, valText, isLeft, prevQuant) {
    var clamped = clamp(frac, 0, 1);
    var quant = Math.round(clamped * 200);
    if (valNode) valNode.textContent = valText;
    if (quant === prevQuant) return prevQuant;

    var posPct = clamp(clamped * 100, 18, 82);
    var pctStr = posPct.toFixed(1) + '%';
    if (pillNode) pillNode.style.bottom = pctStr;
    if (upZone) upZone.style.bottom = pctStr;
    if (downZone) downZone.style.height = pctStr;

    var fIdx = clamped * (TICK_COUNT - 1);
    for (var i = 0; i < tickNodes.length; i++) {
      var d = Math.abs(i - fIdx);
      var node = tickNodes[i];
      if (d <= 0.5) {
        node.style.width = '60px';
        node.style.height = '3.5px';
        node.style.backgroundColor = '#ffffff';
        node.style.boxShadow = '0 0 10px rgba(255,255,255,0.65)';
      } else if (d < 3.5) {
        var w = Math.round(24 + 32 * Math.exp(-d * d / 2.8));
        var h = d < 1.5 ? 2.5 : 2;
        var a = 0.40 + 0.48 * Math.exp(-d * d / 3.0);
        node.style.width = w + 'px';
        node.style.height = h + 'px';
        node.style.backgroundColor = 'rgba(255,255,255,' + a.toFixed(2) + ')';
        node.style.boxShadow = 'none';
      } else {
        node.style.width = (i % 5 === 0) ? '32px' : '22px';
        node.style.height = '1.5px';
        node.style.backgroundColor = (i % 5 === 0) ? 'rgba(255,255,255,0.52)' : 'rgba(255,255,255,0.34)';
        node.style.boxShadow = 'none';
      }
      if (isLeft) node.style.marginRight = '0';
      else node.style.marginLeft = '0';
    }
    return quant;
  }

  function rangeLabel(key) {
    return t(key === '30m' ? 'stu_range_30m' : (key === 'all' ? 'stu_range_all' : 'stu_range_10m'));
  }

  function nextRange(key) {
    return key === '10m' ? '30m' : (key === '30m' ? 'all' : '10m');
  }

  function buildRangeCycleHtml(elName) {
    return '' +
      '<button type="button" class="stu-range-cycle" data-el="' + elName + '">' +
        ICO_RANGE_CLOCK +
        '<span data-el="' + elName + 'Lbl">' + esc(t('stu_range_10m')) + '</span>' +
      '</button>';
  }

  function buildZonePillsHtml() {
    var zones = hrTracker.zones;
    var out = '';
    for (var i = 0; i < zones.length; i++) {
      var z = zones[i];
      var col = studioZoneColor(i);
      var txt = pillTextColor(col);
      out +=
        '<div class="stu-zslot" data-stuzslot="' + i + '">' +
          '<div class="stu-zcaret" data-stuzcaret="' + i + '"></div>' +
          '<div class="stu-zpill" data-stuzpill="' + i + '" style="background:' + col + ';color:' + txt + '">' +
            '<span data-stuztxt="' + i + '">' + esc(z.z) + '</span>' +
          '</div>' +
          '<div class="stu-zdot" data-stuzdot="' + i + '" style="background:' + col + '"></div>' +
        '</div>';
    }
    return out;
  }

  function buildHrChartParts() {
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    var n = zones.length;
    var bandH = HC_H / Math.max(1, n);
    var segBarHtml = '';
    var locks = '';
    var dividers = '';
    var zLbls = '';
    var gradStops = '';
    var velevSegs = '';

    for (var i = 0; i < n; i++) {
      var col = studioZoneColor(i);
      var yTop = HC_H - (i + 1) * bandH;
      locks += '<rect data-stuhclock="' + i + '" x="1.5" y="' + (yTop + 1.5).toFixed(2) + '" width="' + (PLOT_X_MAX - 3) +
        '" height="' + Math.max(2, bandH - 3).toFixed(2) + '" rx="3" ry="3" fill="none" stroke="' + col +
        '" stroke-width="1.5" stroke-dasharray="6 4" opacity="0"/>';

      var midPct = (((yTop + bandH * 0.5) / HC_H) * 100).toFixed(2);
      zLbls +=
        '<div class="stu-hc-zlbl" data-stuhczlbl="' + i + '" style="top:' + midPct + '%">' +
          esc(t('stu_zone_word') + ' ' + zones[i].z) +
        '</div>';

      var s0 = (i / Math.max(1, n)) * 100 + (i === 0 ? 0 : 1.0);
      var s1 = ((i + 1) / Math.max(1, n)) * 100 - (i === n - 1 ? 0 : 1.0);
      gradStops += '<stop offset="' + s0.toFixed(2) + '%" stop-color="' + col + '"/>';
      gradStops += '<stop offset="' + s1.toFixed(2) + '%" stop-color="' + col + '"/>';
    }

    // Horizontal distribution bar & vertical right gauge ordered highest zone -> lowest zone
    for (var d = n - 1; d >= 0; d--) {
      var dCol = studioZoneColor(d);
      segBarHtml +=
        '<div class="stu-seg" data-stuhcseg="' + d + '" style="display:none;background:' + dCol + '">' +
          '<span class="stu-seg-p" data-stuhcsegp="' + d + '"></span>' +
          '<span class="stu-seg-t" data-stuhcsegt="' + d + '"></span>' +
        '</div>';
      velevSegs +=
        '<div class="stu-velev-seg" data-stuvelevseg="' + d + '" style="background:' + dCol + '"></div>';
    }

    for (var b = 0; b < bounds.length; b++) {
      var yLine = HC_H - (b + 1) * bandH;
      dividers += '<line x1="0" y1="' + yLine.toFixed(2) + '" x2="' + PLOT_X_MAX + '" y2="' + yLine.toFixed(2) +
        '" stroke="rgba(255,255,255,0.12)" stroke-width="1" stroke-dasharray="4 4"/>';
    }

    var vGrid = '';
    for (var g = 1; g <= 4; g++) {
      var gx = (g / 5) * PLOT_X_MAX;
      vGrid += '<line x1="' + gx.toFixed(1) + '" y1="0" x2="' + gx.toFixed(1) + '" y2="' + HC_H +
        '" stroke="rgba(255,255,255,0.04)" stroke-width="1"/>';
    }

    return {
      segBarHtml: segBarHtml, vGrid: vGrid, dividers: dividers, locks: locks,
      gradStops: gradStops, zLbls: zLbls, velevSegs: velevSegs
    };
  }

  function buildStatsZoneRowsHtml() {
    var zones = hrTracker.zones;
    var out = '';
    for (var i = zones.length - 1; i >= 0; i--) {
      var col = studioZoneColor(i);
      out +=
        '<div class="stu-st-zrow empty" data-stustzrow="' + i + '">' +
          '<div class="stu-st-zfill" data-stustzfill="' + i + '" style="background:' + col + ';width:0%"></div>' +
          '<div class="stu-st-zedge" data-stustzedge="' + i + '" style="background:' + col + ';left:0%;opacity:0"></div>' +
          '<div class="stu-st-zcontent">' +
            '<span class="stu-st-zpct" data-stustzpct="' + i + '">0%</span>' +
            '<span class="stu-st-ztime" data-stustztime="' + i + '"></span>' +
          '</div>' +
        '</div>';
    }
    return out;
  }

  function resolveWindow(rangeKey, samples, nowTs) {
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

  function syncAxisSpans(axisEl, winMin) {
    if (!axisEl) return;
    var spans = axisEl.querySelectorAll('span');
    var stepMin = winMin / 5;
    for (var i = 0; i < spans.length; i++) {
      if (i < 5) {
        var val = (5 - i) * stepMin;
        var label = (Math.floor(val) === val) ? String(val) : val.toFixed(1);
        spans[i].textContent = t('stu_axis_min', { n: label });
      } else {
        spans[i].textContent = t('hc_now_short');
      }
    }
  }

  function smoothSeries(rawSeg, winMs, prop) {
    if (!rawSeg || !rawSeg.length) return [];
    if (rawSeg.length === 1) return [{ ts: rawSeg[0].ts, v: rawSeg[0][prop] }];
    var bucketMs = Math.max(4000, Math.round(winMs / 60));
    var buckets = [];
    var curIdx = -1;
    var sumTs = 0;
    var sumV = 0;
    var cnt = 0;
    var t0 = rawSeg[0].ts;
    for (var i = 0; i < rawSeg.length; i++) {
      var smp = rawSeg[i];
      var bi = Math.floor((smp.ts - t0) / bucketMs);
      if (bi !== curIdx) {
        if (cnt > 0) buckets.push({ ts: sumTs / cnt, v: sumV / cnt });
        curIdx = bi;
        sumTs = smp.ts;
        sumV = smp[prop];
        cnt = 1;
      } else {
        sumTs += smp.ts;
        sumV += smp[prop];
        cnt++;
      }
    }
    if (cnt > 0) buckets.push({ ts: sumTs / cnt, v: sumV / cnt });

    var m = buckets.length;
    buckets[0].ts = rawSeg[0].ts;
    buckets[m - 1].ts = rawSeg[rawSeg.length - 1].ts;

    if (m >= 3) {
      var vals = new Array(m);
      for (var vi = 0; vi < m; vi++) vals[vi] = buckets[vi].v;
      for (var pass = 0; pass < 3; pass++) {
        var next = new Array(m);
        next[0] = 0.75 * vals[0] + 0.25 * vals[1];
        for (var j = 1; j < m - 1; j++) {
          next[j] = 0.25 * vals[j - 1] + 0.5 * vals[j] + 0.25 * vals[j + 1];
        }
        next[m - 1] = 0.30 * vals[m - 2] + 0.70 * vals[m - 1];
        vals = next;
      }
      for (var vo = 0; vo < m; vo++) buckets[vo].v = vals[vo];
    }
    return buckets;
  }

  function buildSmoothPath(pts) {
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
    if (pts.length === 2) return d + ' L' + pts[1].x.toFixed(1) + ',' + pts[1].y.toFixed(1);
    for (var j = 1; j < pts.length - 1; j++) {
      var mx = (pts[j].x + pts[j + 1].x) * 0.5;
      var my = (pts[j].y + pts[j + 1].y) * 0.5;
      d += ' Q' + pts[j].x.toFixed(1) + ',' + pts[j].y.toFixed(1) + ' ' + mx.toFixed(1) + ',' + my.toFixed(1);
    }
    var lastPt = pts[pts.length - 1];
    return d + ' L' + lastPt.x.toFixed(1) + ',' + lastPt.y.toFixed(1);
  }

  function syncHrAxis(winMin) {
    if (els.hcAxis) {
      var spans = els.hcAxis.querySelectorAll('span');
      var half = winMin * 0.5;
      var halfLabel = (Math.floor(half) === half) ? String(half) : half.toFixed(1);
      if (spans.length >= 3) {
        spans[0].textContent = t('stu_axis_min', { n: winMin });
        spans[1].textContent = t('stu_axis_min', { n: halfLabel });
        spans[2].textContent = t('hc_now_short');
      }
    }
    if (els.hcRangeBtnLbl) els.hcRangeBtnLbl.textContent = rangeLabel(hrRange);
  }

  function syncHrAreaHorizontalGrad(colorPts) {
    if (!els || !els.hcAreaGrad) return;
    if (!colorPts || !colorPts.length) return;
    var stops = [];
    for (var i = 0; i < colorPts.length; i++) {
      var cp = colorPts[i];
      var pct = clamp((cp.x / PLOT_X_MAX) * 100, 0, 100);
      var prev = stops.length ? stops[stops.length - 1] : null;
      var prev2 = stops.length > 1 ? stops[stops.length - 2] : null;
      // Keep only the first and last point of each consecutive same-color run
      // so zone plateaus stay solid underneath and transitions fade smoothly.
      if (prev && prev2 && prev.col === cp.col && prev2.col === cp.col) {
        prev.pct = pct;
      } else {
        stops.push({ pct: pct, col: cp.col });
      }
    }
    if (stops.length === 1) {
      stops = [{ pct: 0, col: stops[0].col }, { pct: 100, col: stops[0].col }];
    }
    var sigParts = [];
    for (var s = 0; s < stops.length; s++) {
      sigParts.push((Math.round(stops[s].pct * 2) / 2) + ':' + stops[s].col);
    }
    var sig = sigParts.join('|');
    if (sig === lastHcAreaSig) return;
    lastHcAreaSig = sig;

    var gradEl = els.hcAreaGrad;
    while (gradEl.firstChild) gradEl.removeChild(gradEl.firstChild);
    for (var k = 0; k < stops.length; k++) {
      var stopEl = document.createElementNS(SVG_NS, 'stop');
      stopEl.setAttribute('offset', stops[k].pct.toFixed(2) + '%');
      stopEl.setAttribute('stop-color', stops[k].col);
      gradEl.appendChild(stopEl);
    }
  }

  function updateHrChartSvg(nowTs) {
    if (!els || !els.hcLine) return;
    var win = resolveWindow(hrRange, hrSamples, nowTs);
    syncHrAxis(win.winMin);

    if (!hrSamples.length) {
      els.hcArea.setAttribute('d', '');
      els.hcHalo.setAttribute('d', '');
      els.hcLine.setAttribute('d', '');
      if (els.hcEndGlow) els.hcEndGlow.setAttribute('opacity', '0');
      if (els.hcEndDot) els.hcEndDot.setAttribute('opacity', '0');
      return;
    }

    var cutoffTs = nowTs - win.winMs;
    var gapMs = Math.max(HR_GAP_MS, win.winMs * 0.04);
    var rawSegs = [];
    var curSeg = [];
    var prevTs = 0;
    var lastBefore = null;
    var anchored = false;
    var cntBpm = 0;

    for (var i = 0; i < hrSamples.length; i++) {
      var smp = hrSamples[i];
      if (smp.ts < cutoffTs) { lastBefore = smp; continue; }
      if (smp.ts > nowTs) continue;
      if (!anchored) {
        anchored = true;
        if (lastBefore && (smp.ts - lastBefore.ts) <= gapMs) {
          var ratio = (cutoffTs - lastBefore.ts) / Math.max(1, smp.ts - lastBefore.ts);
          curSeg.push({ ts: cutoffTs, bpm: lastBefore.bpm + (smp.bpm - lastBefore.bpm) * ratio });
          prevTs = cutoffTs;
        }
      }
      if (prevTs > 0 && (smp.ts - prevTs) > gapMs && curSeg.length) {
        rawSegs.push(curSeg);
        curSeg = [];
      }
      curSeg.push(smp);
      prevTs = smp.ts;
      cntBpm++;
    }
    if (curSeg.length) rawSegs.push(curSeg);

    if (!cntBpm || !rawSegs.length) {
      els.hcArea.setAttribute('d', '');
      els.hcHalo.setAttribute('d', '');
      els.hcLine.setAttribute('d', '');
      if (els.hcEndGlow) els.hcEndGlow.setAttribute('opacity', '0');
      if (els.hcEndDot) els.hcEndDot.setAttribute('opacity', '0');
      return;
    }

    var HZ = global.STRIDE_HR_ZONES;
    var bounds = hrTracker ? hrTracker.bounds : [];
    var zCount = (hrTracker && hrTracker.zones) ? hrTracker.zones.length : 5;
    var dParts = [];
    var areaParts = [];
    var colorPts = [];
    var lastPt = null;
    var minY = HC_H;
    for (var si = 0; si < rawSegs.length; si++) {
      var sm = STRIDE_HUD_COMMON.smoothHrSeries(rawSegs[si], 'bpm', { tauSec: 4.0, medianWindow: 5, maxPoints: 110 });
      var pts = [];
      for (var pi = 0; pi < sm.length; pi++) {
        var age = clamp(nowTs - sm[pi].ts, 0, win.winMs);
        var px = PLOT_X_MAX - (age / win.winMs) * PLOT_X_MAX;
        var py = hrChartY(sm[pi].v, HC_H);
        if (py < minY) minY = py;
        var zi = clamp(HZ.zoneIndexForBpm(sm[pi].v, bounds), 0, zCount - 1);
        pts.push({ x: px, y: py });
        colorPts.push({ x: px, col: studioZoneColor(zi) });
      }
      if (pts.length) lastPt = pts[pts.length - 1];
      var segD = STRIDE_HUD_COMMON.buildTrendPath(pts);
      dParts.push(segD);
      if (pts.length >= 2) {
        areaParts.push(
          segD + ' L' + pts[pts.length - 1].x.toFixed(1) + ',' + HC_H +
          ' L' + pts[0].x.toFixed(1) + ',' + HC_H + ' Z'
        );
      }
    }
    var d = dParts.join(' ');
    syncHrAreaHorizontalGrad(colorPts);
    if (els.hcAreaMaskGrad) {
      els.hcAreaMaskGrad.setAttribute('y1', Math.max(0, minY - 4).toFixed(1));
    }
    els.hcArea.setAttribute('d', areaParts.join(' '));
    els.hcHalo.setAttribute('d', d);
    els.hcLine.setAttribute('d', d);
    if (lastPt && els.hcEndGlow && els.hcEndDot) {
      var lx = lastPt.x.toFixed(1);
      var ly = lastPt.y.toFixed(1);
      els.hcEndGlow.setAttribute('cx', lx);
      els.hcEndGlow.setAttribute('cy', ly);
      els.hcEndGlow.setAttribute('opacity', '1');
      els.hcEndDot.setAttribute('cx', lx);
      els.hcEndDot.setAttribute('cy', ly);
      els.hcEndDot.setAttribute('opacity', '1');
    } else {
      if (els.hcEndGlow) els.hcEndGlow.setAttribute('opacity', '0');
      if (els.hcEndDot) els.hcEndDot.setAttribute('opacity', '0');
    }
  }

  function updateMotionCharts(nowTs) {
    if (!els) return;
    var win = resolveWindow(spRange, motionSamples, nowTs);
    syncAxisSpans(els.spCombAxis, win.winMin);
    syncAxisSpans(els.spStackAxis, win.winMin);
    var rLbl = rangeLabel(spRange);
    if (els.spCombRangeBtnLbl) els.spCombRangeBtnLbl.textContent = rLbl;
    if (els.spStackRangeBtnLbl) els.spStackRangeBtnLbl.textContent = rLbl;

    var maxKph = Math.max(2, limits.maxKph || 16);
    var minG = limits.minGrade || 0;
    var maxG = limits.maxGrade || 10;
    if (maxG <= minG) maxG = minG + 10;

    if (!motionSamples.length) {
      els.spCombIncLine.setAttribute('d', '');
      els.spCombIncArea.setAttribute('d', '');
      els.spCombSpdGlow.setAttribute('d', '');
      els.spCombSpdLine.setAttribute('d', '');
      els.spCombSpdDot.setAttribute('opacity', '0');
      els.spSubSpdArea.setAttribute('d', '');
      els.spSubSpdLine.setAttribute('d', '');
      els.spSubSpdDot.setAttribute('opacity', '0');
      els.spSubIncArea.setAttribute('d', '');
      els.spSubIncLine.setAttribute('d', '');
      els.spSubIncDot.setAttribute('opacity', '0');
      return;
    }

    var cutoffTs = nowTs - win.winMs;
    var seg = [];
    var lastBefore = null;
    for (var i = 0; i < motionSamples.length; i++) {
      var smp = motionSamples[i];
      if (smp.ts < cutoffTs) { lastBefore = smp; continue; }
      if (smp.ts > nowTs) continue;
      if (!seg.length && lastBefore) {
        seg.push({ ts: cutoffTs, kph: lastBefore.kph, inc: lastBefore.inc });
      }
      seg.push(smp);
    }
    if (!seg.length && lastBefore) {
      seg.push({ ts: cutoffTs, kph: lastBefore.kph, inc: lastBefore.inc });
      seg.push({ ts: nowTs, kph: lastBefore.kph, inc: lastBefore.inc });
    }
    if (!seg.length) return;

    var smKph = smoothSeries(seg, win.winMs, 'kph');
    var smInc = smoothSeries(seg, win.winMs, 'inc');

    function toPts(arr, lo, hi, H, padTop, padBot) {
      var span = Math.max(0.5, hi - lo);
      var usable = H - padTop - padBot;
      var out = [];
      for (var k = 0; k < arr.length; k++) {
        var age = clamp(nowTs - arr[k].ts, 0, win.winMs);
        var norm = clamp((arr[k].v - lo) / span, 0, 1);
        out.push({ x: SVG_W - (age / win.winMs) * SVG_W, y: padTop + (1 - norm) * usable });
      }
      return out;
    }

    function areaD(lineD, pts, H) {
      if (!lineD || !pts.length) return '';
      var first = pts[0];
      var last = pts[pts.length - 1];
      return lineD + ' L' + last.x.toFixed(1) + ',' + H + ' L' + first.x.toFixed(1) + ',' + H + ' Z';
    }

    // Combined chart (Page 1)
    var cIncPts = toPts(smInc, minG, maxG, SP_COMB_H, 24, 6);
    var cSpdPts = toPts(smKph, 0, maxKph, SP_COMB_H, 12, 10);
    var cIncD = buildSmoothPath(cIncPts);
    var cSpdD = buildSmoothPath(cSpdPts);
    els.spCombIncLine.setAttribute('d', cIncD);
    els.spCombIncArea.setAttribute('d', areaD(cIncD, cIncPts, SP_COMB_H));
    els.spCombSpdGlow.setAttribute('d', cSpdD);
    els.spCombSpdLine.setAttribute('d', cSpdD);
    if (cSpdPts.length) {
      var cl = cSpdPts[cSpdPts.length - 1];
      els.spCombSpdDot.setAttribute('cx', cl.x.toFixed(1));
      els.spCombSpdDot.setAttribute('cy', cl.y.toFixed(1));
      els.spCombSpdDot.setAttribute('opacity', '1');
    }

    // Stacked charts (Page 2)
    var sSpdPts = toPts(smKph, 0, maxKph, SP_SUB_H, 8, 6);
    var sIncPts = toPts(smInc, minG, maxG, SP_SUB_H, 10, 4);
    var sSpdD = buildSmoothPath(sSpdPts);
    var sIncD = buildSmoothPath(sIncPts);
    els.spSubSpdLine.setAttribute('d', sSpdD);
    els.spSubSpdArea.setAttribute('d', areaD(sSpdD, sSpdPts, SP_SUB_H));
    if (sSpdPts.length) {
      var sl = sSpdPts[sSpdPts.length - 1];
      els.spSubSpdDot.setAttribute('cx', sl.x.toFixed(1));
      els.spSubSpdDot.setAttribute('cy', sl.y.toFixed(1));
      els.spSubSpdDot.setAttribute('opacity', '1');
    }
    els.spSubIncLine.setAttribute('d', sIncD);
    els.spSubIncArea.setAttribute('d', areaD(sIncD, sIncPts, SP_SUB_H));
    if (sIncPts.length) {
      var il = sIncPts[sIncPts.length - 1];
      els.spSubIncDot.setAttribute('cx', il.x.toFixed(1));
      els.spSubIncDot.setAttribute('cy', il.y.toFixed(1));
      els.spSubIncDot.setAttribute('opacity', '1');
    }
  }

  function syncCardPages() {
    if (!els || !cache) return;
    els.hrPage0.style.display = (leftPage === 0) ? 'flex' : 'none';
    els.hrPage1.style.display = (leftPage === 1) ? 'flex' : 'none';
    for (var i = 0; i < cache.leftDots.length; i++) {
      if (i === leftPage) cache.leftDots[i].classList.add('on');
      else cache.leftDots[i].classList.remove('on');
    }

    els.spPage0.style.display = (rightPage === 0) ? 'flex' : 'none';
    els.spPage1.style.display = (rightPage === 1) ? 'flex' : 'none';
    els.spPage2.style.display = (rightPage === 2) ? 'flex' : 'none';
    for (var j = 0; j < cache.rightDots.length; j++) {
      if (j === rightPage) cache.rightDots[j].classList.add('on');
      else cache.rightDots[j].classList.remove('on');
    }

    var now = Date.now();
    if (leftPage === 1) updateHrChartSvg(now);
    if (rightPage === 0 || rightPage === 1) updateMotionCharts(now);
    if (lastRenderArgs) {
      syncHrAndStatsDom(lastRenderArgs.now, lastRenderArgs.s, lastRenderArgs.hr, lastRenderArgs.profile);
    }
  }

  function updateLockedVisuals() {
    if (!cache) return;
    for (var i = 0; i < cache.zPills.length; i++) {
      if (i === lockedZoneIdx) cache.zPills[i].classList.add('locked');
      else cache.zPills[i].classList.remove('locked');
    }
    for (var k = 0; k < cache.hcLockRects.length; k++) {
      cache.hcLockRects[k].setAttribute('opacity', (k === lockedZoneIdx) ? '0.90' : '0');
    }
  }

  function clearAllLongPressTimers() {
    for (var i = 0; i < longPressClears.length; i++) {
      try { longPressClears[i](); } catch (e) {}
    }
    longPressClears = [];
  }

  function bindPillLongPress(slotEl, idx) {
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
        if (lastRenderArgs) {
          syncHrAndStatsDom(lastRenderArgs.now, lastRenderArgs.s, lastRenderArgs.hr, lastRenderArgs.profile);
        }
      }, 550);
    }
    function onMove(e) {
      if (!timer || !e || !e.touches || !e.touches[0]) return;
      var dx = e.touches[0].clientX - startX;
      var dy = e.touches[0].clientY - startY;
      if (dx * dx + dy * dy > 196) clearT();
    }
    slotEl.addEventListener('touchstart', startHold, { passive: true });
    slotEl.addEventListener('touchmove', onMove, { passive: true });
    slotEl.addEventListener('touchend', clearT);
    slotEl.addEventListener('touchcancel', clearT);
    slotEl.addEventListener('mousedown', startHold);
    slotEl.addEventListener('mouseup', clearT);
    slotEl.addEventListener('mouseleave', clearT);
  }

  function isInteractiveTarget(node, stopEl) {
    var el = node;
    while (el && el !== stopEl) {
      if (el.tagName && String(el.tagName).toUpperCase() === 'BUTTON') return true;
      if (el.className && typeof el.className === 'string' && el.className.indexOf('stu-range-cycle') >= 0) return true;
      el = el.parentNode;
    }
    return false;
  }

  function bindCardSwipe(cardEl, onStep) {
    var tActive = false;
    var sx = 0;
    var sy = 0;
    cardEl.addEventListener('touchstart', function (e) {
      var pt = e.touches && e.touches[0];
      if (!pt || (e.touches && e.touches.length > 1) || isInteractiveTarget(e.target, cardEl)) {
        tActive = false;
        return;
      }
      tActive = true;
      sx = pt.clientX;
      sy = pt.clientY;
    }, { passive: true });
    cardEl.addEventListener('touchend', function (e) {
      if (!tActive) return;
      tActive = false;
      if (longPressConsumed) { longPressConsumed = false; return; }
      var pt = e.changedTouches && e.changedTouches[0];
      if (!pt) return;
      var dx = pt.clientX - sx;
      var dy = pt.clientY - sy;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        onStep(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
    cardEl.addEventListener('touchcancel', function () { tActive = false; });

    var mActive = false;
    var mx = 0;
    var my = 0;
    cardEl.addEventListener('mousedown', function (e) {
      if (isInteractiveTarget(e.target, cardEl)) { mActive = false; return; }
      mActive = true;
      mx = e.clientX;
      my = e.clientY;
    });
    cardEl.addEventListener('mouseup', function (e) {
      if (!mActive) return;
      mActive = false;
      if (longPressConsumed) { longPressConsumed = false; return; }
      var dx = e.clientX - mx;
      var dy = e.clientY - my;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        onStep(dx < 0 ? 1 : -1);
      }
    });
    cardEl.addEventListener('mouseleave', function () { mActive = false; });
  }

  function syncHrAndStatsDom(now, s, hr, p) {
    if (!els || !cache || !hrTracker) return;
    var HZ = global.STRIDE_HR_ZONES;
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    var zoneSecs = hrTracker.zoneSecs;
    var hasHr = hr.hasHr;
    var zIdx = hr.zIdx;
    var activeCol = (hasHr && zIdx >= 0) ? studioZoneColor(zIdx) : '#cfd4dc';
    var pctInfo = HZ.displayPercent(hasHr ? hr.displayBpm : 0, hrTracker.config, p && p.language);
    var stintStr = (hasHr && zoneStintIdx >= 0) ? formatMmssPad(zoneStintSec) : '--:--';

    // BPM colored with active zone color (Page 1 & Page 2) + % & Zone/Session time (Page 2)
    els.hzBpm.textContent = hasHr ? String(hr.displayBpm) : '--';
    els.hzBpm.style.color = hasHr ? activeCol : '#d4d9e2';
    els.hzPct.textContent = pctInfo.text;

    // Header hierarchy on Page 2: zone-colored hero BPM, off-white %FCR, soft-accent zone timer
    els.hcBpm.textContent = hasHr ? String(hr.displayBpm) : '--';
    els.hcBpm.style.color = hasHr ? activeCol : '#94A3B8';
    els.hcHeart.style.color = hasHr ? activeCol : '#64748B';

    els.hcPctVal.textContent = (hasHr && pctInfo.pct != null) ? (pctInfo.pct + '%') : '--';
    els.hcPctVal.style.color = hasHr ? '#E2E8F0' : '#94A3B8';
    els.hcPctLbl.textContent = String(pctInfo.suffix || '%').replace(/^%\s*/, '') || '%';

    if (hcTimeMode === 'session') {
      els.hcTimeVal.textContent = formatMmssShort(s.elapsedSec);
      els.hcTimeVal.style.color = '#E2E8F0';
      els.hcTimeLbl.textContent = t('stu_session_tag');
    } else {
      els.hcTimeVal.textContent = stintStr;
      els.hcTimeVal.style.color = hasHr ? softZoneColor(activeCol) : '#94A3B8';
      els.hcTimeLbl.textContent = t('stu_time_in_zone');
    }

    // Dynamic accent colors for glowing end marker (area fill matches curve colors horizontally)
    var accentHex = hasHr ? activeCol : '#64748B';
    els.hcEndGlow.setAttribute('fill', accentHex);
    els.hcEndDot.setAttribute('fill', accentHex);

    // Zone stint pill (time since LAST zone entry) on Page 1
    if (hasHr && zIdx >= 0) {
      var zObj = zones[zIdx];
      var zGlow = HZ.hexToRgba(activeCol, 0.22);
      els.hzStintPill.textContent = t('hz_zone_prefix') + ' ' + zObj.z + ' \u00b7 ' + stintStr;
      els.hzStintPill.style.borderColor = activeCol;
      els.hzStintPill.style.color = activeCol;
      els.hzStintPill.style.backgroundColor = zGlow;
    } else {
      els.hzStintPill.textContent = '--:--';
      els.hzStintPill.style.borderColor = 'rgba(255,255,255,0.16)';
      els.hzStintPill.style.color = '#cfd4dc';
      els.hzStintPill.style.backgroundColor = 'rgba(255,255,255,0.08)';
    }

    // Zone target / active description line on Page 1
    var warnBoundIdx = -1;
    if (lockedZoneIdx >= 0 && lockedZoneIdx < bounds.length && hasHr && hr.smoothZoneBpm >= bounds[lockedZoneIdx]) {
      if (!overLockedSince) overLockedSince = now;
      if (now - overLockedSince >= 10000) warnBoundIdx = lockedZoneIdx;
    } else {
      overLockedSince = 0;
    }

    if (lockedZoneIdx >= 0 && lockedZoneIdx < zones.length) {
      var lkCol = studioZoneColor(lockedZoneIdx);
      els.hzRangeLbl.textContent = t('stu_target_zone');
      els.hzRangeVal.textContent = zoneRangeText(lockedZoneIdx) + ' (' + t('stu_zone_word') + ' ' + zones[lockedZoneIdx].z + ')';
      els.hzRangeVal.style.color = (warnBoundIdx >= 0) ? '#ff9f0a' : lkCol;
    } else if (hasHr && zIdx >= 0) {
      els.hzRangeLbl.textContent = t('stu_active_zone');
      els.hzRangeVal.textContent = zoneRangeText(zIdx) + ' (' + t('stu_zone_word') + ' ' + zones[zIdx].z + ')';
      els.hzRangeVal.style.color = activeCol;
    } else {
      els.hzRangeLbl.textContent = t('stu_no_hr');
      els.hzRangeVal.textContent = '';
    }

    // Total zone seconds for percentages
    var totalZoneSec = 0;
    for (var zt = 0; zt < zones.length; zt++) totalZoneSec += (zoneSecs[zt] || 0);

    // Update pills (Page 1), left band labels & Stats rows (Right Page 3)
    var visibleSegs = [];
    for (var i = 0; i < zones.length; i++) {
      var isAct = hasHr && i === zIdx;
      var secVal = zoneSecs[i] || 0;
      var pct = totalZoneSec > 0 ? Math.round((secVal / totalZoneSec) * 100) : 0;

      // Page 1 zone pills
      if (cache.zSlots[i]) {
        if (isAct) {
          cache.zSlots[i].classList.add('active');
          cache.zTxts[i].textContent = t('stu_zone_word') + ' ' + zones[i].z;
        } else {
          cache.zSlots[i].classList.remove('active');
          cache.zTxts[i].textContent = String(zones[i].z);
        }
      }

      // Page 2 left zone labels (BPM bounds shown on active zone only)
      if (cache.hcZLbls[i]) {
        if (isAct) {
          cache.hcZLbls[i].textContent = t('stu_zone_word') + ' ' + zones[i].z + ' (' + shortZoneBounds(i) + ')';
          cache.hcZLbls[i].classList.add('active');
        } else {
          cache.hcZLbls[i].textContent = t('stu_zone_word') + ' ' + zones[i].z;
          cache.hcZLbls[i].classList.remove('active');
        }
      }

      // Right card Page 3 Stats rows (indexed by zone index i, dark neutral bg + active outline)
      var fillW = pct;
      if (secVal > 0 && fillW < 3) fillW = 3;
      if (cache.stZRows[i]) {
        if (isAct) cache.stZRows[i].classList.add('active');
        else cache.stZRows[i].classList.remove('active');
        if (secVal <= 0) cache.stZRows[i].classList.add('empty');
        else cache.stZRows[i].classList.remove('empty');
        cache.stZRows[i].style.borderColor = isAct ? studioZoneColor(i) : 'rgba(255,255,255,0.08)';
      }
      if (cache.stZFills[i]) cache.stZFills[i].style.width = fillW + '%';
      if (cache.stZEdges[i]) {
        if (secVal > 0) {
          cache.stZEdges[i].style.left = fillW + '%';
          cache.stZEdges[i].style.opacity = '1';
        } else {
          cache.stZEdges[i].style.opacity = '0';
        }
      }
      if (cache.stZPcts[i]) cache.stZPcts[i].textContent = pct + '%';
      if (cache.stZTimes[i]) cache.stZTimes[i].textContent = secVal > 0 ? formatMmssShort(secVal) : '';
    }

    // Horizontal segmented distribution bar (highest zone left -> lowest zone right, >0s only)
    for (var sd = zones.length - 1; sd >= 0; sd--) {
      if ((zoneSecs[sd] || 0) > 0) visibleSegs.push(sd);
    }
    for (var si2 = 0; si2 < zones.length; si2++) {
      var segEl = cache.hcSegs[si2];
      if (!segEl) continue;
      var sSec = zoneSecs[si2] || 0;
      if (sSec <= 0) {
        segEl.style.display = 'none';
        segEl.classList.remove('first-vis');
        segEl.classList.remove('last-vis');
        segEl.classList.remove('tight');
        continue;
      }
      var sPct = totalZoneSec > 0 ? Math.round((sSec / totalZoneSec) * 100) : 0;
      segEl.style.display = 'flex';
      segEl.style.flex = String(Math.max(0.5, sPct));
      if (visibleSegs[0] === si2) segEl.classList.add('first-vis');
      else segEl.classList.remove('first-vis');
      if (visibleSegs[visibleSegs.length - 1] === si2) segEl.classList.add('last-vis');
      else segEl.classList.remove('last-vis');

      var pTxt = '';
      var tTxt = '';
      if (sPct >= 32) {
        pTxt = sPct + '%';
        tTxt = 'Z' + zones[si2].z + ' (' + formatMmssPad(sSec) + ')';
        segEl.classList.remove('tight');
      } else if (sPct >= 15) {
        pTxt = sPct + '%';
        tTxt = 'Z' + zones[si2].z;
        segEl.classList.remove('tight');
      } else if (sPct >= 8) {
        pTxt = sPct + '%';
        segEl.classList.add('tight');
      } else {
        segEl.classList.add('tight');
      }
      if (cache.hcSegPs[si2]) cache.hcSegPs[si2].textContent = pTxt;
      if (cache.hcSegTs[si2]) cache.hcSegTs[si2].textContent = tTxt;
    }

    // Segmented vertical right gauge
    var elevBpm = (hasHr && hr.displayBpm > 0) ? hr.displayBpm : s.pulseBpm;
    var instIdx = (hasHr && elevBpm > 0 && zones.length)
      ? clamp(HZ.zoneIndexForBpm(elevBpm, bounds), 0, zones.length - 1)
      : -1;
    for (var vi = 0; vi < zones.length; vi++) {
      var vSeg = cache.velevSegs[vi];
      if (!vSeg) continue;
      if (vi === instIdx) {
        vSeg.classList.add('active');
        vSeg.style.boxShadow = '0 0 10px ' + HZ.hexToRgba(studioZoneColor(vi), 0.55);
      } else {
        vSeg.classList.remove('active');
        vSeg.style.boxShadow = 'none';
      }
    }

    if (hasHr && elevBpm > 0 && zones.length) {
      var instCol = studioZoneColor(instIdx);
      var pos = hrZonePosition(elevBpm, null);
      var knobPct = clamp(((pos.zi + pos.frac) / pos.n) * 100, 4, 96);
      els.hcElevKnob.style.bottom = knobPct.toFixed(1) + '%';
      els.hcElevKnob.style.borderColor = instCol;
      els.hcElevKnob.style.boxShadow = '0 0 10px ' + HZ.hexToRgba(instCol, 0.70);
      els.hcElevKnob.style.opacity = '1';
    } else if (hrSamples.length > 0) {
      var lastBpm = hrSamples[hrSamples.length - 1].bpm;
      var lp = hrZonePosition(lastBpm, null);
      var lk = clamp(((lp.zi + lp.frac) / lp.n) * 100, 4, 96);
      els.hcElevKnob.style.bottom = lk.toFixed(1) + '%';
      els.hcElevKnob.style.borderColor = '#64748B';
      els.hcElevKnob.style.boxShadow = 'none';
      els.hcElevKnob.style.opacity = '0.65';
    } else {
      els.hcElevKnob.style.opacity = '0';
    }
  }

  function mount(container, actions, ctx) {
    var p = (ctx && ctx.appState && ctx.appState.activeProfile) ||
      { name: 'Guest', color: '#39e0ff', unitSystem: 'metric', speedMode: 'speed' };
    currentProfile = p;
    limits = STRIDE_HUD_COMMON.readBoardLimits(true);
    lastLimitsSig = limits.sig;

    leftPage = 0;
    rightPage = 0;
    hrRange = '10m';
    hcTimeMode = 'zone';
    spRange = '10m';
    sessionStartAt = Date.now();
    lastSampleAt = 0;
    hrSamples = [];
    motionSamples = [];
    elevGainM = 0;
    lastElevDistM = null;
    zoneStintIdx = -1;
    zoneStintSec = 0;
    lastStintTickAt = 0;
    lastStintHrAt = 0;
    lockedZoneIdx = -1;
    overLockedSince = 0;
    longPressConsumed = false;
    lastIncQuant = -1;
    lastSpdQuant = -1;
    lastHcAreaSig = '';
    lastRenderArgs = null;

    hrTracker = STRIDE_HUD_COMMON.createHrTracker(p);
    var initPctInfo = global.STRIDE_HR_ZONES.displayPercent(0, hrTracker.config, p && p.language);
    var initPctLbl = String(initPctInfo.suffix || '').replace(/^%\s*/, '') || t('stu_hrr_short');
    var hcParts = buildHrChartParts();
    var isImp = STRIDE_UNITS.isImperial(p);
    var maxSpdDisp = Math.round(STRIDE_UNITS.kphToDisplay(limits.maxKph, p));
    var midSpdDisp = Math.round(maxSpdDisp * 0.5);
    var maxGradeVal = Number(limits.maxGrade) || 10;
    var minGradeVal = Number(limits.minGrade) || 0;
    var midGradeVal = Math.round(((maxGradeVal + minGradeVal) * 0.5) * 10) / 10;
    var maxGradeLbl = formatLimitNum(maxGradeVal);
    var minGradeLbl = formatLimitNum(minGradeVal);
    var midGradeLbl = formatLimitNum(midGradeVal);

    var root = document.createElement('div');
    root.className = 'hud-root stu-root';
    root.innerHTML =
      /* TOP ROW: Clock left + Raised 5-metric pill center + spacer right */
      '<div class="stu-top">' +
        '<div class="stu-clock" data-el="clock">00:00</div>' +
        '<div class="stu-top-pill">' +
          '<div class="stu-tm-item">' +
            '<div class="stu-ico-badge">' + ICO_ROUTE + '</div>' +
            '<div class="stu-tm-txt"><div class="stu-tm-v" data-el="tDist">0.00</div><div class="stu-tm-k" data-el="tDistU">' + esc(STRIDE_UNITS.distance(0, p).unit) + '</div></div>' +
          '</div>' +
          '<div class="stu-tm-item">' +
            '<div class="stu-ico-badge">' + ICO_CLOCK + '</div>' +
            '<div class="stu-tm-txt"><div class="stu-tm-v" data-el="tTime">0:00</div><div class="stu-tm-k">' + esc(t('stu_elapsed_short')) + '</div></div>' +
          '</div>' +
          '<div class="stu-tm-item pace-hero">' +
            '<div class="stu-ico-badge">' + ICO_PACE + '</div>' +
            '<div class="stu-tm-txt"><div class="stu-tm-v" data-el="tPace">--:--</div><div class="stu-tm-k" data-el="tPaceU">' + esc(STRIDE_UNITS.paceUnit(p)) + '</div></div>' +
          '</div>' +
          '<div class="stu-tm-item">' +
            '<div class="stu-ico-badge">' + ICO_FLAME + '</div>' +
            '<div class="stu-tm-txt"><div class="stu-tm-v" data-el="tCal">0</div><div class="stu-tm-k">kcal</div></div>' +
          '</div>' +
          '<div class="stu-tm-item">' +
            '<div class="stu-ico-badge">' + ICO_MOUNTAIN + '</div>' +
            '<div class="stu-tm-txt"><div class="stu-tm-v" data-el="tElev">0</div><div class="stu-tm-k" data-el="tElevU">' + esc(isImp ? t('stu_vert_gain_ft') : t('stu_vert_gain_m')) + '</div></div>' +
          '</div>' +
        '</div>' +
        '<div class="stu-top-spacer"></div>' +
      '</div>' +

      /* MIDDLE ROW: Left incline ruler + 2 rounded cards + right speed ruler */
      '<div class="stu-mid">' +
        '<div class="stu-ruler left">' +
          '<div class="stu-ruler-track">' +
            '<div class="stu-ticks" data-el="incTicks">' + buildTicksHtml() + '</div>' +
            '<div class="stu-ruler-zone zone-up" data-el="incUpZone" style="bottom:18%"></div>' +
            '<div class="stu-ruler-zone zone-dn" data-el="incDownZone" style="height:18%"></div>' +
            '<div class="stu-ruler-pill inc" data-el="incPill" style="bottom:18%">' +
              '<div class="stu-rp-val" data-el="incVal">0.0</div>' +
              '<div class="stu-rp-unit">%</div>' +
            '</div>' +
          '</div>' +
          '<div class="stu-ruler-foot">' +
            '<div class="stu-ruler-unit">%</div>' +
            '<div class="stu-ruler-max" data-el="incRulerMax">' + esc(t('stu_max_short') + ' ' + maxGradeLbl + '%') + '</div>' +
          '</div>' +
        '</div>' +

        '<div class="stu-cards">' +
          '<div class="stu-phase-bar" data-el="phaseBar">' +
            '<div class="stu-phase-l">' +
              '<span class="stu-phase-tag" data-el="phaseTag"></span>' +
              '<span class="stu-phase-time" data-el="phaseTime">0:00</span>' +
            '</div>' +
            '<button type="button" class="stu-phase-skip" data-el="phaseSkip">' + esc(t('btn_skip')) + '</button>' +
          '</div>' +

          '<div class="stu-cards-row">' +
            /* LEFT CARD: Cardio (Page 0: Zone Pills, Page 1: HR Curve) */
            '<div class="stu-card" data-el="leftCard">' +
              '<div class="stu-card-body">' +
                /* Page 0: Zones */
                '<div class="stu-page" data-el="hrPage0">' +
                  '<div class="stu-card-head">' +
                    '<div class="stu-card-title">' + ICO_ECG + '<span>' + esc(t('stu_card_hr')) + '</span></div>' +
                    '<div class="stu-stint-pill" data-el="hzStintPill">--:--</div>' +
                  '</div>' +
                  '<div class="stu-hz-hero">' +
                    '<div class="stu-hz-bpm-row">' +
                      '<span class="stu-hz-bpm" data-el="hzBpm">--</span>' +
                      '<span class="stu-hz-u">bpm</span>' +
                    '</div>' +
                    '<div class="stu-hz-pct" data-el="hzPct">--</div>' +
                  '</div>' +
                  '<div class="stu-hz-range">' +
                    '<span class="stu-hz-rlbl" data-el="hzRangeLbl">' + esc(t('stu_no_hr')) + '</span> ' +
                    '<span class="stu-hz-rval" data-el="hzRangeVal"></span>' +
                  '</div>' +
                  '<div class="stu-zpills" data-el="zPills">' + buildZonePillsHtml() + '</div>' +
                '</div>' +

                /* Page 1: HR Curve with hierarchical header, segmented distribution bar & horizontal gradient area */
                '<div class="stu-page" data-el="hrPage1" style="display:none">' +
                  '<div class="stu-hc-top3">' +
                    '<div class="stu-hc-metric hero">' +
                      '<div class="stu-hc-bpm-row">' +
                        '<span class="stu-hc-bpm-val" data-el="hcBpm">--</span>' +
                      '</div>' +
                      '<div class="stu-hc-sublbl"><span class="stu-hc-heart" data-el="hcHeart">' + ICO_HEART_SM + '</span><span>BPM</span></div>' +
                    '</div>' +
                    '<div class="stu-hc-metric center">' +
                      '<div class="stu-hc-mid-val" data-el="hcPctVal">--</div>' +
                      '<div class="stu-hc-sublbl" data-el="hcPctLbl">' + esc(initPctLbl) + '</div>' +
                    '</div>' +
                    '<button type="button" class="stu-hc-metric stu-hc-timebtn" data-el="hcTimeBtn">' +
                      '<div class="stu-hc-mid-val" data-el="hcTimeVal">--:--</div>' +
                      '<div class="stu-hc-sublbl" data-el="hcTimeLbl">' + esc(t('stu_time_in_zone')) + '</div>' +
                    '</button>' +
                  '</div>' +
                  '<div class="stu-hr-box">' +
                    '<div class="stu-segbar-wrap">' +
                      '<div class="stu-segbar" data-el="hcSegBar">' + hcParts.segBarHtml + '</div>' +
                    '</div>' +
                    '<div class="stu-hr-plot">' +
                      '<div class="stu-hr-plot-main">' +
                        '<svg viewBox="0 0 ' + SVG_W + ' ' + HC_H + '" preserveAspectRatio="none">' +
                          '<defs>' +
                            '<linearGradient id="stuHcGrad" gradientUnits="userSpaceOnUse" x1="0" y1="' + HC_H + '" x2="0" y2="0">' +
                              hcParts.gradStops +
                            '</linearGradient>' +
                            '<linearGradient id="stuHcAreaGrad" data-el="hcAreaGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="' + PLOT_X_MAX + '" y2="0">' +
                              '<stop offset="0%" stop-color="#64748B"/>' +
                              '<stop offset="100%" stop-color="#64748B"/>' +
                            '</linearGradient>' +
                            '<linearGradient id="stuHcAreaMaskGrad" data-el="hcAreaMaskGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + HC_H + '">' +
                              '<stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.34"/>' +
                              '<stop offset="72%" stop-color="#FFFFFF" stop-opacity="0.10"/>' +
                              '<stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>' +
                            '</linearGradient>' +
                            '<mask id="stuHcAreaMask" maskUnits="userSpaceOnUse" x="0" y="0" width="' + SVG_W + '" height="' + HC_H + '">' +
                              '<rect x="0" y="0" width="' + SVG_W + '" height="' + HC_H + '" fill="url(#stuHcAreaMaskGrad)"/>' +
                            '</mask>' +
                          '</defs>' +
                          hcParts.vGrid +
                          hcParts.dividers +
                          hcParts.locks +
                          '<path data-el="hcArea" d="" fill="url(#stuHcAreaGrad)" mask="url(#stuHcAreaMask)"/>' +
                          '<path data-el="hcHalo" d="" fill="none" stroke="url(#stuHcGrad)" stroke-width="6.5" stroke-opacity="0.26" stroke-linecap="round" stroke-linejoin="round"/>' +
                          '<path data-el="hcLine" d="" fill="none" stroke="url(#stuHcGrad)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
                          '<circle data-el="hcEndGlow" cx="0" cy="0" r="8.5" fill="#F59E0B" fill-opacity="0.30" opacity="0"/>' +
                          '<circle data-el="hcEndDot" cx="0" cy="0" r="4" fill="#F59E0B" opacity="0"/>' +
                        '</svg>' +
                        '<div class="stu-hc-overlay" data-el="hcOverlay">' +
                          hcParts.zLbls +
                        '</div>' +
                      '</div>' +
                      '<div class="stu-velev">' +
                        '<div class="stu-velev-inner">' +
                          '<div class="stu-velev-segs">' + hcParts.velevSegs + '</div>' +
                          '<div class="stu-velev-knob" data-el="hcElevKnob"></div>' +
                        '</div>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stu-chart-foot">' +
                    '<div class="stu-axis" data-el="hcAxis"><span>' + esc(t('stu_axis_min', { n: 10 })) + '</span><span>' + esc(t('stu_axis_min', { n: 5 })) + '</span><span>' + esc(t('hc_now_short')) + '</span></div>' +
                    buildRangeCycleHtml('hcRangeBtn') +
                  '</div>' +
                '</div>' +
              '</div>' +

              '<div class="stu-dots" data-el="leftDots">' +
                '<button type="button" class="stu-dot-btn on" data-lidx="0" aria-label="' + esc(t('stu_page_aria', { n: 1 })) + '"></button>' +
                '<button type="button" class="stu-dot-btn" data-lidx="1" aria-label="' + esc(t('stu_page_aria', { n: 2 })) + '"></button>' +
              '</div>' +
            '</div>' +

            /* RIGHT CARD: Vitesse & Pente (Page 0: Combined, Page 1: Stacked, Page 2: Stats) */
            '<div class="stu-card" data-el="rightCard">' +
              '<div class="stu-card-body">' +
                /* Page 0: Combined Overlaid Profile */
                '<div class="stu-page" data-el="spPage0">' +
                  '<div class="stu-card-head">' +
                    '<div class="stu-card-title">' + ICO_GAUGE_HEAD + '<span>' + esc(t('stu_card_sp')) + '</span></div>' +
                  '</div>' +
                  '<div class="stu-sp-summary">' +
                    '<div class="stu-sp-sum-item">' +
                      '<span class="stu-sum-dot spd"></span>' +
                      '<span class="stu-sum-v" data-el="cSpdVal">0.0</span>' +
                      '<span class="stu-sum-u" data-el="cSpdU">' + esc(STRIDE_UNITS.speedUnit(p)) + '</span>' +
                      '<span class="stu-sum-meta" data-el="cSpdAvg">' + esc(t('stu_avg_label') + ' 0.0') + '</span>' +
                    '</div>' +
                    '<div class="stu-sp-sum-item">' +
                      '<span class="stu-sum-dot inc"></span>' +
                      '<span class="stu-sum-v" data-el="cIncVal">0.0</span>' +
                      '<span class="stu-sum-u">%</span>' +
                      '<span class="stu-sum-meta" data-el="cIncMax">' + esc(t('stu_max_label') + ' 0.0%') + '</span>' +
                    '</div>' +
                    '<div class="stu-sp-sum-item">' +
                      '<span class="stu-sum-dot pwr"></span>' +
                      '<span class="stu-sum-v" data-el="cWatts">0</span>' +
                      '<span class="stu-sum-u">W</span>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stu-plot-box">' +
                    '<svg viewBox="0 0 ' + SVG_W + ' ' + SP_COMB_H + '" preserveAspectRatio="none">' +
                      '<defs>' +
                        '<linearGradient id="stuIncGrad" x1="0" y1="0" x2="0" y2="1">' +
                          '<stop offset="0%" stop-color="#d6b27c" stop-opacity="0.38"/>' +
                          '<stop offset="100%" stop-color="#d6b27c" stop-opacity="0.05"/>' +
                        '</linearGradient>' +
                      '</defs>' +
                      '<line x1="0" y1="50" x2="' + SVG_W + '" y2="50" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>' +
                      '<line x1="0" y1="100" x2="' + SVG_W + '" y2="100" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>' +
                      '<line x1="0" y1="150" x2="' + SVG_W + '" y2="150" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>' +
                      '<path data-el="spCombIncArea" d="" fill="url(#stuIncGrad)"/>' +
                      '<path data-el="spCombIncLine" d="" fill="none" stroke="#d6b27c" stroke-width="2" stroke-linejoin="round"/>' +
                      '<path data-el="spCombSpdGlow" d="" fill="none" stroke="#a5f3fc" stroke-width="7" stroke-opacity="0.22" stroke-linecap="round" stroke-linejoin="round"/>' +
                      '<path data-el="spCombSpdLine" d="" fill="none" stroke="#a5f3fc" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
                      '<circle data-el="spCombSpdDot" cx="0" cy="0" r="4.5" fill="#ffffff" stroke="#67e8f9" stroke-width="2" opacity="0"/>' +
                    '</svg>' +
                    '<div class="stu-ytick l top" data-el="ySpdTop">' + esc(maxSpdDisp) + '</div>' +
                    '<div class="stu-ytick l mid" data-el="ySpdMid">' + esc(midSpdDisp) + '</div>' +
                    '<div class="stu-ytick l bot">0</div>' +
                    '<div class="stu-ytick r top" data-el="yIncTop">' + esc(maxGradeLbl) + '%</div>' +
                    '<div class="stu-ytick r mid" data-el="yIncMid">' + esc(midGradeLbl) + '%</div>' +
                    '<div class="stu-ytick r bot" data-el="yIncBot">' + esc(minGradeLbl) + '%</div>' +
                  '</div>' +
                  '<div class="stu-chart-foot">' +
                    '<div class="stu-axis" data-el="spCombAxis"><span>' + esc(t('stu_axis_min', { n: 10 })) + '</span><span>' + esc(t('stu_axis_min', { n: 8 })) + '</span><span>' + esc(t('stu_axis_min', { n: 6 })) + '</span><span>' + esc(t('stu_axis_min', { n: 4 })) + '</span><span>' + esc(t('stu_axis_min', { n: 2 })) + '</span><span>' + esc(t('hc_now_short')) + '</span></div>' +
                    buildRangeCycleHtml('spCombRangeBtn') +
                  '</div>' +
                '</div>' +

                /* Page 1: Stacked Separate Mini-Graphs */
                '<div class="stu-page" data-el="spPage1" style="display:none">' +
                  '<div class="stu-card-head">' +
                    '<div class="stu-card-title">' + ICO_GAUGE_HEAD + '<span>' + esc(t('stu_card_sp')) + '</span></div>' +
                    '<div class="stu-sp-sum-item stu-head-watts">' +
                      '<span class="stu-sum-dot pwr"></span>' +
                      '<span class="stu-sum-v" data-el="sWatts">0</span>' +
                      '<span class="stu-sum-u">W</span>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stu-subgraphs">' +
                    '<div class="stu-sp-sub">' +
                      '<div class="stu-sp-sub-head">' +
                        '<div><span class="stu-sub-k">' + esc(t('speed')) + '</span><span class="stu-sub-v" data-el="sSpdVal">0.0 ' + esc(STRIDE_UNITS.speedUnit(p)) + '</span></div>' +
                        '<div class="stu-sub-m" data-el="sSpdMeta">' + esc(t('stu_avg_label') + ' 0.0 \u00b7 ' + t('stu_max_label') + ' 0.0') + '</div>' +
                      '</div>' +
                      '<svg viewBox="0 0 ' + SVG_W + ' ' + SP_SUB_H + '" preserveAspectRatio="none">' +
                        '<defs>' +
                          '<linearGradient id="stuSpdGrad" x1="0" y1="0" x2="0" y2="1">' +
                            '<stop offset="0%" stop-color="#a5f3fc" stop-opacity="0.34"/>' +
                            '<stop offset="100%" stop-color="#a5f3fc" stop-opacity="0.03"/>' +
                          '</linearGradient>' +
                        '</defs>' +
                        '<path data-el="spSubSpdArea" d="" fill="url(#stuSpdGrad)"/>' +
                        '<path data-el="spSubSpdLine" d="" fill="none" stroke="#a5f3fc" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
                        '<circle data-el="spSubSpdDot" cx="0" cy="0" r="3.8" fill="#ffffff" stroke="#67e8f9" stroke-width="2" opacity="0"/>' +
                      '</svg>' +
                    '</div>' +
                    '<div class="stu-sp-sub second">' +
                      '<div class="stu-sp-sub-head">' +
                        '<div><span class="stu-sub-k">' + esc(t('stu_incline_short')) + '</span><span class="stu-sub-v" data-el="sIncVal">0.0 %</span></div>' +
                        '<div class="stu-sub-m" data-el="sIncMeta">' + esc(t('stu_max_label') + ' 0.0% \u00b7 ' + t('stu_elev_short') + ' 0 ' + (isImp ? 'ft' : 'm')) + '</div>' +
                      '</div>' +
                      '<svg viewBox="0 0 ' + SVG_W + ' ' + SP_SUB_H + '" preserveAspectRatio="none">' +
                        '<defs>' +
                          '<linearGradient id="stuIncSubGrad" x1="0" y1="0" x2="0" y2="1">' +
                            '<stop offset="0%" stop-color="#d6b27c" stop-opacity="0.38"/>' +
                            '<stop offset="100%" stop-color="#d6b27c" stop-opacity="0.04"/>' +
                          '</linearGradient>' +
                        '</defs>' +
                        '<path data-el="spSubIncArea" d="" fill="url(#stuIncSubGrad)"/>' +
                        '<path data-el="spSubIncLine" d="" fill="none" stroke="#d6b27c" stroke-width="2.4" stroke-linejoin="round"/>' +
                        '<circle data-el="spSubIncDot" cx="0" cy="0" r="3.8" fill="#ffffff" stroke="#d6b27c" stroke-width="2" opacity="0"/>' +
                      '</svg>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stu-chart-foot">' +
                    '<div class="stu-axis" data-el="spStackAxis"><span>' + esc(t('stu_axis_min', { n: 10 })) + '</span><span>' + esc(t('stu_axis_min', { n: 8 })) + '</span><span>' + esc(t('stu_axis_min', { n: 6 })) + '</span><span>' + esc(t('stu_axis_min', { n: 4 })) + '</span><span>' + esc(t('stu_axis_min', { n: 2 })) + '</span><span>' + esc(t('hc_now_short')) + '</span></div>' +
                    buildRangeCycleHtml('spStackRangeBtn') +
                  '</div>' +
                '</div>' +

                /* Page 2: Statistics & Power */
                '<div class="stu-page" data-el="spPage2" style="display:none">' +
                  '<div class="stu-card-head">' +
                    '<div class="stu-card-title">' + ICO_BOLT_HEAD + '<span>' + esc(t('stu_card_stats')) + '</span></div>' +
                    '<div class="stu-tag-pill">' + esc(t('stu_session_tag')) + '</div>' +
                  '</div>' +
                  '<div class="stu-st-top">' +
                    '<div class="stu-st-pwr">' +
                      '<div class="stu-st-pwr-row"><span class="stu-st-pwr-v" data-el="stWatts">0</span><span class="stu-st-pwr-u">W</span></div>' +
                      '<div class="stu-st-pwr-k">' + esc(t('stu_est_power')) + '</div>' +
                    '</div>' +
                    '<div class="stu-st-boxes">' +
                      '<div class="stu-st-box">' +
                        '<div class="stu-st-bk">' + esc(t('speed')) + ' \u00b7 <span data-el="stSpdUnit">' + esc(STRIDE_UNITS.speedUnit(p).toUpperCase()) + '</span></div>' +
                        '<div class="stu-st-bv">' +
                          '<div class="stu-st-bline"><span class="stu-st-bl">' + esc(t('stu_avg_label')) + '</span><span data-el="stSpdAvg">0.0</span></div>' +
                          '<div class="stu-st-bline"><span class="stu-st-bl">' + esc(t('stu_max_label')) + '</span><span data-el="stSpdMax">0.0</span></div>' +
                        '</div>' +
                      '</div>' +
                      '<div class="stu-st-box">' +
                        '<div class="stu-st-bk">' + esc(t('stu_incline_short')) + ' \u00b7 <span data-el="stIncUnit">%</span></div>' +
                        '<div class="stu-st-bv">' +
                          '<div class="stu-st-bline"><span class="stu-st-bl">' + esc(t('stu_avg_label')) + '</span><span data-el="stIncAvg">0.0%</span></div>' +
                          '<div class="stu-st-bline"><span class="stu-st-bl">' + esc(t('stu_max_label')) + '</span><span data-el="stIncMax">0.0%</span></div>' +
                        '</div>' +
                      '</div>' +
                      '<div class="stu-st-box">' +
                        '<div class="stu-st-bk">' + esc(t('stu_card_hr')) + ' \u00b7 <span data-el="stHrUnit">BPM</span></div>' +
                        '<div class="stu-st-bv">' +
                          '<div class="stu-st-bline"><span class="stu-st-bl">' + esc(t('stu_avg_label')) + '</span><span data-el="stHrAvg">--</span></div>' +
                          '<div class="stu-st-bline"><span class="stu-st-bl">' + esc(t('stu_max_label')) + '</span><span data-el="stHrMax">--</span></div>' +
                        '</div>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stu-st-zones">' +
                    '<div class="stu-st-ztitle">' + esc(t('stu_time_in_zones')) + '</div>' +
                    buildStatsZoneRowsHtml() +
                  '</div>' +
                '</div>' +
              '</div>' +

              '<div class="stu-dots" data-el="rightDots">' +
                '<button type="button" class="stu-dot-btn on" data-ridx="0" aria-label="' + esc(t('stu_page_aria', { n: 1 })) + '"></button>' +
                '<button type="button" class="stu-dot-btn" data-ridx="1" aria-label="' + esc(t('stu_page_aria', { n: 2 })) + '"></button>' +
                '<button type="button" class="stu-dot-btn" data-ridx="2" aria-label="' + esc(t('stu_page_aria', { n: 3 })) + '"></button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="stu-ruler right">' +
          '<div class="stu-ruler-track">' +
            '<div class="stu-ticks" data-el="spdTicks">' + buildTicksHtml() + '</div>' +
            '<div class="stu-ruler-zone zone-up" data-el="spdUpZone" style="bottom:18%"></div>' +
            '<div class="stu-ruler-zone zone-dn" data-el="spdDownZone" style="height:18%"></div>' +
            '<div class="stu-ruler-pill spd" data-el="spdPill" style="bottom:18%">' +
              '<div class="stu-rp-val" data-el="spdVal">0.0</div>' +
              '<div class="stu-rp-unit" data-el="spdPillUnit">' + esc(STRIDE_UNITS.speedUnit(p)) + '</div>' +
              '<div class="stu-rp-sub" data-el="spdPillSub">' + esc(t('stu_avg_label') + ' 0.0') + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="stu-ruler-foot">' +
            '<div class="stu-ruler-unit" data-el="spdRulerUnit">' + esc(STRIDE_UNITS.speedUnit(p).toUpperCase()) + '</div>' +
            '<div class="stu-ruler-max" data-el="spdRulerMax">' + esc(t('stu_max_short') + ' ' + maxSpdDisp) + '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      /* BOTTOM ROW: Console MPH pill + Cool Down on left, standalone PAUSE bottom-right */
      '<div class="stu-bot">' +
        '<div class="stu-bot-left">' +
          '<div class="stu-key-pill spd">' +
            '<span class="stu-kp-k">' + esc(t('stu_console_short')) + '</span>' +
            '<span class="stu-kp-v"><span data-el="bKeyMph">0.0</span><small>MPH</small></span>' +
          '</div>' +
          '<button type="button" class="stu-cd-btn hidden" data-el="btnCooldown">' + ICO_COOLDOWN + '<span>' + esc(t('btn_cooldown')) + '</span></button>' +
        '</div>' +
        '<button type="button" class="stu-stop-btn" data-el="btnStop">' + esc(t('btn_pause')) + '</button>' +
      '</div>';

    container.appendChild(root);

    function q(name) { return root.querySelector('[data-el="' + name + '"]'); }
    els = {
      clock: q('clock'),
      tDist: q('tDist'), tDistU: q('tDistU'), tTime: q('tTime'), tPace: q('tPace'), tPaceU: q('tPaceU'),
      tCal: q('tCal'), tElev: q('tElev'), tElevU: q('tElevU'),
      incTicks: q('incTicks'), incUpZone: q('incUpZone'), incDownZone: q('incDownZone'), incPill: q('incPill'), incVal: q('incVal'),
      spdTicks: q('spdTicks'), spdUpZone: q('spdUpZone'), spdDownZone: q('spdDownZone'), spdPill: q('spdPill'), spdVal: q('spdVal'),
      spdPillUnit: q('spdPillUnit'), spdPillSub: q('spdPillSub'), spdRulerUnit: q('spdRulerUnit'),
      incRulerMax: q('incRulerMax'), spdRulerMax: q('spdRulerMax'),
      ySpdTop: q('ySpdTop'), ySpdMid: q('ySpdMid'), yIncTop: q('yIncTop'), yIncMid: q('yIncMid'), yIncBot: q('yIncBot'),
      phaseBar: q('phaseBar'), phaseTag: q('phaseTag'), phaseTime: q('phaseTime'), phaseSkip: q('phaseSkip'),
      leftCard: q('leftCard'), rightCard: q('rightCard'),
      hrPage0: q('hrPage0'), hrPage1: q('hrPage1'), spPage0: q('spPage0'), spPage1: q('spPage1'), spPage2: q('spPage2'),
      hzStintPill: q('hzStintPill'), hzBpm: q('hzBpm'), hzPct: q('hzPct'), hzRangeLbl: q('hzRangeLbl'), hzRangeVal: q('hzRangeVal'), zPills: q('zPills'),
      hcBpm: q('hcBpm'), hcHeart: q('hcHeart'),
      hcPctVal: q('hcPctVal'), hcPctLbl: q('hcPctLbl'),
      hcTimeBtn: q('hcTimeBtn'), hcTimeVal: q('hcTimeVal'), hcTimeLbl: q('hcTimeLbl'),
      hcSegBar: q('hcSegBar'),
      hcAreaGrad: q('hcAreaGrad'), hcAreaMaskGrad: q('hcAreaMaskGrad'),
      hcArea: q('hcArea'), hcHalo: q('hcHalo'), hcLine: q('hcLine'),
      hcEndGlow: q('hcEndGlow'), hcEndDot: q('hcEndDot'), hcOverlay: q('hcOverlay'),
      hcElevKnob: q('hcElevKnob'), hcAxis: q('hcAxis'),
      hcRangeBtn: q('hcRangeBtn'), hcRangeBtnLbl: q('hcRangeBtnLbl'),
      spCombRangeBtn: q('spCombRangeBtn'), spCombRangeBtnLbl: q('spCombRangeBtnLbl'),
      spStackRangeBtn: q('spStackRangeBtn'), spStackRangeBtnLbl: q('spStackRangeBtnLbl'),
      cSpdVal: q('cSpdVal'), cSpdU: q('cSpdU'), cSpdAvg: q('cSpdAvg'), cIncVal: q('cIncVal'), cIncMax: q('cIncMax'), cWatts: q('cWatts'),
      spCombIncArea: q('spCombIncArea'), spCombIncLine: q('spCombIncLine'),
      spCombSpdGlow: q('spCombSpdGlow'), spCombSpdLine: q('spCombSpdLine'), spCombSpdDot: q('spCombSpdDot'), spCombAxis: q('spCombAxis'),
      sSpdVal: q('sSpdVal'), sSpdMeta: q('sSpdMeta'), sIncVal: q('sIncVal'), sIncMeta: q('sIncMeta'), sWatts: q('sWatts'),
      spSubSpdArea: q('spSubSpdArea'), spSubSpdLine: q('spSubSpdLine'), spSubSpdDot: q('spSubSpdDot'),
      spSubIncArea: q('spSubIncArea'), spSubIncLine: q('spSubIncLine'), spSubIncDot: q('spSubIncDot'), spStackAxis: q('spStackAxis'),
      stWatts: q('stWatts'),
      stSpdUnit: q('stSpdUnit'), stSpdAvg: q('stSpdAvg'), stSpdMax: q('stSpdMax'),
      stIncUnit: q('stIncUnit'), stIncAvg: q('stIncAvg'), stIncMax: q('stIncMax'),
      stHrUnit: q('stHrUnit'), stHrAvg: q('stHrAvg'), stHrMax: q('stHrMax'),
      leftDots: q('leftDots'), rightDots: q('rightDots'),
      bKeyMph: q('bKeyMph'),
      btnCooldown: q('btnCooldown'),
      btnStop: q('btnStop')
    };

    var zSlots = els.zPills.querySelectorAll('[data-stuzslot]');
    var zPills = els.zPills.querySelectorAll('[data-stuzpill]');
    var zTxts = els.zPills.querySelectorAll('[data-stuztxt]');
    var hcZLbls = els.hcOverlay.querySelectorAll('[data-stuhczlbl]');

    // Stats rows, horizontal segbar & vertical gauge are rendered top-to-bottom (highest zone first)
    var stZRows = [];
    var stZFills = [];
    var stZEdges = [];
    var stZPcts = [];
    var stZTimes = [];
    var hcSegs = [];
    var hcSegPs = [];
    var hcSegTs = [];
    var velevSegs = [];
    var stRowNodes = els.spPage2.querySelectorAll('[data-stustzrow]');
    var stFillNodes = els.spPage2.querySelectorAll('[data-stustzfill]');
    var stEdgeNodes = els.spPage2.querySelectorAll('[data-stustzedge]');
    var stPctNodes = els.spPage2.querySelectorAll('[data-stustzpct]');
    var stTimeNodes = els.spPage2.querySelectorAll('[data-stustztime]');
    function mapByAttr(list, attr, target) {
      for (var k = 0; k < list.length; k++) {
        var idx = parseInt(list[k].getAttribute(attr), 10);
        if (!isNaN(idx)) target[idx] = list[k];
      }
    }
    mapByAttr(stRowNodes, 'data-stustzrow', stZRows);
    mapByAttr(stFillNodes, 'data-stustzfill', stZFills);
    mapByAttr(stEdgeNodes, 'data-stustzedge', stZEdges);
    mapByAttr(stPctNodes, 'data-stustzpct', stZPcts);
    mapByAttr(stTimeNodes, 'data-stustztime', stZTimes);
    mapByAttr(els.hcSegBar.querySelectorAll('[data-stuhcseg]'), 'data-stuhcseg', hcSegs);
    mapByAttr(els.hcSegBar.querySelectorAll('[data-stuhcsegp]'), 'data-stuhcsegp', hcSegPs);
    mapByAttr(els.hcSegBar.querySelectorAll('[data-stuhcsegt]'), 'data-stuhcsegt', hcSegTs);
    mapByAttr(els.hrPage1.querySelectorAll('[data-stuvelevseg]'), 'data-stuvelevseg', velevSegs);

    cache = {
      incTickNodes: els.incTicks.querySelectorAll('.stu-tick'),
      spdTickNodes: els.spdTicks.querySelectorAll('.stu-tick'),
      zSlots: zSlots, zPills: zPills, zTxts: zTxts,
      hcSegs: hcSegs, hcSegPs: hcSegPs, hcSegTs: hcSegTs,
      velevSegs: velevSegs,
      hcLockRects: els.hrPage1.querySelectorAll('[data-stuhclock]'),
      hcZLbls: hcZLbls,
      stZRows: stZRows, stZFills: stZFills, stZEdges: stZEdges, stZPcts: stZPcts, stZTimes: stZTimes,
      leftDots: els.leftDots.querySelectorAll('.stu-dot-btn'),
      rightDots: els.rightDots.querySelectorAll('.stu-dot-btn')
    };

    // Long-press on Zone pills to lock/unlock target zone
    for (var zi = 0; zi < zSlots.length; zi++) {
      bindPillLongPress(zSlots[zi], zi);
    }

    // Bind cycling range icon buttons
    function stopBubble(e) { if (e && e.stopPropagation) e.stopPropagation(); }
    function isolateTap(el) {
      if (!el) return;
      el.addEventListener('touchstart', stopBubble, { passive: true });
      el.addEventListener('touchend', stopBubble, { passive: false });
      el.addEventListener('mousedown', stopBubble);
      el.addEventListener('click', stopBubble);
    }
    function bindRangeCycle(btn, isHr) {
      isolateTap(btn);
      STRIDE_TOUCH.tap(btn, function (e) {
        stopBubble(e);
        if (isHr) {
          hrRange = nextRange(hrRange);
          updateHrChartSvg(Date.now());
        } else {
          spRange = nextRange(spRange);
          updateMotionCharts(Date.now());
        }
      });
    }
    bindRangeCycle(els.hcRangeBtn, true);
    bindRangeCycle(els.spCombRangeBtn, false);
    bindRangeCycle(els.spStackRangeBtn, false);
    isolateTap(els.hcTimeBtn);
    STRIDE_TOUCH.tap(els.hcTimeBtn, function (e) {
      stopBubble(e);
      hcTimeMode = (hcTimeMode === 'zone') ? 'session' : 'zone';
      if (lastRenderArgs) {
        syncHrAndStatsDom(lastRenderArgs.now, lastRenderArgs.s, lastRenderArgs.hr, lastRenderArgs.profile);
      }
    });

    // Bind pagination dots + swipe gestures
    for (var li = 0; li < cache.leftDots.length; li++) {
      (function (btn) {
        STRIDE_TOUCH.tap(btn, function (e) {
          stopBubble(e);
          leftPage = parseInt(btn.getAttribute('data-lidx'), 10) || 0;
          syncCardPages();
        });
      })(cache.leftDots[li]);
    }
    for (var ri = 0; ri < cache.rightDots.length; ri++) {
      (function (btn) {
        STRIDE_TOUCH.tap(btn, function (e) {
          stopBubble(e);
          rightPage = parseInt(btn.getAttribute('data-ridx'), 10) || 0;
          syncCardPages();
        });
      })(cache.rightDots[ri]);
    }
    bindCardSwipe(els.leftCard, function (d) {
      leftPage = (leftPage + d + 2) % 2;
      syncCardPages();
    });
    bindCardSwipe(els.rightCard, function (d) {
      rightPage = (rightPage + d + 3) % 3;
      syncCardPages();
    });

    // Safe controls (PAUSE, COOL DOWN, invisible above/below ruler step zones, Phase Skip)
    (STRIDE_TOUCH.tapInstant || STRIDE_TOUCH.tap)(els.btnStop, function () { actions.pause(); });
    STRIDE_TOUCH.tap(els.btnCooldown, function () {
      if (els.btnCooldown.classList.contains('active') || els.btnCooldown.classList.contains('hidden')) return;
      actions.endWorkout();
    });
    STRIDE_TOUCH.stepper(els.incUpZone, function (d) { actions.stepIncline(d); }, 0.5, 1.0);
    STRIDE_TOUCH.stepper(els.incDownZone, function (d) { actions.stepIncline(d); }, -0.5, -1.0);
    STRIDE_TOUCH.stepper(els.spdUpZone, function (isCoarse) {
      var st = STRIDE_UNITS.speedStepsKph(currentProfile);
      actions.stepSpeed(isCoarse ? st.coarse : st.fine);
    }, false, true);
    STRIDE_TOUCH.stepper(els.spdDownZone, function (isCoarse) {
      var st = STRIDE_UNITS.speedStepsKph(currentProfile);
      actions.stepSpeed(-(isCoarse ? st.coarse : st.fine));
    }, false, true);
    STRIDE_TOUCH.tap(els.phaseSkip, function (e) {
      stopBubble(e);
      if (els.phaseBar.classList.contains('cooldown')) actions.skipCooldown();
      else actions.skipWarmup();
    });

    syncCardPages();
    overlays = STRIDE_HUD_COMMON.attachOverlays(root, actions);
  }

  function render(rawState, profile, ctx) {
    if (!els || !hrTracker) return;
    currentProfile = profile || currentProfile;
    var p = currentProfile;
    var s = STRIDE_HUD_COMMON.normalize(rawState);
    var g = (ctx && ctx.global) || {};
    var now = Date.now();
    var isImp = STRIDE_UNITS.isImperial(p);

    // Top-left clock
    els.clock.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);

    // Positive elevation gain integration
    if (lastElevDistM !== null) {
      if (s.distanceM < lastElevDistM - 5) {
        elevGainM = 0;
      } else {
        var dM = s.distanceM - lastElevDistM;
        if (dM > 0 && dM < 50 && s.inclinePct > 0) {
          elevGainM += dM * (s.inclinePct / 100);
        }
      }
    }
    lastElevDistM = s.distanceM;
    var elevDisp = isImp ? Math.round(elevGainM * 3.28084) : Math.round(elevGainM);
    var elevUnitShort = isImp ? 'ft' : 'm';

    // Top floating telemetry pill (5 items)
    var dist = STRIDE_UNITS.distance(s.distanceM, p);
    els.tDist.textContent = dist.value;
    els.tDistU.textContent = dist.unit;
    els.tTime.textContent = STRIDE_UNITS.mmss(s.elapsedSec);
    els.tPace.textContent = STRIDE_UNITS.paceNumber(s.speedKph, p);
    els.tPaceU.textContent = STRIDE_UNITS.paceUnit(p);
    els.tCal.textContent = STRIDE_UNITS.formatInt(s.caloriesKcal, p && p.language);
    els.tElev.textContent = String(elevDisp);
    els.tElevU.textContent = isImp ? t('stu_vert_gain_ft') : t('stu_vert_gain_m');

    // Refresh board limits dynamically (cached <= 8 s, instant when boardOk becomes true)
    var nextLim = STRIDE_HUD_COMMON.readBoardLimits(false, s.boardOk);
    var limitsChanged = (nextLim.sig !== lastLimitsSig);
    if (limitsChanged) {
      limits = nextLim;
      lastLimitsSig = nextLim.sig;
      lastIncQuant = -1;
      lastSpdQuant = -1;
      syncLimitsDom(p);
    }

    // Side vertical graduated rulers with overlaid pills
    var minG = limits.minGrade || 0;
    var maxG = limits.maxGrade || 10;
    if (maxG <= minG) maxG = minG + 10;
    var incFrac = (s.inclinePct - minG) / (maxG - minG);
    lastIncQuant = updateRuler(cache.incTickNodes, els.incPill, els.incVal, els.incUpZone, els.incDownZone, incFrac, s.inclinePct.toFixed(1), true, lastIncQuant);

    var maxKph = Math.max(2, limits.maxKph || 16);
    var spdFrac = s.speedKph / maxKph;
    var spdText = STRIDE_UNITS.speedNumber(s.speedKph, p);
    els.spdVal.className = 'stu-rp-val both';
    els.spdPillUnit.textContent = STRIDE_UNITS.speedUnit(p);
    els.spdPillSub.textContent = t('stu_avg_label') + ' ' + STRIDE_UNITS.speedNumber(s.avgSpeedKph, p);
    els.spdPillSub.style.display = 'block';
    lastSpdQuant = updateRuler(cache.spdTickNodes, els.spdPill, els.spdVal, els.spdUpZone, els.spdDownZone, spdFrac, spdText, false, lastSpdQuant);
    els.spdRulerUnit.textContent = STRIDE_UNITS.speedUnit(p).toUpperCase();

    // Compact floating phase banner (warmup / cooldown)
    if ((s.mode === 'warmup' || s.mode === 'cooldown') && !s.awaitingStart && s.phaseLeftSec > 0) {
      var isCd = s.mode === 'cooldown';
      els.phaseBar.className = 'stu-phase-bar open' + (isCd ? ' cooldown' : '');
      els.phaseTag.textContent = isCd ? t('phase_cooldown') : t('phase_warmup');
      els.phaseTime.textContent = STRIDE_UNITS.mmss(s.phaseLeftSec);
    } else {
      els.phaseBar.className = 'stu-phase-bar';
    }
    if (els.btnCooldown) {
      var isMovingMode = (s.mode === 'warmup' || s.mode === 'running' || s.mode === 'cooldown');
      var showCooldown = isMovingMode && !s.awaitingStart && !s.dmk && (s.mode === 'cooldown' || hasProfileCooldown(p));
      if (showCooldown) els.btnCooldown.classList.remove('hidden');
      else els.btnCooldown.classList.add('hidden');
      if (s.mode === 'cooldown') els.btnCooldown.classList.add('active');
      else els.btnCooldown.classList.remove('active');
    }

    // Stabilized HR zone tracker + continuous stint timer (resets on every zone entry)
    var hr = hrTracker.update(now, s);
    if (hr.hasHr && hr.zIdx >= 0) {
      if (hr.zIdx !== zoneStintIdx) {
        zoneStintIdx = hr.zIdx;
        zoneStintSec = 0;
      } else if (lastStintTickAt > 0 && !s.awaitingStart && !s.dmk && s.isMoving) {
        var dtSec = (now - lastStintTickAt) / 1000;
        if (dtSec > 0 && dtSec < 2) zoneStintSec += dtSec;
      }
      lastStintHrAt = now;
    } else if (lastStintHrAt > 0 && (now - lastStintHrAt) > HR_DROPOUT_RESET_MS) {
      zoneStintIdx = -1;
      zoneStintSec = 0;
    }
    lastStintTickAt = now;
    lastRenderArgs = { now: now, s: s, hr: hr, profile: p };

    // Sample curves every 2 s
    if (now - lastSampleAt >= SAMPLE_MS || lastSampleAt === 0) {
      lastSampleAt = now;
      if (s.isMoving && !s.awaitingStart && !s.dmk) {
        motionSamples.push({ ts: now, kph: s.speedKph, inc: s.inclinePct });
        if (motionSamples.length > MAX_SAMPLES) motionSamples.shift();
      }
      if (hr.hasHr) {
        hrSamples.push({ ts: now, bpm: s.pulseBpm });
        if (hrSamples.length > MAX_SAMPLES) hrSamples.shift();
      }
      if (leftPage === 1) updateHrChartSvg(now);
      if (rightPage === 0 || rightPage === 1) updateMotionCharts(now);
    } else if (limitsChanged && (rightPage === 0 || rightPage === 1)) {
      updateMotionCharts(now);
    }

    // Right card live readouts & Stats
    var spdStr = STRIDE_UNITS.speedNumber(s.speedKph, p);
    var spdU = STRIDE_UNITS.speedUnit(p);
    var avgSpdStr = STRIDE_UNITS.speedNumber(s.avgSpeedKph, p);
    var maxSpdStr = STRIDE_UNITS.speedNumber(s.maxSpeedKph, p);
    var watts = estimateWatts(s.speedKph, s.inclinePct);

    els.cSpdVal.textContent = spdStr;
    els.cSpdU.textContent = spdU;
    els.cSpdAvg.textContent = t('stu_avg_label') + ' ' + avgSpdStr;
    els.cIncVal.textContent = s.inclinePct.toFixed(1);
    els.cIncMax.textContent = t('stu_max_label') + ' ' + s.maxInclinePct.toFixed(1) + '%';
    els.cWatts.textContent = String(watts);

    els.sSpdVal.textContent = spdStr + ' ' + spdU;
    els.sSpdMeta.textContent = t('stu_avg_label') + ' ' + avgSpdStr + ' \u00b7 ' + t('stu_max_label') + ' ' + maxSpdStr;
    els.sIncVal.textContent = s.inclinePct.toFixed(1) + ' %';
    els.sIncMeta.textContent = t('stu_max_label') + ' ' + s.maxInclinePct.toFixed(1) + '% \u00b7 ' + t('stu_elev_short') + ' ' + elevDisp + ' ' + elevUnitShort;
    els.sWatts.textContent = String(watts);

    els.stWatts.textContent = String(watts);
    els.stSpdUnit.textContent = spdU.toUpperCase();
    els.stSpdAvg.textContent = avgSpdStr;
    els.stSpdMax.textContent = maxSpdStr;
    els.stIncUnit.textContent = '%';
    els.stIncAvg.textContent = s.avgInclinePct.toFixed(1) + '%';
    els.stIncMax.textContent = s.maxInclinePct.toFixed(1) + '%';
    els.stHrUnit.textContent = 'BPM';
    els.stHrAvg.textContent = s.avgPulseBpm > 0 ? String(s.avgPulseBpm) : '--';
    els.stHrMax.textContent = s.maxPulseBpm > 0 ? String(s.maxPulseBpm) : '--';

    // Sync HR cards & time-in-zone bars
    syncHrAndStatsDom(now, s, hr, p);

    // Bottom left: physical console speed keypad pill (Console MPH)
    els.bKeyMph.textContent = (s.selectedSpeedKph / STRIDE_UNITS.KM_PER_MI).toFixed(1);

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
    currentProfile = null;
    hrSamples = [];
    motionSamples = [];
    elevGainM = 0;
    lastElevDistM = null;
    zoneStintIdx = -1;
    zoneStintSec = 0;
    lastStintTickAt = 0;
    lastStintHrAt = 0;
    lockedZoneIdx = -1;
    overLockedSince = 0;
    longPressConsumed = false;
    lastSampleAt = 0;
    sessionStartAt = 0;
    lastIncQuant = -1;
    lastSpdQuant = -1;
    lastHcAreaSig = '';
    lastLimitsSig = '';
    lastRenderArgs = null;
  }

  STRIDE_HUDS.register({
    id: 'studio',
    nameKey: 'hud_studio_name',
    descKey: 'hud_studio_desc',
    theme: 'dark',
    previewHtml:
      '<div class="hud-prev hud-prev-studio">' +
        '<div class="hs-top-bar"></div>' +
        '<div class="hs-mid">' +
          '<div class="hs-ruler"></div>' +
          '<div class="hs-card"><div class="hs-line"></div><div class="hs-pills"><span></span><span class="act"></span><span></span><span></span></div></div>' +
          '<div class="hs-card"><div class="hs-curve"></div></div>' +
          '<div class="hs-ruler r"></div>' +
        '</div>' +
        '<div class="hs-bot"><div class="hs-bot-left"><div class="hs-bot-p"></div><div class="hs-bot-p"></div></div><div class="hs-stop"></div></div>' +
      '</div>',
    mount: mount,
    render: render,
    unmount: unmount
  });
})(window);
