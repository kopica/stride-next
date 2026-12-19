/* ===========================================================================
   STRIDE Next UI v2 — Shared HUD Helpers (EngineState normalizer, Pause &
   3-2-1 Countdown safety overlays, dynamic quick-speed presets).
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
      resumeKph: num(s.resumeKph, s.selectedSpeed, 3.0),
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

  function modeBadge(s) {
    if (s.awaitingStart) {
      return { text: s.ramping === 'resume' ? t('mode_resuming') : t('phase_starting'), cls: '' };
    }
    if (s.mode === 'warmup') return { text: t('mode_warmup'), cls: '' };
    if (s.mode === 'cooldown') return { text: t('mode_cooldown'), cls: 'cooldown' };
    if (s.mode === 'paused') return { text: t('mode_paused'), cls: 'paused' };
    if (s.mode === 'running') return { text: t('mode_running'), cls: 'running' };
    return { text: t('mode_ready'), cls: '' };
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

    var lastState = null;
    var lastProfile = null;
    var optimisticResumeKph = null;
    var resumeLockUntil = 0;
    var limits = STRIDE_BRIDGE.boardLimits();

    function adjustResume(sign, isCoarse) {
      if (!lastState || !lastProfile) return;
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
      var rv = pauseOv.querySelector('[data-el="resVal"]');
      if (rv) rv.textContent = STRIDE_UNITS.speedNumber(next, lastProfile);
    }

    STRIDE_TOUCH.tap(cdOv.querySelector('[data-el="cdStop"]'), function () { actions.pause(); });
    STRIDE_TOUCH.tap(pauseOv.querySelector('[data-el="btnResume"]'), function () { actions.resume(); });
    STRIDE_TOUCH.tap(pauseOv.querySelector('[data-el="btnEnd"]'), function () { actions.endWorkout(); });
    STRIDE_TOUCH.stepper(pauseOv.querySelector('[data-el="resDown"]'), function (c) { adjustResume(-1, c); }, false, true);
    STRIDE_TOUCH.stepper(pauseOv.querySelector('[data-el="resUp"]'), function (c) { adjustResume(1, c); }, false, true);

    return {
      update: function (s, profile) {
        lastState = s;
        lastProfile = profile;

        if (s.awaitingStart && s.startInSec > 0) {
          cdOv.querySelector('[data-el="cdTitle"]').textContent =
            s.ramping === 'resume' ? t('phase_resuming') : t('phase_starting');
          cdOv.querySelector('[data-el="cdNum"]').textContent = String(s.startInSec);
          cdOv.classList.add('open');
        } else {
          cdOv.classList.remove('open');
        }

        if (s.mode === 'paused' && !s.awaitingStart) {
          var dist = STRIDE_UNITS.distance(s.distanceM, profile);
          pauseOv.querySelector('[data-el="pauseSub"]').textContent =
            t('belt_stopped') + ' · ' + STRIDE_UNITS.mmss(s.elapsedSec) + ' · ' + dist.value + ' ' + dist.unit;
          pauseOv.querySelector('[data-el="resLbl"]').textContent =
            t('resume_speed_note', { unit: STRIDE_UNITS.speedUnit(profile) });
          var shownResume = (optimisticResumeKph != null && Date.now() < resumeLockUntil)
            ? optimisticResumeKph
            : s.resumeKph;
          pauseOv.querySelector('[data-el="resVal"]').textContent =
            STRIDE_UNITS.speedNumber(shownResume, profile);
          pauseOv.classList.add('open');
        } else {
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
      var match = Math.abs(buttons[i].kph - selectedKph) < 0.15;
      if (match) buttons[i].el.classList.add('on');
      else buttons[i].el.classList.remove('on');
    }
  }

  global.STRIDE_HUD_COMMON = {
    normalize: normalize,
    fanLabel: fanLabel,
    modeBadge: modeBadge,
    attachOverlays: attachOverlays,
    buildSpeedPresets: buildSpeedPresets,
    highlightPreset: highlightPreset
  };
})(window);
