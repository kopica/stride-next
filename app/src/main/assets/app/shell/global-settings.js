/* ===========================================================================
   STRIDE Next UI v2 — Global Settings Modal (People, Shared Options, Developer).
   Accessible from the Start Screen ⚙️ button.
   Developer tab is always visible and hosts the live TreadmillBox inspector,
   FlightBox black-box export, and guided PhysicalLab (S1..S6).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var host = null;
  var activeTab = 'people';
  var devPoll = null;

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    return String(name || '?').trim().slice(0, 2).toUpperCase();
  }

  function ensureDom() {
    if (host) return;
    host = document.createElement('div');
    host.className = 'sx-root';
    host.id = 'v2GlobalSettings';
    host.innerHTML =
      '<div class="sx-top">' +
        '<div class="sx-title" id="gsTitle"></div>' +
        '<button type="button" class="sx-btn pri" id="gsClose"></button>' +
      '</div>' +
      '<div class="sx-body">' +
        '<div class="sx-nav" id="gsNav"></div>' +
        '<div class="sx-main" id="gsMain"></div>' +
      '</div>';
    document.body.appendChild(host);
    STRIDE_TOUCH.tap(document.getElementById('gsClose'), close);
  }

  function stopPolls() {
    if (devPoll) { clearInterval(devPoll); devPoll = null; }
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

  function renderNav() {
    document.getElementById('gsTitle').textContent = t('gs_title');
    document.getElementById('gsClose').textContent = t('btn_close');
    var tabs = [
      ['people', t('gs_tab_people')],
      ['common', t('gs_tab_common')],
      ['dev',    t('gs_tab_dev')]
    ];
    var nav = document.getElementById('gsNav');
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

  // ---- Tab 1: People (Add / Rename / Remove / Guest) ----------------------
  function renderPeople(box, state) {
    var g = state.global || {};
    var profiles = state.profiles || [];
    box.innerHTML =
      '<div class="sx-sub">' + esc(t('gs_people_sub')) + '</div>' +
      '<div class="sx-group">' + esc(t('gs_people_list')) + '</div>';

    for (var i = 0; i < profiles.length; i++) {
      (function (p) {
        var row = document.createElement('div');
        row.className = 'sx-row';
        var unitTxt = p.unitSystem === 'imperial' ? 'mph' : 'km/h';
        var hrTxt = (p.hr && p.hr.address) ? (' · \u2665 ' + (p.hr.name || p.hr.address)) : '';
        var left = document.createElement('div');
        left.className = 'sx-person-left';
        left.innerHTML =
          '<div class="sx-mini-av" style="background:' + esc(p.color || '#39e0ff') + '">' +
            (global.STRIDE_ICONS ? global.STRIDE_ICONS.avatarContent(p, 20) : esc(initials(p.name))) +
          '</div>' +
          '<div>' +
            '<div class="sx-rl">' + esc(p.name) + '</div>' +
            '<div class="sx-rd">' + esc((p.language || 'fr').toUpperCase()) + ' · ' + esc(unitTxt) + ' · ' + esc(p.hudId || 'track') + esc(hrTxt) + '</div>' +
          '</div>';

        var actions = document.createElement('div');
        actions.className = 'sx-seg';

        var renBtn = document.createElement('button');
        renBtn.type = 'button';
        renBtn.className = 'sx-btn';
        renBtn.textContent = t('btn_rename');
        STRIDE_TOUCH.tap(renBtn, function () {
          STRIDE_KEYBOARD.open({
            title: t('gs_rename_title', { name: p.name }),
            initialValue: p.name,
            showColors: false,
            onSubmit: function (newName) {
              var res = STRIDE_BRIDGE.renameProfile(p.id, newName);
              if (!res || !res.ok) return t('gs_name_error');
              if (global.STRIDE_APP) global.STRIDE_APP.syncState(res.state);
              render();
              return null;
            }
          });
        });

        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'sx-btn warn';
        delBtn.textContent = t('btn_delete');
        STRIDE_TOUCH.tap(delBtn, function () {
          STRIDE_OVERLAYS.confirm(t('gs_delete_confirm', { name: p.name }), function () {
            var res = STRIDE_BRIDGE.deleteProfile(p.id);
            if (res && res.state && global.STRIDE_APP) global.STRIDE_APP.syncState(res.state);
            render();
          }, true);
        });

        actions.appendChild(renBtn);
        actions.appendChild(delBtn);
        row.appendChild(left);
        row.appendChild(actions);
        box.appendChild(row);
      })(profiles[i]);
    }

    var addRow = document.createElement('div');
    addRow.className = 'sx-row';
    addRow.innerHTML = '<div class="sx-rl">' + esc(t('gs_add_row')) + '</div>';
    var addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'sx-btn pri';
    addBtn.textContent = '+ ' + t('btn_add_person');
    STRIDE_TOUCH.tap(addBtn, function () {
      var nextColor = STRIDE_KEYBOARD.PALETTE[profiles.length % STRIDE_KEYBOARD.PALETTE.length];
      STRIDE_KEYBOARD.open({
        title: t('gs_add_title'),
        initialValue: '',
        showColors: true,
        initialColor: nextColor,
        onSubmit: function (name, color) {
          var res = STRIDE_BRIDGE.createProfile(name, color);
          if (!res || !res.ok) return t('gs_name_error');
          if (global.STRIDE_APP) global.STRIDE_APP.syncState(res.state);
          render();
          return null;
        }
      });
    });
    addRow.appendChild(addBtn);
    box.appendChild(addRow);

    segRow(box, t('gs_allow_guest'), t('gs_allow_guest_desc'),
      g.allowGuest !== false ? 'true' : 'false',
      [['true', t('on')], ['false', t('off')]],
      function (v) {
        var st = STRIDE_BRIDGE.saveGlobal({ allowGuest: v === 'true' });
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st);
        render();
      });
  }

  // ---- Tab 2: Shared Options (Console & Treadmill Machine) ----------------
  function renderCommon(box, state) {
    var g = state.global || {};
    box.innerHTML = '<div class="sx-sub">' + esc(t('gs_common_sub')) + '</div>';

    segRow(box, t('gs_home_lang'), t('gs_home_lang_desc'), g.language || 'fr',
      [['fr', 'Fran\u00e7ais'], ['en', 'English']],
      function (v) {
        var st = STRIDE_BRIDGE.saveGlobal({ language: v });
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st);
        render();
      });

    segRow(box, t('gs_brightness'), '', g.brightness || 'normal',
      [['dim', t('bright_dim')], ['normal', t('bright_normal')], ['bright', t('bright_bright')]],
      function (v) {
        var st = STRIDE_BRIDGE.saveGlobal({ brightness: v });
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st);
        render();
      });

    segRow(box, t('gs_sleep'), t('gs_sleep_desc'), g.sleepMin != null ? g.sleepMin : 5,
      [[2, '2 min'], [5, '5 min'], [15, '15 min'], [30, '30 min'], [0, t('off')]],
      function (v) {
        var st = STRIDE_BRIDGE.saveGlobal({ sleepMin: Number(v) });
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st);
        render();
      });

    segRow(box, t('gs_ui_scale'), t('gs_ui_scale_desc'), g.uiScale || 100,
      [[85, '85%'], [95, '95%'], [100, '100%'], [110, '110%'], [120, '120%'], [125, '125%']],
      function (v) {
        var st = STRIDE_BRIDGE.saveGlobal({ uiScale: Number(v) });
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st);
        render();
      });

    segRow(box, t('gs_clock_format'), '', g.clock24h !== false ? '24' : '12',
      [['24', t('clock_24h')], ['12', t('clock_12h')]],
      function (v) {
        var st = STRIDE_BRIDGE.saveGlobal({ clock24h: v === '24' });
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st);
        render();
      });

    var grp = document.createElement('div');
    grp.className = 'sx-group';
    grp.textContent = t('gs_group_machine');
    box.appendChild(grp);

    var lim = STRIDE_BRIDGE.boardLimits();
    var limRow = document.createElement('div');
    limRow.className = 'sx-row';
    limRow.innerHTML =
      '<div><div class="sx-rl">' + esc(t('gs_board_limits')) + '</div>' +
      '<div class="sx-rd">' +
        Number(lim.minKph || 0).toFixed(1) + ' \u2013 ' + Number(lim.maxKph || 0).toFixed(1) + ' km/h  ·  ' +
        Number(lim.minGrade || 0).toFixed(1) + '% \u2013 ' + Number(lim.maxGrade || 0).toFixed(1) + '%' +
      '</div></div>';
    box.appendChild(limRow);

    var wakeRow = document.createElement('div');
    wakeRow.className = 'sx-row';
    wakeRow.innerHTML = '<div><div class="sx-rl">' + esc(t('gs_wake_treadmill')) + '</div><div class="sx-rd">' + esc(t('gs_wake_treadmill_desc')) + '</div></div>';
    var wakeBtn = document.createElement('button');
    wakeBtn.type = 'button';
    wakeBtn.className = 'sx-btn pri';
    wakeBtn.textContent = t('btn_wake');
    STRIDE_TOUCH.tap(wakeBtn, function () { STRIDE_BRIDGE.wakeBoard(); });
    wakeRow.appendChild(wakeBtn);
    box.appendChild(wakeRow);

    var quitRow = document.createElement('div');
    quitRow.className = 'sx-row';
    quitRow.innerHTML = '<div><div class="sx-rl">' + esc(t('btn_quit')) + '</div><div class="sx-rd">' + esc(t('gs_quit_desc')) + '</div></div>';
    var quitBtn = document.createElement('button');
    quitBtn.type = 'button';
    quitBtn.className = 'sx-btn';
    quitBtn.textContent = t('btn_quit');
    STRIDE_TOUCH.tap(quitBtn, function () { STRIDE_BRIDGE.quitApp(); });
    quitRow.appendChild(quitBtn);
    box.appendChild(quitRow);

    var resetRow = document.createElement('div');
    resetRow.className = 'sx-row';
    resetRow.innerHTML = '<div class="sx-rl">' + esc(t('gs_reset_row')) + '</div>';
    var resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'sx-btn warn';
    resetBtn.textContent = t('btn_reset');
    STRIDE_TOUCH.tap(resetBtn, function () {
      STRIDE_OVERLAYS.confirm(t('gs_reset_confirm'), function () {
        var st = STRIDE_BRIDGE.resetGlobal(true);
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st);
        render();
      }, true);
    });
    resetRow.appendChild(resetBtn);
    box.appendChild(resetRow);
  }

  // ---- Tab 3: Developer Options (Always Visible: Inspector + PhysicalLab) -
  function fillInspectorGrid(gridEl) {
    if (!gridEl) return;
    var d = STRIDE_BRIDGE.inspector() || {};
    var usbCls = d.usbState === 'CONNECTED' ? 'ok' : (d.usbState === 'OPEN_FAILED' ? 'err' : 'warn');
    var dmkCls = d.dmk ? 'err' : 'ok';
    var cells = [
      ['USB', d.usbState || '?', usbCls],
      ['Session', d.session || 'welcome', ''],
      ['Board / Device', (d.deviceId || '?') + ' · mode ' + (d.boardMode != null ? d.boardMode : '?'), d.boardOk ? 'ok' : 'warn'],
      ['DMK Safety Key', d.dmk ? 'PULLED' : 'OK', dmkCls],
      ['Speed (SI)', Number(d.speedKph || 0).toFixed(1) + ' / ' + Number(d.targetSpeedKph || 0).toFixed(1) + ' km/h', ''],
      ['Incline', Number(d.actualInclinePct || 0).toFixed(1) + ' / ' + Number(d.targetInclinePct || 0).toFixed(1) + ' %', ''],
      ['Core Lock Hash', d.coreHash || '?', 'ok'],
      ['Build / Android', 'v' + (d.version || '?') + ' (' + (d.commit || '?') + ') · A' + (d.android || '?'), '']
    ];
    var html = '';
    for (var i = 0; i < cells.length; i++) {
      html += '<div class="dev-cell"><div class="dev-k">' + esc(cells[i][0]) + '</div>' +
        '<div class="dev-v ' + cells[i][2] + '">' + esc(cells[i][1]) + '</div></div>';
    }
    gridEl.innerHTML = html;
  }

  function renderDev(box) {
    box.innerHTML =
      '<div class="sx-sub">' + esc(t('dev_sub')) + '</div>' +
      '<div class="sx-group">' + esc(t('dev_inspector_group')) + '</div>' +
      '<div class="dev-grid" id="devInspectorGrid"></div>';

    var grid = document.getElementById('devInspectorGrid');
    fillInspectorGrid(grid);
    devPoll = setInterval(function () {
      if (host && host.classList.contains('open') && activeTab === 'dev') {
        fillInspectorGrid(document.getElementById('devInspectorGrid'));
      }
    }, 1000);

    var fbRow = document.createElement('div');
    fbRow.className = 'sx-row';
    fbRow.innerHTML = '<div><div class="sx-rl">FlightBox</div><div class="sx-rd" id="devFbMsg"></div></div>';
    var fbBtn = document.createElement('button');
    fbBtn.type = 'button';
    fbBtn.className = 'sx-btn pri';
    fbBtn.textContent = t('dev_flightbox_btn');
    STRIDE_TOUCH.tap(fbBtn, function () {
      var pth = STRIDE_BRIDGE.dumpFlightBox();
      var el = document.getElementById('devFbMsg');
      if (el) el.textContent = pth ? t('dev_flightbox_ok', { path: pth }) : t('dev_flightbox_err');
    });
    fbRow.appendChild(fbBtn);
    box.appendChild(fbRow);

    if (global.STRIDE_LAB && typeof global.STRIDE_LAB.renderSettings === 'function') {
      var labGrp = document.createElement('div');
      labGrp.className = 'sx-group';
      labGrp.textContent = t('dev_lab_group');
      box.appendChild(labGrp);

      var labHost = document.createElement('div');
      labHost.id = 'devLabContainer';
      box.appendChild(labHost);
      global.STRIDE_LAB.renderSettings(labHost);
    }
  }

  function render() {
    ensureDom();
    stopPolls();
    renderNav();
    var box = document.getElementById('gsMain');
    var state = (global.STRIDE_APP && global.STRIDE_APP.getState)
      ? global.STRIDE_APP.getState()
      : STRIDE_BRIDGE.getAppState();

    if (activeTab === 'people') renderPeople(box, state);
    else if (activeTab === 'common') renderCommon(box, state);
    else renderDev(box);
  }

  function open(tab) {
    ensureDom();
    activeTab = tab || 'people';
    host.classList.add('open');
    render();
  }

  function close() {
    stopPolls();
    if (global.STRIDE_KEYBOARD) global.STRIDE_KEYBOARD.close();
    if (!host || !host.classList.contains('open')) return;
    host.classList.remove('open');
    if (global.STRIDE_APP) global.STRIDE_APP.refresh();
  }

  function openAddPerson() {
    var state = (global.STRIDE_APP && global.STRIDE_APP.getState)
      ? global.STRIDE_APP.getState()
      : STRIDE_BRIDGE.getAppState();
    var profiles = (state && state.profiles) || [];
    var nextColor = STRIDE_KEYBOARD.PALETTE[profiles.length % STRIDE_KEYBOARD.PALETTE.length];
    STRIDE_KEYBOARD.open({
      title: t('gs_add_title'),
      initialValue: '',
      showColors: true,
      initialColor: nextColor,
      onSubmit: function (name, color) {
        var res = STRIDE_BRIDGE.createProfile(name, color);
        if (!res || !res.ok) return t('gs_name_error');
        if (global.STRIDE_APP) global.STRIDE_APP.syncState(res.state);
        if (host && host.classList.contains('open')) render();
        return null;
      }
    });
  }

  var api = { open: open, close: close, render: render, openAddPerson: openAddPerson };
  global.STRIDE_GLOBAL_SETTINGS = api;
  // Compatibility alias so `stride-lab.js` can close settings when starting tests
  global.STRIDE_SETTINGS = api;
})(window);
