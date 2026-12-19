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

  var GEAR_SVG =
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="3"></circle>' +
      '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>' +
    '</svg>';

  function usbPillInfo(usbState) {
    if (global.STRIDE_BRIDGE && global.STRIDE_BRIDGE.isSimulated) return null;
    if (usbState === 'CONNECTED') return null;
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
          '<div class="v2-brand" style="margin-left:0">' + esc(t('app_title')) + '</div>' +
        '</div>' +
        '<div class="v2-clock v2-clock-center" id="v2HomeClock">' + esc(clockStr) + '</div>' +
        '<div class="v2-top-right">' +
          '<div class="v2-pill ' + (pill ? pill.cls : '') + '" id="v2HomeUsb" style="display:' + (pill ? 'inline-flex' : 'none') + '">' +
            (pill ? '<span class="v2-dot"></span><span>' + esc(pill.text) + '</span>' : '') +
          '</div>' +
          '<button type="button" class="v2-btn v2-home-gear" id="v2HomeSettings" aria-label="' + esc(t('btn_settings')) + '">' + GEAR_SVG + '</button>' +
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
        var avHtml = global.STRIDE_ICONS
          ? global.STRIDE_ICONS.avatarContent(p, 58)
          : esc(initials(p.name));
        card.innerHTML =
          '<div class="v2-avatar" style="background:' + esc(p.color || '#39e0ff') + '">' + avHtml + '</div>' +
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
      var guestAv = global.STRIDE_ICONS ? global.STRIDE_ICONS.guestSvg(58) : '?';
      gCard.innerHTML =
        '<div class="v2-avatar guest-av">' + guestAv + '</div>' +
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
    if (!pill) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    el.style.display = 'inline-flex';
    el.className = 'v2-pill ' + pill.cls;
    el.innerHTML = '<span class="v2-dot"></span><span>' + esc(pill.text) + '</span>';
  }

  global.STRIDE_HOME = {
    render: render,
    updateClock: updateClock,
    updateUsb: updateUsb
  };
})(window);
