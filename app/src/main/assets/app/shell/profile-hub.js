/* ===========================================================================
   STRIDE Next UI v2 — Personal Space (`Profile Hub`).
   Displayed right after choosing a person on the Start Screen:
   - Switches immediately into the person's own language and units
   - Displays live connection status of THEIR personal BLE heart-rate monitor
   - 1-tap giant Start Workout button + quick access to THEIR exclusive settings
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var hrPoll = null;
  var currentProfileId = null;

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    return String(name || '?').trim().slice(0, 2).toUpperCase();
  }

  function usbPillInfo(usbState) {
    if (global.STRIDE_BRIDGE && global.STRIDE_BRIDGE.isSimulated) {
      return { cls: 'ok', text: t('usb_sim') };
    }
    if (usbState === 'CONNECTED') return { cls: 'ok', text: t('usb_connected') };
    if (usbState === 'NEED_PERMISSION') return { cls: 'warn', text: t('usb_permission') };
    if (usbState === 'OPEN_FAILED') return { cls: 'err', text: t('usb_failed') };
    if (usbState === 'RELEASED') return { cls: 'warn', text: t('usb_released') };
    return { cls: 'warn', text: t('usb_waiting') };
  }

  function hudLabel(hudId) {
    var def = global.STRIDE_HUDS && global.STRIDE_HUDS.get(hudId);
    if (def && def.nameKey) return t(def.nameKey);
    return hudId === 'pacer' ? t('hud_pacer_name') : t('hud_track_name');
  }

  function stopPolling() {
    if (hrPoll) {
      clearInterval(hrPoll);
      hrPoll = null;
    }
    currentProfileId = null;
  }

  function refreshHrCard(profileId) {
    var card = document.getElementById('v2HubHrCard');
    if (!card || !profileId) return;
    var st = STRIDE_BRIDGE.hrStatusForProfile(profileId) || {};
    var dotCls = '';
    var title = '';
    var sub = '';
    var bpmHtml = '';

    if (st.source === 'grips') {
      dotCls = 'warn';
      title = t('hub_hr_grips');
      sub = t('hr_grips');
    } else if (st.address) {
      title = st.name || st.address;
      if (st.connected) {
        dotCls = 'ok';
        sub = t('hub_hr_connected') + (st.battery >= 0 ? ' · ' + st.battery + '%' : '');
        if (st.bpm > 0) {
          bpmHtml = '<div class="hub-hr-bpm">' + esc(st.bpm) + ' <small>bpm</small></div>';
        }
      } else {
        dotCls = 'warn';
        sub = t('hub_hr_searching');
      }
    } else {
      dotCls = '';
      title = t('hub_hr_none');
      sub = st.source === 'strap' ? t('hr_strap') : t('hr_auto');
    }

    var badgeEl = card.querySelector('.hub-hr-status');
    var bpmBox = card.querySelector('.hub-hr-right');
    if (badgeEl) {
      badgeEl.innerHTML =
        '<div class="hub-hr-title"><span class="v2-dot ' + dotCls + '"></span>' + esc(title) + '</div>' +
        '<div class="hub-hr-sub">' + esc(sub) + '</div>';
    }
    if (bpmBox) {
      bpmBox.innerHTML = bpmHtml || '<div class="hub-hr-arrow">\u203a</div>';
    }
  }

  function render(container, profile, appState) {
    if (!container || !profile) return;
    stopPolling();
    currentProfileId = profile.id;

    var g = (appState && appState.global) || {};
    var displayName = profile.isGuest ? t('guest_name') : profile.name;
    var clockStr = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    var pill = usbPillInfo(appState && appState.usbState);

    var w = profile.workout || {};
    var wMin = w.warmupMin != null ? w.warmupMin : 2;
    var wKph = w.warmupKph != null ? w.warmupKph : 3.0;
    var cdMin = w.cooldownMin != null ? w.cooldownMin : 2;

    var startHint = wMin > 0
      ? t('hub_start_hint', { warmup: wMin, speed: STRIDE_UNITS.speedLabel(wKph, profile) })
      : t('hub_start_hint_no_warmup');

    var workoutChipVal = (wMin > 0 ? (wMin + ' min @ ' + STRIDE_UNITS.speedLabel(wKph, profile)) : '0 min') +
      ' · ' + cdMin + ' min';
    var langLabel = profile.language === 'en' ? 'English' : 'Fran\u00e7ais';

    container.innerHTML =
      '<div class="v2-topbar">' +
        '<div class="v2-top-left">' +
          '<button type="button" class="v2-btn" id="v2HubBack">' + esc(t('hub_switch_person')) + '</button>' +
          '<div class="v2-clock" id="v2HubClock" style="margin-left:22px">' + esc(clockStr) + '</div>' +
        '</div>' +
        '<div class="v2-top-right">' +
          '<div class="v2-pill ' + pill.cls + '" id="v2HubUsb"><span class="v2-dot"></span><span>' + esc(pill.text) + '</span></div>' +
          '<button type="button" class="v2-btn pri" id="v2HubSettings">\u2699 ' + esc(t('hub_my_settings')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="hub-body">' +
        '<div class="hub-left">' +
          '<div class="hub-id-row">' +
            '<div class="v2-avatar hub-avatar" style="background:' + esc(profile.color || '#39e0ff') + '">' +
              esc(profile.isGuest ? '?' : initials(displayName)) +
            '</div>' +
            '<div class="hub-greet-box">' +
              '<h1>' + esc(STRIDE_I18N.greeting(displayName)) + '</h1>' +
              '<p>' + esc(t('hub_ready')) + '</p>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="v2-btn good hub-start-btn" id="v2HubStart">' +
            '<span class="hub-play">\u25b6</span>' +
            '<span>' + esc(t('hub_start_btn')) + '</span>' +
          '</button>' +
          '<div class="hub-start-hint">' + esc(startHint) + '</div>' +
          '<div class="hub-safety">' + esc(t('safety_clip_hint')) + '</div>' +
        '</div>' +
        '<div class="hub-right">' +
          '<button type="button" class="hub-card hub-hr-card" id="v2HubHrCard">' +
            '<div class="hub-card-k">\u2665 ' + esc(t('hub_chip_hr')) + '</div>' +
            '<div class="hub-hr-row">' +
              '<div class="hub-hr-status"></div>' +
              '<div class="hub-hr-right"></div>' +
            '</div>' +
          '</button>' +
          '<button type="button" class="hub-card" id="v2HubChipUi">' +
            '<div class="hub-card-k">' + esc(t('hub_chip_ui')) + '</div>' +
            '<div class="hub-card-v">' + esc(hudLabel(profile.hudId)) + '</div>' +
          '</button>' +
          '<div class="hub-two-col">' +
            '<button type="button" class="hub-card hub-half" id="v2HubChipUnits">' +
              '<div class="hub-card-k">' + esc(t('hub_chip_units')) + '</div>' +
              '<div class="hub-card-v">' + esc(STRIDE_UNITS.unitBadge(profile)) + '</div>' +
            '</button>' +
            '<button type="button" class="hub-card hub-half" id="v2HubChipLang">' +
              '<div class="hub-card-k">' + esc(t('hub_chip_lang')) + '</div>' +
              '<div class="hub-card-v">' + esc(langLabel) + '</div>' +
            '</button>' +
          '</div>' +
          '<button type="button" class="hub-card" id="v2HubChipWorkout">' +
            '<div class="hub-card-k">' + esc(t('ps_tab_workout')) + '</div>' +
            '<div class="hub-card-v">' + esc(workoutChipVal) + '</div>' +
          '</button>' +
        '</div>' +
      '</div>';

    STRIDE_TOUCH.tap(document.getElementById('v2HubBack'), function () {
      stopPolling();
      if (global.STRIDE_APP) global.STRIDE_APP.returnToHome();
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubStart'), function () {
      STRIDE_BRIDGE.startWorkout();
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubSettings'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'display');
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubHrCard'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'hr');
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubChipUi'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'display');
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubChipUnits'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'units');
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubChipLang'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'display');
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubChipWorkout'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'workout');
    });

    refreshHrCard(profile.id);
    hrPoll = setInterval(function () {
      if (currentProfileId) refreshHrCard(currentProfileId);
    }, 1500);
  }

  function updateClock(appState) {
    var clk = document.getElementById('v2HubClock');
    if (clk) {
      var g = (appState && appState.global) || {};
      clk.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    }
  }

  function updateUsb(usbState) {
    var el = document.getElementById('v2HubUsb');
    if (!el) return;
    var pill = usbPillInfo(usbState);
    el.className = 'v2-pill ' + pill.cls;
    el.innerHTML = '<span class="v2-dot"></span><span>' + esc(pill.text) + '</span>';
  }

  global.STRIDE_HUB = {
    render: render,
    stopPolling: stopPolling,
    updateClock: updateClock,
    updateUsb: updateUsb
  };
})(window);
