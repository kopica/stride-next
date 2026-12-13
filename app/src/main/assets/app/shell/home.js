/* ===========================================================================
   STRIDE Next UI v2 — Start Screen (`Home` / Profile Selector).
   Displays saved people cards (+ optional Guest card), treadmill status pill,
   clock, and the Global Settings (⚙️) button.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    }
    return String(name || '?').trim().slice(0, 2).toUpperCase();
  }

  function hudShortLabel(hudId) {
    var def = global.STRIDE_HUDS && global.STRIDE_HUDS.get(hudId);
    if (def && def.nameKey) return t(def.nameKey).split(' ')[0];
    return hudId === 'pacer' ? 'Pacer' : 'Track';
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

  function render(container, appState) {
    if (!container) return;
    var g = appState.global || {};
    var profiles = appState.profiles || [];
    var allowGuest = g.allowGuest !== false;
    var pill = usbPillInfo(appState.usbState);
    var clockStr = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);

    container.innerHTML =
      '<div class="v2-topbar">' +
        '<div class="v2-top-left">' +
          '<div class="v2-clock" id="v2HomeClock">' + esc(clockStr) + '</div>' +
          '<div class="v2-brand">' + esc(t('app_title')) + '</div>' +
        '</div>' +
        '<div class="v2-top-right">' +
          '<div class="v2-pill ' + pill.cls + '" id="v2HomeUsb"><span class="v2-dot"></span><span>' + esc(pill.text) + '</span></div>' +
          '<button type="button" class="v2-btn pri" id="v2HomeSettings">\u2699 ' + esc(t('btn_settings')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="v2-home-body">' +
        '<div class="v2-home-head">' +
          '<h1>' + esc(t('home_title')) + '</h1>' +
          '<p>' + esc(t('home_sub')) + '</p>' +
        '</div>' +
        '<div class="v2-cards" id="v2HomeCards"></div>' +
        '<div class="v2-home-foot">' + esc(t('safety_clip_hint')) + '</div>' +
      '</div>';

    STRIDE_TOUCH.tap(document.getElementById('v2HomeSettings'), function () {
      if (global.STRIDE_GLOBAL_SETTINGS) global.STRIDE_GLOBAL_SETTINGS.open('people');
    });

    var cardsEl = document.getElementById('v2HomeCards');

    if (!profiles.length && !allowGuest) {
      cardsEl.innerHTML =
        '<div class="v2-empty">' +
          '<h2>' + esc(t('home_empty_title')) + '</h2>' +
          '<p>' + esc(t('home_empty_sub')) + '</p>' +
          '<button type="button" class="v2-btn pri" id="v2EmptyAdd">+ ' + esc(t('btn_add_person')) + '</button>' +
        '</div>';
      STRIDE_TOUCH.tap(document.getElementById('v2EmptyAdd'), function () {
        if (global.STRIDE_GLOBAL_SETTINGS) global.STRIDE_GLOBAL_SETTINGS.open('people');
      });
      return;
    }

    for (var i = 0; i < profiles.length; i++) {
      (function (p) {
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'v2-card';
        var hasHr = !!(p.hr && p.hr.address && p.hr.source !== 'grips');
        var unitTag = p.unitSystem === 'imperial' ? 'mph' : 'km/h';
        card.innerHTML =
          '<div class="v2-avatar" style="background:' + esc(p.color || '#39e0ff') + '">' + esc(initials(p.name)) + '</div>' +
          '<div class="v2-card-name">' + esc(p.name) + '</div>' +
          '<div class="v2-card-tags">' +
            '<span class="v2-tag">' + esc((p.language || 'fr').toUpperCase()) + '</span>' +
            '<span class="v2-tag">' + esc(unitTag) + '</span>' +
            '<span class="v2-tag">' + esc(hudShortLabel(p.hudId)) + '</span>' +
            (hasHr ? '<span class="v2-tag hr">\u2665 ' + esc(p.hr.name || 'BLE') + '</span>' : '') +
          '</div>';
        STRIDE_TOUCH.tap(card, function () {
          if (global.STRIDE_APP) global.STRIDE_APP.openProfile(p.id);
        });
        cardsEl.appendChild(card);
      })(profiles[i]);
    }

    if (allowGuest) {
      var gCard = document.createElement('button');
      gCard.type = 'button';
      gCard.className = 'v2-card guest';
      gCard.innerHTML =
        '<div class="v2-avatar" style="background:#7f92c4">?</div>' +
        '<div class="v2-card-name">' + esc(t('guest_name')) + '</div>' +
        '<div class="v2-card-tags">' +
          '<span class="v2-tag">' + esc(t('guest_badge')) + '</span>' +
        '</div>';
      STRIDE_TOUCH.tap(gCard, function () {
        if (global.STRIDE_APP) global.STRIDE_APP.openProfile(STRIDE_BRIDGE.GUEST_ID);
      });
      cardsEl.appendChild(gCard);
    }
  }

  function updateClock(appState) {
    var clk = document.getElementById('v2HomeClock');
    if (clk) {
      var g = (appState && appState.global) || {};
      clk.textContent = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);
    }
  }

  function updateUsb(usbState) {
    var el = document.getElementById('v2HomeUsb');
    if (!el) return;
    var pill = usbPillInfo(usbState);
    el.className = 'v2-pill ' + pill.cls;
    el.innerHTML = '<span class="v2-dot"></span><span>' + esc(pill.text) + '</span>';
  }

  global.STRIDE_HOME = {
    render: render,
    updateClock: updateClock,
    updateUsb: updateUsb
  };
})(window);
