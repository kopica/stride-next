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

  function startOfDayMs(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function formatDayLabel(ts) {
    var now = new Date();
    var todayMs = startOfDayMs(now);
    var d = new Date(ts);
    var dayMs = startOfDayMs(d);
    var diffDays = Math.round((todayMs - dayMs) / 86400000);
    if (diffDays === 0) return t('hub_today');
    if (diffDays === 1) return t('hub_yesterday');
    var days = t('hub_days_long').split(',');
    return days[d.getDay()] || d.toDateString();
  }

  function formatTotalDuration(totalSec) {
    var mins = Math.round((totalSec || 0) / 60);
    if (mins < 60) return mins + ' min';
    var h = Math.floor(mins / 60);
    var m = mins % 60;
    return h + 'h ' + (m < 10 ? '0' : '') + m + 'm';
  }

  function buildWeekHtml(profile) {
    var now = new Date();
    var dow = (now.getDay() + 6) % 7; // 0 = Monday .. 6 = Sunday
    // Use local calendar dates instead of 86400000ms offsets so DST 23h/25h days stay exact
    var mondayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow).getTime();
    var sundayEndMs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow + 7).getTime();
    var history = (profile && profile.history) || [];

    var weekSessions = [];
    var dayDone = [false, false, false, false, false, false, false];
    var totalSec = 0;
    var totalDistM = 0;

    for (var i = 0; i < history.length; i++) {
      var s = history[i];
      if (!s || !s.timestampMs) continue;
      if (s.timestampMs >= mondayMs && s.timestampMs < sundayEndMs) {
        weekSessions.push(s);
        totalSec += (s.durationSec || 0);
        totalDistM += (s.distanceM || 0);
        var idx = Math.round((startOfDayMs(new Date(s.timestampMs)) - mondayMs) / 86400000);
        if (idx >= 0 && idx < 7) dayDone[idx] = true;
      }
    }

    var count = weekSessions.length;
    var countTxt = count === 1 ? t('hub_session_one') : t('hub_session_many', { n: count });
    var distObj = STRIDE_UNITS.distance(totalDistM, profile);
    var summaryTxt = count > 0
      ? (countTxt + ' \u00b7 ' + distObj.value + ' ' + distObj.unit + ' \u00b7 ' + formatTotalDuration(totalSec))
      : t('hub_week_empty');

    var dayLabels = t('hub_days_short').split(',');
    var ringsHtml = '';
    var checkSvg = global.STRIDE_ICONS.CHECK_SVG;
    for (var d = 0; d < 7; d++) {
      var cls = 'hub-day' + (dayDone[d] ? ' done' : '') + (d === dow ? ' today' : '');
      ringsHtml +=
        '<div class="' + cls + '">' +
          '<div class="hub-day-lbl">' + esc(dayLabels[d] || '') + '</div>' +
          '<div class="hub-day-ring">' + (dayDone[d] ? checkSvg : '') + '</div>' +
        '</div>';
    }

    var listHtml = '';
    var maxShow = Math.min(3, weekSessions.length);
    for (var j = 0; j < maxShow; j++) {
      var item = weekSessions[j];
      var dItem = STRIDE_UNITS.distance(item.distanceM || 0, profile);
      var mins = Math.max(1, Math.round((item.durationSec || 0) / 60));
      listHtml +=
        '<div class="hub-week-row">' +
          '<span>' + esc(formatDayLabel(item.timestampMs)) + ' \u00b7 ' + esc(t('hub_mode_free')) + '</span>' +
          '<span class="hub-week-val">' + esc(dItem.value + ' ' + dItem.unit + ' \u00b7 ' + mins + ' min') + '</span>' +
        '</div>';
    }

    return '' +
      '<div class="hub-card hub-week-card">' +
        '<div class="hub-week-head">' +
          '<div>' +
            '<div class="hub-week-title">' + esc(t('hub_week_title')) + '</div>' +
            '<div class="hub-week-sub">' + esc(summaryTxt) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="hub-week-days">' + ringsHtml + '</div>' +
        (listHtml ? '<div class="hub-week-list">' + listHtml + '</div>' : '') +
      '</div>';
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
    var pill = global.STRIDE_UI.usbPillInfo(appState && appState.usbState);

    var w = profile.workout || {};
    var wMin = w.warmupMin != null ? w.warmupMin : 2;
    var wKph = w.warmupKph != null ? w.warmupKph : 3.0;

    var startHint = wMin > 0
      ? t('hub_start_hint', { warmup: wMin, speed: STRIDE_UNITS.speedLabel(wKph, profile) })
      : t('hub_start_hint_no_warmup');

    var weekHtml = '';
    if (!profile.isGuest) {
      try { weekHtml = buildWeekHtml(profile); } catch (e) { weekHtml = ''; }
    }

    container.innerHTML =
      '<div class="v2-topbar">' +
        '<div class="v2-top-left">' +
          '<button type="button" class="v2-btn hub-back-btn" id="v2HubBack">' + esc(t('hub_switch_person')) + '</button>' +
        '</div>' +
        '<div class="v2-clock v2-clock-center" id="v2HubClock">' + esc(clockStr) + '</div>' +
        '<div class="v2-top-right">' +
          '<div class="v2-pill ' + (pill ? pill.cls : '') + '" id="v2HubUsb" style="display:' + (pill ? 'inline-flex' : 'none') + '">' +
            (pill ? '<span class="v2-dot"></span><span>' + esc(pill.text) + '</span>' : '') +
          '</div>' +
          '<button type="button" class="v2-btn pri" id="v2HubSettings">\u2699 ' + esc(t('hub_my_settings')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="hub-body">' +
        '<div class="hub-left">' +
          '<div class="hub-id-row">' +
            '<div class="v2-avatar hub-avatar" style="background:' + esc(profile.color || '#39e0ff') + '">' +
              (profile.isGuest
                ? global.STRIDE_ICONS.guestSvg(42)
                : global.STRIDE_ICONS.avatarContent(profile, 44)) +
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
          '<div class="hub-start-hint">' + esc(startHint) + ' \u00b7 ' + esc(t('safety_clip_hint')) + '</div>' +
          '<div class="hub-modes">' +
            '<div class="hub-mode-pill on">' + esc(t('hub_mode_free')) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="hub-right">' +
          weekHtml +
          '<button type="button" class="hub-card hub-hr-card" id="v2HubHrCard">' +
            '<div class="hub-card-k">\u2665 ' + esc(t('hub_chip_hr')) + '</div>' +
            '<div class="hub-hr-row">' +
              '<div class="hub-hr-status"></div>' +
              '<div class="hub-hr-right"></div>' +
            '</div>' +
          '</button>' +
        '</div>' +
      '</div>';

    STRIDE_TOUCH.tap(document.getElementById('v2HubBack'), function () {
      stopPolling();
      if (global.STRIDE_APP) global.STRIDE_APP.returnToHome();
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubStart'), global.STRIDE_UI.launchWorkout);
    STRIDE_TOUCH.tap(document.getElementById('v2HubSettings'), function () {
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'hud');
    });
    STRIDE_TOUCH.tap(document.getElementById('v2HubHrCard'), function () {
      var st = STRIDE_BRIDGE.hrStatusForProfile(profile.id) || {};
      if (st.address && st.source !== 'grips' && !st.connected && STRIDE_BRIDGE.hrReconnect) {
        STRIDE_BRIDGE.hrReconnect(profile.id);
      }
      if (global.STRIDE_PERSON_SETTINGS) global.STRIDE_PERSON_SETTINGS.open(profile.id, 'hr');
    });

    refreshHrCard(profile.id);
    hrPoll = setInterval(function () {
      if (currentProfileId) refreshHrCard(currentProfileId);
    }, 1500);
  }

  global.STRIDE_HUB = {
    render: render,
    stopPolling: stopPolling,
    updateClock: function (appState) { global.STRIDE_UI.updateClockEl('v2HubClock', appState); },
    updateUsb: function (usbState) { global.STRIDE_UI.updateUsbEl('v2HubUsb', usbState); }
  };
})(window);
