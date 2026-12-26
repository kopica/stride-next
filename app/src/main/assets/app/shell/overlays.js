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
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.nowMs) return global.STRIDE_UTIL.nowMs();
    return (global.STRIDE_TOUCH && global.STRIDE_TOUCH.nowMs)
      ? global.STRIDE_TOUCH.nowMs()
      : Date.now();
  }

  var sleeping = false;
  var lastActivityMs = nowMs();
  var sleepTimer = null;
  var wakePoll = null;
  var lastEngine = null;

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }
  function isActiveWorkoutState(state) {
    return !!(state && (state.mode === 'warmup' || state.mode === 'running' || state.mode === 'paused' || state.mode === 'cooldown'));
  }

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
      if (sleeping) wakeFromSleep(true);
    }, { passive: false });
    sleepEl.addEventListener('mousedown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      lastActivityMs = nowMs();
      if (sleeping) wakeFromSleep(true);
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
    if (sleeping) wakeFromSleep(true, true);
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
    if (on && !sleeping) return;
    deepSleeping = !!on;
    if (!sleepEl) return;
    if (deepSleeping) sleepEl.classList.add('deep');
    else sleepEl.classList.remove('deep');
    var kids = sleepEl.children;
    for (var i = 0; i < kids.length; i++) {
      kids[i].style.opacity = deepSleeping ? '0' : '';
    }
  }

  function closeWake() {
    clearInterval(wakePoll);
    wakePoll = null;
    if (!wakeEl) return;
    wakeEl.classList.remove('open');
    wakeEl.innerHTML = '';
  }

  function enterSleep() {
    if (sleeping) return;
    if (lastEngine && (isActiveWorkoutState(lastEngine) || lastEngine.dmk)) return;
    ensureDom();
    // Close any open modals/dialogs cleanly before dimming the screen
    closeConfirm();
    closeWake();
    if (global.STRIDE_KEYBOARD && global.STRIDE_KEYBOARD.close) global.STRIDE_KEYBOARD.close();
    if (global.STRIDE_GLOBAL_SETTINGS && global.STRIDE_GLOBAL_SETTINGS.close) global.STRIDE_GLOBAL_SETTINGS.close(true);
    if (global.STRIDE_PERSON_SETTINGS && global.STRIDE_PERSON_SETTINGS.close) global.STRIDE_PERSON_SETTINGS.close(true);
    sleeping = true;
    deepSleeping = false;
    STRIDE_BRIDGE.dim(true);
    var g = (global.STRIDE_APP && global.STRIDE_APP.getGlobal) ? global.STRIDE_APP.getGlobal() : {};
    sleepEl.innerHTML =
      '<div class="ov-sleep-clock">' + esc(global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false)) + '</div>' +
      '<div class="ov-sleep-hint">' + esc(t('tap_to_wake')) + '</div>';
    sleepEl.classList.add('open');
  }

  function wakeFromSleep(skipBoardCheck, noSuppress) {
    if (!sleeping) return;
    sleeping = false;
    deepSleeping = false;
    lastActivityMs = nowMs();
    if (!noSuppress) STRIDE_TOUCH.suppress(500);
    STRIDE_BRIDGE.dim(false);
    setDeepSleep(false);
    if (sleepEl) sleepEl.classList.remove('open');
    if (!skipBoardCheck) checkBoardWake();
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
      if ((lastEngine && (isActiveWorkoutState(lastEngine) || lastEngine.dmk)) ||
          (global.STRIDE_LAB && global.STRIDE_LAB.active && global.STRIDE_LAB.active())) {
        // Keep idle timer fresh during console-controlled workouts, DMK, or lab runs
        // so the Summary screen never sleeps immediately upon workout completion.
        lastActivityMs = nowMs();
        return;
      }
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
    if (sleeping && (isActiveWorkoutState(state) || (state && state.dmk))) {
      wakeFromSleep(true, true);
    }
    renderDmk(state);
    startSleepMonitor();
  }

  global.STRIDE_OVERLAYS = {
    onEngineState: onEngineState,
    confirm: confirmDialog,
    closeConfirm: closeConfirm,
    closeWake: closeWake,
    checkBoardWake: checkBoardWake,
    setDeepSleep: setDeepSleep,
    wakeFromSleep: wakeFromSleep
  };

  // ---- Shared Shell UI helpers (deduplicated across Home / Hub / Settings) -
  function segRow(box, label, desc, current, options, onPick) {
    var row = document.createElement('div');
    row.className = 'sx-row';
    var left = document.createElement('div');
    left.innerHTML = '<div class="sx-rl">' + esc(label) + '</div>' +
      (desc ? '<div class="sx-rd">' + esc(desc) + '</div>' : '');
    var right = document.createElement('div');
    right.className = 'sx-seg';
    for (var i = 0; i < options.length; i++) {
      (function (opt) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'sx-btn' + (String(current) === String(opt[0]) ? ' on' : '');
        b.textContent = opt[1];
        STRIDE_TOUCH.tap(b, function () { onPick(opt[0]); });
        right.appendChild(b);
      })(options[i]);
    }
    row.appendChild(left);
    row.appendChild(right);
    box.appendChild(row);
  }

  function usbPillInfo(usbState) {
    if (global.STRIDE_BRIDGE && global.STRIDE_BRIDGE.isSimulated) return null;
    if (usbState === 'CONNECTED') return null;
    if (usbState === 'NEED_PERMISSION') return { cls: 'warn', text: t('usb_permission') };
    if (usbState === 'OPEN_FAILED') return { cls: 'err', text: t('usb_failed') };
    if (usbState === 'RELEASED') return { cls: 'warn', text: t('usb_released') };
    return { cls: 'warn', text: t('usb_waiting') };
  }

  function updateClockEl(elId, appState) {
    var clk = document.getElementById(elId);
    if (clk) {
      var g = (appState && appState.global) || {};
      clk.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    }
  }

  function updateUsbEl(elId, usbState) {
    var el = document.getElementById(elId);
    if (!el) return;
    var pill = usbPillInfo(usbState);
    if (!pill) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    el.style.display = 'inline-flex';
    el.className = 'v2-pill ' + pill.cls;
    el.innerHTML = '<span class="v2-dot"></span><span>' + esc(pill.text) + '</span>';
  }

  function launchWorkout() {
    if (STRIDE_BRIDGE.wakeState() !== 'awake') {
      checkBoardWake(function () {
        if (STRIDE_BRIDGE.wakeState() === 'awake') STRIDE_BRIDGE.startWorkout();
      });
      return;
    }
    STRIDE_BRIDGE.startWorkout();
  }

  global.STRIDE_UI = {
    segRow: segRow,
    usbPillInfo: usbPillInfo,
    updateClockEl: updateClockEl,
    updateUsbEl: updateUsbEl,
    launchWorkout: launchWorkout
  };
})(window);
