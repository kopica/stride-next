/* ===========================================================================
   STRIDE Next UI v2 — Workout HUD Plugin 1: `track` (Dark 400 m Oval Track).
   Registered via `STRIDE_HUDS.register(...)`. Updates DOM in-place at 5 Hz
   without destroying elements (zero touch loss, Chromium 51 friendly).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var els = null;
  var overlays = null;
  var presetBtns = [];
  var trackGeom = null;
  var startedAtStr = '';
  var mountedUnitKey = '';
  var currentProfile = null;

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function mount(container, actions, ctx) {
    var g = (ctx && ctx.global) || {};
    var p = (ctx && ctx.appState && ctx.appState.activeProfile) || { name: 'Guest', color: '#39e0ff', unitSystem: 'metric', speedMode: 'speed' };
    currentProfile = p;
    startedAtStr = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    trackGeom = STRIDE_TOUCH.track({ straight: 232, radius: 146, cx: 320, cy: 195, squash: 0.92, lapMetres: 400 });

    var outerD = trackGeom.pathD(-12);
    var mainD = trackGeom.pathD(0);
    var innerD = trackGeom.pathD(12);
    var whoName = p.isGuest ? t('guest_name') : p.name;

    var root = document.createElement('div');
    root.className = 'hud-root';
    root.innerHTML =
      '<div class="hud-top">' +
        '<div class="hud-top-l">' +
          '<div class="v2-clock" data-el="clock"></div>' +
          '<div class="hud-who"><span class="hud-who-dot" style="background:' + esc(p.color || '#39e0ff') + '"></span><span>' + esc(whoName) + '</span></div>' +
          '<div class="hud-start-at">' + esc(t('started_at', { t: startedAtStr })) + '</div>' +
        '</div>' +
        '<div class="hud-top-r">' +
          '<div class="hud-mode" data-el="mode">' + esc(t('mode_ready')) + '</div>' +
        '</div>' +
      '</div>' +

      '<div class="trk-main">' +
        '<div class="trk-side">' +
          '<div class="trk-step-col">' +
            '<button type="button" data-el="incUp">+</button>' +
            '<button type="button" data-el="incDown">\u2212</button>' +
          '</div>' +
          '<div class="trk-readout">' +
            '<div class="trk-lbl">' + esc(t('incline')) + '</div>' +
            '<div class="trk-val-box"><div class="trk-val" data-el="incVal">0.0</div></div>' +
            '<div class="trk-unit">%</div>' +
            '<div class="trk-sub" data-el="incSub">' + esc(t('target')) + ' 0.0%</div>' +
          '</div>' +
        '</div>' +

        '<div class="trk-stage">' +
          '<svg viewBox="0 0 640 390">' +
            '<path d="' + outerD + '" fill="none" stroke="#142352" stroke-width="2"></path>' +
            '<path d="' + innerD + '" fill="none" stroke="#142352" stroke-width="2"></path>' +
            '<path d="' + mainD + '" fill="none" stroke="#1c2f66" stroke-width="14" stroke-linecap="round"></path>' +
            '<path data-el="progPath" d="' + mainD + '" fill="none" stroke="#39e0ff" stroke-width="14" stroke-linecap="round" pathLength="1000" stroke-dasharray="0 1000"></path>' +
            '<circle data-el="dot" cx="204" cy="60" r="11" fill="#ffffff" stroke="#39e0ff" stroke-width="4"></circle>' +
          '</svg>' +
          '<div class="trk-lap-center">' +
            '<div class="trk-lap-num" data-el="laps">0</div>' +
            '<div class="trk-lap-cap">' + esc(t('laps_cap')) + '</div>' +
          '</div>' +
          '<div class="trk-phase" data-el="phaseBox">' +
            '<div class="trk-phase-name" data-el="phaseName"></div>' +
            '<div class="trk-phase-clock" data-el="phaseClock">0:00</div>' +
            '<div class="trk-phase-note" data-el="phaseNote"></div>' +
            '<button type="button" class="v2-btn pri trk-phase-skip" data-el="phaseSkip">' + esc(t('btn_skip')) + '</button>' +
          '</div>' +
        '</div>' +

        '<div class="trk-side">' +
          '<button type="button" class="trk-readout tappable" data-el="spdTap">' +
            '<div class="trk-lbl" data-el="spdLbl">' + esc(t('speed')) + '</div>' +
            '<div class="trk-val-box"><div class="trk-val" data-el="spdVal">0.0</div></div>' +
            '<div class="trk-unit" data-el="spdUnit">km/h</div>' +
            '<div class="trk-sub" data-el="spdSub">--:--</div>' +
          '</button>' +
          '<div class="trk-step-col">' +
            '<button type="button" data-el="spdUp">+</button>' +
            '<button type="button" data-el="spdDown">\u2212</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="trk-strip">' +
        '<div class="trk-metric"><div class="trk-metric-k">' + esc(t('elapsed')) + '</div><div class="trk-metric-v" data-el="mTime">0:00</div></div>' +
        '<div class="trk-metric"><div class="trk-metric-k">' + esc(t('distance')) + '</div><div class="trk-metric-v"><span data-el="mDist">0.00</span><small data-el="mDistUnit">km</small></div></div>' +
        '<div class="trk-metric"><div class="trk-metric-k">' + esc(t('calories')) + '</div><div class="trk-metric-v"><span data-el="mCal">0</span><small>kcal</small></div></div>' +
        '<div class="trk-metric hr"><div class="trk-metric-k">\u2665 ' + esc(t('heart_rate')) + '</div><div class="trk-metric-v"><span data-el="mHr">--</span><small>bpm</small></div></div>' +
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
      incVal: q('incVal'), incSub: q('incSub'),
      spdLbl: q('spdLbl'), spdVal: q('spdVal'), spdUnit: q('spdUnit'), spdSub: q('spdSub'),
      progPath: q('progPath'), dot: q('dot'), laps: q('laps'),
      phaseBox: q('phaseBox'), phaseName: q('phaseName'), phaseClock: q('phaseClock'), phaseNote: q('phaseNote'),
      mTime: q('mTime'), mDist: q('mDist'), mDistUnit: q('mDistUnit'), mCal: q('mCal'), mHr: q('mHr'),
      presets: q('presets'), btnFan: q('btnFan')
    };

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
    STRIDE_TOUCH.tap(q('btnFan'), function () { actions.cycleFan(); });
    STRIDE_TOUCH.tap(q('btnStop'), function () { actions.pause(); });
    STRIDE_TOUCH.tap(q('phaseSkip'), function () {
      if (els.phaseBox.classList.contains('cooldown')) actions.skipCooldown();
      else actions.skipWarmup();
    });

    mountedUnitKey = p.unitSystem || 'metric';
    presetBtns = STRIDE_HUD_COMMON.buildSpeedPresets(els.presets, p, actions);
    overlays = STRIDE_HUD_COMMON.attachOverlays(root, actions);
  }

  function render(rawState, profile, ctx) {
    if (!els) return;
    currentProfile = profile || currentProfile;
    var s = STRIDE_HUD_COMMON.normalize(rawState);
    var g = (ctx && ctx.global) || {};

    els.clock.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);

    var mb = STRIDE_HUD_COMMON.modeBadge(s);
    els.mode.textContent = mb.text;
    els.mode.className = 'hud-mode' + (mb.cls ? ' ' + mb.cls : '');

    // Incline
    els.incVal.textContent = s.inclinePct.toFixed(1);
    els.incSub.textContent = t('target') + ' ' + s.targetInclinePct.toFixed(1) + '%';

    // Speed / Pace in person's exclusive units
    var dsp = STRIDE_UNITS.displaySpeed(s.speedKph, profile);
    els.spdLbl.textContent = dsp.isPace ? t('pace') : t('speed');
    els.spdVal.textContent = dsp.primary;
    els.spdVal.className = 'trk-val' + (dsp.isPace ? ' pace' : '');
    els.spdUnit.textContent = dsp.unit;
    els.spdSub.textContent = dsp.secondary + ' · ' + t('target') + ' ' + STRIDE_UNITS.speedNumber(s.selectedSpeedKph, profile);

    // 400 m Track oval & laps
    var laps = trackGeom.laps(s.distanceM);
    var frac = trackGeom.lapFraction(s.distanceM);
    var dash = trackGeom.dashFraction(frac);
    var pt = trackGeom.atFraction(frac);
    els.laps.textContent = String(laps);
    els.progPath.setAttribute('stroke-dasharray', dash.toFixed(1) + ' 1000');
    els.dot.setAttribute('cx', pt.x.toFixed(1));
    els.dot.setAttribute('cy', pt.y.toFixed(1));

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

    // Bottom metrics
    var dist = STRIDE_UNITS.distance(s.distanceM, profile);
    els.mTime.textContent = STRIDE_UNITS.mmss(s.elapsedSec);
    els.mDist.textContent = dist.value;
    els.mDistUnit.textContent = dist.unit;
    els.mCal.textContent = STRIDE_UNITS.formatInt(s.caloriesKcal, profile && profile.language);
    els.mHr.textContent = s.pulseBpm > 0 ? String(s.pulseBpm) : '--';

    // Fan & quick speed highlights
    els.btnFan.textContent = t('btn_fan') + ' · ' + STRIDE_HUD_COMMON.fanLabel(s.fanLevel);
    els.btnFan.className = 'hud-fan-btn' + (s.fanLevel > 0 ? ' on' : '');
    STRIDE_HUD_COMMON.highlightPreset(presetBtns, s.selectedSpeedKph);

    if (overlays) overlays.update(s, profile);
  }

  function unmount() {
    els = null;
    overlays = null;
    presetBtns = [];
    trackGeom = null;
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
