/* ===========================================================================
   STRIDE Next UI v2 — Workout Summary Screen (`STRIDE_SUMMARY`).
   Displays workout totals & averages in the active person's own language
   and exclusive unit system (Metric or Imperial).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    return String(name || '?').trim().slice(0, 2).toUpperCase();
  }

  function render(container, rawState, profile, appState) {
    if (!container) return;
    var p = profile || { name: 'Guest', color: '#39e0ff', isGuest: true, language: 'fr', unitSystem: 'metric' };
    var s = global.STRIDE_HUD_COMMON ? global.STRIDE_HUD_COMMON.normalize(rawState) : {};
    var displayName = p.isGuest ? t('guest_name') : p.name;
    var dist = STRIDE_UNITS.distance(s.distanceM || 0, p);
    var spdUnit = STRIDE_UNITS.speedUnit(p);
    var avgSpd = STRIDE_UNITS.speedNumber(s.avgSpeedKph || 0, p);
    var maxSpd = STRIDE_UNITS.speedNumber(s.maxSpeedKph || 0, p);

    var cards = [
      { k: t('summary_time'), v: STRIDE_UNITS.mmss(s.elapsedSec || 0), u: '' },
      { k: t('summary_distance'), v: dist.value, u: dist.unit },
      { k: t('summary_calories'), v: STRIDE_UNITS.formatInt(s.caloriesKcal || 0, p.language), u: 'kcal' },
      { k: t('summary_avg_speed'), v: avgSpd, u: spdUnit },
      { k: t('summary_max_speed'), v: maxSpd, u: spdUnit },
      { k: t('summary_avg_incline'), v: (s.avgInclinePct || 0).toFixed(1), u: '%' }
    ];
    if (s.avgPulseBpm > 0 || s.maxPulseBpm > 0) {
      cards.push({
        k: t('summary_avg_hr') + ' / ' + t('summary_max_hr'),
        v: (s.avgPulseBpm || '--') + ' / ' + (s.maxPulseBpm || '--'),
        u: 'bpm'
      });
    }

    var cardsHtml = '';
    for (var i = 0; i < cards.length; i++) {
      cardsHtml +=
        '<div class="sum-card">' +
          '<div class="sum-card-k">' + esc(cards[i].k) + '</div>' +
          '<div class="sum-card-v">' + esc(cards[i].v) + (cards[i].u ? '<small>' + esc(cards[i].u) + '</small>' : '') + '</div>' +
        '</div>';
    }

    container.innerHTML =
      '<div class="sum-wrap">' +
        '<div class="sum-head">' +
          '<div class="v2-avatar hub-avatar" style="background:' + esc(p.color || '#39e0ff') + ';color:#ffffff;margin-right:22px;margin-bottom:0">' +
            (p.isGuest
              ? (global.STRIDE_ICONS ? global.STRIDE_ICONS.guestSvg(42) : '?')
              : (global.STRIDE_ICONS ? global.STRIDE_ICONS.avatarContent(p, 44) : esc(initials(displayName)))) +
          '</div>' +
          '<div>' +
            '<h1>' + esc(t('summary_title', { name: displayName })) + '</h1>' +
            '<p>' + esc(t('summary_sub')) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="sum-grid">' + cardsHtml + '</div>' +
        '<div class="sum-actions">' +
          '<button type="button" class="v2-btn pri" id="sumBtnHub">' + esc(t('btn_back_hub')) + '</button>' +
          '<button type="button" class="v2-btn" id="sumBtnHome">' + esc(t('btn_back_home')) + '</button>' +
        '</div>' +
      '</div>';

    STRIDE_TOUCH.tap(document.getElementById('sumBtnHub'), function () {
      STRIDE_BRIDGE.home();
      if (global.STRIDE_APP) {
        var st = global.STRIDE_APP.getState();
        global.STRIDE_APP.setScreen(st && st.activeProfile ? 'hub' : 'home');
      }
    });
    STRIDE_TOUCH.tap(document.getElementById('sumBtnHome'), function () {
      STRIDE_BRIDGE.home();
      if (global.STRIDE_APP) global.STRIDE_APP.returnToHome();
    });
  }

  global.STRIDE_SUMMARY = { render: render };
})(window);
