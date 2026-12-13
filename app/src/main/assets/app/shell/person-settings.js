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
    }
  }

  // ---- Tab 2: Exclusive Metric / Imperial & Speed / Pace ------------------
  function renderUnits(box, p) {
    box.innerHTML = '<div class="sx-sub">' + esc(t('ps_units_sub')) + '</div>';
    segRow(box, t('ps_unit_system'), '', p.unitSystem || 'metric',
      [['metric', t('unit_metric_label')], ['imperial', t('unit_imperial_label')]],
      function (v) { savePatch({ unitSystem: v }); });
    segRow(box, t('ps_speed_mode'), '', p.speedMode || 'speed',
      [['speed', t('speed_mode_speed')], ['pace', t('speed_mode_pace')]],
      function (v) { savePatch({ speedMode: v }); });
  }

  // ---- Tab 3: Exclusive Personal Heartbeat BLE Monitor --------------------
  function renderHr(box, p) {
    var name = displayName(p);
    var st = STRIDE_BRIDGE.hrStatusForProfile(p.id) || {};
    var hrSrc = (p.hr && p.hr.source) ? p.hr.source : 'auto';
    box.innerHTML = '<div class="sx-sub">' + esc(t('ps_hr_sub', { name: name })) + '</div>';

    segRow(box, t('ps_hr_source'), '', hrSrc,
      [['auto', t('hr_auto')], ['strap', t('hr_strap')], ['grips', t('hr_grips')]],
      function (v) { savePatch({ hrSource: v }); });

    var g1 = document.createElement('div');
    g1.className = 'sx-group';
    g1.textContent = t('hr_paired_group');
    box.appendChild(g1);

    var pairedRow = document.createElement('div');
    pairedRow.className = 'sx-row';
    if (st.address) {
      var desc = (st.connected ? t('hub_hr_connected') : t('hub_hr_searching')) +
        (st.bpm > 0 ? ' · ' + st.bpm + ' bpm' : '') +
        (st.battery >= 0 ? ' · ' + st.battery + '%' : '');
      pairedRow.innerHTML =
        '<div><div class="sx-rl">' + esc(st.name || st.address) + '</div>' +
        '<div class="sx-rd">' + esc(st.address) + ' · ' + esc(desc) + '</div></div>';
      var fg = document.createElement('button');
      fg.type = 'button';
      fg.className = 'sx-btn warn';
      fg.textContent = t('hr_forget');
      STRIDE_TOUCH.tap(fg, function () {
        var res = STRIDE_BRIDGE.hrForgetForProfile(p.id);
        if (res && res.state && global.STRIDE_APP) global.STRIDE_APP.syncState(res.state, true);
        render();
      });
      pairedRow.appendChild(fg);
    } else {
      pairedRow.innerHTML = '<div class="sx-rl">' + esc(t('hr_none_paired')) + '</div>';
    }
    box.appendChild(pairedRow);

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
        render();
      }
    });
    scanRow.appendChild(scBtn);
    box.appendChild(scanRow);

    var found = STRIDE_BRIDGE.hrFound() || [];
    if (found.length) {
      for (var i = 0; i < found.length; i++) {
        (function (f) {
          var isPaired = st.address && st.address.toUpperCase() === String(f.address || '').toUpperCase();
          var r = document.createElement('div');
          r.className = 'sx-row';
          r.innerHTML =
            '<div><div class="sx-rl">' + esc(f.name) + '</div>' +
            '<div class="sx-rd">' + esc(f.address) + ' · ' + esc(f.rssi) + ' dBm</div></div>';
          var pb = document.createElement('button');
          pb.type = 'button';
          pb.className = 'sx-btn ' + (isPaired ? 'on' : 'pri');
          pb.textContent = isPaired ? t('hub_hr_connected') : t('hr_pair');
          STRIDE_TOUCH.tap(pb, function () {
            var res = STRIDE_BRIDGE.hrPairForProfile(p.id, f.address, f.name);
            if (res && res.state && global.STRIDE_APP) global.STRIDE_APP.syncState(res.state, true);
            render();
          });
          r.appendChild(pb);
          box.appendChild(r);
        })(found[i]);
      }
    } else if (st.scanning) {
      var note = document.createElement('div');
      note.className = 'sx-rd';
      note.style.padding = '8px 6px';
      note.textContent = t('hr_none_found');
      box.appendChild(note);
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

    if (activeTab === 'display') renderDisplay(box, p);
    else if (activeTab === 'units') renderUnits(box, p);
    else if (activeTab === 'hr') {
      renderHr(box, p);
      hrPoll = setInterval(function () {
        if (host && host.classList.contains('open') && activeTab === 'hr') {
          var fresh = currentProfile();
          if (fresh) renderHr(document.getElementById('psMain'), fresh);
        }
      }, 1500);
    } else {
      renderWorkout(box, p);
    }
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
    STRIDE_BRIDGE.hrStopScan();
    if (host) host.classList.remove('open');
    if (global.STRIDE_APP) global.STRIDE_APP.refresh();
  }

  global.STRIDE_PERSON_SETTINGS = {
    open: open,
    close: close,
    render: render
  };
})(window);
