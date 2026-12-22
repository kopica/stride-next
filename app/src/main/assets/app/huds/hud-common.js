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

  function num(a, b, fallback) {
    if (a != null && !isNaN(Number(a))) return Number(a);
    if (b != null && !isNaN(Number(b))) return Number(b);
    return fallback || 0;
  }

  /** Normalizes `EngineState.toJson()` (and simulator payloads) into one clean shape. */
  function normalize(raw) {
    var s = raw || {};
    var mode = s.mode || 'welcome';
    var rawResume = num(s.resumeKph, null, 0);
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
      elapsedSec: num(s.elapsed, s.elapsedSec, 0),
      caloriesKcal: num(s.calories, s.caloriesKcal, 0),
      pulseBpm: Math.round(num(s.pulse, s.pulseBpm, 0)),
      fanLevel: Math.round(num(s.fan, s.fanLevel, 0)),
      dmk: !!s.dmk,
      ramping: s.ramping || '',
      phaseLeftSec: num(s.phaseLeft, s.phaseLeftSec, 0),
      awaitingStart: !!s.awaitingStart,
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
      return { text: isResumingRamp(s.ramping) ? t('mode_resuming') : t('phase_starting'), cls: '' };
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
    els.clock.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    var mb = modeBadge(s);
    els.mode.textContent = mb.text;
    els.mode.className = 'hud-mode' + (mb.cls ? ' ' + mb.cls : '');
  }

  function updateFan(btnEl, fanLevel) {
    if (!btnEl) return;
    btnEl.textContent = t('btn_fan') + ' \u00b7 ' + fanLabel(fanLevel);
    btnEl.className = 'hud-fan-btn' + (fanLevel > 0 ? ' on' : '');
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
   * Shared HR Zone tracker for ALL workout HUDs (Track, Pacer, future plugins).
   * - 5 s optical watch smoothing for zone resolution, 3 s smoothing for display BPM
   * - +/-2 bpm hysteresis + 3 s dwell anti-flicker (first reading or post-dropout >8 s locks immediately)
   * - Accumulates per-zone seconds & registers `window.STRIDE_HR_SNAPSHOT` for session history
   */
  function createHrTracker(profile) {
    var HZ = global.STRIDE_HR_ZONES;
    var cfg = HZ.normalizeConfig(profile);
    var bounds = HZ.computeBoundsBpm(cfg);
    var maxHr = HZ.effectiveMaxHr(cfg);
    var lang = (profile && profile.language === 'en') ? 'en' : 'fr';
    var zones = HZ.zonesFor(cfg, lang);

    var HR_SMOOTH_ZONE_MS = 5000;
    var HR_SMOOTH_DISP_MS = 3000;
    var HR_DROPOUT_RESET_MS = 8000;
    var ZONE_HYST_BPM = 2;
    var ZONE_DWELL_MS = 3000;

    var smoothWindow = [];
    var zoneSecs = [0, 0, 0, 0, 0];
    var stableZoneIdx = -1;
    var pendingZoneIdx = -1;
    var pendingZoneSince = 0;
    var lastTickAt = 0;
    var lastHrAt = 0;

    function pushSample(now, bpm) {
      if (bpm > 0) smoothWindow.push({ ts: now, bpm: bpm });
      var cutoff = now - HR_SMOOTH_ZONE_MS;
      while (smoothWindow.length && smoothWindow[0].ts < cutoff) smoothWindow.shift();
    }

    function avgWindow(now, windowMs, fallback) {
      if (!smoothWindow.length) return fallback;
      var cutoff = now - windowMs;
      var sum = 0;
      var cnt = 0;
      for (var i = smoothWindow.length - 1; i >= 0; i--) {
        if (smoothWindow[i].ts < cutoff) break;
        sum += smoothWindow[i].bpm;
        cnt++;
      }
      return cnt > 0 ? (sum / cnt) : fallback;
    }

    function stabilizeZone(now, smoothBpm) {
      if (!smoothBpm || smoothBpm <= 0 || !zones.length) return -1;
      var maxIdx = zones.length - 1;
      if (stableZoneIdx < 0 || stableZoneIdx > maxIdx) {
        stableZoneIdx = HZ.zoneIndexForBpm(smoothBpm, bounds);
        pendingZoneIdx = -1;
        pendingZoneSince = 0;
        return stableZoneIdx;
      }
      var cand = stableZoneIdx;
      while (cand < maxIdx && smoothBpm >= bounds[cand] + ZONE_HYST_BPM) cand++;
      while (cand > 0 && smoothBpm < bounds[cand - 1] - ZONE_HYST_BPM) cand--;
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
        var smoothZoneBpm = 0;
        var displayBpm = 0;
        var zIdx = -1;

        if (hasHr) {
          if (lastHrAt > 0 && (now - lastHrAt) > HR_DROPOUT_RESET_MS) {
            smoothWindow = [];
            stableZoneIdx = -1;
            pendingZoneIdx = -1;
            pendingZoneSince = 0;
          }
          lastHrAt = now;
          pushSample(now, s.pulseBpm);
          smoothZoneBpm = avgWindow(now, HR_SMOOTH_ZONE_MS, s.pulseBpm);
          displayBpm = Math.round(avgWindow(now, HR_SMOOTH_DISP_MS, s.pulseBpm));
          zIdx = stabilizeZone(now, smoothZoneBpm);
        } else {
          pendingZoneIdx = -1;
          pendingZoneSince = 0;
          if (lastHrAt > 0 && (now - lastHrAt) > HR_DROPOUT_RESET_MS) {
            smoothWindow = [];
            stableZoneIdx = -1;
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
          smoothZoneBpm: smoothZoneBpm,
          displayBpm: displayBpm,
          zIdx: zIdx,
          zoneDef: (hasHr && zIdx >= 0) ? zones[zIdx] : null
        };
      },
      destroy: function () {
        if (global.STRIDE_HR_SNAPSHOT === snapshotFn) {
          global.STRIDE_HR_SNAPSHOT = null;
        }
        smoothWindow = [];
        stableZoneIdx = -1;
        pendingZoneIdx = -1;
      }
    };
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
    var limits = STRIDE_BRIDGE.boardLimits();

    function adjustResume(sign, isCoarse) {
      if (!pauseOpen || !lastState || !lastProfile) return;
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

        if (s.awaitingStart && s.startInSec > 0) {
          cdTitleEl.textContent = isResumingRamp(s.ramping) ? t('phase_resuming') : t('phase_starting');
          cdNumEl.textContent = String(s.startInSec);
          cdOv.classList.add('open');
        } else {
          cdOv.classList.remove('open');
        }

        if (s.mode === 'paused' && !s.awaitingStart) {
          var dist = STRIDE_UNITS.distance(s.distanceM, profile);
          pauseSubEl.textContent =
            t('belt_stopped') + ' · ' + STRIDE_UNITS.mmss(s.elapsedSec) + ' · ' + dist.value + ' ' + dist.unit;
          resLblEl.textContent =
            t('resume_speed_note', { unit: STRIDE_UNITS.speedUnit(profile) });
          var shownResume = (optimisticResumeKph != null && Date.now() < resumeLockUntil)
            ? optimisticResumeKph
            : s.resumeKph;
          resValEl.textContent = STRIDE_UNITS.speedNumber(shownResume, profile);
          pauseOpen = true;
          pauseOv.classList.add('open');
        } else {
          if (pauseOpen) {
            pauseOpen = false;
            if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.stopAllSteppers) {
              global.STRIDE_TOUCH.stopAllSteppers();
            }
          }
          optimisticResumeKph = null;
          resumeLockUntil = 0;
          pauseOv.classList.remove('open');
        }
      }
    };
  }

  /** Builds dynamic quick-speed buttons strictly inside `[minKph..maxKph]` in the person's units. */
  function buildSpeedPresets(container, profile, actions) {
    var lim = STRIDE_BRIDGE.boardLimits();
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
      if (match) buttons[i].el.classList.add('on');
      else buttons[i].el.classList.remove('on');
    }
  }

  global.STRIDE_HUD_COMMON = {
    normalize: normalize,
    fanLabel: fanLabel,
    modeBadge: modeBadge,
    headerHtml: headerHtml,
    updateHeader: updateHeader,
    updateFan: updateFan,
    bindControls: bindControls,
    createHrTracker: createHrTracker,
    attachOverlays: attachOverlays,
    buildSpeedPresets: buildSpeedPresets,
    highlightPreset: highlightPreset
  };
})(window);
