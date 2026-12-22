/* ===========================================================================
   STRIDE Next UI v2 — Start Screen (`Home` / Profile Selector).
   Displays saved people cards (+ optional Guest card), treadmill status pill,
   clock, and the Global Settings button.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function render(container, appState) {
    if (!container) return;
    var g = appState.global || {};
    var profiles = appState.profiles || [];
    var allowGuest = g.allowGuest !== false;
    var pill = global.STRIDE_UI.usbPillInfo(appState.usbState);
    var clockStr = global.STRIDE_I18N.formatClock(new Date(), g.clock24h !== false);

    container.innerHTML =
      '<div class="v2-topbar">' +
        '<div class="v2-top-left">' +
          '<div class="v2-brand">' + esc(t('app_title')) + '</div>' +
        '</div>' +
        '<div class="v2-clock v2-clock-center" id="v2HomeClock">' + esc(clockStr) + '</div>' +
        '<div class="v2-top-right">' +
          '<div class="v2-pill ' + (pill ? pill.cls : '') + '" id="v2HomeUsb" style="display:' + (pill ? 'inline-flex' : 'none') + '">' +
            (pill ? '<span class="v2-dot"></span><span>' + esc(pill.text) + '</span>' : '') +
          '</div>' +
          '<button type="button" class="v2-btn v2-home-gear" id="v2HomeSettings" aria-label="' + esc(t('btn_settings')) + '">' + global.STRIDE_ICONS.GEAR_SVG + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="v2-home-body">' +
        '<div class="v2-home-head">' +
          '<h1>' + esc(t('home_title')) + '</h1>' +
          '<p>' + esc(t('home_sub')) + '</p>' +
        '</div>' +
        '<div class="v2-cards" id="v2HomeCards"></div>' +
      '</div>';

    STRIDE_TOUCH.tap(document.getElementById('v2HomeSettings'), function () {
      if (global.STRIDE_GLOBAL_SETTINGS) global.STRIDE_GLOBAL_SETTINGS.open('people');
    });

    var cardsEl = document.getElementById('v2HomeCards');

    for (var i = 0; i < profiles.length; i++) {
      (function (p) {
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'v2-card';
        card.innerHTML =
          '<div class="v2-avatar" style="background:' + esc(p.color || '#39e0ff') + '">' +
            global.STRIDE_ICONS.avatarContent(p, 58) +
          '</div>' +
          '<div class="v2-card-name">' + esc(p.name) + '</div>';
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
        '<div class="v2-avatar guest-av">' + global.STRIDE_ICONS.guestSvg(58) + '</div>' +
        '<div class="v2-card-name">' + esc(t('guest_name')) + '</div>';
      STRIDE_TOUCH.tap(gCard, function () {
        if (global.STRIDE_APP) global.STRIDE_APP.openProfile(STRIDE_BRIDGE.GUEST_ID);
      });
      cardsEl.appendChild(gCard);
    }

    var addCard = document.createElement('button');
    addCard.type = 'button';
    addCard.className = 'v2-card add';
    var addLabel = t('btn_add_person');
    addLabel = addLabel.charAt(0).toUpperCase() + addLabel.slice(1).toLowerCase();
    addCard.innerHTML =
      '<div class="v2-avatar add-av">+</div>' +
      '<div class="v2-card-name">' + esc(addLabel) + '</div>';
    STRIDE_TOUCH.tap(addCard, function () {
      if (global.STRIDE_GLOBAL_SETTINGS && global.STRIDE_GLOBAL_SETTINGS.openAddPerson) {
        global.STRIDE_GLOBAL_SETTINGS.openAddPerson();
      } else if (global.STRIDE_GLOBAL_SETTINGS) {
        global.STRIDE_GLOBAL_SETTINGS.open('people');
      }
    });
    cardsEl.appendChild(addCard);
  }

  global.STRIDE_HOME = {
    render: render,
    updateClock: function (appState) { global.STRIDE_UI.updateClockEl('v2HomeClock', appState); },
    updateUsb: function (usbState) { global.STRIDE_UI.updateUsbEl('v2HomeUsb', usbState); }
  };
})(window);
