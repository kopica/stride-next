/* ===========================================================================
   STRIDE Next UI v2 — Exclusive Per-Person Settings Modal (`STRIDE_PERSON_SETTINGS`).
   Strictly scoped to one person (`profileId`):
   - Tab 1 (`hud`)     : Dedicated navigable workout display picker (Track / Pacer /
                         future plugins) with arrows, swipe & quick-jump strip
   - Tab 2 (`profile`) : Personal language (FR / EN), profile color & icon
   - Tab 3 (`units`)   : Exclusive Metric (km/h · km) vs Imperial (mph · mi) +
                         primary readout (Speed vs Pace)
   - Tab 4 (`hr`)      : Personal Heartbeat monitor (Auto / Strap / Grips +
                         exclusive BLE scan, pair & forget)
   - Tab 5 (`workout`) : Personal warm-up duration/speed & cool-down duration
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var host = null;
  var activeTab = 'hud';
  var hudBrowseIdx = 0;
  var hudBrowseInitialized = false;
  var targetProfileId = null;
  var hrPoll = null;
  var hrAdvancedOpen = false;
  var lastBleSig = '';
  var bleTouchActive = false;

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function ensureDom() {
    if (host) return;
    host = document.createElement('div');
    host.className = 'sx-root';
    host.id = 'v2PersonSettings';
    host.innerHTML =
      '<div class="sx-top">' +
        '<div class="sx-title" id="psTitle"></div>' +
        '<button type="button" class="sx-btn pri" id="psClose"></button>' +
      '</div>' +
      '<div class="sx-body">' +
        '<div class="sx-nav" id="psNav"></div>' +
        '<div class="sx-main" id="psMain"></div>' +
      '</div>';
    document.body.appendChild(host);
    STRIDE_TOUCH.tap(document.getElementById('psClose'), function () { close(false); });
  }

  function stopPolls() {
    if (hrPoll) {
      clearInterval(hrPoll);
      hrPoll = null;
    }
    bleTouchActive = false;
  }

  function currentProfile() {
    var st = (global.STRIDE_APP && global.STRIDE_APP.getState)
      ? global.STRIDE_APP.getState()
      : STRIDE_BRIDGE.getAppState();
    if (!st || !targetProfileId) return null;
    if (targetProfileId === STRIDE_BRIDGE.GUEST_ID) return st.guest || null;
    var list = st.profiles || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === targetProfileId) return list[i];
    }
    return null;
  }

  function displayName(p) {
    return (p && p.isGuest) ? t('guest_name') : ((p && p.name) || '');
  }

  function savePatch(patch) {
    if (!targetProfileId) return;
    var res = STRIDE_BRIDGE.saveProfile(targetProfileId, patch);
    if (res && res.state && global.STRIDE_APP) {
      global.STRIDE_APP.syncState(res.state, true);
    }
    render();
  }

  function renderNav(profile) {
    document.getElementById('psTitle').textContent = t('ps_title', { name: displayName(profile) });
    document.getElementById('psClose').textContent = t('btn_close');
    var tabs = [
      ['hud',     t('ps_tab_hud')],
      ['profile', t('ps_tab_profile')],
      ['units',   t('ps_tab_units')],
      ['hr',      t('ps_tab_hr')],
      ['workout', t('ps_tab_workout')]
    ];
    var nav = document.getElementById('psNav');
    nav.innerHTML = '';
    for (var i = 0; i < tabs.length; i++) {
      (function (pair) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'sx-tab' + (activeTab === pair[0] ? ' on' : '');
        b.textContent = pair[1];
        STRIDE_TOUCH.tap(b, function () {
          if (pair[0] === 'hud' && activeTab !== 'hud') {
            hudBrowseInitialized = false;
          }
          activeTab = pair[0];
          render();
        });
        nav.appendChild(b);
      })(tabs[i]);
    }
  }

  function availableHuds() {
    return global.STRIDE_HUDS ? global.STRIDE_HUDS.list() : [];
  }

  function isInsideButton(node, stopEl) {
    var el = node;
    while (el && el !== stopEl) {
      if (el.tagName && String(el.tagName).toUpperCase() === 'BUTTON') return true;
      el = el.parentNode;
    }
    return false;
  }

  // ---- Tab 1: Dedicated Navigable Workout Display Picker ------------------
  function renderHudTab(box, p) {
    var name = displayName(p);
    var huds = availableHuds();
    if (!huds.length) {
      box.innerHTML = '<div class="sx-sub">' + esc(t('ps_hud_empty')) + '</div>';
      return;
    }

    var H = global.STRIDE_HUDS;
    var activeHudId = H.resolveId(p.hudId);
    if (!hudBrowseInitialized) {
      hudBrowseIdx = H.indexOf(activeHudId);
      if (hudBrowseIdx < 0) hudBrowseIdx = 0;
      hudBrowseInitialized = true;
    }
    if (hudBrowseIdx < 0) hudBrowseIdx = 0;
    if (hudBrowseIdx >= huds.length) hudBrowseIdx = huds.length - 1;

    var h = huds[hudBrowseIdx];
    var isSelected = (h.id === activeHudId);
    var canNav = huds.length > 1;
    var hName = H.displayName(h, global.STRIDE_I18N);
    var hPreview = H.previewHtml(h, { profile: p, i18n: global.STRIDE_I18N });

    function stepHud(delta) {
      if (!canNav) return;
      hudBrowseIdx = (hudBrowseIdx + delta + huds.length) % huds.length;
      render();
    }

    var pillsHtml = '';
    for (var i = 0; i < huds.length; i++) {
      var item = huds[i];
      var cls = 'ps-hud-pill' +
        (i === hudBrowseIdx ? ' viewing' : '') +
        (item.id === activeHudId ? ' active' : '');
      pillsHtml +=
        '<button type="button" class="' + cls + '" data-hud-idx="' + i + '">' +
          '<span class="ps-hud-pill-dot"></span>' +
          '<span>' + esc(H.displayName(item, global.STRIDE_I18N)) + '</span>' +
        '</button>';
    }

    box.innerHTML =
      '<div class="ps-hud-stage">' +
        '<div class="ps-hud-head">' +
          '<div class="sx-sub">' + esc(t('ps_hud_sub', { name: name })) + '</div>' +
          '<div class="ps-hud-counter">' + (hudBrowseIdx + 1) + ' / ' + huds.length + '</div>' +
        '</div>' +
        '<div class="ps-hud-carousel">' +
          '<button type="button" class="ps-hud-arrow' + (canNav ? '' : ' disabled') + '" id="psHudPrev" aria-label="' + esc(t('ps_hud_prev')) + '">\u2039</button>' +
          '<div class="ps-hud-showcase' + (isSelected ? ' on' : '') + '" id="psHudShowcase">' +
            '<div class="ps-hud-preview-stage">' +
              hPreview +
              (isSelected ? '<div class="ps-hud-active-pill">\u2713 ' + esc(t('ps_hud_active_badge')) + '</div>' : '') +
            '</div>' +
            '<div class="ps-hud-meta">' +
              '<div class="ps-hud-info">' +
                '<div class="ps-hud-title-row">' +
                  '<div class="ps-hud-name">' + esc(hName) + '</div>' +
                  (h.badgeKey ? '<span class="ps-hud-tag">' + esc(t(h.badgeKey)) + '</span>' : '') +
                '</div>' +
                '<div class="ps-hud-desc">' + esc(t(h.descKey || '')) + '</div>' +
              '</div>' +
              '<button type="button" class="sx-btn ps-hud-choose ' + (isSelected ? 'on' : 'pri') + '" id="psHudChoose">' +
                esc(isSelected ? t('ps_hud_selected') : t('ps_hud_choose')) +
              '</button>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="ps-hud-arrow' + (canNav ? '' : ' disabled') + '" id="psHudNext" aria-label="' + esc(t('ps_hud_next')) + '">\u203a</button>' +
        '</div>' +
        '<div class="ps-hud-strip-wrap">' +
          '<div class="ps-hud-strip" id="psHudStrip">' + pillsHtml + '</div>' +
        '</div>' +
      '</div>';

    STRIDE_TOUCH.tap(document.getElementById('psHudPrev'), function () { stepHud(-1); });
    STRIDE_TOUCH.tap(document.getElementById('psHudNext'), function () { stepHud(1); });
    STRIDE_TOUCH.tap(document.getElementById('psHudChoose'), function () {
      if (!isSelected) savePatch({ hudId: h.id });
    });

    var strip = document.getElementById('psHudStrip');
    if (strip) {
      var pillBtns = strip.querySelectorAll('[data-hud-idx]');
      for (var pi = 0; pi < pillBtns.length; pi++) {
        (function (btn) {
          var idx = parseInt(btn.getAttribute('data-hud-idx'), 10);
          STRIDE_TOUCH.tap(btn, function () {
            if (!isNaN(idx) && idx !== hudBrowseIdx) {
              hudBrowseIdx = idx;
              render();
            }
          });
        })(pillBtns[pi]);
      }
      var viewPill = strip.querySelector('.ps-hud-pill.viewing');
      if (viewPill) {
        strip.scrollLeft = Math.max(0, viewPill.offsetLeft - Math.round((strip.clientWidth - viewPill.offsetWidth) / 2));
      }
    }

    var showcase = document.getElementById('psHudShowcase');
    if (showcase && canNav) {
      var touchActive = false;
      var sx = 0;
      var sy = 0;
      showcase.addEventListener('touchstart', function (e) {
        var pt = e.touches && e.touches[0];
        if (!pt || (e.touches && e.touches.length > 1) || isInsideButton(e.target, showcase)) {
          touchActive = false;
          return;
        }
        touchActive = true;
        sx = pt.clientX;
        sy = pt.clientY;
      }, { passive: true });
      showcase.addEventListener('touchend', function (e) {
        if (!touchActive) return;
        touchActive = false;
        var pt = e.changedTouches && e.changedTouches[0];
        if (!pt) return;
        var dx = pt.clientX - sx;
        var dy = pt.clientY - sy;
        if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          stepHud(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
      showcase.addEventListener('touchcancel', function () { touchActive = false; });

      var mouseActive = false;
      var mx = 0;
      var my = 0;
      showcase.addEventListener('mousedown', function (e) {
        if (isInsideButton(e.target, showcase)) {
          mouseActive = false;
          return;
        }
        mouseActive = true;
        mx = e.clientX;
        my = e.clientY;
      });
      showcase.addEventListener('mouseup', function (e) {
        if (!mouseActive) return;
        mouseActive = false;
        var dx = e.clientX - mx;
        var dy = e.clientY - my;
        if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          stepHud(dx < 0 ? 1 : -1);
        }
      });
      showcase.addEventListener('mouseleave', function () { mouseActive = false; });
    }
  }

  // ---- Tab 2: Personal Language + Profile Color & Icon --------------------
  function renderProfileTab(box, p) {
    var name = displayName(p);
    box.innerHTML = '<div class="sx-sub">' + esc(t('ps_display_sub', { name: name })) + '</div>';

    global.STRIDE_UI.segRow(box, t('ps_lang_row'), '', p.language || 'fr',
      [['fr', 'Fran\u00e7ais'], ['en', 'English']],
      function (v) { savePatch({ language: v }); });

    if (!p.isGuest) {
      var colRow = document.createElement('div');
      colRow.className = 'sx-row';
      colRow.innerHTML = '<div class="sx-rl">' + esc(t('ps_color_row')) + '</div>';
      var swBox = document.createElement('div');
      swBox.className = 'ps-swatches';
      var pal = global.STRIDE_ICONS.PALETTE;
      for (var c = 0; c < pal.length; c++) {
        (function (hex) {
          var sw = document.createElement('button');
          sw.type = 'button';
          sw.className = 'kb-swatch' + ((p.color || '').toLowerCase() === hex ? ' on' : '');
          sw.style.background = hex;
          STRIDE_TOUCH.tap(sw, function () { savePatch({ color: hex }); });
          swBox.appendChild(sw);
        })(pal[c]);
      }
      colRow.appendChild(swBox);
      box.appendChild(colRow);

      var iconRow = document.createElement('div');
      iconRow.className = 'sx-row';
      iconRow.innerHTML = '<div class="sx-rl">' + esc(t('ps_icon_row')) + '</div>';
      var iconBox = document.createElement('div');
      iconBox.className = 'ps-icons';
      var icons = global.STRIDE_ICONS.list || [];
      var curIcon = p.icon || '';
      var isEn = p.language === 'en';
      for (var ic = 0; ic < icons.length; ic++) {
        (function (def) {
          var ib = document.createElement('button');
          ib.type = 'button';
          ib.className = 'ps-icon-btn' + (curIcon === def.id ? ' on' : '');
          ib.setAttribute('aria-label', isEn ? def.labelEn : def.labelFr);
          if (def.id === '') {
            ib.textContent = global.STRIDE_ICONS.initials(p.name);
          } else {
            ib.innerHTML = global.STRIDE_ICONS.svg(def.id, 22);
          }
          STRIDE_TOUCH.tap(ib, function () { savePatch({ icon: def.id }); });
          iconBox.appendChild(ib);
        })(icons[ic]);
      }
      iconRow.appendChild(iconBox);
      box.appendChild(iconRow);
    }
  }

  // ---- Tab 2: Exclusive Metric / Imperial & Speed / Pace ------------------
  function renderUnits(box, p) {
    box.innerHTML = '<div class="sx-sub">' + esc(t('ps_units_sub')) + '</div>';
    global.STRIDE_UI.segRow(box, t('ps_unit_system'), '', p.unitSystem || 'metric',
      [['metric', t('unit_metric_label')], ['imperial', t('unit_imperial_label')]],
      function (v) { savePatch({ unitSystem: v }); });
    global.STRIDE_UI.segRow(box, t('ps_speed_mode'), '', p.speedMode || 'speed',
      [['speed', t('speed_mode_speed')], ['pace', t('speed_mode_pace')], ['both', t('speed_mode_both')]],
      function (v) { savePatch({ speedMode: v }); });
  }

  function renderHrBleSection(bleBox, p, force) {
    if (!bleBox || !p) return;
    if (!force && bleTouchActive) return;
    var st = STRIDE_BRIDGE.hrStatusForProfile(p.id) || {};
    var found = STRIDE_BRIDGE.hrFound() || [];
    var sig = JSON.stringify([st.address || '', st.name || '', !!st.connected, st.bpm || 0, st.battery, !!st.scanning, found]);
    if (!force && sig === lastBleSig) return;
    lastBleSig = sig;
    bleBox.innerHTML = '';

    var g1 = document.createElement('div');
    g1.className = 'sx-group';
    g1.textContent = t('hr_paired_group');
    bleBox.appendChild(g1);

    var pairedRow = document.createElement('div');
    pairedRow.className = 'sx-row';
    if (st.address) {
      var desc = (st.connected ? t('hub_hr_connected') : t('hub_hr_searching')) +
        (st.bpm > 0 ? ' \u00b7 ' + st.bpm + ' bpm' : '') +
        (st.battery >= 0 ? ' \u00b7 ' + st.battery + '%' : '');
      pairedRow.innerHTML =
        '<div><div class="sx-rl">' + esc(st.name || st.address) + '</div>' +
        '<div class="sx-rd">' + esc(st.address) + ' \u00b7 ' + esc(desc) + '</div></div>';
      var fg = document.createElement('button');
      fg.type = 'button';
      fg.className = 'sx-btn warn';
      fg.textContent = t('hr_forget');
      STRIDE_TOUCH.tap(fg, function () {
        var res = STRIDE_BRIDGE.hrForgetForProfile(p.id);
        if (res && res.state && global.STRIDE_APP) global.STRIDE_APP.syncState(res.state, true);
        renderHrBleSection(bleBox, currentProfile() || p, true);
      });
      pairedRow.appendChild(fg);
    } else {
      pairedRow.innerHTML = '<div class="sx-rl">' + esc(t('hr_none_paired')) + '</div>';
    }
    bleBox.appendChild(pairedRow);

    var scanRow = document.createElement('div');
    scanRow.className = 'sx-row';
    scanRow.innerHTML = '<div class="sx-rl">Bluetooth LE (0x180D)</div>';
    var scBtn = document.createElement('button');
    scBtn.type = 'button';
    scBtn.className = 'sx-btn pri';
    scBtn.textContent = st.scanning ? t('hr_scanning') : t('hr_scan');
    STRIDE_TOUCH.tap(scBtn, function () {
      if (!st.scanning) {
        scBtn.textContent = t('hr_scanning');
        STRIDE_BRIDGE.hrScan();
      }
    });
    scanRow.appendChild(scBtn);
    bleBox.appendChild(scanRow);

    if (found.length) {
      for (var i = 0; i < found.length; i++) {
        (function (f) {
          var isPaired = st.address && st.address.toUpperCase() === String(f.address || '').toUpperCase();
          var r = document.createElement('div');
          r.className = 'sx-row';
          r.innerHTML =
            '<div><div class="sx-rl">' + esc(f.name) + '</div>' +
            '<div class="sx-rd">' + esc(f.address) + ' \u00b7 ' + esc(f.rssi) + ' dBm</div></div>';
          var pb = document.createElement('button');
          pb.type = 'button';
          pb.className = 'sx-btn ' + ((isPaired && st.connected) ? 'on' : 'pri');
          pb.textContent = (isPaired && st.connected) ? t('hub_hr_connected') : t('hr_pair');
          STRIDE_TOUCH.tap(pb, function () {
            if (isPaired && st.connected) return;
            var res = STRIDE_BRIDGE.hrPairForProfile(p.id, f.address, f.name);
            if (res && res.state && global.STRIDE_APP) global.STRIDE_APP.syncState(res.state, true);
            render();
          });
          r.appendChild(pb);
          bleBox.appendChild(r);
        })(found[i]);
      }
    } else if (st.scanning) {
      var note = document.createElement('div');
      note.className = 'sx-rd';
      note.style.padding = '8px 6px';
      note.textContent = t('hr_none_found');
      bleBox.appendChild(note);
    }
  }

  // ---- Tab 3: Exclusive Personal Heartbeat BLE Monitor + HR Zones ---------
  function renderHr(box, p) {
    var name = displayName(p);
    var hrSrc = (p.hr && p.hr.source) ? p.hr.source : 'auto';
    box.innerHTML = '<div class="sx-sub">' + esc(t('ps_hr_sub', { name: name })) + '</div>';

    global.STRIDE_UI.segRow(box, t('ps_hr_source'), '', hrSrc,
      [['auto', t('hr_auto')], ['strap', t('hr_strap')], ['grips', t('hr_grips')]],
      function (v) { savePatch({ hrSource: v }); });

    var bleBox = document.createElement('div');
    bleBox.id = 'psHrBleBox';
    bleBox.addEventListener('touchstart', function () { bleTouchActive = true; }, { passive: true });
    bleBox.addEventListener('touchend', function () { bleTouchActive = false; });
    bleBox.addEventListener('touchcancel', function () { bleTouchActive = false; });
    box.appendChild(bleBox);
    renderHrBleSection(bleBox, p, true);

    // ---- Configurable HR Zones (Simple by default + Advanced toggle) ----
    var g2 = document.createElement('div');
    g2.className = 'sx-group';
    g2.textContent = t('ps_hr_zones_group');
    box.appendChild(g2);

    var HZ = global.STRIDE_HR_ZONES;
    var zc = HZ.normalizeConfig(p);
    var isEn = p.language === 'en';
    var computedBounds = HZ.computeBoundsBpm(zc);
    var effMax = HZ.effectiveMaxHr(zc);
    var effLthr = HZ.effectiveLthr(zc);
    var maxRestHr = Math.min(120, effMax - 20);

    function saveZc(delta) {
      var merged = {
        age: delta.age !== undefined ? delta.age : zc.age,
        maxHrFormula: delta.maxHrFormula !== undefined ? delta.maxHrFormula : zc.maxHrFormula,
        customMaxHr: delta.customMaxHr !== undefined ? delta.customMaxHr : zc.customMaxHr,
        restingHr: delta.restingHr !== undefined ? delta.restingHr : zc.restingHr,
        lthr: delta.lthr !== undefined ? delta.lthr : zc.lthr,
        calculationMethod: delta.calculationMethod !== undefined ? delta.calculationMethod : zc.calculationMethod,
        zoneCount: delta.zoneCount !== undefined ? delta.zoneCount : zc.zoneCount,
        manualBoundsBpm: delta.manualBoundsBpm !== undefined ? delta.manualBoundsBpm : zc.manualBoundsBpm
      };
      savePatch({ hrZoneConfig: merged });
    }

    function numTapRow(label, desc, valText, stepFn, extraBtn) {
      var r = document.createElement('div');
      r.className = 'sx-row';
      r.innerHTML = '<div><div class="sx-rl">' + esc(label) + '</div>' + (desc ? '<div class="sx-rd">' + esc(desc) + '</div>' : '') + '</div>';
      var ctrl = document.createElement('div');
      ctrl.className = 'sx-seg';
      if (extraBtn) ctrl.appendChild(extraBtn);
      var dn5 = document.createElement('button');
      dn5.type = 'button'; dn5.className = 'sx-btn'; dn5.textContent = '\u22125';
      var dn = document.createElement('button');
      dn.type = 'button'; dn.className = 'sx-btn'; dn.textContent = '\u2212';
      var vl = document.createElement('div');
      vl.className = 'sx-rl'; vl.style.minWidth = '92px'; vl.style.textAlign = 'center';
      vl.textContent = valText;
      var up = document.createElement('button');
      up.type = 'button'; up.className = 'sx-btn'; up.textContent = '+';
      var up5 = document.createElement('button');
      up5.type = 'button'; up5.className = 'sx-btn'; up5.textContent = '+5';
      STRIDE_TOUCH.tap(dn5, function () { stepFn(-5); });
      STRIDE_TOUCH.tap(dn, function () { stepFn(-1); });
      STRIDE_TOUCH.tap(up, function () { stepFn(1); });
      STRIDE_TOUCH.tap(up5, function () { stepFn(5); });
      ctrl.appendChild(dn5); ctrl.appendChild(dn); ctrl.appendChild(vl); ctrl.appendChild(up); ctrl.appendChild(up5);
      r.appendChild(ctrl);
      box.appendChild(r);
    }

    // 1. Quick 1-click Presets
    var preRow = document.createElement('div');
    preRow.className = 'sx-row';
    preRow.innerHTML = '<div class="sx-rl">' + esc(t('ps_hr_presets')) + '</div>';
    var preSeg = document.createElement('div');
    preSeg.className = 'sx-seg';
    preSeg.style.flexWrap = 'wrap';
    for (var pi = 0; pi < HZ.PRESETS.length; pi++) {
      (function (pr) {
        var active = zc.zoneCount === pr.zoneCount && zc.calculationMethod === pr.calculationMethod;
        var pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'sx-btn' + (active ? ' on' : '');
        pb.style.marginBottom = '6px';
        pb.textContent = isEn ? pr.labelEn : pr.labelFr;
        STRIDE_TOUCH.tap(pb, function () {
          saveZc({ zoneCount: pr.zoneCount, calculationMethod: pr.calculationMethod, manualBoundsBpm: [] });
        });
        preSeg.appendChild(pb);
      })(HZ.PRESETS[pi]);
    }
    preRow.appendChild(preSeg);
    box.appendChild(preRow);

    // 2. Always visible: Age & Resting HR
    numTapRow(t('ps_hr_age'), t('ps_hr_max_desc', { max: effMax }), zc.age + ' ' + t('ps_hr_age_unit'), function (d) {
      saveZc({ age: Math.max(10, Math.min(100, zc.age + d)) });
    });

    numTapRow(t('ps_hr_resting'), t('ps_hr_resting_desc'), Math.min(zc.restingHr, maxRestHr) + ' bpm', function (d) {
      saveZc({ restingHr: Math.max(30, Math.min(maxRestHr, zc.restingHr + d)) });
    });

    // 3. Advanced toggle button
    var advRow = document.createElement('div');
    advRow.className = 'sx-row';
    advRow.innerHTML = '<div><div class="sx-rl">' + esc(t('ps_hr_advanced')) + '</div>' +
      '<div class="sx-rd">' + esc(zc.zoneCount + ' zones \u00b7 ' + computedBounds.join(' / ') + ' bpm') + '</div></div>';
    var advBtn = document.createElement('button');
    advBtn.type = 'button';
    advBtn.className = 'sx-btn' + (hrAdvancedOpen ? ' on' : '');
    advBtn.textContent = hrAdvancedOpen ? t('ps_hr_hide_adv') : t('ps_hr_show_adv');
    STRIDE_TOUCH.tap(advBtn, function () {
      hrAdvancedOpen = !hrAdvancedOpen;
      render();
    });
    advRow.appendChild(advBtn);
    box.appendChild(advRow);

    if (!hrAdvancedOpen) return;

    // 4. Advanced section (Calculation method, Zone count, Max HR formula, LTHR, Manual BPM bounds)
    global.STRIDE_UI.segRow(box, t('ps_hr_method'), '', zc.calculationMethod, [
      ['PERCENT_MAX', t('ps_hr_method_max')],
      ['KARVONEN_HRR', t('ps_hr_method_hrr')],
      ['PERCENT_LTHR', t('ps_hr_method_lthr')],
      ['MANUAL', t('ps_hr_method_manual')]
    ], function (v) {
      if (v === 'MANUAL') {
        saveZc({ calculationMethod: 'MANUAL', manualBoundsBpm: computedBounds.slice() });
      } else {
        saveZc({ calculationMethod: v });
      }
    });

    global.STRIDE_UI.segRow(box, t('ps_hr_zone_count'), '', zc.zoneCount,
      [[3, '3 zones'], [4, '4 zones'], [5, '5 zones']],
      function (v) {
        var nextMethod = zc.calculationMethod === 'MANUAL' ? 'PERCENT_MAX' : zc.calculationMethod;
        saveZc({ zoneCount: v, calculationMethod: nextMethod, manualBoundsBpm: [] });
      });

    global.STRIDE_UI.segRow(box, t('ps_hr_formula'), effMax + ' bpm', zc.maxHrFormula, [
      ['FOX', t('ps_hr_formula_fox')],
      ['TANAKA', t('ps_hr_formula_tanaka')],
      ['MANUAL', t('ps_hr_method_manual')]
    ], function (v) { saveZc({ maxHrFormula: v }); });

    if (zc.maxHrFormula === 'MANUAL') {
      numTapRow(t('ps_hr_max'), '', zc.customMaxHr + ' bpm', function (d) {
        saveZc({ customMaxHr: Math.max(120, Math.min(230, zc.customMaxHr + d)) });
      });
    }

    if (zc.calculationMethod === 'PERCENT_LTHR') {
      var lthrAutoBtn = null;
      if (zc.lthr > 0) {
        lthrAutoBtn = document.createElement('button');
        lthrAutoBtn.type = 'button';
        lthrAutoBtn.className = 'sx-btn';
        lthrAutoBtn.textContent = t('ps_hr_lthr_auto');
        STRIDE_TOUCH.tap(lthrAutoBtn, function () { saveZc({ lthr: 0 }); });
      }
      numTapRow(t('ps_hr_lthr'), t('ps_hr_lthr_desc'), effLthr + ' bpm', function (d) {
        saveZc({ lthr: Math.max(80, Math.min(effMax, effLthr + d)) });
      }, lthrAutoBtn);
    }

    for (var bi = 0; bi < computedBounds.length; bi++) {
      (function (idx) {
        numTapRow(
          t('ps_hr_bound_label', { a: idx + 1, b: idx + 2 }),
          '',
          computedBounds[idx] + ' bpm',
          function (delta) {
            var next = computedBounds.slice();
            var lo = idx === 0 ? 60 : (next[idx - 1] + 2);
            var hi = idx === next.length - 1 ? 220 : (next[idx + 1] - 2);
            var nv = next[idx] + delta;
            if (nv < lo) nv = lo;
            if (nv > hi) nv = hi;
            next[idx] = nv;
            saveZc({ calculationMethod: 'MANUAL', manualBoundsBpm: next });
          }
        );
      })(bi);
    }
  }

  // ---- Tab 4: Exclusive Personal Warm-up & Cool-down ----------------------
  function renderWorkout(box, p) {
    var name = displayName(p);
    var w = p.workout || {};
    var wMin = w.warmupMin != null ? w.warmupMin : 2;
    var wKph = w.warmupKph != null ? Number(w.warmupKph) : 3.0;
    var cdMin = w.cooldownMin != null ? w.cooldownMin : 2;

    box.innerHTML = '<div class="sx-sub">' + esc(t('ps_workout_sub', { name: name })) + '</div>';

    global.STRIDE_UI.segRow(box, t('ps_warmup_min'), '', wMin,
      [[0, '0 min'], [1, '1 min'], [2, '2 min'], [3, '3 min'], [5, '5 min']],
      function (v) { savePatch({ warmupMin: Number(v) }); });

    var presets = STRIDE_UNITS.warmupSpeedPresets(p);
    var closestKph = presets[0].kph;
    var bestDiff = 999;
    var speedOpts = [];
    for (var i = 0; i < presets.length; i++) {
      var diff = Math.abs(presets[i].kph - wKph);
      if (diff < bestDiff) { bestDiff = diff; closestKph = presets[i].kph; }
      speedOpts.push([presets[i].kph.toFixed(1), presets[i].label]);
    }
    global.STRIDE_UI.segRow(box, t('ps_warmup_speed'), '', closestKph.toFixed(1), speedOpts,
      function (v) { savePatch({ warmupKph: Number(v) }); });

    global.STRIDE_UI.segRow(box, t('ps_cooldown_min'), '', cdMin,
      [[0, '0 min'], [1, '1 min'], [2, '2 min'], [3, '3 min'], [5, '5 min']],
      function (v) { savePatch({ cooldownMin: Number(v) }); });
  }

  function render() {
    ensureDom();
    stopPolls();
    var p = currentProfile();
    if (!p) { close(false); return; }
    STRIDE_I18N.setLang(p.language || 'fr');
    renderNav(p);
    var box = document.getElementById('psMain');
    var prevScroll = (box && box.getAttribute('data-tab') === activeTab) ? box.scrollTop : 0;
    if (box) box.setAttribute('data-tab', activeTab);

    if (activeTab === 'hud') {
      box.classList.add('hud-tab');
      renderHudTab(box, p);
      box.scrollTop = 0;
    } else {
      box.classList.remove('hud-tab');
      if (activeTab === 'profile') renderProfileTab(box, p);
      else if (activeTab === 'units') renderUnits(box, p);
      else if (activeTab === 'hr') {
        renderHr(box, p);
        hrPoll = setInterval(function () {
          if (host && host.classList.contains('open') && activeTab === 'hr') {
            var fresh = currentProfile();
            var bleBox = document.getElementById('psHrBleBox');
            if (fresh && bleBox) renderHrBleSection(bleBox, fresh, false);
          }
        }, 1500);
      } else {
        renderWorkout(box, p);
      }
      if (box && prevScroll > 0) box.scrollTop = prevScroll;
    }
  }

  function open(profileId, tab) {
    ensureDom();
    targetProfileId = profileId;
    var nextTab = tab || 'hud';
    if (nextTab === 'display') nextTab = 'hud';
    activeTab = nextTab;
    hudBrowseInitialized = false;
    hrAdvancedOpen = false;
    lastBleSig = '';
    host.classList.add('open');
    render();
  }

  function close(silent) {
    stopPolls();
    if (!host || !host.classList.contains('open')) return;
    STRIDE_BRIDGE.hrStopScan();
    host.classList.remove('open');
    if (!silent && global.STRIDE_APP) global.STRIDE_APP.refresh();
  }

  global.STRIDE_PERSON_SETTINGS = {
    open: open,
    close: close,
    render: render
  };
})(window);
