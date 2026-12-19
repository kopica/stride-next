/* ===========================================================================
   STRIDE Next UI v2 — Global Safety Overlays (DMK, Sleep, Wake, Confirm).
   Always sits above every screen and HUD plugin so safety invariants never
   depend on which workout UI a person selected.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var dmkEl = null;
  var sleepEl = null;
  var wakeEl = null;
  var confirmEl = null;

  function nowMs() {
    return (global.performance && typeof global.performance.now === 'function')
      ? global.performance.now()
      : Date.now();
  }

  var sleeping = false;
  var lastActivityMs = nowMs();
  var sleepTimer = null;
  var wakePoll = null;
  var lastEngine = null;

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function ensureDom() {
    if (dmkEl) return;

    dmkEl = document.createElement('div');
    dmkEl.className = 'ov-full ov-dmk';
    dmkEl.id = 'v2DmkOverlay';
    document.body.appendChild(dmkEl);

    sleepEl = document.createElement('div');
    sleepEl.className = 'ov-full ov-sleep';
    sleepEl.id = 'v2SleepOverlay';
    document.body.appendChild(sleepEl);

    wakeEl = document.createElement('div');
    wakeEl.className = 'ov-full ov-wake';
    wakeEl.id = 'v2WakeOverlay';
    document.body.appendChild(wakeEl);

    confirmEl = document.createElement('div');
    confirmEl.className = 'ov-full ov-confirm';
    confirmEl.id = 'v2ConfirmOverlay';
    document.body.appendChild(confirmEl);

    sleepEl.addEventListener('touchstart', function (e) {
      e.preventDefault();
      e.stopPropagation();
      lastActivityMs = nowMs();
      if (sleeping) wakeFromSleep();
    }, { passive: false });
    sleepEl.addEventListener('mousedown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      lastActivityMs = nowMs();
      if (sleeping) wakeFromSleep();
    });

    // Track user activity in capture phase solely to reset idle timer
    var markActivity = function () {
      lastActivityMs = nowMs();
    };
    document.addEventListener('touchstart', markActivity, { capture: true, passive: true });
    document.addEventListener('mousedown', markActivity, { capture: true });
  }

  // ---- 1. DMK Safety Key Overlay ------------------------------------------
  var dmkOpen = false;
  var dmkLang = '';

  function renderDmk(state) {
    ensureDom();
    var isDmk = !!(state && state.dmk);
    if (!isDmk) {
      if (dmkOpen) {
        dmkOpen = false;
        dmkLang = '';
        dmkEl.classList.remove('open');
      }
      return;
    }
    if (sleeping) wakeFromSleep();
    if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.stopAllSteppers) {
      global.STRIDE_TOUCH.stopAllSteppers();
    }
    var curLang = (global.STRIDE_I18N && typeof global.STRIDE_I18N.lang === 'function')
      ? global.STRIDE_I18N.lang() : '';
    if (dmkOpen && dmkLang === curLang) return;
    dmkOpen = true;
    dmkLang = curLang;
    dmkEl.innerHTML =
      '<div class="ov-dmk-icon">!</div>' +
      '<h1>' + esc(t('safety_removed')) + '</h1>' +
      '<p>' + esc(t('safety_insert')) + '</p>' +
      '<div class="ov-actions">' +
        '<button type="button" class="v2-btn warn" id="v2AckDmk">' + esc(t('btn_key_back')) + '</button>' +
      '</div>';
    dmkEl.classList.add('open');
    var tapFn = STRIDE_TOUCH.tapInstant || STRIDE_TOUCH.tap;
    tapFn(document.getElementById('v2AckDmk'), function () {
      STRIDE_BRIDGE.ackDmk();
    });
  }

  // ---- 2. Idle Screen Sleep & Board Wake ----------------------------------
  var deepSleeping = false;

  function updateSleepClock() {
    if (!sleeping || deepSleeping || !sleepEl) return;
    var g = (global.STRIDE_APP && global.STRIDE_APP.getGlobal) ? global.STRIDE_APP.getGlobal() : {};
    var clk = sleepEl.querySelector('.ov-sleep-clock');
    if (clk) clk.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
  }

  function setDeepSleep(on) {
    deepSleeping = !!on;
    if (!sleepEl) return;
    if (deepSleeping) sleepEl.classList.add('deep');
    else sleepEl.classList.remove('deep');
    var kids = sleepEl.children;
    for (var i = 0; i < kids.length; i++) {
      kids[i].style.opacity = deepSleeping ? '0' : '';
    }
  }

  function enterSleep() {
    if (sleeping) return;
    ensureDom();
    // Close any open modals/dialogs cleanly before dimming the screen
    closeConfirm();
    if (global.STRIDE_KEYBOARD && global.STRIDE_KEYBOARD.close) global.STRIDE_KEYBOARD.close();
    if (global.STRIDE_GLOBAL_SETTINGS && global.STRIDE_GLOBAL_SETTINGS.close) global.STRIDE_GLOBAL_SETTINGS.close();
    if (global.STRIDE_PERSON_SETTINGS && global.STRIDE_PERSON_SETTINGS.close) global.STRIDE_PERSON_SETTINGS.close();
    sleeping = true;
    deepSleeping = false;
    STRIDE_BRIDGE.dim(true);
    var g = (global.STRIDE_APP && global.STRIDE_APP.getGlobal) ? global.STRIDE_APP.getGlobal() : {};
    sleepEl.innerHTML =
      '<div class="ov-sleep-clock">' + esc(global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false)) + '</div>' +
      '<div class="ov-sleep-hint">' + esc(t('tap_to_wake')) + '</div>';
    sleepEl.classList.add('open');
  }

  function wakeFromSleep() {
    if (!sleeping) return;
    sleeping = false;
    deepSleeping = false;
    lastActivityMs = nowMs();
    STRIDE_TOUCH.suppress(500);
    STRIDE_BRIDGE.dim(false);
    setDeepSleep(false);
    if (sleepEl) sleepEl.classList.remove('open');
    checkBoardWake();
  }

  function checkBoardWake(onDone) {
    ensureDom();
    var st = STRIDE_BRIDGE.wakeState();
    if (st === 'awake') {
      if (typeof onDone === 'function') onDone();
      return;
    }
    clearInterval(wakePoll);

    function finish() {
      clearInterval(wakePoll);
      wakePoll = null;
      wakeEl.classList.remove('open');
      wakeEl.innerHTML = '';
      if (typeof onDone === 'function') onDone();
    }

    function startWakePoll() {
      clearInterval(wakePoll);
      var startedAt = nowMs();
      wakePoll = setInterval(function () {
        var s = STRIDE_BRIDGE.wakeState();
        if (s === 'awake') {
          finish();
        } else if (s === 'unreachable') {
          clearInterval(wakePoll);
          wakePoll = null;
          drawWake('unreachable');
        } else if (s === 'asleep') {
          clearInterval(wakePoll);
          wakePoll = null;
          drawWake('asleep');
        } else if (nowMs() - startedAt > 12000) {
          clearInterval(wakePoll);
          wakePoll = null;
          drawWake('unreachable');
        }
      }, 300);
    }

    function drawWake(curState) {
      var h = curState === 'waking' ? t('sleep_waking_h')
        : (curState === 'unreachable' ? t('sleep_unreach_h') : t('sleep_asleep_h'));
      var p = curState === 'waking' ? t('sleep_waking_p')
        : (curState === 'unreachable' ? t('sleep_unreach_p') : t('sleep_asleep_p'));
      var btns = curState === 'waking' ? '' :
        '<div class="ov-actions">' +
          '<button type="button" class="v2-btn pri" id="v2WakeGo">' + esc(t('btn_wake')) + '</button>' +
          '<button type="button" class="v2-btn" id="v2WakeNo">' + esc(t('btn_not_now')) + '</button>' +
        '</div>';
      wakeEl.innerHTML = '<h1>' + esc(h) + '</h1><p>' + esc(p) + '</p>' + btns;
      wakeEl.classList.add('open');
      STRIDE_TOUCH.suppress(350);
      if (curState === 'waking') {
        startWakePoll();
        return;
      }
      var go = document.getElementById('v2WakeGo');
      var no = document.getElementById('v2WakeNo');
      if (go) {
        STRIDE_TOUCH.tap(go, function () {
          STRIDE_BRIDGE.wakeBoard();
          drawWake('waking');
        });
      }
      if (no) STRIDE_TOUCH.tap(no, finish);
    }

    drawWake(st);
  }

  function startSleepMonitor() {
    if (sleepTimer) return;
    sleepTimer = setInterval(function () {
      if (sleeping) {
        updateSleepClock();
        return;
      }
      var g = (global.STRIDE_APP && global.STRIDE_APP.getGlobal) ? global.STRIDE_APP.getGlobal() : {};
      var mins = Number(g.sleepMin);
      if (!mins || mins <= 0) return;
      var activeMode = lastEngine && (lastEngine.mode === 'warmup' || lastEngine.mode === 'running' || lastEngine.mode === 'paused' || lastEngine.mode === 'cooldown');
      if (lastEngine && (activeMode || lastEngine.dmk)) return;
      if (global.STRIDE_LAB && global.STRIDE_LAB.active && global.STRIDE_LAB.active()) return;
      if (nowMs() - lastActivityMs >= mins * 60000) {
        enterSleep();
      }
    }, 5000);
  }

  // ---- 3. Reusable Confirmation Dialog ------------------------------------
  function closeConfirm() {
    if (!confirmEl) return;
    confirmEl.classList.remove('open');
    confirmEl.innerHTML = '';
  }

  function confirmDialog(message, onConfirm, isDanger) {
    ensureDom();
    confirmEl.innerHTML =
      '<div class="ov-dialog">' +
        '<p>' + esc(message) + '</p>' +
        '<div class="ov-actions">' +
          '<button type="button" class="v2-btn" id="v2ConfNo">' + esc(t('btn_cancel')) + '</button>' +
          '<button type="button" class="v2-btn ' + (isDanger ? 'warn' : 'pri') + '" id="v2ConfYes">' + esc(t('btn_confirm')) + '</button>' +
        '</div>' +
      '</div>';
    confirmEl.classList.add('open');
    STRIDE_TOUCH.tap(document.getElementById('v2ConfNo'), closeConfirm);
    STRIDE_TOUCH.tap(document.getElementById('v2ConfYes'), function () {
      closeConfirm();
      if (typeof onConfirm === 'function') onConfirm();
    });
  }

  function onEngineState(state) {
    lastEngine = state;
    renderDmk(state);
    startSleepMonitor();
  }

  global.STRIDE_OVERLAYS = {
    onEngineState: onEngineState,
    confirm: confirmDialog,
    closeConfirm: closeConfirm,
    checkBoardWake: checkBoardWake,
    setDeepSleep: setDeepSleep,
    wakeFromSleep: wakeFromSleep,
    resetIdle: function () { lastActivityMs = nowMs(); }
  };
})(window);
