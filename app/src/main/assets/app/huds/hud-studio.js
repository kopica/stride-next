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

  var RULER_HOLD_MS = 500;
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
  var UNI_W = 860;
  var UNI_X_MAX = 846;
  var UNI_HR_H = 180;
  var UNI_MOT_H = 104;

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
  var limits = { minKph: 1.6, maxKph: 19.0, minGrade: -3.0, maxGrade: 12.0 };
  var lastLimitsSig = '';

  var leftPage = 0;   // 0: zones, 1: hr curve
  var rightPage = 0;  // 0: combined, 1: stacked, 2: stats
  var hrRange = '10m';
  var hcTimeMode = 'zone'; // 'zone' | 'session'
  var spRange = '10m';

  var uniMode = 0; // 0: dual cards, 1: unified panoramic card
  var uniSeries = { spd: true, inc: true, pwr: false };
  var uniRange = '10m';
  var uniScale = 'max'; // 'max' | 'auto'

  var sessionStartAt = 0;
  var lastSampleAt = 0;
  var hrSamples = [];
  var motionSamples = [];

  var elevGainM = 0;
  var lastElevDistM = null;

  var topSlots = null;
  var topSlotIdx = [0, 0, 0, 0, 0];
  var topSlotLastId = ['', '', '', '', ''];
  var wattSum = 0;
  var wattCount = 0;
  var splitUnitIdx = 0;
  var splitStartDistM = 0;
  var splitStartSec = 0;

  var zoneStintIdx = -1;
  var zoneStintSec = 0;
  var lastStintTickAt = 0;
  var lastStintHrAt = 0;

  var lockedZoneIdx = -1;
  var overLockedSince = 0;
  var longPressConsumed = false;
  var longPressGroup = null;

  var rulerClears = [];
  var lastRulerImp = null;
  var lastIncQuant = -1;
  var lastSpdQuant = -1;
  var lastHcAreaSig = '';
  var lastUniAreaSig = '';
  var lastRenderArgs = null;

  var MOTION_GAP_MS = 6000;
  var ICO_M = (global.STRIDE_STUDIO_METRICS && global.STRIDE_STUDIO_METRICS.ICONS) || {};
  var ICO_ECG = ICO_M.ecg || '';
  var ICO_HEART_SM =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="none">' +
      '<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>' +
    '</svg>';
  var ICO_GAUGE_HEAD = ICO_M.pace || '';
  var ICO_BOLT_HEAD = ICO_M.bolt || '';
  var ICO_RANGE_CLOCK =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="9"></circle>' +
      '<path d="M12 7v5l3 2"></path>' +
    '</svg>';
  var ICO_EXPAND =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<polyline points="15 3 21 3 21 9"></polyline>' +
      '<polyline points="9 21 3 21 3 15"></polyline>' +
      '<line x1="21" y1="3" x2="14" y2="10"></line>' +
      '<line x1="3" y1="21" x2="10" y2="14"></line>' +
    '</svg>';
  var ICO_COLLAPSE =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<polyline points="4 14 10 14 10 20"></polyline>' +
      '<polyline points="20 10 14 10 14 4"></polyline>' +
      '<line x1="14" y1="10" x2="21" y2="3"></line>' +
      '<line x1="3" y1="21" x2="10" y2="14"></line>' +
    '</svg>';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function clamp(v, lo, hi) { return STRIDE_HUD_COMMON.clamp(v, lo, hi); }
  function setText(el, v) { STRIDE_HUD_COMMON.setText(el, v); }
  function setStyle(el, p, v) { STRIDE_HUD_COMMON.setStyle(el, p, v); }
  function setAttr(el, a, v) { STRIDE_HUD_COMMON.setAttr(el, a, v); }
  function setClassName(el, c) { STRIDE_HUD_COMMON.setClassName(el, c); }
  function toggleClass(el, c, on) { STRIDE_HUD_COMMON.toggleClass(el, c, on); }

  function formatLimitNum(v) {
    return (Math.floor(v) === v) ? String(v) : v.toFixed(1);
  }

  function formatScaleNum(v) {
    var r = Math.round(v * 10) / 10;
    if (Math.abs(r - Math.round(r)) < 0.15) return String(Math.round(r));
    return r.toFixed(1);
  }

  function gradeBounds() {
    var rawMin = Number(limits.minGrade);
    var minG = (limits.minGrade != null && !isNaN(rawMin)) ? rawMin : -3.0;
    var rawMax = Number(limits.maxGrade);
    var maxG = (limits.maxGrade != null && !isNaN(rawMax) && rawMax > minG) ? rawMax : Math.max(12.0, minG + 1.0);
    return { minG: minG, maxG: maxG };
  }

  function syncLimitsDom(p) {
    if (!els) return;
    var maxSpdExact = STRIDE_UNITS.kphToDisplay(Math.max(2, Number(limits.maxKph) || 19), p);
    var maxSpdDisp = Math.round(maxSpdExact);
    var midSpdDisp = Math.round(maxSpdDisp * 0.5);
    var gb = gradeBounds();
    var midGradeVal = Math.round(((gb.maxG + gb.minG) * 0.5) * 10) / 10;
    if (els.ySpdTop) els.ySpdTop.textContent = formatScaleNum(maxSpdExact);
    if (els.ySpdMid) els.ySpdMid.textContent = String(midSpdDisp);
    if (els.yIncTop) els.yIncTop.textContent = formatScaleNum(gb.maxG) + '%';
    if (els.yIncMid) els.yIncMid.textContent = formatLimitNum(midGradeVal) + '%';
    if (els.yIncBot) els.yIncBot.textContent = formatLimitNum(gb.minG) + '%';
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

  function clearRulerTimers() {
    for (var i = 0; i < rulerClears.length; i++) {
      try { rulerClears[i](); } catch (e) {}
    }
    rulerClears = [];
  }

  function studioSpeedTapStepKph(p) {
    return STRIDE_UNITS.displayToKph(STRIDE_UNITS.isImperial(p) ? 0.2 : 0.5, p);
  }

  function buildRulerScaleData(lo, hi, isSpeed) {
    if (hi <= lo) hi = lo + 10;
    var span = hi - lo;
    var minorStep = span <= 12.5 ? 0.5 : (span <= 25 ? 1 : 2);
    var majorStep;
    if (isSpeed) {
      majorStep = hi <= 13 ? 1 : (hi <= 26 ? 2 : 5);
    } else {
      majorStep = span <= 12 ? 1 : (span <= 25 ? 2 : 5);
    }

    var majors = [lo];
    var mStart = Math.ceil((lo + 0.001) / majorStep) * majorStep;
    var hasZero = (Math.abs(lo) < 0.05);
    var minGap = majorStep * 0.45;
    for (var mv = mStart; mv < hi - 0.001; mv += majorStep) {
      if ((mv - lo) >= minGap && (hi - mv) >= minGap) {
        majors.push(mv);
        if (Math.abs(mv) < 0.05) hasZero = true;
      }
    }
    if (lo < -0.05 && hi > 0.05 && !hasZero) {
      if ((0 - lo) >= minGap && (hi - 0) >= minGap) {
        majors.push(0);
        majors.sort(function (a, b) { return a - b; });
      }
    }
    majors.push(hi);

    function isMajorVal(v) {
      for (var mi = 0; mi < majors.length; mi++) {
        if (Math.abs(v - majors[mi]) < 0.06) return true;
      }
      return false;
    }

    var ticksHtml = '';
    var firstAligned = Math.ceil((lo - 0.001) / minorStep) * minorStep;
    if (Math.abs(firstAligned - lo) > 0.01) {
      ticksHtml += '<div class="stu-rtick major" style="bottom:0%"></div>';
    }
    var stepIdx = 0;
    var lastAddedHi = false;
    while (true) {
      var tv = firstAligned + stepIdx * minorStep;
      if (tv > hi + 0.001) break;
      if (tv > hi) tv = hi;
      if (Math.abs(tv - hi) < 0.01) lastAddedHi = true;
      var tPct = clamp(((tv - lo) / span) * 100, 0, 100);
      ticksHtml += '<div class="stu-rtick' + (isMajorVal(tv) ? ' major' : '') + '" style="bottom:' + tPct.toFixed(2) + '%"></div>';
      stepIdx++;
      if (stepIdx > 120) break;
    }
    if (!lastAddedHi) {
      ticksHtml += '<div class="stu-rtick major" style="bottom:100%"></div>';
    }

    var numsHtml = '';
    for (var ni = 0; ni < majors.length; ni++) {
      var nPct = clamp(((majors[ni] - lo) / span) * 100, 0, 100);
      numsHtml += '<div class="stu-rnum" style="bottom:' + nPct.toFixed(2) + '%">' + esc(formatScaleNum(majors[ni])) + '</div>';
    }

    return { html: ticksHtml + numsHtml, lo: lo, hi: hi };
  }

  function rebuildRulerScales(p) {
    if (!els || !els.incScale || !els.spdScale) return;
    lastRulerImp = STRIDE_UNITS.isImperial(p);
    var gb = gradeBounds();
    var incData = buildRulerScaleData(gb.minG, gb.maxG, false);
    els.incScale.innerHTML = incData.html;

    var hiSpd = STRIDE_UNITS.kphToDisplay(Math.max(2, Number(limits.maxKph) || 19), p);
    var spdData = buildRulerScaleData(0, hiSpd, true);
    els.spdScale.innerHTML = spdData.html;

    lastIncQuant = -1;
    lastSpdQuant = -1;
    syncLimitsDom(p);
  }

  function updateRulerPos(needleEl, pillEl, frac, prevQuant) {
    var clamped = clamp(frac, 0, 1);
    var quant = Math.round(clamped * 200);
    if (quant === prevQuant) return prevQuant;
    var pct = (clamped * 100).toFixed(1) + '%';
    setStyle(needleEl, 'bottom', pct);
    setStyle(pillEl, 'bottom', pct);
    return quant;
  }

  function bindRulerTrack(hitEl, trackEl, pillEl, targetEl, targetLblEl, isSpeed, actions) {
    if (!hitEl || !trackEl) return;
    var holdTimer = null;
    var jumpTimer = null;
    var startX = 0;
    var startY = 0;
    var tracking = false;
    var canceled = false;
    var firedHold = false;
    var handledTouch = false;
    var pressTarget = null;

    function clearHold() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    }
    function cancelAll() {
      clearHold();
      if (jumpTimer) { clearTimeout(jumpTimer); jumpTimer = null; }
      tracking = false;
      canceled = true;
      trackEl.classList.remove('down');
      if (targetEl) {
        targetEl.classList.remove('holding');
        targetEl.classList.remove('jumped');
      }
    }
    rulerClears.push(cancelAll);

    function clientYToRectY(clientY) {
      var vh = global.innerHeight || 0;
      var refEl = (els && els.root) ? els.root : (global.document && global.document.body);
      if (refEl && vh > 0) {
        var rRect = refEl.getBoundingClientRect();
        if (rRect && rRect.height > 0 && Math.abs(rRect.height - vh) > 2) {
          return clientY * (rRect.height / vh);
        }
      }
      return clientY;
    }

    function yToTarget(clientY) {
      var rect = trackEl.getBoundingClientRect();
      var rectY = clientYToRectY(clientY);
      var frac = clamp((rect.bottom - rectY) / Math.max(1, rect.height), 0, 1);
      if (isSpeed) {
        var maxDisp = STRIDE_UNITS.kphToDisplay(Math.max(2, Number(limits.maxKph) || 19), currentProfile);
        var minDisp = STRIDE_UNITS.kphToDisplay(Number(limits.minKph) || 1.6, currentProfile);
        var stepDisp = STRIDE_UNITS.isImperial(currentProfile) ? 0.2 : 0.5;
        var snappedS = clamp(Math.round((frac * maxDisp) / stepDisp) * stepDisp, minDisp, maxDisp);
        var targetKph = clamp(
          STRIDE_UNITS.displayToKph(snappedS, currentProfile),
          Number(limits.minKph) || 1.6,
          Number(limits.maxKph) || 19
        );
        return {
          value: targetKph,
          frac: clamp(snappedS / Math.max(0.5, maxDisp), 0, 1),
          label: '\u2192 ' + snappedS.toFixed(1)
        };
      }
      var gb = gradeBounds();
      var snappedG = clamp(Math.round((gb.minG + frac * (gb.maxG - gb.minG)) * 2) / 2, gb.minG, gb.maxG);
      return {
        value: snappedG,
        frac: clamp((snappedG - gb.minG) / (gb.maxG - gb.minG), 0, 1),
        label: '\u2192 ' + snappedG.toFixed(1) + '%'
      };
    }

    function startPress(x, y) {
      if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.justWoke && global.STRIDE_TOUCH.justWoke()) return;
      if (lastRenderArgs && lastRenderArgs.s && (!lastRenderArgs.s.isMoving || lastRenderArgs.s.awaitingStart || lastRenderArgs.s.dmk)) return;
      clearHold();
      startX = x;
      startY = y;
      tracking = true;
      canceled = false;
      firedHold = false;
      pressTarget = yToTarget(y);
      trackEl.classList.add('down');
      if (targetEl && targetLblEl) {
        setStyle(targetEl, 'bottom', (pressTarget.frac * 100).toFixed(1) + '%');
        setText(targetLblEl, pressTarget.label);
        targetEl.classList.remove('jumped');
        targetEl.classList.add('holding');
      }
      holdTimer = setTimeout(function () {
        holdTimer = null;
        if (!tracking || canceled || !pressTarget) return;
        if (lastRenderArgs && lastRenderArgs.s && (!lastRenderArgs.s.isMoving || lastRenderArgs.s.awaitingStart || lastRenderArgs.s.dmk)) {
          cancelAll();
          return;
        }
        firedHold = true;
        if (targetEl) {
          targetEl.classList.remove('holding');
          targetEl.classList.add('jumped');
          if (jumpTimer) clearTimeout(jumpTimer);
          jumpTimer = setTimeout(function () {
            jumpTimer = null;
            targetEl.classList.remove('jumped');
          }, 320);
        }
        if (!actions) return;
        if (isSpeed) {
          actions.setSpeed(Math.round(pressTarget.value * 100) / 100);
        } else if (actions.setIncline) {
          actions.setIncline(pressTarget.value);
        } else {
          var cur = (lastRenderArgs && lastRenderArgs.s) ? lastRenderArgs.s.targetInclinePct : 0;
          var delta = Math.round((pressTarget.value - cur) * 10) / 10;
          if (delta !== 0) actions.stepIncline(delta);
        }
      }, RULER_HOLD_MS);
    }

    function movePress(x, y) {
      if (!tracking || canceled) return;
      var dx = x - startX;
      var dy = y - startY;
      if (dx * dx + dy * dy > 576) {
        clearHold();
        canceled = true;
        tracking = false;
        trackEl.classList.remove('down');
        if (targetEl) targetEl.classList.remove('holding');
      }
    }

    function endPress() {
      clearHold();
      var shouldTap = tracking && !canceled && !firedHold;
      tracking = false;
      trackEl.classList.remove('down');
      if (targetEl) targetEl.classList.remove('holding');
      if (shouldTap && actions && pillEl) {
        if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.justWoke && global.STRIDE_TOUCH.justWoke()) return;
        if (lastRenderArgs && lastRenderArgs.s && (!lastRenderArgs.s.isMoving || lastRenderArgs.s.awaitingStart || lastRenderArgs.s.dmk)) return;
        var pRect = pillEl.getBoundingClientRect();
        var refMid = pRect.top + pRect.height * 0.5;
        if (lastRenderArgs && lastRenderArgs.s) {
          var tRect = trackEl.getBoundingClientRect();
          if (isSpeed) {
            var maxK = Math.max(2, Number(limits.maxKph) || 19);
            var tKph = lastRenderArgs.s.targetSpeedKph || lastRenderArgs.s.speedKph;
            if (Math.abs(tKph - lastRenderArgs.s.speedKph) >= 0.3) {
              refMid = tRect.bottom - clamp(tKph / maxK, 0, 1) * tRect.height;
            }
          } else {
            var gb2 = gradeBounds();
            var tG = lastRenderArgs.s.targetInclinePct;
            if (Math.abs(tG - lastRenderArgs.s.inclinePct) >= 0.3) {
              refMid = tRect.bottom - clamp((tG - gb2.minG) / Math.max(0.5, gb2.maxG - gb2.minG), 0, 1) * tRect.height;
            }
          }
        }
        var tapY = clientYToRectY(startY);
        if (tapY < refMid - 6) {
          if (isSpeed) actions.stepSpeed(studioSpeedTapStepKph(currentProfile));
          else actions.stepIncline(0.5);
        } else if (tapY > refMid + 6) {
          if (isSpeed) actions.stepSpeed(-studioSpeedTapStepKph(currentProfile));
          else actions.stepIncline(-0.5);
        }
      }
    }

    hitEl.addEventListener('touchstart', function (e) {
      handledTouch = true;
      var list = e.targetTouches || e.touches;
      var pt = list && list[0];
      if (!pt || (list && list.length > 1)) {
        clearHold();
        canceled = true;
        tracking = false;
        trackEl.classList.remove('down');
        if (targetEl) targetEl.classList.remove('holding');
        return;
      }
      startPress(pt.clientX, pt.clientY);
    }, { passive: true });
    hitEl.addEventListener('touchmove', function (e) {
      var list = e.targetTouches || e.touches;
      var pt = list && list[0];
      if (pt) movePress(pt.clientX, pt.clientY);
    }, { passive: true });
    hitEl.addEventListener('touchend', function (e) {
      e.preventDefault();
      endPress();
    }, { passive: false });
    hitEl.addEventListener('touchcancel', function () {
      clearHold();
      canceled = true;
      tracking = false;
      trackEl.classList.remove('down');
      if (targetEl) targetEl.classList.remove('holding');
    });
    hitEl.addEventListener('mousedown', function (e) {
      if (handledTouch) return;
      startPress(e.clientX, e.clientY);
    });
    hitEl.addEventListener('mousemove', function (e) {
      if (handledTouch || !tracking) return;
      movePress(e.clientX, e.clientY);
    });
    hitEl.addEventListener('mouseup', function () {
      if (handledTouch) return;
      endPress();
    });
    hitEl.addEventListener('mouseleave', function () {
      if (handledTouch) return;
      clearHold();
      canceled = true;
      tracking = false;
      trackEl.classList.remove('down');
      if (targetEl) targetEl.classList.remove('holding');
    });
  }

  function applyCardioGlow(el, activeCol, hasZone, isCard) {
    if (!el) return;
    var HZ = global.STRIDE_HR_ZONES;
    if (hasZone) {
      setStyle(el, 'borderColor', HZ.hexToRgba(activeCol, isCard ? 0.46 : 0.50));
      setStyle(
        el,
        'boxShadow',
        (isCard
          ? '0 16px 36px rgba(0, 0, 0, 0.45), '
          : ('inset 0 0 22px ' + HZ.hexToRgba(activeCol, 0.12) + ', ')) +
        '0 0 26px ' + HZ.hexToRgba(activeCol, 0.26)
      );
    } else {
      setStyle(el, 'borderColor', isCard ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.06)');
      setStyle(el, 'boxShadow', isCard ? '0 16px 36px rgba(0, 0, 0, 0.45)' : 'none');
    }
  }

  function rangeLabel(key) {
    return t(key === '30m' ? 'stu_range_30m' : (key === 'all' ? 'stu_range_all' : 'stu_range_10m'));
  }

  function nextRange(key) {
    return key === '10m' ? '30m' : (key === '30m' ? 'all' : '10m');
  }

  function buildRangeCycleHtml(elName, rangeKey) {
    return '' +
      '<button type="button" class="stu-range-cycle" data-el="' + elName + '">' +
        ICO_RANGE_CLOCK +
        '<span data-el="' + elName + 'Lbl">' + esc(rangeLabel(rangeKey)) + '</span>' +
      '</button>';
  }

  function scaleLabel(key) {
    return t(key === 'auto' ? 'stu_scale_auto' : 'stu_scale_max');
  }

  function parseUniSeries(raw) {
    var out = { spd: false, inc: false, pwr: false };
    var count = 0;
    if (typeof raw === 'string' && raw) {
      var parts = raw.split(',');
      for (var i = 0; i < parts.length; i++) {
        var k = parts[i].replace(/^\s+|\s+$/g, '');
        if ((k === 'spd' || k === 'inc' || k === 'pwr') && !out[k]) {
          out[k] = true;
          count++;
        }
      }
    }
    if (!count) {
      out.spd = true;
      out.inc = true;
      out.pwr = false;
    }
    return out;
  }

  function serializeUniSeries(obj) {
    var order = ['spd', 'inc', 'pwr'];
    var out = [];
    for (var i = 0; i < order.length; i++) {
      if (obj && obj[order[i]]) out.push(order[i]);
    }
    return out.length ? out.join(',') : 'spd,inc';
  }

  function countUniSeries(obj) {
    var n = 0;
    if (obj) {
      if (obj.spd) n++;
      if (obj.inc) n++;
      if (obj.pwr) n++;
    }
    return n;
  }

  function readStudioPrefs(profile) {
    var ext = profile && profile.extensions;
    var all = ext && ext.hudPrefs;
    var saved = (all && all.studio && typeof all.studio === 'object') ? all.studio : {};
    return {
      leftPage: (saved.leftPage === 1) ? 1 : 0,
      rightPage: (saved.rightPage === 1 || saved.rightPage === 2) ? saved.rightPage : 0,
      hrRange: (saved.hrRange === '30m' || saved.hrRange === 'all') ? saved.hrRange : '10m',
      spRange: (saved.spRange === '30m' || saved.spRange === 'all') ? saved.spRange : '10m',
      hcTimeMode: (saved.hcTimeMode === 'session') ? 'session' : 'zone',
      uniMode: (saved.uniMode === 1 || saved.uniMode === true) ? 1 : 0,
      uniSeries: parseUniSeries(saved.uniSeries),
      uniRange: (saved.uniRange === '30m' || saved.uniRange === 'all') ? saved.uniRange : '10m',
      uniScale: (saved.uniScale === 'auto') ? 'auto' : 'max'
    };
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
          '<div class="stu-zcaret"></div>' +
          '<div class="stu-zpill" data-stuzpill="' + i + '" style="background:' + col + ';color:' + txt + '">' +
            '<span data-stuztxt="' + i + '">' + esc(z.z) + '</span>' +
          '</div>' +
          '<div class="stu-zdot" style="background:' + col + '"></div>' +
        '</div>';
    }
    return out;
  }

  function buildHrChartParts(opts) {
    var H = opts.H;
    var xMax = opts.xMax;
    var pfx = opts.pfx;
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    var n = zones.length;
    var bandH = H / Math.max(1, n);
    var segBarHtml = '';
    var locks = '';
    var dividers = '';
    var zLbls = '';
    var gradStops = '';
    var velevSegs = '';

    for (var i = 0; i < n; i++) {
      var col = studioZoneColor(i);
      var yTop = H - (i + 1) * bandH;
      locks += '<rect data-' + pfx + 'lock="' + i + '" x="1.5" y="' + (yTop + 1.5).toFixed(2) + '" width="' + (xMax - 3) +
        '" height="' + Math.max(2, bandH - 3).toFixed(2) + '" rx="3" ry="3" fill="none" stroke="' + col +
        '" stroke-width="1.5" stroke-dasharray="6 4" opacity="0"/>';

      var midPct = (((yTop + bandH * 0.5) / H) * 100).toFixed(2);
      zLbls +=
        '<div class="stu-hc-zlbl" data-' + pfx + 'zlbl="' + i + '" style="top:' + midPct + '%">' +
          esc(t('stu_zone_word') + ' ' + zones[i].z) +
        '</div>';

      var s0 = (i / Math.max(1, n)) * 100 + (i === 0 ? 0 : 1.0);
      var s1 = ((i + 1) / Math.max(1, n)) * 100 - (i === n - 1 ? 0 : 1.0);
      gradStops += '<stop offset="' + s0.toFixed(2) + '%" stop-color="' + col + '"/>';
      gradStops += '<stop offset="' + s1.toFixed(2) + '%" stop-color="' + col + '"/>';
    }

    for (var d = n - 1; d >= 0; d--) {
      var dCol = studioZoneColor(d);
      segBarHtml +=
        '<div class="stu-seg" data-' + pfx + 'seg="' + d + '" style="display:none;background:' + dCol + '">' +
          '<span class="stu-seg-p" data-' + pfx + 'segp="' + d + '"></span>' +
          '<span class="stu-seg-t" data-' + pfx + 'segt="' + d + '"></span>' +
        '</div>';
      velevSegs +=
        '<div class="stu-velev-seg" data-' + pfx + 'velevseg="' + d + '" style="background:' + dCol + '"></div>';
    }

    for (var b = 0; b < bounds.length; b++) {
      var yLine = H - (b + 1) * bandH;
      dividers += '<line x1="0" y1="' + yLine.toFixed(2) + '" x2="' + xMax + '" y2="' + yLine.toFixed(2) +
        '" stroke="rgba(255,255,255,0.12)" stroke-width="1" stroke-dasharray="4 4"/>';
    }

    var vGrid = '';
    var motVGrid = '';
    for (var g = 1; g <= 4; g++) {
      var gx = (g / 5) * xMax;
      vGrid += '<line x1="' + gx.toFixed(1) + '" y1="0" x2="' + gx.toFixed(1) + '" y2="' + H +
        '" stroke="rgba(255,255,255,0.045)" stroke-width="1"/>';
      if (opts.withMotionGrid) {
        motVGrid += '<line x1="' + gx.toFixed(1) + '" y1="0" x2="' + gx.toFixed(1) + '" y2="' + UNI_MOT_H +
          '" stroke="rgba(255,255,255,0.045)" stroke-width="1"/>';
      }
    }

    var motHGrid = '';
    if (opts.withMotionGrid) {
      motHGrid =
        '<line x1="0" y1="' + (UNI_MOT_H * 0.5).toFixed(1) + '" x2="' + xMax + '" y2="' + (UNI_MOT_H * 0.5).toFixed(1) +
        '" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>';
    }

    return {
      segBarHtml: segBarHtml, vGrid: vGrid, dividers: dividers, locks: locks,
      motVGrid: motVGrid, motHGrid: motHGrid,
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
            '<span class="stu-st-zlbl" style="color:' + col + '">Z' + esc(zones[i].z) + '</span>' +
            '<span class="stu-st-zpct" data-stustzpct="' + i + '">0%</span>' +
            '<span class="stu-st-ztime" data-stustztime="' + i + '"></span>' +
          '</div>' +
        '</div>';
    }
    return out;
  }

  function resolveWindow(rangeKey, samples, nowTs) {
    return STRIDE_HUD_COMMON.resolveTimeWindow(rangeKey, samples, sessionStartAt, nowTs);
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

  function buildMotionSegments(samples, nowTs, winMs, gapMs) {
    var gap = gapMs || MOTION_GAP_MS;
    var segs = [];
    if (!samples || !samples.length) return segs;
    var cutoffTs = nowTs - winMs;
    var cur = [];
    var lastBefore = null;
    for (var i = 0; i < samples.length; i++) {
      var smp = samples[i];
      if (smp.ts < cutoffTs) { lastBefore = smp; continue; }
      if (smp.ts > nowTs) continue;
      if (!cur.length && lastBefore && (smp.ts - lastBefore.ts) <= gap && (cutoffTs - lastBefore.ts) <= gap) {
        cur.push({ ts: cutoffTs, kph: lastBefore.kph, inc: lastBefore.inc });
      }
      if (cur.length && (smp.ts - cur[cur.length - 1].ts) > gap) {
        segs.push(cur);
        cur = [];
      }
      cur.push(smp);
    }
    if (cur.length) segs.push(cur);
    return segs;
  }

  function downsampleMotionSeg(rawSeg, winMs, prop) {
    if (!rawSeg || !rawSeg.length) return [];
    if (rawSeg.length <= 60) {
      var direct = new Array(rawSeg.length);
      for (var d = 0; d < rawSeg.length; d++) {
        direct[d] = { ts: rawSeg[d].ts, v: rawSeg[d][prop] };
      }
      return direct;
    }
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
    if (buckets.length === 1 && rawSeg.length >= 2) {
      return [
        { ts: rawSeg[0].ts, v: buckets[0].v },
        { ts: rawSeg[rawSeg.length - 1].ts, v: buckets[0].v }
      ];
    }
    buckets[0].ts = rawSeg[0].ts;
    buckets[buckets.length - 1].ts = rawSeg[rawSeg.length - 1].ts;
    return buckets;
  }

  function setLiveDot(el, pt, vbW, vbH, colorHex) {
    if (!el) return;
    if (!pt) {
      setStyle(el, 'opacity', '0');
      return;
    }
    setStyle(el, 'left', ((pt.x / vbW) * 100).toFixed(2) + '%');
    setStyle(el, 'top', ((pt.y / vbH) * 100).toFixed(2) + '%');
    setStyle(el, 'opacity', '1');
    if (colorHex) {
      setStyle(el, 'backgroundColor', colorHex);
      setStyle(el, 'boxShadow', '0 0 12px ' + colorHex);
    }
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

  function syncAreaHorizontalGrad(gradEl, colorPts, xMax, prevSig) {
    if (!gradEl) return prevSig;
    if (!colorPts || !colorPts.length) return prevSig;
    var stops = [];
    for (var i = 0; i < colorPts.length; i++) {
      var cp = colorPts[i];
      var pct = clamp((cp.x / xMax) * 100, 0, 100);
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
    if (sig === prevSig) return prevSig;

    while (gradEl.firstChild) gradEl.removeChild(gradEl.firstChild);
    for (var k = 0; k < stops.length; k++) {
      var stopEl = document.createElementNS(SVG_NS, 'stop');
      stopEl.setAttribute('offset', stops[k].pct.toFixed(2) + '%');
      stopEl.setAttribute('stop-color', stops[k].col);
      gradEl.appendChild(stopEl);
    }
    return sig;
  }

  function renderHrPlotSvg(opts, nowTs, win) {
    if (!opts.lineEl) return;
    if (!hrSamples.length) {
      setAttr(opts.areaEl, 'd', '');
      setAttr(opts.haloEl, 'd', '');
      setAttr(opts.lineEl, 'd', '');
      setLiveDot(opts.dotEl, null, opts.vbW, opts.H);
      return;
    }
    var segData = STRIDE_HUD_COMMON.buildHrSegments(hrSamples, nowTs, win.winMs, HR_GAP_MS);
    var rawSegs = segData.segments;
    if (!segData.count || !rawSegs.length) {
      setAttr(opts.areaEl, 'd', '');
      setAttr(opts.haloEl, 'd', '');
      setAttr(opts.lineEl, 'd', '');
      setLiveDot(opts.dotEl, null, opts.vbW, opts.H);
      return;
    }

    var HZ = global.STRIDE_HR_ZONES;
    var bounds = hrTracker ? hrTracker.bounds : [];
    var zCount = (hrTracker && hrTracker.zones) ? hrTracker.zones.length : 5;
    var dParts = [];
    var areaParts = [];
    var colorPts = [];
    var lastPt = null;
    for (var si = 0; si < rawSegs.length; si++) {
      var sm = STRIDE_HUD_COMMON.smoothHrSeries(rawSegs[si], 'bpm', { tauSec: 4.0, medianWindow: 5, maxPoints: opts.maxPoints });
      var pts = [];
      for (var pi = 0; pi < sm.length; pi++) {
        var age = clamp(nowTs - sm[pi].ts, 0, win.winMs);
        var px = opts.xMax - (age / win.winMs) * opts.xMax;
        var py = STRIDE_HUD_COMMON.hrChartY(hrTracker, sm[pi].v, opts.H);
        var zi = clamp(HZ.zoneIndexForBpm(sm[pi].v, bounds), 0, zCount - 1);
        pts.push({ x: px, y: py });
        colorPts.push({ x: px, col: studioZoneColor(zi) });
      }
      if (pts.length) lastPt = pts[pts.length - 1];
      var segD = STRIDE_HUD_COMMON.buildTrendPath(pts);
      dParts.push(segD);
      if (pts.length >= 2) {
        areaParts.push(
          segD + ' L' + pts[pts.length - 1].x.toFixed(1) + ',' + opts.H +
          ' L' + pts[0].x.toFixed(1) + ',' + opts.H + ' Z'
        );
      }
    }
    var d = dParts.join(' ');
    opts.setSig(syncAreaHorizontalGrad(opts.gradEl, colorPts, opts.xMax, opts.getSig()));
    setAttr(opts.areaEl, 'd', areaParts.join(' '));
    setAttr(opts.haloEl, 'd', d);
    setAttr(opts.lineEl, 'd', d);
    setLiveDot(opts.dotEl, lastPt, opts.vbW, opts.H);
  }

  function buildMotionMultiPaths(segs, nowTs, winMs, prop, lo, hi, xMax, H, padTop, padBot, withArea) {
    var span = Math.max(0.5, hi - lo);
    var usable = H - padTop - padBot;
    var lineParts = [];
    var areaParts = [];
    var lastPt = null;
    for (var si = 0; si < segs.length; si++) {
      var sm = downsampleMotionSeg(segs[si], winMs, prop);
      if (!sm.length) continue;
      var pts = [];
      for (var k = 0; k < sm.length; k++) {
        var age = clamp(nowTs - sm[k].ts, 0, winMs);
        var norm = clamp((sm[k].v - lo) / span, 0, 1);
        pts.push({ x: xMax - (age / winMs) * xMax, y: padTop + (1 - norm) * usable });
      }
      var segD = STRIDE_HUD_COMMON.buildTrendPath(pts);
      if (segD) lineParts.push(segD);
      if (withArea && segD && pts.length >= 2) {
        areaParts.push(
          segD + ' L' + pts[pts.length - 1].x.toFixed(1) + ',' + H +
          ' L' + pts[0].x.toFixed(1) + ',' + H + ' Z'
        );
      }
      if (pts.length) lastPt = pts[pts.length - 1];
    }
    return { lineD: lineParts.join(' '), areaD: areaParts.join(' '), lastPt: lastPt };
  }

  function updateHrChartSvg(nowTs) {
    if (!els || !els.hcLine) return;
    var win = resolveWindow(hrRange, hrSamples, nowTs);
    syncHrAxis(win.winMin);
    renderHrPlotSvg({
      lineEl: els.hcLine, haloEl: els.hcHalo, areaEl: els.hcArea,
      gradEl: els.hcAreaGrad, dotEl: els.hcEndDot,
      xMax: PLOT_X_MAX, vbW: SVG_W, H: HC_H, maxPoints: 110,
      getSig: function () { return lastHcAreaSig; },
      setSig: function (v) { lastHcAreaSig = v; }
    }, nowTs, win);
  }

  function updateMotionCharts(nowTs) {
    if (!els) return;
    var win = resolveWindow(spRange, motionSamples, nowTs);
    syncAxisSpans(els.spCombAxis, win.winMin);
    syncAxisSpans(els.spStackAxis, win.winMin);
    var rLbl = rangeLabel(spRange);
    if (els.spCombRangeBtnLbl) els.spCombRangeBtnLbl.textContent = rLbl;
    if (els.spStackRangeBtnLbl) els.spStackRangeBtnLbl.textContent = rLbl;

    var maxKph = Math.max(2, Number(limits.maxKph) || 19);
    var gb = gradeBounds();
    var segs = buildMotionSegments(motionSamples, nowTs, win.winMs, MOTION_GAP_MS);
    if (!segs.length) {
      setAttr(els.spCombIncLine, 'd', '');
      setAttr(els.spCombIncArea, 'd', '');
      setAttr(els.spCombSpdGlow, 'd', '');
      setAttr(els.spCombSpdLine, 'd', '');
      setLiveDot(els.spCombSpdDot, null, SVG_W, SP_COMB_H);
      setAttr(els.spSubSpdArea, 'd', '');
      setAttr(els.spSubSpdLine, 'd', '');
      setLiveDot(els.spSubSpdDot, null, SVG_W, SP_SUB_H);
      setAttr(els.spSubIncArea, 'd', '');
      setAttr(els.spSubIncLine, 'd', '');
      setLiveDot(els.spSubIncDot, null, SVG_W, SP_SUB_H);
      return;
    }

    // Combined chart (Page 0) — symmetric Y padding so midGrade matches the 50% gridline
    var cInc = buildMotionMultiPaths(segs, nowTs, win.winMs, 'inc', gb.minG, gb.maxG, PLOT_X_MAX, SP_COMB_H, 12, 12, true);
    var cSpd = buildMotionMultiPaths(segs, nowTs, win.winMs, 'kph', 0, maxKph, PLOT_X_MAX, SP_COMB_H, 12, 12, false);
    setAttr(els.spCombIncLine, 'd', cInc.lineD);
    setAttr(els.spCombIncArea, 'd', cInc.areaD);
    setAttr(els.spCombSpdGlow, 'd', cSpd.lineD);
    setAttr(els.spCombSpdLine, 'd', cSpd.lineD);
    setLiveDot(els.spCombSpdDot, cSpd.lastPt, SVG_W, SP_COMB_H);

    // Stacked charts (Page 1)
    var sSpd = buildMotionMultiPaths(segs, nowTs, win.winMs, 'kph', 0, maxKph, PLOT_X_MAX, SP_SUB_H, 8, 8, true);
    var sInc = buildMotionMultiPaths(segs, nowTs, win.winMs, 'inc', gb.minG, gb.maxG, PLOT_X_MAX, SP_SUB_H, 8, 8, true);
    setAttr(els.spSubSpdLine, 'd', sSpd.lineD);
    setAttr(els.spSubSpdArea, 'd', sSpd.areaD);
    setLiveDot(els.spSubSpdDot, sSpd.lastPt, SVG_W, SP_SUB_H);
    setAttr(els.spSubIncLine, 'd', sInc.lineD);
    setAttr(els.spSubIncArea, 'd', sInc.areaD);
    setLiveDot(els.spSubIncDot, sInc.lastPt, SVG_W, SP_SUB_H);
  }

  function resolveUniWindow(nowTs) {
    var refSamples = motionSamples;
    if (hrSamples.length) {
      if (!motionSamples.length || hrSamples[0].ts < motionSamples[0].ts) {
        refSamples = hrSamples;
      }
    }
    return resolveWindow(uniRange, refSamples, nowTs);
  }

  function syncUniYTicks(lo, hi, unitSuffix, colorHex, show) {
    if (!els || !els.uniYTop || !els.uniYBot) return;
    if (!show) {
      setText(els.uniYTop, '');
      setText(els.uniYBot, '');
      return;
    }
    function fmt(v) {
      if (unitSuffix === '%') return formatLimitNum(Math.round(v * 10) / 10) + '%';
      return formatLimitNum(Math.round(v * 10) / 10);
    }
    setText(els.uniYTop, fmt(hi));
    setText(els.uniYBot, fmt(lo));
    setStyle(els.uniYTop, 'color', colorHex);
    setStyle(els.uniYBot, 'color', colorHex);
  }

  function computeSegMinMax(segs, prop) {
    var lo = Infinity;
    var hi = -Infinity;
    for (var s = 0; s < segs.length; s++) {
      for (var i = 0; i < segs[s].length; i++) {
        var v = segs[s][i][prop];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return (lo <= hi) ? { min: lo, max: hi } : null;
  }

  function updateUniChart(nowTs) {
    if (!els || !els.uniCard) return;
    var win = resolveUniWindow(nowTs);
    syncAxisSpans(els.uniAxis, win.winMin);
    if (els.uniRangeBtnLbl) els.uniRangeBtnLbl.textContent = rangeLabel(uniRange);
    if (els.uniScaleBtnLbl) els.uniScaleBtnLbl.textContent = scaleLabel(uniScale);

    var maxKph = Math.max(2, Number(limits.maxKph) || 19);
    var gb = gradeBounds();
    var minG = gb.minG;
    var maxG = gb.maxG;

    // Top plot: Heart Rate (shared renderer)
    renderHrPlotSvg({
      lineEl: els.uniHrLine, haloEl: els.uniHrHalo, areaEl: els.uniHrArea,
      gradEl: els.uniHrAreaGrad, dotEl: els.uniHrEndDot,
      xMax: UNI_X_MAX, vbW: UNI_W, H: UNI_HR_H, maxPoints: 140,
      getSig: function () { return lastUniAreaSig; },
      setSig: function (v) { lastUniAreaSig = v; }
    }, nowTs, win);

    // Bottom plot: gap-split motion segments for Incline, Speed & optional Power
    var segs = (uniSeries.inc || uniSeries.spd || uniSeries.pwr)
      ? buildMotionSegments(motionSamples, nowTs, win.winMs, MOTION_GAP_MS)
      : [];

    var incLo = minG;
    var incHi = maxG;
    if (uniSeries.inc && segs.length) {
      if (uniScale === 'auto') {
        var gMM = computeSegMinMax(segs, 'inc');
        if (gMM) {
          incLo = Math.max(minG, Math.floor((gMM.min - 1.0) * 2) / 2);
          incHi = Math.min(maxG, Math.ceil((gMM.max + 1.0) * 2) / 2);
          if (incHi - incLo < 2.0) {
            var gMid = (incLo + incHi) * 0.5;
            incLo = Math.max(minG, Math.floor((gMid - 1.0) * 2) / 2);
            incHi = Math.min(maxG, Math.ceil((gMid + 1.0) * 2) / 2);
            if (incHi - incLo < 2.0) incHi = Math.min(maxG, incLo + 2.0);
          }
          if (incHi <= incLo) { incLo = minG; incHi = maxG; }
        }
      }
      var uInc = buildMotionMultiPaths(segs, nowTs, win.winMs, 'inc', incLo, incHi, UNI_X_MAX, UNI_MOT_H, 10, 10, true);
      setAttr(els.uniIncLine, 'd', uInc.lineD);
      setAttr(els.uniIncArea, 'd', uInc.areaD);
    } else {
      setAttr(els.uniIncLine, 'd', '');
      setAttr(els.uniIncArea, 'd', '');
    }

    var spdLo = 0;
    var spdHi = maxKph;
    if (uniSeries.spd && segs.length) {
      if (uniScale === 'auto') {
        var sMM = computeSegMinMax(segs, 'kph');
        if (sMM) {
          var sPad = Math.max(0.8, (sMM.max - sMM.min) * 0.25);
          spdLo = Math.max(0, Math.floor((sMM.min - sPad) * 2) / 2);
          spdHi = Math.min(maxKph, Math.ceil((sMM.max + sPad) * 2) / 2);
          if (spdHi - spdLo < 2.0) {
            var sMid = (spdLo + spdHi) * 0.5;
            spdLo = Math.max(0, Math.floor((sMid - 1.0) * 2) / 2);
            spdHi = Math.min(maxKph, Math.ceil((sMid + 1.0) * 2) / 2);
            if (spdHi - spdLo < 2.0) spdHi = spdLo + 2.0;
          }
        }
      }
      var uSpd = buildMotionMultiPaths(segs, nowTs, win.winMs, 'kph', spdLo, spdHi, UNI_X_MAX, UNI_MOT_H, 10, 10, false);
      setAttr(els.uniSpdGlow, 'd', uSpd.lineD);
      setAttr(els.uniSpdLine, 'd', uSpd.lineD);
      setLiveDot(els.uniSpdDot, uSpd.lastPt, UNI_W, UNI_MOT_H);
    } else {
      setAttr(els.uniSpdGlow, 'd', '');
      setAttr(els.uniSpdLine, 'd', '');
      setLiveDot(els.uniSpdDot, null, UNI_W, UNI_MOT_H);
    }

    var pwrLo = 0;
    var pwrHi = Math.max(300, Math.ceil(STRIDE_HUD_COMMON.estimateWatts(maxKph, Math.min(5, maxG)) / 50) * 50);
    if (uniSeries.pwr && segs.length) {
      var pwrSegs = [];
      var maxRawW = 0;
      for (var psi = 0; psi < segs.length; psi++) {
        var ps = new Array(segs[psi].length);
        for (var pw = 0; pw < segs[psi].length; pw++) {
          var wVal = STRIDE_HUD_COMMON.estimateWatts(segs[psi][pw].kph, segs[psi][pw].inc);
          if (wVal > maxRawW) maxRawW = wVal;
          ps[pw] = { ts: segs[psi][pw].ts, w: wVal };
        }
        pwrSegs.push(ps);
      }
      if (uniScale === 'auto') {
        var pMM = computeSegMinMax(pwrSegs, 'w');
        if (pMM) {
          var pPad = Math.max(25, (pMM.max - pMM.min) * 0.25);
          pwrLo = Math.max(0, Math.floor((pMM.min - pPad) / 10) * 10);
          pwrHi = Math.ceil((pMM.max + pPad) / 10) * 10;
          if (pwrHi - pwrLo < 60) pwrHi = pwrLo + 60;
        }
      } else if (maxRawW > pwrHi) {
        pwrHi = Math.ceil(maxRawW / 50) * 50;
      }
      var uPwr = buildMotionMultiPaths(pwrSegs, nowTs, win.winMs, 'w', pwrLo, pwrHi, UNI_X_MAX, UNI_MOT_H, 10, 10, false);
      setAttr(els.uniPwrLine, 'd', uPwr.lineD);
      setLiveDot(els.uniPwrDot, uPwr.lastPt, UNI_W, UNI_MOT_H);
    } else {
      setAttr(els.uniPwrLine, 'd', '');
      setLiveDot(els.uniPwrDot, null, UNI_W, UNI_MOT_H);
    }

    var p = currentProfile;
    if (uniSeries.spd) {
      syncUniYTicks(
        STRIDE_UNITS.kphToDisplay(spdLo, p),
        STRIDE_UNITS.kphToDisplay(spdHi, p),
        '',
        'rgba(103, 232, 249, 0.78)',
        true
      );
    } else if (uniSeries.pwr) {
      syncUniYTicks(pwrLo, pwrHi, '', 'rgba(251, 191, 36, 0.78)', true);
    } else if (uniSeries.inc) {
      syncUniYTicks(incLo, incHi, '%', 'rgba(214, 178, 124, 0.78)', true);
    } else {
      syncUniYTicks(0, 0, '', '', false);
    }
  }

  function syncHrZoneChrome(zLbls, segs, segPs, segTs, vSegs, knobEl, s, hr, totalZoneSec) {
    if (!hrTracker) return;
    var HZ = global.STRIDE_HR_ZONES;
    var zones = hrTracker.zones;
    var bounds = hrTracker.bounds;
    var zoneSecs = hrTracker.zoneSecs;
    var hasHr = hr.hasHr;
    var zIdx = hr.zIdx;

    for (var zi1 = 0; zi1 < zones.length; zi1++) {
      var isAct1 = hasHr && zi1 === zIdx;
      if (zLbls[zi1]) {
        setText(zLbls[zi1], isAct1
          ? (t('stu_zone_word') + ' ' + zones[zi1].z + ' (' + shortZoneBounds(zi1) + ')')
          : (t('stu_zone_word') + ' ' + zones[zi1].z));
        toggleClass(zLbls[zi1], 'active', isAct1);
      }
    }

    var visibleSegs = [];
    for (var sd = zones.length - 1; sd >= 0; sd--) {
      if ((zoneSecs[sd] || 0) > 0) visibleSegs.push(sd);
    }
    for (var si2 = 0; si2 < zones.length; si2++) {
      var segEl = segs[si2];
      if (!segEl) continue;
      var sSec = zoneSecs[si2] || 0;
      if (sSec <= 0) {
        setStyle(segEl, 'display', 'none');
        toggleClass(segEl, 'last-vis', false);
        toggleClass(segEl, 'tight', false);
        continue;
      }
      var sPct = totalZoneSec > 0 ? Math.round((sSec / totalZoneSec) * 100) : 0;
      setStyle(segEl, 'display', 'flex');
      setStyle(segEl, 'flex', String(Math.max(0.5, sPct)));
      toggleClass(segEl, 'last-vis', visibleSegs[visibleSegs.length - 1] === si2);

      var pTxt = '';
      var tTxt = '';
      var isTight = false;
      if (sPct >= 32) {
        pTxt = sPct + '%';
        tTxt = 'Z' + zones[si2].z + ' (' + STRIDE_HUD_COMMON.formatMmssPad(sSec) + ')';
      } else if (sPct >= 15) {
        pTxt = sPct + '%';
        tTxt = 'Z' + zones[si2].z;
      } else if (sPct >= 8) {
        pTxt = sPct + '%';
        isTight = true;
      } else {
        isTight = true;
      }
      toggleClass(segEl, 'tight', isTight);
      setText(segPs[si2], pTxt);
      setText(segTs[si2], tTxt);
    }

    var elevBpm = (hasHr && hr.displayBpm > 0) ? hr.displayBpm : s.pulseBpm;
    var instIdx = (hasHr && elevBpm > 0 && zones.length)
      ? clamp(HZ.zoneIndexForBpm(elevBpm, bounds), 0, zones.length - 1)
      : -1;
    for (var vi = 0; vi < zones.length; vi++) {
      var vSeg = vSegs[vi];
      if (!vSeg) continue;
      var vOn = (vi === instIdx);
      toggleClass(vSeg, 'active', vOn);
      setStyle(vSeg, 'boxShadow', vOn ? ('0 0 10px ' + HZ.hexToRgba(studioZoneColor(vi), 0.55)) : 'none');
    }

    if (hasHr && elevBpm > 0 && zones.length) {
      var instCol = studioZoneColor(instIdx);
      var pos = STRIDE_HUD_COMMON.hrZonePosition(hrTracker, elevBpm, null);
      var knobPct = clamp(((pos.zi + pos.frac) / pos.n) * 100, 4, 96);
      setStyle(knobEl, 'bottom', knobPct.toFixed(1) + '%');
      setStyle(knobEl, 'borderColor', instCol);
      setStyle(knobEl, 'boxShadow', '0 0 10px ' + HZ.hexToRgba(instCol, 0.70));
      setStyle(knobEl, 'opacity', '1');
    } else if (hrSamples.length > 0) {
      var lastBpm = hrSamples[hrSamples.length - 1].bpm;
      var lp = STRIDE_HUD_COMMON.hrZonePosition(hrTracker, lastBpm, null);
      var lk = clamp(((lp.zi + lp.frac) / lp.n) * 100, 4, 96);
      setStyle(knobEl, 'bottom', lk.toFixed(1) + '%');
      setStyle(knobEl, 'borderColor', '#64748B');
      setStyle(knobEl, 'boxShadow', 'none');
      setStyle(knobEl, 'opacity', '0.65');
    } else {
      setStyle(knobEl, 'opacity', '0');
    }
  }

  function syncUniReadoutsDom(now, s, hr, p, watts) {
    if (!els || !cache || !hrTracker) return;
    var HZ = global.STRIDE_HR_ZONES;
    var zones = hrTracker.zones;
    var zoneSecs = hrTracker.zoneSecs;
    var hasHr = hr.hasHr;
    var zIdx = hr.zIdx;
    var activeCol = (hasHr && zIdx >= 0) ? studioZoneColor(zIdx) : '#64748B';
    var pctInfo = HZ.displayPercent(hasHr ? hr.displayBpm : 0, hrTracker.config, p && p.language);
    var stintStr = (hasHr && zoneStintIdx >= 0) ? STRIDE_HUD_COMMON.formatMmssPad(zoneStintSec) : '--:--';

    setText(els.uniBpm, hasHr ? String(hr.displayBpm) : '--');
    setStyle(els.uniBpm, 'color', hasHr ? activeCol : '#94A3B8');
    setStyle(els.uniHeart, 'color', hasHr ? activeCol : '#64748B');

    setText(els.uniPctVal, (hasHr && pctInfo.pct != null) ? (pctInfo.pct + '%') : '--');
    setStyle(els.uniPctVal, 'color', hasHr ? '#E2E8F0' : '#94A3B8');
    setText(els.uniPctLbl, String(pctInfo.suffix || '%').replace(/^%\s*/, '') || '%');

    if (hcTimeMode === 'session') {
      setText(els.uniTimeVal, STRIDE_UNITS.mmss(s.elapsedSec));
      setStyle(els.uniTimeVal, 'color', '#E2E8F0');
      setText(els.uniTimeLbl, t('stu_session_tag'));
    } else {
      setText(els.uniTimeVal, stintStr);
      setStyle(els.uniTimeVal, 'color', hasHr ? softZoneColor(activeCol) : '#94A3B8');
      setText(els.uniTimeLbl, t('stu_time_in_zone'));
    }

    if (els.uniHrEndDot) {
      setStyle(els.uniHrEndDot, 'backgroundColor', activeCol);
      setStyle(els.uniHrEndDot, 'boxShadow', '0 0 12px ' + activeCol);
    }
    applyCardioGlow(els.uniHrPanel, activeCol, hasHr && zIdx >= 0, false);

    toggleClass(els.uniPillSpd, 'off', !uniSeries.spd);
    toggleClass(els.uniPillInc, 'off', !uniSeries.inc);
    toggleClass(els.uniPillPwr, 'off', !uniSeries.pwr);

    setText(els.uniMaxSpd, STRIDE_UNITS.speedNumber(s.maxSpeedKph, p));
    setText(els.uniSpdUnitLbl, STRIDE_UNITS.speedUnit(p).toUpperCase());
    setText(els.uniMaxInc, s.maxInclinePct.toFixed(1) + '%');
    setText(els.uniValPwr, String(watts));

    var totalZoneSec = 0;
    for (var zt = 0; zt < zones.length; zt++) totalZoneSec += (zoneSecs[zt] || 0);
    syncHrZoneChrome(
      cache.uniZLbls, cache.uniSegs, cache.uniSegPs, cache.uniSegTs,
      cache.uniVelevSegs, els.uniElevKnob, s, hr, totalZoneSec
    );
  }

  function syncCardPages() {
    if (!els || !cache) return;
    setStyle(els.cardsRow, 'display', uniMode ? 'none' : 'flex');
    setStyle(els.uniCard, 'display', uniMode ? 'flex' : 'none');

    var now = STRIDE_HUD_COMMON.nowMs();
    if (uniMode) {
      updateUniChart(now);
      if (lastRenderArgs) {
        var uniW = lastRenderArgs.topData ? lastRenderArgs.topData.watts : STRIDE_HUD_COMMON.estimateWatts(lastRenderArgs.s.speedKph, lastRenderArgs.s.inclinePct);
        syncUniReadoutsDom(lastRenderArgs.now, lastRenderArgs.s, lastRenderArgs.hr, lastRenderArgs.profile, uniW);
      }
      return;
    }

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

    if (leftPage === 1) updateHrChartSvg(now);
    if (rightPage === 0 || rightPage === 1) updateMotionCharts(now);
    if (lastRenderArgs) {
      syncRightReadoutsDom(lastRenderArgs.s, lastRenderArgs.profile, lastRenderArgs.elevDisp, lastRenderArgs.elevUnitShort);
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
    for (var u = 0; u < cache.uniLockRects.length; u++) {
      cache.uniLockRects[u].setAttribute('opacity', (u === lockedZoneIdx) ? '0.90' : '0');
    }
  }

  function isInteractiveTarget(node, stopEl) {
    var el = node;
    while (el && el !== stopEl) {
      if (el.tagName && String(el.tagName).toUpperCase() === 'BUTTON') return true;
      el = el.parentNode;
    }
    return false;
  }

  function bindCardSwipe(cardEl, onStep) {
    STRIDE_TOUCH.swipe(cardEl, onStep, {
      shouldIgnoreTarget: isInteractiveTarget,
      shouldCancel: function () {
        if (longPressConsumed) {
          longPressConsumed = false;
          return true;
        }
        return false;
      }
    });
  }

  function syncRightReadoutsDom(s, p, elevDisp, elevUnitShort) {
    if (!els) return;
    var spdStr = STRIDE_UNITS.speedNumber(s.speedKph, p);
    var spdU = STRIDE_UNITS.speedUnit(p);
    var avgSpdStr = STRIDE_UNITS.speedNumber(s.avgSpeedKph, p);
    var maxSpdStr = STRIDE_UNITS.speedNumber(s.maxSpeedKph, p);
    var watts = STRIDE_HUD_COMMON.estimateWatts(s.speedKph, s.inclinePct);

    if (rightPage === 0) {
      setText(els.cSpdVal, spdStr);
      setText(els.cSpdU, spdU);
      setText(els.cSpdAvg, t('stu_avg_label') + ' ' + avgSpdStr);
      setText(els.cIncVal, s.inclinePct.toFixed(1));
      setText(els.cIncMax, t('stu_max_label') + ' ' + s.maxInclinePct.toFixed(1) + '%');
      setText(els.cWatts, String(watts));
    } else if (rightPage === 1) {
      setText(els.sSpdVal, spdStr + ' ' + spdU);
      setText(els.sSpdMeta, t('stu_avg_label') + ' ' + avgSpdStr + ' \u00b7 ' + t('stu_max_label') + ' ' + maxSpdStr);
      setText(els.sIncVal, s.inclinePct.toFixed(1) + ' %');
      setText(els.sIncMeta, t('stu_max_label') + ' ' + s.maxInclinePct.toFixed(1) + '% \u00b7 ' + t('stu_elev_short') + ' ' + elevDisp + ' ' + elevUnitShort);
      setText(els.sWatts, String(watts));
    } else if (rightPage === 2) {
      setText(els.stWatts, String(watts));
      setText(els.stSpdUnit, spdU.toUpperCase());
      setText(els.stSpdAvg, avgSpdStr);
      setText(els.stSpdMax, maxSpdStr);
      setText(els.stIncUnit, '%');
      setText(els.stIncAvg, s.avgInclinePct.toFixed(1) + '%');
      setText(els.stIncMax, s.maxInclinePct.toFixed(1) + '%');
      setText(els.stHrUnit, 'BPM');
      setText(els.stHrAvg, s.avgPulseBpm > 0 ? String(s.avgPulseBpm) : '--');
      setText(els.stHrMax, s.maxPulseBpm > 0 ? String(s.maxPulseBpm) : '--');
    }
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
    var stintStr = (hasHr && zoneStintIdx >= 0) ? STRIDE_HUD_COMMON.formatMmssPad(zoneStintSec) : '--:--';
    applyCardioGlow(els.leftCard, activeCol, hasHr && zIdx >= 0, true);

    // Overshoot timer is maintained in render() so it stays accurate across Panoramic mode too
    var warnBoundIdx = (lockedZoneIdx >= 0 && overLockedSince > 0 && (now - overLockedSince >= 10000))
      ? lockedZoneIdx
      : -1;

    var needTotal = (leftPage === 1 || rightPage === 2);
    var totalZoneSec = 0;
    if (needTotal) {
      for (var zt = 0; zt < zones.length; zt++) totalZoneSec += (zoneSecs[zt] || 0);
    }

    // Left card Page 0: Zones & stint pill
    if (leftPage === 0) {
      setText(els.hzBpm, hasHr ? String(hr.displayBpm) : '--');
      setStyle(els.hzBpm, 'color', hasHr ? activeCol : '#d4d9e2');
      setText(els.hzPct, pctInfo.text);

      if (hasHr && zIdx >= 0) {
        var zObj = zones[zIdx];
        var zGlow = HZ.hexToRgba(activeCol, 0.22);
        setText(els.hzStintPill, t('hz_zone_prefix') + ' ' + zObj.z + ' \u00b7 ' + stintStr);
        setStyle(els.hzStintPill, 'borderColor', activeCol);
        setStyle(els.hzStintPill, 'color', activeCol);
        setStyle(els.hzStintPill, 'backgroundColor', zGlow);
      } else {
        setText(els.hzStintPill, '--:--');
        setStyle(els.hzStintPill, 'borderColor', 'rgba(255,255,255,0.16)');
        setStyle(els.hzStintPill, 'color', '#cfd4dc');
        setStyle(els.hzStintPill, 'backgroundColor', 'rgba(255,255,255,0.08)');
      }

      if (lockedZoneIdx >= 0 && lockedZoneIdx < zones.length) {
        var lkCol = studioZoneColor(lockedZoneIdx);
        setText(els.hzRangeLbl, t('stu_target_zone'));
        setText(els.hzRangeVal, zoneRangeText(lockedZoneIdx) + ' (' + t('stu_zone_word') + ' ' + zones[lockedZoneIdx].z + ')');
        setStyle(els.hzRangeVal, 'color', (warnBoundIdx >= 0) ? '#ff9f0a' : lkCol);
      } else if (hasHr && zIdx >= 0) {
        setText(els.hzRangeLbl, t('stu_active_zone'));
        setText(els.hzRangeVal, zoneRangeText(zIdx) + ' (' + t('stu_zone_word') + ' ' + zones[zIdx].z + ')');
        setStyle(els.hzRangeVal, 'color', activeCol);
      } else {
        setText(els.hzRangeLbl, t('stu_no_hr'));
        setText(els.hzRangeVal, '');
      }

      for (var zi0 = 0; zi0 < zones.length; zi0++) {
        var isAct0 = hasHr && zi0 === zIdx;
        if (cache.zSlots[zi0]) {
          toggleClass(cache.zSlots[zi0], 'active', isAct0);
          setText(cache.zTxts[zi0], isAct0 ? (t('stu_zone_word') + ' ' + zones[zi0].z) : String(zones[zi0].z));
        }
      }
    }

    // Left card Page 1: HR Curve header, zone labels, horizontal segmented bar & vertical gauge
    if (leftPage === 1) {
      setText(els.hcBpm, hasHr ? String(hr.displayBpm) : '--');
      setStyle(els.hcBpm, 'color', hasHr ? activeCol : '#94A3B8');
      setStyle(els.hcHeart, 'color', hasHr ? activeCol : '#64748B');

      setText(els.hcPctVal, (hasHr && pctInfo.pct != null) ? (pctInfo.pct + '%') : '--');
      setStyle(els.hcPctVal, 'color', hasHr ? '#E2E8F0' : '#94A3B8');
      setText(els.hcPctLbl, String(pctInfo.suffix || '%').replace(/^%\s*/, '') || '%');

      if (hcTimeMode === 'session') {
        setText(els.hcTimeVal, STRIDE_UNITS.mmss(s.elapsedSec));
        setStyle(els.hcTimeVal, 'color', '#E2E8F0');
        setText(els.hcTimeLbl, t('stu_session_tag'));
      } else {
        setText(els.hcTimeVal, stintStr);
        setStyle(els.hcTimeVal, 'color', hasHr ? softZoneColor(activeCol) : '#94A3B8');
        setText(els.hcTimeLbl, t('stu_time_in_zone'));
      }

      if (els.hcEndDot) {
        var accentHex = hasHr ? activeCol : '#64748B';
        setStyle(els.hcEndDot, 'backgroundColor', accentHex);
        setStyle(els.hcEndDot, 'boxShadow', '0 0 12px ' + accentHex);
      }

      syncHrZoneChrome(
        cache.hcZLbls, cache.hcSegs, cache.hcSegPs, cache.hcSegTs,
        cache.velevSegs, els.hcElevKnob, s, hr, totalZoneSec
      );
    }

    // Right card Page 2: Stats rows (time in zones)
    if (rightPage === 2) {
      for (var zi2 = 0; zi2 < zones.length; zi2++) {
        var isAct2 = hasHr && zi2 === zIdx;
        var secVal = zoneSecs[zi2] || 0;
        var pct = totalZoneSec > 0 ? Math.round((secVal / totalZoneSec) * 100) : 0;
        var fillW = pct;
        if (secVal > 0 && fillW < 3) fillW = 3;
        if (cache.stZRows[zi2]) {
          toggleClass(cache.stZRows[zi2], 'active', isAct2);
          toggleClass(cache.stZRows[zi2], 'empty', secVal <= 0);
          setStyle(cache.stZRows[zi2], 'borderColor', isAct2 ? studioZoneColor(zi2) : 'rgba(255,255,255,0.08)');
        }
        setStyle(cache.stZFills[zi2], 'width', fillW + '%');
        if (cache.stZEdges[zi2]) {
          if (secVal > 0) {
            setStyle(cache.stZEdges[zi2], 'left', fillW + '%');
            setStyle(cache.stZEdges[zi2], 'opacity', '1');
          } else {
            setStyle(cache.stZEdges[zi2], 'opacity', '0');
          }
        }
        setText(cache.stZPcts[zi2], pct + '%');
        setText(cache.stZTimes[zi2], secVal > 0 ? STRIDE_UNITS.mmss(Math.floor(secVal)) : '');
      }
    }
  }

  function buildTopSlotsHtml() {
    var M = global.STRIDE_STUDIO_METRICS;
    var out = '';
    for (var i = 0; i < M.SLOT_COUNT; i++) {
      var list = topSlots[i];
      var def = M.get(list[0]);
      var canTap = list.length > 1;
      var cls = 'stu-tm-item' + (i === 2 ? ' pace-hero' : '') + (canTap ? ' tappable' : '');
      var dotsHtml = '';
      if (canTap) {
        dotsHtml = '<div class="stu-tm-dots" data-stutdots="' + i + '">';
        for (var d = 0; d < list.length; d++) {
          dotsHtml += '<span class="stu-tm-dot' + (d === 0 ? ' on' : '') + '"></span>';
        }
        dotsHtml += '</div>';
      }
      out +=
        '<button type="button" class="' + cls + '" data-stutslot="' + i + '">' +
          '<div class="stu-ico-badge" data-stutico="' + i + '">' + def.icon + '</div>' +
          '<div class="stu-tm-txt">' +
            '<div class="stu-tm-v" data-stutval="' + i + '">--</div>' +
            '<div class="stu-tm-subrow">' +
              '<div class="stu-tm-k" data-stutlbl="' + i + '"></div>' +
              dotsHtml +
            '</div>' +
          '</div>' +
        '</button>';
    }
    return out;
  }

  function syncTopSlotsDom(data, p) {
    if (!cache || !topSlots || !global.STRIDE_STUDIO_METRICS) return;
    var M = global.STRIDE_STUDIO_METRICS;
    for (var i = 0; i < M.SLOT_COUNT; i++) {
      var list = topSlots[i];
      var idx = topSlotIdx[i] % list.length;
      var mId = list[idx];
      var def = M.get(mId);
      if (topSlotLastId[i] !== mId) {
        topSlotLastId[i] = mId;
        if (cache.tIcos[i]) cache.tIcos[i].innerHTML = def.icon;
      }
      var res = def.format(data, p);
      setText(cache.tVals[i], res.value);
      setText(cache.tLbls[i], res.unit);
      var dotList = cache.tDots[i];
      if (dotList && dotList.length > 1) {
        for (var d = 0; d < dotList.length; d++) {
          toggleClass(dotList[d], 'on', d === idx);
        }
      }
    }
  }

  function mount(container, actions, ctx) {
    var p = (ctx && ctx.profile) || (ctx && ctx.appState && (ctx.appState.activeProfile || ctx.appState.guest)) ||
      { name: 'Guest', color: '#39e0ff', unitSystem: 'metric', speedMode: 'speed' };
    currentProfile = p;
    limits = STRIDE_HUD_COMMON.readBoardLimits(true);
    lastLimitsSig = limits.sig;

    var savedPrefs = readStudioPrefs(p);
    leftPage = savedPrefs.leftPage;
    rightPage = savedPrefs.rightPage;
    hrRange = savedPrefs.hrRange;
    hcTimeMode = savedPrefs.hcTimeMode;
    spRange = savedPrefs.spRange;
    uniMode = savedPrefs.uniMode;
    uniSeries = savedPrefs.uniSeries;
    uniRange = savedPrefs.uniRange;
    uniScale = savedPrefs.uniScale;
    sessionStartAt = STRIDE_HUD_COMMON.nowMs();
    lastSampleAt = 0;
    hrSamples = [];
    motionSamples = [];
    elevGainM = 0;
    lastElevDistM = null;
    topSlots = global.STRIDE_STUDIO_METRICS ? global.STRIDE_STUDIO_METRICS.readSlots(p) : null;
    topSlotIdx = [0, 0, 0, 0, 0];
    topSlotLastId = ['', '', '', '', ''];
    wattSum = 0;
    wattCount = 0;
    splitUnitIdx = 0;
    splitStartDistM = 0;
    splitStartSec = 0;
    zoneStintIdx = -1;
    zoneStintSec = 0;
    lastStintTickAt = 0;
    lastStintHrAt = 0;
    lockedZoneIdx = -1;
    overLockedSince = 0;
    longPressConsumed = false;
    lastRulerImp = null;
    lastIncQuant = -1;
    lastSpdQuant = -1;
    lastHcAreaSig = '';
    lastUniAreaSig = '';
    lastRenderArgs = null;

    hrTracker = STRIDE_HUD_COMMON.createHrTracker(p);
    var initPctInfo = global.STRIDE_HR_ZONES.displayPercent(0, hrTracker.config, p && p.language);
    var initPctLbl = String(initPctInfo.suffix || '%').replace(/^%\s*/, '') || '%';
    var hcParts = buildHrChartParts({ H: HC_H, xMax: PLOT_X_MAX, pfx: 'stuhc', withMotionGrid: false });
    var uniParts = buildHrChartParts({ H: UNI_HR_H, xMax: UNI_X_MAX, pfx: 'stuuni', withMotionGrid: true });
    var isImp = STRIDE_UNITS.isImperial(p);
    var maxSpdExact = STRIDE_UNITS.kphToDisplay(Math.max(2, Number(limits.maxKph) || 19), p);
    var maxSpdDisp = Math.round(maxSpdExact);
    var midSpdDisp = Math.round(maxSpdDisp * 0.5);
    var gb = gradeBounds();
    var maxGradeLbl = formatScaleNum(gb.maxG);
    var minGradeLbl = formatLimitNum(gb.minG);
    var midGradeLbl = formatLimitNum(Math.round(((gb.maxG + gb.minG) * 0.5) * 10) / 10);

    var root = document.createElement('div');
    root.className = 'hud-root stu-root';
    root.innerHTML =
      /* TOP ROW: Clock left + Raised 5-metric pill center + spacer right */
      '<div class="stu-top">' +
        '<div class="stu-clock" data-el="clock">00:00</div>' +
        '<div class="stu-top-pill" data-el="topPill">' +
          buildTopSlotsHtml() +
        '</div>' +
        '<div class="stu-top-spacer"></div>' +
      '</div>' +

      /* MIDDLE ROW: Left incline ruler + 2 rounded cards + right speed ruler */
      '<div class="stu-mid">' +
        '<div class="stu-ruler left" data-el="incRuler">' +
          '<div class="stu-ruler-track" data-el="incTrack">' +
            '<div class="stu-rscale" data-el="incScale"></div>' +
            '<div class="stu-ruler-needle inc" data-el="incNeedle" style="bottom:0%">' +
              '<span class="stu-rn-dot"></span><span class="stu-rn-bar"></span>' +
            '</div>' +
            '<div class="stu-ruler-target inc" data-el="incTarget" style="bottom:0%">' +
              '<span class="stu-rt-dot"></span><span class="stu-rt-badge" data-el="incTargetLbl"></span>' +
            '</div>' +
            '<div class="stu-ruler-pill inc" data-el="incPill" style="bottom:0%">' +
              '<div class="stu-rp-val" data-el="incVal">0.0</div>' +
              '<div class="stu-rp-unit">%</div>' +
            '</div>' +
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

          '<div class="stu-cards-row" data-el="cardsRow">' +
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
                      '<div class="stu-hc-sublbl" data-el="hcTimeLbl">' + esc(hcTimeMode === 'session' ? t('stu_session_tag') : t('stu_time_in_zone')) + '</div>' +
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
                          '</defs>' +
                          hcParts.vGrid +
                          hcParts.dividers +
                          hcParts.locks +
                          '<path data-el="hcArea" d="" fill="url(#stuHcAreaGrad)" fill-opacity="0.28"/>' +
                          '<path data-el="hcHalo" d="" fill="none" stroke="url(#stuHcGrad)" stroke-width="6.5" stroke-opacity="0.26" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                          '<path data-el="hcLine" d="" fill="none" stroke="url(#stuHcGrad)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                        '</svg>' +
                        '<div class="stu-live-dot hr" data-el="hcEndDot"></div>' +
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
                    buildRangeCycleHtml('hcRangeBtn', hrRange) +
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
                    '<div class="stu-head-r">' +
                      '<div class="stu-sp-sum-item stu-head-watts">' +
                        '<span class="stu-sum-dot pwr"></span>' +
                        '<span class="stu-sum-v" data-el="cWatts">0</span>' +
                        '<span class="stu-sum-u">W</span>' +
                      '</div>' +
                      '<button type="button" class="stu-expand-btn" data-el="btnUniOpen0" aria-label="' + esc(t('stu_uni_expand')) + '">' + ICO_EXPAND + '</button>' +
                    '</div>' +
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
                  '</div>' +
                  '<div class="stu-plot-box">' +
                    '<svg viewBox="0 0 ' + SVG_W + ' ' + SP_COMB_H + '" preserveAspectRatio="none">' +
                      '<defs>' +
                        '<linearGradient id="stuIncGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + SP_COMB_H + '">' +
                          '<stop offset="0%" stop-color="#d6b27c" stop-opacity="0.38"/>' +
                          '<stop offset="100%" stop-color="#d6b27c" stop-opacity="0.05"/>' +
                        '</linearGradient>' +
                      '</defs>' +
                      '<line x1="0" y1="50" x2="' + PLOT_X_MAX + '" y2="50" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>' +
                      '<line x1="0" y1="100" x2="' + PLOT_X_MAX + '" y2="100" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>' +
                      '<line x1="0" y1="150" x2="' + PLOT_X_MAX + '" y2="150" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>' +
                      '<path data-el="spCombIncArea" d="" fill="url(#stuIncGrad)"/>' +
                      '<path data-el="spCombIncLine" d="" fill="none" stroke="#d6b27c" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                      '<path data-el="spCombSpdGlow" d="" fill="none" stroke="#a5f3fc" stroke-width="7" stroke-opacity="0.22" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                      '<path data-el="spCombSpdLine" d="" fill="none" stroke="#a5f3fc" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                    '</svg>' +
                    '<div class="stu-live-dot spd" data-el="spCombSpdDot"></div>' +
                    '<div class="stu-ytick l top" data-el="ySpdTop">' + esc(formatScaleNum(maxSpdExact)) + '</div>' +
                    '<div class="stu-ytick l mid" data-el="ySpdMid">' + esc(midSpdDisp) + '</div>' +
                    '<div class="stu-ytick l bot">0</div>' +
                    '<div class="stu-ytick r top" data-el="yIncTop">' + esc(maxGradeLbl) + '%</div>' +
                    '<div class="stu-ytick r mid" data-el="yIncMid">' + esc(midGradeLbl) + '%</div>' +
                    '<div class="stu-ytick r bot" data-el="yIncBot">' + esc(minGradeLbl) + '%</div>' +
                  '</div>' +
                  '<div class="stu-chart-foot">' +
                    '<div class="stu-axis" data-el="spCombAxis"><span>' + esc(t('stu_axis_min', { n: 10 })) + '</span><span>' + esc(t('stu_axis_min', { n: 8 })) + '</span><span>' + esc(t('stu_axis_min', { n: 6 })) + '</span><span>' + esc(t('stu_axis_min', { n: 4 })) + '</span><span>' + esc(t('stu_axis_min', { n: 2 })) + '</span><span>' + esc(t('hc_now_short')) + '</span></div>' +
                    buildRangeCycleHtml('spCombRangeBtn', spRange) +
                  '</div>' +
                '</div>' +

                /* Page 1: Stacked Separate Mini-Graphs */
                '<div class="stu-page" data-el="spPage1" style="display:none">' +
                  '<div class="stu-card-head">' +
                    '<div class="stu-card-title">' + ICO_GAUGE_HEAD + '<span>' + esc(t('stu_card_sp')) + '</span></div>' +
                    '<div class="stu-head-r">' +
                      '<div class="stu-sp-sum-item stu-head-watts">' +
                        '<span class="stu-sum-dot pwr"></span>' +
                        '<span class="stu-sum-v" data-el="sWatts">0</span>' +
                        '<span class="stu-sum-u">W</span>' +
                      '</div>' +
                      '<button type="button" class="stu-expand-btn" data-el="btnUniOpen1" aria-label="' + esc(t('stu_uni_expand')) + '">' + ICO_EXPAND + '</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stu-subgraphs">' +
                    '<div class="stu-sp-sub">' +
                      '<div class="stu-sp-sub-head">' +
                        '<div><span class="stu-sub-k">' + esc(t('speed')) + '</span><span class="stu-sub-v" data-el="sSpdVal">0.0 ' + esc(STRIDE_UNITS.speedUnit(p)) + '</span></div>' +
                        '<div class="stu-sub-m" data-el="sSpdMeta">' + esc(t('stu_avg_label') + ' 0.0 \u00b7 ' + t('stu_max_label') + ' 0.0') + '</div>' +
                      '</div>' +
                      '<div class="stu-sp-sub-plot">' +
                        '<svg viewBox="0 0 ' + SVG_W + ' ' + SP_SUB_H + '" preserveAspectRatio="none">' +
                          '<defs>' +
                            '<linearGradient id="stuSpdGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + SP_SUB_H + '">' +
                              '<stop offset="0%" stop-color="#a5f3fc" stop-opacity="0.34"/>' +
                              '<stop offset="100%" stop-color="#a5f3fc" stop-opacity="0.03"/>' +
                            '</linearGradient>' +
                          '</defs>' +
                          '<path data-el="spSubSpdArea" d="" fill="url(#stuSpdGrad)"/>' +
                          '<path data-el="spSubSpdLine" d="" fill="none" stroke="#a5f3fc" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                        '</svg>' +
                        '<div class="stu-live-dot spd" data-el="spSubSpdDot"></div>' +
                      '</div>' +
                    '</div>' +
                    '<div class="stu-sp-sub second">' +
                      '<div class="stu-sp-sub-head">' +
                        '<div><span class="stu-sub-k">' + esc(t('stu_incline_short')) + '</span><span class="stu-sub-v" data-el="sIncVal">0.0 %</span></div>' +
                        '<div class="stu-sub-m" data-el="sIncMeta">' + esc(t('stu_max_label') + ' 0.0% \u00b7 ' + t('stu_elev_short') + ' 0 ' + (isImp ? 'ft' : 'm')) + '</div>' +
                      '</div>' +
                      '<div class="stu-sp-sub-plot">' +
                        '<svg viewBox="0 0 ' + SVG_W + ' ' + SP_SUB_H + '" preserveAspectRatio="none">' +
                          '<defs>' +
                            '<linearGradient id="stuIncSubGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + SP_SUB_H + '">' +
                              '<stop offset="0%" stop-color="#d6b27c" stop-opacity="0.38"/>' +
                              '<stop offset="100%" stop-color="#d6b27c" stop-opacity="0.04"/>' +
                            '</linearGradient>' +
                          '</defs>' +
                          '<path data-el="spSubIncArea" d="" fill="url(#stuIncSubGrad)"/>' +
                          '<path data-el="spSubIncLine" d="" fill="none" stroke="#d6b27c" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                        '</svg>' +
                        '<div class="stu-live-dot inc" data-el="spSubIncDot"></div>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stu-chart-foot">' +
                    '<div class="stu-axis" data-el="spStackAxis"><span>' + esc(t('stu_axis_min', { n: 10 })) + '</span><span>' + esc(t('stu_axis_min', { n: 8 })) + '</span><span>' + esc(t('stu_axis_min', { n: 6 })) + '</span><span>' + esc(t('stu_axis_min', { n: 4 })) + '</span><span>' + esc(t('stu_axis_min', { n: 2 })) + '</span><span>' + esc(t('hc_now_short')) + '</span></div>' +
                    buildRangeCycleHtml('spStackRangeBtn', spRange) +
                  '</div>' +
                '</div>' +

                /* Page 2: Statistics & Power */
                '<div class="stu-page" data-el="spPage2" style="display:none">' +
                  '<div class="stu-card-head">' +
                    '<div class="stu-card-title">' + ICO_BOLT_HEAD + '<span>' + esc(t('stu_card_stats')) + '</span></div>' +
                    '<div class="stu-head-r">' +
                      '<div class="stu-tag-pill">' + esc(t('stu_session_tag')) + '</div>' +
                      '<button type="button" class="stu-expand-btn" data-el="btnUniOpen2" aria-label="' + esc(t('stu_uni_expand')) + '">' + ICO_EXPAND + '</button>' +
                    '</div>' +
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

          /* UNIFIED PANORAMIC CARD: Stacked HR + Speed & Incline (deduplicated) */
          '<div class="stu-card stu-uni-card" data-el="uniCard" style="display:none">' +
            '<div class="stu-uni-head">' +
              '<div class="stu-uni-hr-head">' +
                '<div class="stu-uni-hm">' +
                  '<span class="stu-uni-bpm" data-el="uniBpm">--</span>' +
                  '<span class="stu-hc-sublbl"><span class="stu-hc-heart" data-el="uniHeart">' + ICO_HEART_SM + '</span><span>BPM</span></span>' +
                '</div>' +
                '<div class="stu-uni-hm">' +
                  '<span class="stu-uni-mval" data-el="uniPctVal">--</span>' +
                  '<span class="stu-hc-sublbl" data-el="uniPctLbl">' + esc(initPctLbl) + '</span>' +
                '</div>' +
                '<button type="button" class="stu-uni-hm stu-uni-timebtn" data-el="uniTimeBtn">' +
                  '<span class="stu-uni-mval" data-el="uniTimeVal">--:--</span>' +
                  '<span class="stu-hc-sublbl" data-el="uniTimeLbl">' + esc(hcTimeMode === 'session' ? t('stu_session_tag') : t('stu_time_in_zone')) + '</span>' +
                '</button>' +
              '</div>' +
              '<div class="stu-uni-mot-head">' +
                '<button type="button" class="stu-uni-stat spd" data-el="uniPillSpd">' +
                  '<span class="stu-uni-srow"><span class="stu-uni-dot spd"></span><span class="stu-uni-sval" data-el="uniMaxSpd">0.0</span></span>' +
                  '<span class="stu-hc-sublbl">' + esc(t('stu_max_short') + ' ') + '<span data-el="uniSpdUnitLbl">' + esc(STRIDE_UNITS.speedUnit(p).toUpperCase()) + '</span></span>' +
                '</button>' +
                '<button type="button" class="stu-uni-stat inc" data-el="uniPillInc">' +
                  '<span class="stu-uni-srow"><span class="stu-uni-dot inc"></span><span class="stu-uni-sval" data-el="uniMaxInc">0.0%</span></span>' +
                  '<span class="stu-hc-sublbl">' + esc(t('stu_max_short') + ' ' + t('stu_incline_short')) + '</span>' +
                '</button>' +
                '<button type="button" class="stu-uni-stat pwr" data-el="uniPillPwr">' +
                  '<span class="stu-uni-srow"><span class="stu-uni-dot pwr"></span><span class="stu-uni-sval" data-el="uniValPwr">0</span><span class="stu-uni-su">W</span></span>' +
                  '<span class="stu-hc-sublbl">' + esc(t('power')) + '</span>' +
                '</button>' +
                '<button type="button" class="stu-expand-btn" data-el="btnUniClose" aria-label="' + esc(t('stu_uni_collapse')) + '">' + ICO_COLLAPSE + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="stu-uni-segbar-wrap">' +
              '<div class="stu-segbar" data-el="uniSegBar">' + uniParts.segBarHtml + '</div>' +
            '</div>' +
            '<div class="stu-uni-panel stu-uni-hr-panel" data-el="uniHrPanel">' +
              '<div class="stu-hr-plot">' +
                '<div class="stu-hr-plot-main">' +
                  '<svg viewBox="0 0 ' + UNI_W + ' ' + UNI_HR_H + '" preserveAspectRatio="none">' +
                    '<defs>' +
                      '<linearGradient id="stuUniHrGrad" gradientUnits="userSpaceOnUse" x1="0" y1="' + UNI_HR_H + '" x2="0" y2="0">' +
                        uniParts.gradStops +
                      '</linearGradient>' +
                      '<linearGradient id="stuUniHrAreaGrad" data-el="uniHrAreaGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="' + UNI_X_MAX + '" y2="0">' +
                        '<stop offset="0%" stop-color="#64748B"/>' +
                        '<stop offset="100%" stop-color="#64748B"/>' +
                      '</linearGradient>' +
                    '</defs>' +
                    uniParts.vGrid +
                    uniParts.dividers +
                    uniParts.locks +
                    '<path data-el="uniHrArea" d="" fill="url(#stuUniHrAreaGrad)" fill-opacity="0.28"/>' +
                    '<path data-el="uniHrHalo" d="" fill="none" stroke="url(#stuUniHrGrad)" stroke-width="6.5" stroke-opacity="0.26" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                    '<path data-el="uniHrLine" d="" fill="none" stroke="url(#stuUniHrGrad)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                  '</svg>' +
                  '<div class="stu-live-dot hr" data-el="uniHrEndDot"></div>' +
                  '<div class="stu-hc-overlay">' +
                    '<div class="stu-uni-cap">' + esc(t('stu_uni_hr_title')) + '</div>' +
                    '<div data-el="uniZoneOverlay">' + uniParts.zLbls + '</div>' +
                  '</div>' +
                '</div>' +
                '<div class="stu-velev" data-el="uniVelev">' +
                  '<div class="stu-velev-inner">' +
                    '<div class="stu-velev-segs">' + uniParts.velevSegs + '</div>' +
                    '<div class="stu-velev-knob" data-el="uniElevKnob"></div>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="stu-uni-panel stu-uni-mot-panel">' +
              '<div class="stu-hr-plot">' +
                '<div class="stu-hr-plot-main">' +
                  '<svg viewBox="0 0 ' + UNI_W + ' ' + UNI_MOT_H + '" preserveAspectRatio="none">' +
                    '<defs>' +
                      '<linearGradient id="stuUniIncGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + UNI_MOT_H + '">' +
                        '<stop offset="0%" stop-color="#d6b27c" stop-opacity="0.36"/>' +
                        '<stop offset="100%" stop-color="#d6b27c" stop-opacity="0.04"/>' +
                      '</linearGradient>' +
                    '</defs>' +
                    uniParts.motVGrid +
                    uniParts.motHGrid +
                    '<path data-el="uniIncArea" d="" fill="url(#stuUniIncGrad)"/>' +
                    '<path data-el="uniIncLine" d="" fill="none" stroke="#d6b27c" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                    '<path data-el="uniPwrLine" d="" fill="none" stroke="#fbbf24" stroke-width="2.2" stroke-opacity="0.92" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                    '<path data-el="uniSpdGlow" d="" fill="none" stroke="#a5f3fc" stroke-width="6.5" stroke-opacity="0.22" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                    '<path data-el="uniSpdLine" d="" fill="none" stroke="#a5f3fc" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
                  '</svg>' +
                  '<div class="stu-live-dot pwr" data-el="uniPwrDot"></div>' +
                  '<div class="stu-live-dot spd" data-el="uniSpdDot"></div>' +
                  '<div class="stu-hc-overlay">' +
                    '<div class="stu-uni-cap">' + esc(t('stu_uni_mot_title')) + '</div>' +
                  '</div>' +
                '</div>' +
                '<div class="stu-uni-mot-side">' +
                  '<div class="stu-uni-yt" data-el="uniYTop"></div>' +
                  '<div class="stu-uni-yt" data-el="uniYBot"></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="stu-chart-foot">' +
              '<div class="stu-axis" data-el="uniAxis"><span>' + esc(t('stu_axis_min', { n: 10 })) + '</span><span>' + esc(t('stu_axis_min', { n: 8 })) + '</span><span>' + esc(t('stu_axis_min', { n: 6 })) + '</span><span>' + esc(t('stu_axis_min', { n: 4 })) + '</span><span>' + esc(t('stu_axis_min', { n: 2 })) + '</span><span>' + esc(t('hc_now_short')) + '</span></div>' +
              '<div class="stu-foot-ctrls">' +
                '<button type="button" class="stu-range-cycle stu-scale-btn" data-el="uniScaleBtn"><span data-el="uniScaleBtnLbl">' + esc(scaleLabel(uniScale)) + '</span></button>' +
                buildRangeCycleHtml('uniRangeBtn', uniRange) +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="stu-ruler right" data-el="spdRuler">' +
          '<div class="stu-ruler-track" data-el="spdTrack">' +
            '<div class="stu-rscale" data-el="spdScale"></div>' +
            '<div class="stu-ruler-needle spd" data-el="spdNeedle" style="bottom:0%">' +
              '<span class="stu-rn-bar"></span><span class="stu-rn-dot"></span>' +
            '</div>' +
            '<div class="stu-ruler-target spd" data-el="spdTarget" style="bottom:0%">' +
              '<span class="stu-rt-badge" data-el="spdTargetLbl"></span><span class="stu-rt-dot"></span>' +
            '</div>' +
            '<div class="stu-ruler-pill spd" data-el="spdPill" style="bottom:0%">' +
              '<div class="stu-rp-val" data-el="spdVal">0.0</div>' +
              '<div class="stu-rp-unit" data-el="spdPillUnit">' + esc(STRIDE_UNITS.speedUnit(p)) + '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      /* BOTTOM ROW: Compact Console MPH pill left, standalone PAUSE bottom-right */
      '<div class="stu-bot">' +
        '<div class="stu-bot-left">' +
          '<div class="stu-key-pill spd">' +
            '<span class="stu-kp-k">' + esc(t('stu_console_short')) + '</span>' +
            '<span class="stu-kp-v"><span data-el="bKeyMph">0.0</span><small>MPH</small></span>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="stu-stop-btn" data-el="btnStop">' + esc(t('btn_pause')) + '</button>' +
      '</div>';

    container.appendChild(root);

    function q(name) { return root.querySelector('[data-el="' + name + '"]'); }
    els = {
      root: root,
      clock: q('clock'),
      topPill: q('topPill'),
      incRuler: q('incRuler'), incTrack: q('incTrack'), incScale: q('incScale'), incNeedle: q('incNeedle'),
      incTarget: q('incTarget'), incTargetLbl: q('incTargetLbl'), incPill: q('incPill'), incVal: q('incVal'),
      spdRuler: q('spdRuler'), spdTrack: q('spdTrack'), spdScale: q('spdScale'), spdNeedle: q('spdNeedle'),
      spdTarget: q('spdTarget'), spdTargetLbl: q('spdTargetLbl'), spdPill: q('spdPill'), spdVal: q('spdVal'),
      spdPillUnit: q('spdPillUnit'),
      ySpdTop: q('ySpdTop'), ySpdMid: q('ySpdMid'), yIncTop: q('yIncTop'), yIncMid: q('yIncMid'), yIncBot: q('yIncBot'),
      phaseBar: q('phaseBar'), phaseTag: q('phaseTag'), phaseTime: q('phaseTime'), phaseSkip: q('phaseSkip'),
      cardsRow: q('cardsRow'),
      leftCard: q('leftCard'), rightCard: q('rightCard'),
      btnUniOpen0: q('btnUniOpen0'), btnUniOpen1: q('btnUniOpen1'), btnUniOpen2: q('btnUniOpen2'),
      uniCard: q('uniCard'), btnUniClose: q('btnUniClose'),
      uniBpm: q('uniBpm'), uniHeart: q('uniHeart'),
      uniPctVal: q('uniPctVal'), uniPctLbl: q('uniPctLbl'),
      uniTimeBtn: q('uniTimeBtn'), uniTimeVal: q('uniTimeVal'), uniTimeLbl: q('uniTimeLbl'),
      uniPillSpd: q('uniPillSpd'), uniMaxSpd: q('uniMaxSpd'), uniSpdUnitLbl: q('uniSpdUnitLbl'),
      uniPillInc: q('uniPillInc'), uniMaxInc: q('uniMaxInc'),
      uniPillPwr: q('uniPillPwr'), uniValPwr: q('uniValPwr'),
      uniSegBar: q('uniSegBar'), uniHrPanel: q('uniHrPanel'),
      uniHrAreaGrad: q('uniHrAreaGrad'), uniHrArea: q('uniHrArea'),
      uniIncArea: q('uniIncArea'), uniIncLine: q('uniIncLine'),
      uniPwrLine: q('uniPwrLine'), uniPwrDot: q('uniPwrDot'),
      uniSpdGlow: q('uniSpdGlow'), uniSpdLine: q('uniSpdLine'), uniSpdDot: q('uniSpdDot'),
      uniHrHalo: q('uniHrHalo'), uniHrLine: q('uniHrLine'), uniHrEndDot: q('uniHrEndDot'),
      uniZoneOverlay: q('uniZoneOverlay'), uniYTop: q('uniYTop'), uniYBot: q('uniYBot'),
      uniVelev: q('uniVelev'), uniElevKnob: q('uniElevKnob'),
      uniAxis: q('uniAxis'), uniScaleBtn: q('uniScaleBtn'), uniScaleBtnLbl: q('uniScaleBtnLbl'),
      uniRangeBtn: q('uniRangeBtn'), uniRangeBtnLbl: q('uniRangeBtnLbl'),
      hrPage0: q('hrPage0'), hrPage1: q('hrPage1'), spPage0: q('spPage0'), spPage1: q('spPage1'), spPage2: q('spPage2'),
      hzStintPill: q('hzStintPill'), hzBpm: q('hzBpm'), hzPct: q('hzPct'), hzRangeLbl: q('hzRangeLbl'), hzRangeVal: q('hzRangeVal'), zPills: q('zPills'),
      hcBpm: q('hcBpm'), hcHeart: q('hcHeart'),
      hcPctVal: q('hcPctVal'), hcPctLbl: q('hcPctLbl'),
      hcTimeBtn: q('hcTimeBtn'), hcTimeVal: q('hcTimeVal'), hcTimeLbl: q('hcTimeLbl'),
      hcSegBar: q('hcSegBar'),
      hcAreaGrad: q('hcAreaGrad'),
      hcArea: q('hcArea'), hcHalo: q('hcHalo'), hcLine: q('hcLine'),
      hcEndDot: q('hcEndDot'), hcOverlay: q('hcOverlay'),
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
    mapByAttr(els.hrPage1.querySelectorAll('[data-stuhcvelevseg]'), 'data-stuhcvelevseg', velevSegs);

    var uniSegs = [];
    var uniSegPs = [];
    var uniSegTs = [];
    var uniVelevSegs = [];
    var uniZLbls = els.uniZoneOverlay.querySelectorAll('[data-stuunizlbl]');
    mapByAttr(els.uniSegBar.querySelectorAll('[data-stuuniseg]'), 'data-stuuniseg', uniSegs);
    mapByAttr(els.uniSegBar.querySelectorAll('[data-stuunisegp]'), 'data-stuunisegp', uniSegPs);
    mapByAttr(els.uniSegBar.querySelectorAll('[data-stuunisegt]'), 'data-stuunisegt', uniSegTs);
    mapByAttr(els.uniVelev.querySelectorAll('[data-stuunivelevseg]'), 'data-stuunivelevseg', uniVelevSegs);

    var tSlots = [];
    var tIcos = [];
    var tVals = [];
    var tLbls = [];
    var tDots = [];
    if (els.topPill) {
      mapByAttr(els.topPill.querySelectorAll('[data-stutslot]'), 'data-stutslot', tSlots);
      mapByAttr(els.topPill.querySelectorAll('[data-stutico]'), 'data-stutico', tIcos);
      mapByAttr(els.topPill.querySelectorAll('[data-stutval]'), 'data-stutval', tVals);
      mapByAttr(els.topPill.querySelectorAll('[data-stutlbl]'), 'data-stutlbl', tLbls);
      var dotGroups = els.topPill.querySelectorAll('[data-stutdots]');
      for (var dg = 0; dg < dotGroups.length; dg++) {
        var dIdx = parseInt(dotGroups[dg].getAttribute('data-stutdots'), 10);
        if (!isNaN(dIdx)) tDots[dIdx] = dotGroups[dg].querySelectorAll('.stu-tm-dot');
      }
    }

    cache = {
      tIcos: tIcos, tVals: tVals, tLbls: tLbls, tDots: tDots,
      zSlots: zSlots, zPills: zPills, zTxts: zTxts,
      hcSegs: hcSegs, hcSegPs: hcSegPs, hcSegTs: hcSegTs,
      velevSegs: velevSegs,
      uniSegs: uniSegs, uniSegPs: uniSegPs, uniSegTs: uniSegTs,
      uniVelevSegs: uniVelevSegs, uniZLbls: uniZLbls,
      hcLockRects: els.hrPage1.querySelectorAll('[data-stuhclock]'),
      uniLockRects: els.uniHrPanel.querySelectorAll('[data-stuunilock]'),
      hcZLbls: hcZLbls,
      stZRows: stZRows, stZFills: stZFills, stZEdges: stZEdges, stZPcts: stZPcts, stZTimes: stZTimes,
      leftDots: els.leftDots.querySelectorAll('.stu-dot-btn'),
      rightDots: els.rightDots.querySelectorAll('.stu-dot-btn')
    };

    // Tap-to-cycle on top-bar slots configured with 2 or 3 metrics
    if (topSlots) {
      for (var tsi = 0; tsi < tSlots.length; tsi++) {
        if (tSlots[tsi] && topSlots[tsi] && topSlots[tsi].length > 1) {
          (function (slotIdx) {
            STRIDE_TOUCH.tap(tSlots[slotIdx], function () {
              topSlotIdx[slotIdx] = (topSlotIdx[slotIdx] + 1) % topSlots[slotIdx].length;
              if (lastRenderArgs && lastRenderArgs.topData) {
                syncTopSlotsDom(lastRenderArgs.topData, lastRenderArgs.profile);
              }
            });
          })(tsi);
        }
      }
    }

    // Long-press on Zone pills to lock/unlock target zone
    longPressGroup = STRIDE_HUD_COMMON.createLongPressGroup();
    for (var zi = 0; zi < zSlots.length; zi++) {
      (function (idx) {
        longPressGroup.bind(zSlots[idx], function () {
          longPressConsumed = true;
          lockedZoneIdx = (lockedZoneIdx === idx) ? -1 : idx;
          overLockedSince = 0;
          updateLockedVisuals();
          if (lastRenderArgs) {
            syncHrAndStatsDom(lastRenderArgs.now, lastRenderArgs.s, lastRenderArgs.hr, lastRenderArgs.profile);
          }
        }, 550);
      })(zi);
    }

    // Bind cycling range icon buttons
    var stopBubble = STRIDE_HUD_COMMON.stopBubble;
    function savePref(patch) {
      if (actions && actions.saveHudPrefs) actions.saveHudPrefs('studio', patch);
    }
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
          savePref({ hrRange: hrRange });
          updateHrChartSvg(STRIDE_HUD_COMMON.nowMs());
        } else {
          spRange = nextRange(spRange);
          savePref({ spRange: spRange });
          updateMotionCharts(STRIDE_HUD_COMMON.nowMs());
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
      savePref({ hcTimeMode: hcTimeMode });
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
          savePref({ leftPage: leftPage });
          syncCardPages();
        });
      })(cache.leftDots[li]);
    }
    for (var ri = 0; ri < cache.rightDots.length; ri++) {
      (function (btn) {
        STRIDE_TOUCH.tap(btn, function (e) {
          stopBubble(e);
          rightPage = parseInt(btn.getAttribute('data-ridx'), 10) || 0;
          savePref({ rightPage: rightPage });
          syncCardPages();
        });
      })(cache.rightDots[ri]);
    }
    bindCardSwipe(els.leftCard, function (d) {
      leftPage = (leftPage + d + 2) % 2;
      savePref({ leftPage: leftPage });
      syncCardPages();
    });
    bindCardSwipe(els.rightCard, function (d) {
      rightPage = (rightPage + d + 3) % 3;
      savePref({ rightPage: rightPage });
      syncCardPages();
    });

    // Unified panoramic chart toggle + series pills + range & scale buttons
    function openUniMode(e) {
      stopBubble(e);
      uniMode = 1;
      savePref({ uniMode: 1 });
      syncCardPages();
    }
    var uniOpenBtns = [els.btnUniOpen0, els.btnUniOpen1, els.btnUniOpen2];
    for (var uoi = 0; uoi < uniOpenBtns.length; uoi++) {
      isolateTap(uniOpenBtns[uoi]);
      STRIDE_TOUCH.tap(uniOpenBtns[uoi], openUniMode);
    }
    isolateTap(els.btnUniClose);
    STRIDE_TOUCH.tap(els.btnUniClose, function (e) {
      stopBubble(e);
      uniMode = 0;
      savePref({ uniMode: 0 });
      syncCardPages();
    });
    function bindUniSeriesToggle(btn, key) {
      isolateTap(btn);
      STRIDE_TOUCH.tap(btn, function (e) {
        stopBubble(e);
        if (uniSeries[key] && countUniSeries(uniSeries) <= 1) return;
        uniSeries[key] = !uniSeries[key];
        savePref({ uniSeries: serializeUniSeries(uniSeries) });
        updateUniChart(STRIDE_HUD_COMMON.nowMs());
        if (lastRenderArgs) {
          var uW = lastRenderArgs.topData ? lastRenderArgs.topData.watts : STRIDE_HUD_COMMON.estimateWatts(lastRenderArgs.s.speedKph, lastRenderArgs.s.inclinePct);
          syncUniReadoutsDom(lastRenderArgs.now, lastRenderArgs.s, lastRenderArgs.hr, lastRenderArgs.profile, uW);
        }
      });
    }
    isolateTap(els.uniTimeBtn);
    STRIDE_TOUCH.tap(els.uniTimeBtn, function (e) {
      stopBubble(e);
      hcTimeMode = (hcTimeMode === 'zone') ? 'session' : 'zone';
      savePref({ hcTimeMode: hcTimeMode });
      if (lastRenderArgs) {
        var tW = lastRenderArgs.topData ? lastRenderArgs.topData.watts : STRIDE_HUD_COMMON.estimateWatts(lastRenderArgs.s.speedKph, lastRenderArgs.s.inclinePct);
        syncUniReadoutsDom(lastRenderArgs.now, lastRenderArgs.s, lastRenderArgs.hr, lastRenderArgs.profile, tW);
      }
    });
    bindUniSeriesToggle(els.uniPillSpd, 'spd');
    bindUniSeriesToggle(els.uniPillInc, 'inc');
    bindUniSeriesToggle(els.uniPillPwr, 'pwr');
    isolateTap(els.uniRangeBtn);
    STRIDE_TOUCH.tap(els.uniRangeBtn, function (e) {
      stopBubble(e);
      uniRange = nextRange(uniRange);
      savePref({ uniRange: uniRange });
      updateUniChart(STRIDE_HUD_COMMON.nowMs());
    });
    isolateTap(els.uniScaleBtn);
    STRIDE_TOUCH.tap(els.uniScaleBtn, function (e) {
      stopBubble(e);
      uniScale = (uniScale === 'max') ? 'auto' : 'max';
      savePref({ uniScale: uniScale });
      updateUniChart(STRIDE_HUD_COMMON.nowMs());
    });

    // Safe controls (PAUSE, sleek graduated side rulers bound on full column, Phase Skip)
    (STRIDE_TOUCH.tapInstant || STRIDE_TOUCH.tap)(els.btnStop, function () { actions.pause(); });
    rebuildRulerScales(p);
    bindRulerTrack(els.incRuler, els.incTrack, els.incPill, els.incTarget, els.incTargetLbl, false, actions);
    bindRulerTrack(els.spdRuler, els.spdTrack, els.spdPill, els.spdTarget, els.spdTargetLbl, true, actions);
    global.addEventListener('blur', clearRulerTimers);
    if (global.document) global.document.addEventListener('visibilitychange', clearRulerTimers);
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
    var now = STRIDE_HUD_COMMON.nowMs();
    var isImp = STRIDE_UNITS.isImperial(p);

    // Cancel any active ruler hold timer immediately on pause, countdown, or DMK
    if (!s.isMoving || s.awaitingStart || s.dmk) {
      clearRulerTimers();
    }

    // Top-left clock
    setText(els.clock, global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false));

    // Positive elevation gain + watts average + current split tracking
    if (lastElevDistM !== null) {
      if (s.distanceM < lastElevDistM - 5) {
        elevGainM = 0;
        wattSum = 0;
        wattCount = 0;
        splitUnitIdx = 0;
        splitStartDistM = s.distanceM;
        splitStartSec = s.elapsedSec;
        hrSamples = [];
        motionSamples = [];
        zoneStintIdx = -1;
        zoneStintSec = 0;
        lastStintTickAt = 0;
        lastStintHrAt = 0;
        overLockedSince = 0;
        sessionStartAt = now;
        lastSampleAt = 0;
        if (hrTracker) hrTracker.destroy();
        hrTracker = STRIDE_HUD_COMMON.createHrTracker(p);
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

    var watts = STRIDE_HUD_COMMON.estimateWatts(s.speedKph, s.inclinePct);
    if (s.isMoving && !s.awaitingStart && !s.dmk && s.speedKph > 0.1) {
      wattSum += watts;
      wattCount++;
    }
    var avgWatts = wattCount > 0 ? Math.round(wattSum / wattCount) : watts;

    var unitLenM = isImp ? 1609.344 : 1000;
    var curUnitIdx = Math.floor(Math.max(0, s.distanceM) / unitLenM);
    if (curUnitIdx !== splitUnitIdx) {
      splitUnitIdx = curUnitIdx;
      splitStartDistM = s.distanceM;
      splitStartSec = s.elapsedSec;
    }
    var splitDistM = s.distanceM - splitStartDistM;
    var splitDtSec = s.elapsedSec - splitStartSec;
    var splitKph = (splitDistM >= 20 && splitDtSec >= 3)
      ? ((splitDistM / splitDtSec) * 3.6)
      : s.speedKph;

    // Refresh board limits dynamically (cached <= 8 s, instant when boardOk becomes true)
    var nextLim = STRIDE_HUD_COMMON.readBoardLimits(false, s.boardOk);
    var limitsChanged = (nextLim.sig !== lastLimitsSig);
    if (limitsChanged) {
      limits = nextLim;
      lastLimitsSig = nextLim.sig;
      rebuildRulerScales(p);
    } else if (isImp !== lastRulerImp) {
      rebuildRulerScales(p);
    }

    // Side graduated elevator rulers (exact needle + opaque floating pill)
    var gb = gradeBounds();
    var incFrac = (s.inclinePct - gb.minG) / (gb.maxG - gb.minG);
    setText(els.incVal, s.inclinePct.toFixed(1));
    lastIncQuant = updateRulerPos(els.incNeedle, els.incPill, incFrac, lastIncQuant);

    var maxKph = Math.max(2, Number(limits.maxKph) || 19);
    var spdFrac = s.speedKph / maxKph;
    var spdText = STRIDE_UNITS.speedNumber(s.speedKph, p);
    setText(els.spdVal, spdText);
    setText(els.spdPillUnit, STRIDE_UNITS.speedUnit(p));
    lastSpdQuant = updateRulerPos(els.spdNeedle, els.spdPill, spdFrac, lastSpdQuant);

    // Compact floating phase banner (warmup / cooldown)
    if ((s.mode === 'warmup' || s.mode === 'cooldown') && !s.awaitingStart && s.phaseLeftSec > 0) {
      var isCd = s.mode === 'cooldown';
      setClassName(els.phaseBar, 'stu-phase-bar open' + (isCd ? ' cooldown' : ''));
      setText(els.phaseTag, isCd ? t('phase_cooldown') : t('phase_warmup'));
      setText(els.phaseTime, STRIDE_UNITS.mmss(s.phaseLeftSec));
    } else {
      setClassName(els.phaseBar, 'stu-phase-bar');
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
    // Keep locked-zone overshoot timer updated in BOTH 2-card and panoramic modes
    if (lockedZoneIdx >= 0 && lockedZoneIdx < hrTracker.bounds.length && hr.hasHr && hr.smoothZoneBpm >= hrTracker.bounds[lockedZoneIdx]) {
      if (!overLockedSince) overLockedSince = now;
    } else {
      overLockedSince = 0;
    }
    var topData = {
      s: s,
      hr: hr,
      hrTracker: hrTracker,
      elevDisp: elevDisp,
      watts: watts,
      avgWatts: avgWatts,
      splitKph: splitKph,
      zoneStintIdx: zoneStintIdx,
      zoneStintSec: zoneStintSec
    };
    lastRenderArgs = { now: now, s: s, hr: hr, profile: p, elevDisp: elevDisp, elevUnitShort: elevUnitShort, topData: topData };

    // Top floating telemetry pill (5 customizable tap-to-cycle slots)
    syncTopSlotsDom(topData, p);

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
      if (uniMode) {
        updateUniChart(now);
      } else {
        if (leftPage === 1) updateHrChartSvg(now);
        if (rightPage === 0 || rightPage === 1) updateMotionCharts(now);
      }
    } else if (limitsChanged) {
      if (uniMode) updateUniChart(now);
      else if (rightPage === 0 || rightPage === 1) updateMotionCharts(now);
    }

    if (uniMode) {
      syncUniReadoutsDom(now, s, hr, p, watts);
    } else {
      // Right card live readouts & Stats (visible page only)
      syncRightReadoutsDom(s, p, elevDisp, elevUnitShort);

      // Sync HR cards & time-in-zone bars (visible pages only)
      syncHrAndStatsDom(now, s, hr, p);
    }

    // Bottom left: physical console speed keypad pill (Console MPH)
    setText(els.bKeyMph, (s.selectedSpeedKph / STRIDE_UNITS.KM_PER_MI).toFixed(1));

    if (overlays) overlays.update(s, p);
  }

  function unmount() {
    global.removeEventListener('blur', clearRulerTimers);
    if (global.document) global.document.removeEventListener('visibilitychange', clearRulerTimers);
    clearRulerTimers();
    lastRulerImp = null;
    lastIncQuant = -1;
    lastSpdQuant = -1;
    if (longPressGroup) {
      longPressGroup.clearAll();
      longPressGroup = null;
    }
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
    topSlots = null;
    topSlotIdx = [0, 0, 0, 0, 0];
    topSlotLastId = ['', '', '', '', ''];
    wattSum = 0;
    wattCount = 0;
    splitUnitIdx = 0;
    splitStartDistM = 0;
    splitStartSec = 0;
    zoneStintIdx = -1;
    zoneStintSec = 0;
    lastStintTickAt = 0;
    lastStintHrAt = 0;
    lockedZoneIdx = -1;
    overLockedSince = 0;
    longPressConsumed = false;
    lastSampleAt = 0;
    sessionStartAt = 0;
    lastHcAreaSig = '';
    lastUniAreaSig = '';
    lastLimitsSig = '';
    lastRenderArgs = null;
    uniMode = 0;
    uniSeries = { spd: true, inc: true, pwr: false };
    uniRange = '10m';
    uniScale = 'max';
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
        '<div class="hs-bot"><div class="hs-bot-left"><div class="hs-bot-p"></div></div><div class="hs-stop"></div></div>' +
      '</div>',
    mount: mount,
    render: render,
    unmount: unmount
  });

  global.STRIDE_STUDIO_PURE = {
    buildRulerScaleData: buildRulerScaleData,
    formatScaleNum: formatScaleNum,
    buildMotionSegments: buildMotionSegments
  };
})(window);
