/* ===========================================================================
   STRIDE Next UI v2 — Workout HUD Plugin 2: `pacer` (Dark High-Readability).
   Chunky high-contrast tiles and large numerals designed for effortless
   mid-stride readability. Registered via `STRIDE_HUDS.register(...)`.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var els = null;
  var overlays = null;
  var hrTracker = null;
  var presetBtns = [];
  var currentProfile = null;
  var mountActions = null;
  var lastLimitsSig = '';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function mount(container, actions, ctx) {
    var p = (ctx && ctx.appState && ctx.appState.activeProfile) || { name: 'Guest', color: '#39e0ff', unitSystem: 'metric', speedMode: 'speed' };
    currentProfile = p;
    hrTracker = STRIDE_HUD_COMMON.createHrTracker(p);

    var root = document.createElement('div');
    root.className = 'hud-root pcr-v3';
    root.innerHTML =
      STRIDE_HUD_COMMON.headerHtml(p) +

      '<div class="pcr-phase-banner" data-el="phaseBanner">' +
        '<div class="pcr-phase-left">' +
          '<span class="pcr-phase-tag" data-el="phaseTag"></span>' +
          '<span class="pcr-phase-timer" data-el="phaseTimer">0:00</span>' +
          '<span style="color:#8ea1d4;font-size:16px" data-el="phaseNote"></span>' +
        '</div>' +
        '<button type="button" class="v2-btn pri" style="height:44px;padding:0 20px" data-el="phaseSkip">' + esc(t('btn_skip')) + '</button>' +
      '</div>' +

      '<div class="pcr-body">' +
        '<div class="pcr-hero-row">' +
          '<div class="pcr-tile">' +
            '<div class="pcr-tile-head">' +
              '<div class="pcr-tile-k">' + esc(t('incline')) + '</div>' +
              '<div class="pcr-tile-sub" data-el="incTarget">' + esc(t('target')) + ' 0.0%</div>' +
            '</div>' +
            '<div class="pcr-tile-mid">' +
              '<button type="button" class="pcr-big-btn" data-el="incDown">\u2212</button>' +
              '<div class="pcr-val-wrap">' +
                '<div class="pcr-val" data-el="incVal">0.0</div>' +
                '<div class="pcr-unit" style="color:#8ea1d4">%</div>' +
              '</div>' +
              '<button type="button" class="pcr-big-btn" data-el="incUp">+</button>' +
            '</div>' +
            '<div class="pcr-tile-foot" data-el="incFoot">' + esc(t('actual')) + '</div>' +
          '</div>' +

          '<div class="pcr-tile speed-tile">' +
            '<div class="pcr-tile-head">' +
              '<div class="pcr-tile-k" data-el="spdLbl">' + esc(t('speed')) + '</div>' +
              '<div class="pcr-tile-sub" data-el="spdTarget">' + esc(t('target')) + ' 0.0</div>' +
            '</div>' +
            '<div class="pcr-tile-mid">' +
              '<button type="button" class="pcr-big-btn" data-el="spdDown">\u2212</button>' +
              '<div role="button" class="pcr-val-wrap tappable" data-el="spdTap">' +
                '<div class="pcr-val" data-el="spdVal">0.0</div>' +
                '<div class="pcr-unit" data-el="spdUnit">km/h</div>' +
              '</div>' +
              '<button type="button" class="pcr-big-btn" data-el="spdUp">+</button>' +
            '</div>' +
            '<div class="pcr-tile-foot" data-el="spdSub">' + esc(t('tap_unit_hint')) + '</div>' +
          '</div>' +
        '</div>' +

        '<div class="pcr-stats">' +
          '<div class="pcr-stat"><div class="pcr-stat-k">' + esc(t('elapsed')) + '</div><div class="pcr-stat-v" data-el="mTime">0:00</div></div>' +
          '<div class="pcr-stat"><div class="pcr-stat-k">' + esc(t('distance')) + '</div><div class="pcr-stat-v"><span data-el="mDist">0.00</span><small data-el="mDistUnit">km</small></div></div>' +
          '<div class="pcr-stat"><div class="pcr-stat-k">' + esc(t('calories')) + '</div><div class="pcr-stat-v"><span data-el="mCal">0</span><small>kcal</small></div></div>' +
          '<div class="pcr-stat hr"><div class="pcr-stat-k">\u2665 ' + esc(t('heart_rate')) + '</div><div class="pcr-stat-v"><span data-el="mHr">--</span><small>bpm</small></div></div>' +
        '</div>' +
      '</div>' +

      '<div class="hud-bar">' +
        '<div class="hud-presets" data-el="presets"></div>' +
        '<div class="hud-bar-right">' +
          '<button type="button" class="hud-fan-btn" data-el="btnFan"></button>' +
          '<button type="button" class="hud-stop-btn" data-el="btnStop">' + esc(t('btn_stop')) + '</button>' +
        '</div>' +
      '</div>';

    container.appendChild(root);

    function q(name) { return root.querySelector('[data-el="' + name + '"]'); }
    els = {
      clock: q('clock'), mode: q('mode'),
      phaseBanner: q('phaseBanner'), phaseTag: q('phaseTag'), phaseTimer: q('phaseTimer'), phaseNote: q('phaseNote'),
      incVal: q('incVal'), incTarget: q('incTarget'),
      spdLbl: q('spdLbl'), spdVal: q('spdVal'), spdUnit: q('spdUnit'), spdTarget: q('spdTarget'), spdSub: q('spdSub'),
      mTime: q('mTime'), mDist: q('mDist'), mDistUnit: q('mDistUnit'), mCal: q('mCal'), mHr: q('mHr'),
      presets: q('presets'), btnFan: q('btnFan')
    };

    STRIDE_HUD_COMMON.bindControls(
      root,
      actions,
      function () { return currentProfile; },
      function () { return !!(els && els.phaseBanner && els.phaseBanner.classList.contains('cooldown')); }
    );

    mountActions = actions;
    var lim = STRIDE_HUD_COMMON.readBoardLimits(true);
    lastLimitsSig = lim.sig;
    presetBtns = STRIDE_HUD_COMMON.buildSpeedPresets(els.presets, p, actions, lim);
    overlays = STRIDE_HUD_COMMON.attachOverlays(root, actions);
  }

  function render(rawState, profile, ctx) {
    if (!els) return;
    currentProfile = profile || currentProfile;
    var p = currentProfile;
    var s = STRIDE_HUD_COMMON.normalize(rawState);
    var g = (ctx && ctx.global) || {};
    var hr = hrTracker ? hrTracker.update(Date.now(), s) : { hasHr: s.pulseBpm > 0, displayBpm: s.pulseBpm };

    STRIDE_HUD_COMMON.updateHeader(els, s, g);

    // Phase banner
    if ((s.mode === 'warmup' || s.mode === 'cooldown') && !s.awaitingStart && s.phaseLeftSec > 0) {
      var isCd = s.mode === 'cooldown';
      els.phaseBanner.className = 'pcr-phase-banner open' + (isCd ? ' cooldown' : '');
      els.phaseTag.textContent = isCd ? t('phase_cooldown') : t('phase_warmup');
      els.phaseTimer.textContent = STRIDE_UNITS.mmss(s.phaseLeftSec);
      els.phaseNote.textContent = isCd ? t('phase_cooldown_skip') : t('phase_warmup_skip');
    } else {
      els.phaseBanner.className = 'pcr-phase-banner';
    }

    // Incline
    els.incVal.textContent = s.inclinePct.toFixed(1);
    els.incTarget.textContent = t('target') + ' ' + s.targetInclinePct.toFixed(1) + '%';

    // Speed / Pace / Both
    var modeSpd = (p && p.speedMode) || 'speed';
    if (modeSpd === 'both') {
      els.spdLbl.textContent = t('speed') + ' \u00b7 ' + t('pace');
      els.spdVal.textContent = STRIDE_UNITS.speedNumber(s.speedKph, p);
      els.spdVal.className = 'pcr-val pace';
      els.spdUnit.textContent = STRIDE_UNITS.speedUnit(p) + ' \u00b7 ' + STRIDE_UNITS.paceNumber(s.speedKph, p) + ' ' + STRIDE_UNITS.paceUnit(p);
      els.spdTarget.textContent = t('target') + ' ' + STRIDE_UNITS.speedLabel(s.selectedSpeedKph, p);
      els.spdSub.textContent = t('tap_unit_hint');
    } else {
      var dsp = STRIDE_UNITS.displaySpeed(s.speedKph, p);
      els.spdLbl.textContent = dsp.isPace ? t('pace') : t('speed');
      els.spdVal.textContent = dsp.primary;
      els.spdVal.className = 'pcr-val' + (dsp.isPace ? ' pace' : '');
      els.spdUnit.textContent = dsp.unit;
      els.spdTarget.textContent = t('target') + ' ' + STRIDE_UNITS.speedLabel(s.selectedSpeedKph, p);
      els.spdSub.textContent = dsp.secondary + ' \u00b7 ' + t('tap_unit_hint');
    }

    // Bottom stat pills
    var dist = STRIDE_UNITS.distance(s.distanceM, p);
    els.mTime.textContent = STRIDE_UNITS.mmss(s.elapsedSec);
    els.mDist.textContent = dist.value;
    els.mDistUnit.textContent = dist.unit;
    els.mCal.textContent = STRIDE_UNITS.formatInt(s.caloriesKcal, p && p.language);
    els.mHr.textContent = hr.hasHr ? String(hr.displayBpm || s.pulseBpm) : '--';

    // Fan & presets
    STRIDE_HUD_COMMON.updateFan(els.btnFan, s.fanLevel);
    var lim = STRIDE_HUD_COMMON.readBoardLimits(false, s.boardOk);
    if (lim.sig !== lastLimitsSig) {
      lastLimitsSig = lim.sig;
      presetBtns = STRIDE_HUD_COMMON.buildSpeedPresets(els.presets, p, mountActions, lim);
    }
    STRIDE_HUD_COMMON.highlightPreset(presetBtns, s.selectedSpeedKph);

    if (overlays) overlays.update(s, p);
  }

  function unmount() {
    if (hrTracker) {
      hrTracker.destroy();
      hrTracker = null;
    }
    if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.stopAllSteppers) {
      global.STRIDE_TOUCH.stopAllSteppers();
    }
    els = null;
    overlays = null;
    presetBtns = [];
    currentProfile = null;
    mountActions = null;
    lastLimitsSig = '';
  }

  STRIDE_HUDS.register({
    id: 'pacer',
    nameKey: 'hud_pacer_name',
    descKey: 'hud_pacer_desc',
    theme: 'dark',
    previewHtml:
      '<div class="hud-prev hud-prev-pacer">' +
        '<div class="hp-pill big"></div>' +
        '<div class="hp-pill big hi"></div>' +
        '<div class="hp-pill row"></div>' +
      '</div>',
    mount: mount,
    render: render,
    unmount: unmount
  });
})(window);
