/* ===========================================================================
   STRIDE Next UI v2 — Central SPA Shell & Router (`STRIDE_APP`).
   Coordinates screens (`home` -> `hub` -> `workout` -> `summary`),
   5 Hz `window.render(engineState, usbState)` updates, language switching
   (shared Home language vs exclusive per-person language), and UI scaling.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var appState = { global: {}, profiles: [], activeProfileId: null, activeProfile: null, usbState: 'WAITING_FOR_BOARD' };
  var lastEngine = null;
  var currentScreen = 'home'; // 'home' | 'hub' | 'workout' | 'summary'
  var clockTimer = null;
  var booted = false;
  var fallbackProfile = {
    id: '__ephemeral__',
    name: 'Guest',
    color: '#7f92c4',
    isGuest: true,
    language: 'fr',
    unitSystem: 'metric',
    speedMode: 'speed',
    hudId: 'track',
    centerView: 'track'
  };

  var screenEls = {};

  function workoutProfile() {
    if (appState.activeProfile) return appState.activeProfile;
    if (appState.guest) return appState.guest;
    fallbackProfile.language = (appState.global && appState.global.language) || 'fr';
    return fallbackProfile;
  }

  function workoutCtx() {
    return {
      appState: appState,
      profile: workoutProfile(),
      global: appState.global || {},
      i18n: global.STRIDE_I18N,
      units: global.STRIDE_UNITS,
      touch: global.STRIDE_TOUCH
    };
  }

  function applyGlobalDisplay() {
    var g = appState.global || {};
    STRIDE_TOUCH.fitScreen(g.uiScale || 100);
    var lang = (currentScreen === 'home' || !appState.activeProfile)
      ? (g.language || 'fr')
      : (appState.activeProfile.language || g.language || 'fr');
    STRIDE_I18N.setLang(lang);
  }

  function setScreen(name) {
    if (name === 'hub' && !appState.activeProfile) name = 'home';
    if (currentScreen === 'hub' && name !== 'hub') {
      if (global.STRIDE_HUB && global.STRIDE_HUB.stopPolling) global.STRIDE_HUB.stopPolling();
      if (screenEls.hub) screenEls.hub.innerHTML = '';
    }
    if (currentScreen === 'workout' && name !== 'workout' && global.STRIDE_HUDS) {
      global.STRIDE_HUDS.unmountActive();
    }
    if (currentScreen === 'summary' && name !== 'summary' && screenEls.summary) {
      screenEls.summary.innerHTML = '';
    }
    var prevScreen = currentScreen;
    currentScreen = name;
    applyGlobalDisplay();
    try {
      renderCurrentScreen();
    } catch (e) {
      if (global.console && console.error) console.error('renderCurrentScreen failed:', name, e);
      if (screenEls[name]) screenEls[name].innerHTML = '';
      currentScreen = (prevScreen && prevScreen !== name) ? prevScreen : 'home';
      applyGlobalDisplay();
      try {
        renderCurrentScreen();
      } catch (e2) {
        currentScreen = 'home';
        applyGlobalDisplay();
        if (global.STRIDE_HOME && screenEls.home) global.STRIDE_HOME.render(screenEls.home, appState);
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
      setIncline: function (g) { STRIDE_BRIDGE.setIncline(g); },
      cycleFan: function () { STRIDE_BRIDGE.cycleFan(); },
      toggleSpeedMode: function () {
        var wp = workoutProfile();
        var nextMode = wp.speedMode === 'speed' ? 'pace' : (wp.speedMode === 'pace' ? 'both' : 'speed');
        if (appState.activeProfile) {
          var res = STRIDE_BRIDGE.saveProfile(appState.activeProfile.id, { speedMode: nextMode });
          if (res && res.state) syncState(res.state, true);
        } else {
          wp.speedMode = nextMode;
        }
        if (currentScreen === 'workout' && lastEngine && global.STRIDE_HUDS) {
          global.STRIDE_HUDS.renderActive(lastEngine, workoutProfile(), workoutCtx());
        }
      },
      setCenterView: function (view) {
        var v = (view === 'hr' || view === 'hr_chart') ? view : 'track';
        if (appState.activeProfile) {
          var res = STRIDE_BRIDGE.saveProfile(appState.activeProfile.id, { centerView: v });
          if (res && res.state) syncState(res.state, true);
        } else {
          workoutProfile().centerView = v;
        }
      },
      saveHudPrefs: function (hudId, partialPrefs) {
        if (!hudId || !partialPrefs || typeof partialPrefs !== 'object') return;
        var hp = {};
        hp[hudId] = partialPrefs;
        if (appState.activeProfile) {
          var res = STRIDE_BRIDGE.saveProfile(appState.activeProfile.id, { hudPrefs: hp });
          if (res && res.state) syncState(res.state, true);
        } else {
          var wp = workoutProfile();
          wp.extensions = wp.extensions || {};
          wp.extensions.hudPrefs = wp.extensions.hudPrefs || {};
          var cur = wp.extensions.hudPrefs[hudId] || {};
          for (var k in partialPrefs) {
            if (partialPrefs.hasOwnProperty(k)) cur[k] = partialPrefs[k];
          }
          wp.extensions.hudPrefs[hudId] = cur;
        }
      }
    };
  }

  function renderCurrentScreen() {
    if (currentScreen === 'home') {
      STRIDE_HOME.render(screenEls.home, appState);
    } else if (currentScreen === 'hub') {
      STRIDE_HUB.render(screenEls.hub, appState.activeProfile, appState);
    } else if (currentScreen === 'workout') {
      var wp = workoutProfile();
      var ctx = workoutCtx();
      global.STRIDE_HUDS.mountActive(wp.hudId, screenEls.workout, workoutActions(), ctx);
      if (lastEngine) global.STRIDE_HUDS.renderActive(lastEngine, wp, ctx);
    } else if (currentScreen === 'summary') {
      STRIDE_SUMMARY.render(screenEls.summary, lastEngine, workoutProfile(), appState);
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
    if (!booted) {
      if (usbState) appState.usbState = usbState;
      return;
    }
    if (usbState && usbState !== appState.usbState) {
      appState.usbState = usbState;
      if (global.STRIDE_HUD_COMMON && global.STRIDE_HUD_COMMON.onUsbState) {
        global.STRIDE_HUD_COMMON.onUsbState(usbState);
      }
      if (currentScreen === 'home') STRIDE_HOME.updateUsb(usbState);
      if (currentScreen === 'hub') STRIDE_HUB.updateUsb(usbState);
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
      if (global.STRIDE_OVERLAYS) {
        if (global.STRIDE_OVERLAYS.closeConfirm) global.STRIDE_OVERLAYS.closeConfirm();
        if (global.STRIDE_OVERLAYS.closeWake) global.STRIDE_OVERLAYS.closeWake();
      }
      if (global.STRIDE_KEYBOARD) global.STRIDE_KEYBOARD.close();
      if (global.STRIDE_GLOBAL_SETTINGS) global.STRIDE_GLOBAL_SETTINGS.close(true);
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.close(true);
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
      global.STRIDE_HUDS.renderActive(state, workoutProfile(), workoutCtx());
    }
  }

  function boot() {
    screenEls.home = document.getElementById('screenHome');
    screenEls.hub = document.getElementById('screenHub');
    screenEls.workout = document.getElementById('screenWorkout');
    screenEls.summary = document.getElementById('screenSummary');

    appState = STRIDE_BRIDGE.getAppState() || appState;
    booted = true;
    setScreen(appState.activeProfile ? 'hub' : 'home');
    if (lastEngine) onEngineRender(lastEngine, appState.usbState);

    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(function () {
      if (currentScreen === 'home') STRIDE_HOME.updateClock(appState);
      if (currentScreen === 'hub') STRIDE_HUB.updateClock(appState);
    }, 10000);
  }

  global.STRIDE_APP = {
    boot: boot,
    getState: function () { return appState; },
    getGlobal: function () { return appState.global || {}; },
    syncState: syncState,
    refresh: function () { syncState(STRIDE_BRIDGE.getAppState()); },
    openProfile: openProfile,
    returnToHome: returnToHome,
    setScreen: setScreen
  };

  global.render = onEngineRender;
  if (document.readyState === 'loading') {
    global.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
