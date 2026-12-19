/* ===========================================================================
   STRIDE Next UI v2 — Exclusive Per-Person Settings Modal (`STRIDE_PERSON_SETTINGS`).
   Strictly scoped to one person (`profileId`):
   - Tab 1 (`display`) : Dark workout UI choice (Track / Pacer / future plugins),
                         personal language (FR / EN), profile color
   - Tab 2 (`units`)   : Exclusive Metric (km/h · km) vs Imperial (mph · mi) +
                         primary readout (Speed vs Pace)
   - Tab 3 (`hr`)      : Personal Heartbeat monitor (Auto / Strap / Grips +
                         exclusive BLE scan, pair & forget)
   - Tab 4 (`workout`) : Personal warm-up duration/speed & cool-down duration
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var host = null;
  var activeTab = 'display';
  var targetProfileId = null;
  var hrPoll = null;
  var hrAdvancedOpen = false;

  var FALLBACK_HUDS = [
    {
      id: 'track',
      nameKey: 'hud_track_name',
      descKey: 'hud_track_desc',
      previewHtml:
        '<div class="hud-prev hud-prev-track">' +
          '<div class="hp-col"><div class="hp-bar"></div><div class="hp-bar sm"></div></div>' +
          '<div class="hp-oval"><div class="hp-num">4</div></div>' +
          '<div class="hp-col"><div class="hp-bar hi"></div><div class="hp-bar sm"></div></div>' +
        '</div>'
    },
    {
      id: 'pacer',
      nameKey: 'hud_pacer_name',
      descKey: 'hud_pacer_desc',
      previewHtml:
        '<div class="hud-prev hud-prev-pacer">' +
          '<div class="hp-pill big"></div>' +
          '<div class="hp-pill big hi"></div>' +
          '<div class="hp-pill row"></div>' +
        '</div>'
    }
  ];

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
    STRIDE_TOUCH.tap(document.getElementById('psClose'), close);
  }

  function stopPolls() {
    if (hrPoll) {
      clearInterval(hrPoll);
      hrPoll = null;
    }
  }

  function currentProfile() {
    var st = (global.STRIDE_APP && global.STRIDE_APP.getState)
      ? global.STRIDE_APP.getState()
      : STRIDE_BRIDGE.getAppState();
    if (!st) return null;
    if (targetProfileId === STRIDE_BRIDGE.GUEST_ID) return st.guest || st.activeProfile || null;
    var list = st.profiles || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === targetProfileId) return list[i];
    }
    return st.activeProfile || null;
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

  function renderNav(profile) {
    document.getElementById('psTitle').textContent = t('ps_title', { name: displayName(profile) });
    document.getElementById('psClose').textContent = t('btn_close');
    var tabs = [
      ['display', t('ps_tab_display')],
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
          activeTab = pair[0];
          render();
        });
        nav.appendChild(b);
      })(tabs[i]);
    }
  }

  function availableHuds() {
    if (global.STRIDE_HUDS && global.STRIDE_HUDS.list().length > 0) {
      return global.STRIDE_HUDS.list();
    }
    return FALLBACK_HUDS;
  }

  // ---- Tab 1: Workout UI choice + Language + Profile Color ----------------
  function renderDisplay(box, p) {
    var name = displayName(p);
    box.innerHTML =
      '<div class="sx-sub">' + esc(t('ps_display_sub', { name: name })) + '</div>' +
      '<div class="sx-group">' + esc(t('ps_hud_group')) + '</div>' +
      '<div class="ps-hud-grid" id="psHudGrid"></div>';

    var grid = document.getElementById('psHudGrid');
    var huds = availableHuds();
    for (var i = 0; i < huds.length; i++) {
      (function (h) {
        var selected = (p.hudId || 'track') === h.id;
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'ps-hud-card' + (selected ? ' on' : '');
        card.innerHTML =
          (h.previewHtml || '<div class="hud-prev"></div>') +
          '<div class="ps-hud-name">' + esc(t(h.nameKey || h.id)) + '</div>' +
          '<div class="ps-hud-desc">' + esc(t(h.descKey || '')) + '</div>';
        STRIDE_TOUCH.tap(card, function () {
          savePatch({ hudId: h.id });
        });
        grid.appendChild(card);
      })(huds[i]);
    }

    segRow(box, t('ps_lang_row'), '', p.language || 'fr',
      [['fr', 'Fran\u00e7ais'], ['en', 'English']],
      function (v) { savePatch({ language: v }); });

    if (!p.isGuest) {
      var colRow = document.createElement('div');
      colRow.className = 'sx-row';
      colRow.innerHTML = '<div class="sx-rl">' + esc(t('ps_color_row')) + '</div>';
      var swBox = document.createElement('div');
      swBox.className = 'ps-swatches';
      var pal = (global.STRIDE_KEYBOARD && global.STRIDE_KEYBOARD.PALETTE)
        ? global.STRIDE_KEYBOARD.PALETTE
        : ['#39e0ff', '#5dff9b', '#ff9d3c', '#b388ff', '#ff5c7a', '#ffd54f'];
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
      var icons = (global.STRIDE_ICONS && global.STRIDE_ICONS.list) ? global.STRIDE_ICONS.list : [];
      var curIcon = p.icon || '';
      for (var ic = 0; ic < icons.length; ic++) {
        (function (def) {
          var ib = document.createElement('button');
          ib.type = 'button';
          ib.className = 'ps-icon-btn' + (curIcon === def.id ? ' on' : '');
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
    segRow(box, t('ps_unit_system'), '', p.unitSystem || 'metric',
      [['metric', t('unit_metric_label')], ['imperial', t('unit_imperial_label')]],
      function (v) { savePatch({ unitSystem: v }); });
    segRow(box, t('ps_speed_mode'), '', p.speedMode || 'speed',
      [['speed', t('speed_mode_speed')], ['pace', t('speed_mode_pace')], ['both', t('speed_mode_both')]],
      function (v) { savePatch({ speedMode: v }); });
  }

  function renderHrBleSection(bleBox, p) {
    if (!bleBox || !p) return;
    var st = STRIDE_BRIDGE.hrStatusForProfile(p.id) || {};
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
        renderHrBleSection(bleBox, currentProfile() || p);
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
        STRIDE_BRIDGE.hrScan();
        renderHrBleSection(bleBox, currentProfile() || p);
      }
    });
    scanRow.appendChild(scBtn);
    bleBox.appendChild(scanRow);

    var found = STRIDE_BRIDGE.hrFound() || [];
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

    segRow(box, t('ps_hr_source'), '', hrSrc,
      [['auto', t('hr_auto')], ['strap', t('hr_strap')], ['grips', t('hr_grips')]],
      function (v) { savePatch({ hrSource: v }); });

    var bleBox = document.createElement('div');
    bleBox.id = 'psHrBleBox';
    box.appendChild(bleBox);
    renderHrBleSection(bleBox, p);

    // ---- Configurable HR Zones (Simple by default + Advanced toggle) ----
    var g2 = document.createElement('div');
    g2.className = 'sx-group';
    g2.textContent = t('ps_hr_zones_group');
    box.appendChild(g2);

    var HZ = global.STRIDE_HR_ZONES;
    var zc = HZ.normalizeConfig(p);
    var lang = (p.language === 'en') ? 'en' : 'fr';
    var isEn = lang === 'en';
    var computedBounds = HZ.computeBoundsBpm(zc);
    var effMax = HZ.effectiveMaxHr(zc);
    var effLthr = HZ.effectiveLthr(zc);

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

    function numTapRow(label, desc, valText, stepFn) {
      var r = document.createElement('div');
      r.className = 'sx-row';
      r.innerHTML = '<div><div class="sx-rl">' + esc(label) + '</div>' + (desc ? '<div class="sx-rd">' + esc(desc) + '</div>' : '') + '</div>';
      var ctrl = document.createElement('div');
      ctrl.className = 'sx-seg';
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
    preRow.innerHTML = '<div class="sx-rl">' + esc(isEn ? 'Quick presets' : 'Pr\u00e9r\u00e9glages rapides') + '</div>';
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
    numTapRow(isEn ? 'Age' : '\u00c2ge', 'FC max = ' + effMax + ' bpm', zc.age + (isEn ? ' yrs' : ' ans'), function (d) {
      saveZc({ age: Math.max(10, Math.min(100, zc.age + d)) });
    });

    numTapRow(isEn ? 'Resting HR' : 'FC au repos', isEn ? 'Used for Karvonen (% HRR)' : 'Utilis\u00e9e pour Karvonen (% FCR)', zc.restingHr + ' bpm', function (d) {
      saveZc({ restingHr: Math.max(30, Math.min(110, zc.restingHr + d)) });
    });

    // 3. Advanced toggle button
    var advRow = document.createElement('div');
    advRow.className = 'sx-row';
    advRow.innerHTML = '<div><div class="sx-rl">' + esc(isEn ? 'Advanced options' : 'Options avanc\u00e9es') + '</div>' +
      '<div class="sx-rd">' + esc(zc.zoneCount + ' zones \u00b7 ' + computedBounds.join(' / ') + ' bpm') + '</div></div>';
    var advBtn = document.createElement('button');
    advBtn.type = 'button';
    advBtn.className = 'sx-btn' + (hrAdvancedOpen ? ' on' : '');
    advBtn.textContent = hrAdvancedOpen
      ? (isEn ? 'Hide advanced \u25b4' : 'Masquer avanc\u00e9 \u25b4')
      : (isEn ? 'Advanced \u25be' : 'Avanc\u00e9 \u25be');
    STRIDE_TOUCH.tap(advBtn, function () {
      hrAdvancedOpen = !hrAdvancedOpen;
      render();
    });
    advRow.appendChild(advBtn);
    box.appendChild(advRow);

    if (!hrAdvancedOpen) return;

    // 4. Advanced section (Calculation method, Zone count, Max HR formula, LTHR, Manual BPM bounds)
    segRow(box, isEn ? 'Calculation method' : 'M\u00e9thode de calcul', '', zc.calculationMethod, [
      ['PERCENT_MAX', '% FC max'],
      ['KARVONEN_HRR', 'Karvonen (FCR)'],
      ['PERCENT_LTHR', '% LTHR'],
      ['MANUAL', isEn ? 'Manual' : 'Manuel']
    ], function (v) {
      if (v === 'MANUAL') {
        saveZc({ calculationMethod: 'MANUAL', manualBoundsBpm: computedBounds.slice() });
      } else {
        saveZc({ calculationMethod: v });
      }
    });

    segRow(box, t('ps_hr_zone_count'), '', zc.zoneCount,
      [[3, '3 zones'], [4, '4 zones'], [5, '5 zones']],
      function (v) {
        var nextMethod = zc.calculationMethod === 'MANUAL' ? 'PERCENT_MAX' : zc.calculationMethod;
        saveZc({ zoneCount: v, calculationMethod: nextMethod, manualBoundsBpm: [] });
      });

    segRow(box, isEn ? 'Max HR formula' : 'Formule FC max', effMax + ' bpm', zc.maxHrFormula, [
      ['FOX', 'Fox (220\u2212\u00e2ge)'],
      ['TANAKA', 'Tanaka'],
      ['MANUAL', isEn ? 'Manual' : 'Manuel']
    ], function (v) { saveZc({ maxHrFormula: v }); });

    if (zc.maxHrFormula === 'MANUAL') {
      numTapRow(t('ps_hr_max'), '', zc.customMaxHr + ' bpm', function (d) {
        saveZc({ customMaxHr: Math.max(120, Math.min(230, zc.customMaxHr + d)) });
      });
    }

    if (zc.calculationMethod === 'PERCENT_LTHR') {
      numTapRow(isEn ? 'Lactate threshold (LTHR)' : 'Seuil lactique (LTHR)', isEn ? 'Default 88% of Max HR' : 'D\u00e9faut 88% de FC max', effLthr + ' bpm', function (d) {
        saveZc({ lthr: Math.max(80, Math.min(effMax, effLthr + d)) });
      });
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

    segRow(box, t('ps_warmup_min'), '', wMin,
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
    segRow(box, t('ps_warmup_speed'), '', closestKph.toFixed(1), speedOpts,
      function (v) { savePatch({ warmupKph: Number(v) }); });

    segRow(box, t('ps_cooldown_min'), '', cdMin,
      [[0, '0 min'], [1, '1 min'], [2, '2 min'], [3, '3 min'], [5, '5 min']],
      function (v) { savePatch({ cooldownMin: Number(v) }); });
  }

  function render() {
    ensureDom();
    stopPolls();
    var p = currentProfile();
    if (!p) { close(); return; }
    STRIDE_I18N.setLang(p.language || 'fr');
    renderNav(p);
    var box = document.getElementById('psMain');
    var prevScroll = (box && box.getAttribute('data-tab') === activeTab) ? box.scrollTop : 0;
    if (box) box.setAttribute('data-tab', activeTab);

    if (activeTab === 'display') renderDisplay(box, p);
    else if (activeTab === 'units') renderUnits(box, p);
    else if (activeTab === 'hr') {
      renderHr(box, p);
      hrPoll = setInterval(function () {
        if (host && host.classList.contains('open') && activeTab === 'hr') {
          var fresh = currentProfile();
          var bleBox = document.getElementById('psHrBleBox');
          if (fresh && bleBox) renderHrBleSection(bleBox, fresh);
        }
      }, 1500);
    } else {
      renderWorkout(box, p);
    }
    if (box && prevScroll > 0) box.scrollTop = prevScroll;
  }

  function open(profileId, tab) {
    ensureDom();
    targetProfileId = profileId;
    activeTab = tab || 'display';
    host.classList.add('open');
    render();
  }

  function close() {
    stopPolls();
    if (!host || !host.classList.contains('open')) return;
    STRIDE_BRIDGE.hrStopScan();
    host.classList.remove('open');
    if (global.STRIDE_APP) global.STRIDE_APP.refresh();
  }

  global.STRIDE_PERSON_SETTINGS = {
    open: open,
    close: close,
    render: render
  };
})(window);
