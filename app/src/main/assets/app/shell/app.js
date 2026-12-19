/* ===========================================================================
   STRIDE Next UI v2 — Central SPA Shell & Router (`STRIDE_APP`).
   Coordinates screens (`home` -> `hub` -> `workout` -> `summary`),
   5 Hz `window.render(engineState, usbState)` updates, language switching
   (shared Home language vs exclusive per-person language), UI scaling, and
   extension hooks for Step 4 (`STRIDE_HUB`, `STRIDE_PERSON_SETTINGS`) and
   Step 5 (`STRIDE_HUDS`, `STRIDE_SUMMARY`).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var appState = { global: {}, profiles: [], activeProfileId: null, activeProfile: null, usbState: 'WAITING_FOR_BOARD' };
  var lastEngine = null;
  var currentScreen = 'home'; // 'home' | 'hub' | 'workout' | 'summary'
  var clockTimer = null;

  var screenEls = {};

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function applyGlobalDisplay() {
    var g = appState.global || {};
    STRIDE_TOUCH.fitScreen(g.uiScale || 100);
    var lang = (currentScreen === 'home' || !appState.activeProfile)
      ? (g.language || 'fr')
      : (appState.activeProfile.language || g.language || 'fr');
    STRIDE_I18N.setLang(lang);
  }

  function setScreen(name) {
    if (currentScreen === 'hub' && name !== 'hub') {
      if (global.STRIDE_HUB && global.STRIDE_HUB.stopPolling) global.STRIDE_HUB.stopPolling();
      if (screenEls.hub) screenEls.hub.innerHTML = '';
    }
    if (currentScreen === 'workout' && name !== 'workout' && global.STRIDE_HUDS) {
      global.STRIDE_HUDS.unmountActive();
    }
    var prevScreen = currentScreen;
    currentScreen = name;
    applyGlobalDisplay();
    try {
      renderCurrentScreen();
    } catch (e) {
      if (global.console && console.error) console.error('renderCurrentScreen failed:', name, e);
      if (screenEls[name]) screenEls[name].innerHTML = '';
      if (name === 'hub') {
        currentScreen = 'home';
        applyGlobalDisplay();
        renderCurrentScreen();
      } else {
        currentScreen = prevScreen;
      }
    }
    var names = ['home', 'hub', 'workout', 'summary'];
    for (var i = 0; i < names.length; i++) {
      var el = screenEls[names[i]];
      if (el) {
        if (names[i] === currentScreen) el.classList.add('on');
        else el.classList.remove('on');
      }
    }
  }

  // ---- Minimal working fallback views (replaced by Steps 4 & 5 modules) ---
  function renderFallbackHub(container, profile) {
    var displayName = profile.isGuest ? t('guest_name') : profile.name;
    var wMin = (profile.workout && profile.workout.warmupMin != null) ? profile.workout.warmupMin : 2;
    var wKph = (profile.workout && profile.workout.warmupKph) ? profile.workout.warmupKph : 3.0;
    var hint = wMin > 0
      ? t('hub_start_hint', { warmup: wMin, speed: STRIDE_UNITS.speedLabel(wKph, profile) })
      : t('hub_start_hint_no_warmup');

    container.innerHTML =
      '<div class="v2-topbar">' +
        '<button type="button" class="v2-btn" id="fbHubBack">' + esc(t('hub_switch_person')) + '</button>' +
        '<div class="v2-top-right">' +
          '<button type="button" class="v2-btn pri" id="fbHubSettings">\u2699 ' + esc(t('hub_my_settings')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="v2-center-box">' +
        '<div class="v2-avatar" style="background:' + esc(profile.color || '#39e0ff') + ';width:92px;height:92px;font-size:36px">' +
          esc(displayName.slice(0, 2).toUpperCase()) +
        '</div>' +
        '<h1 style="font-size:44px;font-weight:200">' + esc(STRIDE_I18N.greeting(displayName)) + '</h1>' +
        '<p style="margin-top:10px;font-size:18px;color:#8ea1d4">' + esc(hint) + '</p>' +
        '<button type="button" class="v2-btn good v2-hero-btn" id="fbHubStart">\u25b6 ' + esc(t('hub_start_btn')) + '</button>' +
      '</div>';

    STRIDE_TOUCH.tap(document.getElementById('fbHubBack'), returnToHome);
    STRIDE_TOUCH.tap(document.getElementById('fbHubStart'), function () {
      if (global.STRIDE_OVERLAYS && typeof global.STRIDE_OVERLAYS.checkBoardWake === 'function' &&
          STRIDE_BRIDGE.wakeState() !== 'awake') {
        global.STRIDE_OVERLAYS.checkBoardWake(function () {
          if (STRIDE_BRIDGE.wakeState() === 'awake') STRIDE_BRIDGE.startWorkout();
        });
        return;
      }
      STRIDE_BRIDGE.startWorkout();
    });
    STRIDE_TOUCH.tap(document.getElementById('fbHubSettings'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id);
    });
  }

  function renderFallbackWorkout(container, state, profile) {
    var spd = STRIDE_UNITS.displaySpeed(state ? (state.speedKph || state.kph || 0) : 0, profile);
    var dist = STRIDE_UNITS.distance(state ? (state.distanceM || state.distance || 0) : 0, profile);
    var mode = state ? state.mode : 'running';
    var paused = mode === 'paused';

    container.innerHTML =
      '<div class="v2-topbar">' +
        '<div class="v2-clock">' + esc(profile.isGuest ? t('guest_name') : profile.name) + '</div>' +
        '<div class="v2-pill ok">' + esc(mode) + '</div>' +
      '</div>' +
      '<div class="v2-center-box">' +
        '<div style="font-size:120px;font-weight:200;font-variant-numeric:tabular-nums">' + esc(spd.primary) + '</div>' +
        '<div style="font-size:24px;color:#39e0ff;margin-bottom:20px">' + esc(spd.unit) + ' · ' + esc(dist.value + ' ' + dist.unit) + ' · ' + esc(STRIDE_UNITS.mmss(state ? (state.elapsedSec || state.elapsed || 0) : 0)) + '</div>' +
        '<div class="ov-actions">' +
          (paused
            ? '<button type="button" class="v2-btn good" id="fbResume">' + esc(t('btn_resume')) + '</button>' +
              '<button type="button" class="v2-btn warn" id="fbEnd">' + esc(t('btn_end_workout')) + '</button>'
            : '<button type="button" class="v2-btn warn" id="fbStop">' + esc(t('btn_stop')) + '</button>') +
        '</div>' +
      '</div>';

    var stp = document.getElementById('fbStop');
    var res = document.getElementById('fbResume');
    var end = document.getElementById('fbEnd');
    if (stp) STRIDE_TOUCH.tap(stp, function () { STRIDE_BRIDGE.pause(); });
    if (res) STRIDE_TOUCH.tap(res, function () { STRIDE_BRIDGE.resume(); });
    if (end) STRIDE_TOUCH.tap(end, function () { STRIDE_BRIDGE.endWorkout(); });
  }

  function renderFallbackSummary(container, state, profile) {
    var dist = STRIDE_UNITS.distance(state ? (state.distanceM || state.distance || 0) : 0, profile);
    var name = profile ? (profile.isGuest ? t('guest_name') : profile.name) : t('guest_name');
    container.innerHTML =
      '<div class="v2-center-box">' +
        '<h1 style="font-size:48px;font-weight:200">' + esc(t('summary_title', { name: name })) + '</h1>' +
        '<p style="margin-top:16px;font-size:24px;color:#39e0ff">' +
          esc(STRIDE_UNITS.mmss(state ? (state.elapsedSec || state.elapsed || 0) : 0)) + ' · ' + esc(dist.value + ' ' + dist.unit) +
        '</p>' +
        '<div class="ov-actions">' +
          '<button type="button" class="v2-btn pri" id="fbSumHub">' + esc(t('btn_back_hub')) + '</button>' +
          '<button type="button" class="v2-btn" id="fbSumHome">' + esc(t('btn_back_home')) + '</button>' +
        '</div>' +
      '</div>';
    STRIDE_TOUCH.tap(document.getElementById('fbSumHub'), function () {
      STRIDE_BRIDGE.home();
      setScreen(appState.activeProfile ? 'hub' : 'home');
    });
    STRIDE_TOUCH.tap(document.getElementById('fbSumHome'), function () {
      STRIDE_BRIDGE.home();
      returnToHome();
    });
  }

  function workoutActions() {
    return {
      pause: function () { STRIDE_BRIDGE.pause(); },
      resume: function () { STRIDE_BRIDGE.resume(); },
      endWorkout: function () { STRIDE_BRIDGE.endWorkout(); },
      skipWarmup: function () { STRIDE_BRIDGE.skipWarmup(); },
      skipCooldown: function () { STRIDE_BRIDGE.skipCooldown(); },
      stepSpeed: function (d) { STRIDE_BRIDGE.stepSpeed(d); },
      setSpeed: function (k) { STRIDE_BRIDGE.setSpeed(k); },
      setResumeSpeed: function (k) { STRIDE_BRIDGE.setResumeSpeed(k); },
      stepIncline: function (d) { STRIDE_BRIDGE.stepIncline(d); },
      cycleFan: function () { STRIDE_BRIDGE.cycleFan(); },
      toggleSpeedMode: function () {
        var p = appState.activeProfile;
        if (!p) return;
        var nextMode = p.speedMode === 'speed' ? 'pace' : (p.speedMode === 'pace' ? 'both' : 'speed');
        var res = STRIDE_BRIDGE.saveProfile(p.id, { speedMode: nextMode });
        if (res && res.state) {
          syncState(res.state, true);
          if (currentScreen === 'workout' && lastEngine && global.STRIDE_HUDS) {
            var wp = appState.activeProfile || p;
            global.STRIDE_HUDS.renderActive(lastEngine, wp, {
              appState: appState, global: appState.global || {},
              i18n: global.STRIDE_I18N, units: global.STRIDE_UNITS, touch: global.STRIDE_TOUCH
            });
          }
        }
      },
      setCenterView: function (view) {
        var p = appState.activeProfile;
        if (!p) return;
        var v = view === 'hr' ? 'hr' : 'track';
        var res = STRIDE_BRIDGE.saveProfile(p.id, { centerView: v });
        if (res && res.state) syncState(res.state, true);
      }
    };
  }

  function renderCurrentScreen() {
    if (currentScreen === 'home') {
      STRIDE_HOME.render(screenEls.home, appState);
    } else if (currentScreen === 'hub') {
      var p = appState.activeProfile;
      if (!p) { setScreen('home'); return; }
      if (global.STRIDE_HUB && typeof global.STRIDE_HUB.render === 'function') {
        global.STRIDE_HUB.render(screenEls.hub, p, appState);
      } else {
        renderFallbackHub(screenEls.hub, p);
      }
    } else if (currentScreen === 'workout') {
      var wp = appState.activeProfile || appState.guest || { id: STRIDE_BRIDGE.GUEST_ID, name: 'Guest', unitSystem: 'metric', speedMode: 'speed', hudId: 'track' };
      var ctx = { appState: appState, global: appState.global || {}, i18n: global.STRIDE_I18N, units: global.STRIDE_UNITS, touch: global.STRIDE_TOUCH };
      if (global.STRIDE_HUDS && global.STRIDE_HUDS.list().length > 0) {
        global.STRIDE_HUDS.mountActive(wp.hudId, screenEls.workout, workoutActions(), ctx);
        if (lastEngine) global.STRIDE_HUDS.renderActive(lastEngine, wp, ctx);
      } else {
        renderFallbackWorkout(screenEls.workout, lastEngine, wp);
      }
    } else if (currentScreen === 'summary') {
      var sp = appState.activeProfile || appState.guest;
      if (global.STRIDE_SUMMARY && typeof global.STRIDE_SUMMARY.render === 'function') {
        global.STRIDE_SUMMARY.render(screenEls.summary, lastEngine, sp, appState);
      } else {
        renderFallbackSummary(screenEls.summary, lastEngine, sp);
      }
    }
  }

  function syncState(nextState, skipScreenRedraw) {
    if (nextState) appState = nextState;
    else appState = STRIDE_BRIDGE.getAppState() || appState;
    applyGlobalDisplay();
    if (!skipScreenRedraw) renderCurrentScreen();
  }

  function openProfile(profileId) {
    var res = STRIDE_BRIDGE.selectProfile(profileId);
    if (!res || !res.ok) return false;
    appState = res.state || STRIDE_BRIDGE.getAppState();
    setScreen('hub');
    return true;
  }

  function returnToHome() {
    var res = STRIDE_BRIDGE.clearActiveProfile(true);
    if (res && res.state) appState = res.state;
    else appState = STRIDE_BRIDGE.getAppState();
    if (res && res.ok === false) {
      syncState(appState, true);
      return;
    }
    setScreen('home');
  }

  // ---- 5 Hz EngineState entrypoint called by MainActivity.kt / Mock -------
  function onEngineRender(state, usbState) {
    lastEngine = state;
    if (usbState && usbState !== appState.usbState) {
      appState.usbState = usbState;
      if (currentScreen === 'home') STRIDE_HOME.updateUsb(usbState);
      if (currentScreen === 'hub' && global.STRIDE_HUB && global.STRIDE_HUB.updateUsb) {
        global.STRIDE_HUB.updateUsb(usbState);
      }
    }

    if (global.STRIDE_LAB && typeof global.STRIDE_LAB.onState === 'function') {
      global.STRIDE_LAB.onState(state);
    }
    if (global.STRIDE_OVERLAYS && typeof global.STRIDE_OVERLAYS.onEngineState === 'function') {
      global.STRIDE_OVERLAYS.onEngineState(state);
    }

    var mode = state ? state.mode : 'welcome';
    var isWorkout = mode === 'warmup' || mode === 'running' || mode === 'paused' || mode === 'cooldown';

    if (isWorkout && currentScreen !== 'workout') {
      if (global.STRIDE_OVERLAYS && global.STRIDE_OVERLAYS.closeConfirm) global.STRIDE_OVERLAYS.closeConfirm();
      if (global.STRIDE_GLOBAL_SETTINGS) global.STRIDE_GLOBAL_SETTINGS.close();
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.close();
      setScreen('workout');
      return;
    }
    if (mode === 'summary' && currentScreen === 'workout') {
      try {
        var dur = Math.round((state && (state.elapsedSec || state.elapsed)) || 0);
        var dist = Number((state && (state.distanceM || state.distance)) || 0);
        var snapJson = '';
        if (typeof global.STRIDE_HR_SNAPSHOT === 'function') {
          snapJson = JSON.stringify(global.STRIDE_HR_SNAPSHOT() || {});
        }
        if (dur >= 10 && STRIDE_BRIDGE.recordSession) {
          var rec = STRIDE_BRIDGE.recordSession(dur, dist, 'free', snapJson);
          if (rec && rec.state) syncState(rec.state, true);
        }
      } catch (e) {}
      setScreen('summary');
      return;
    }
    if (mode === 'welcome' && currentScreen === 'workout') {
      setScreen(appState.activeProfile ? 'hub' : 'home');
      return;
    }

    if (currentScreen === 'workout') {
      var wp = appState.activeProfile || appState.guest || { id: STRIDE_BRIDGE.GUEST_ID, name: 'Guest', unitSystem: 'metric', speedMode: 'speed', hudId: 'track' };
      var ctx = { appState: appState, global: appState.global || {}, i18n: global.STRIDE_I18N, units: global.STRIDE_UNITS, touch: global.STRIDE_TOUCH };
      if (global.STRIDE_HUDS && global.STRIDE_HUDS.list().length > 0) {
        global.STRIDE_HUDS.renderActive(state, wp, ctx);
      } else {
        renderFallbackWorkout(screenEls.workout, state, wp);
      }
    }
  }

  function boot() {
    screenEls.home = document.getElementById('screenHome');
    screenEls.hub = document.getElementById('screenHub');
    screenEls.workout = document.getElementById('screenWorkout');
    screenEls.summary = document.getElementById('screenSummary');

    appState = STRIDE_BRIDGE.getAppState() || appState;
    setScreen(appState.activeProfile ? 'hub' : 'home');

    clockTimer = setInterval(function () {
      if (currentScreen === 'home') STRIDE_HOME.updateClock(appState);
      if (currentScreen === 'hub' && global.STRIDE_HUB && global.STRIDE_HUB.updateClock) {
        global.STRIDE_HUB.updateClock(appState);
      }
    }, 10000);
  }

  global.STRIDE_APP = {
    boot: boot,
    getState: function () { return appState; },
    getGlobal: function () { return appState.global || {}; },
    getLastEngine: function () { return lastEngine; },
    syncState: syncState,
    refresh: function () { syncState(STRIDE_BRIDGE.getAppState()); },
    openProfile: openProfile,
    returnToHome: returnToHome,
    setScreen: setScreen
  };

  global.render = onEngineRender;
  global.addEventListener('DOMContentLoaded', boot);
})(window);
