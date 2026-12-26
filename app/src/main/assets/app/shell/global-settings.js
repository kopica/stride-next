/* ===========================================================================
   STRIDE Next UI v2 — Global Settings Modal (People, Shared Options, Developer).
   Accessible from the Start Screen ⚙️ button.
   Developer tab is always visible and hosts the live TreadmillBox inspector,
   FlightBox black-box export, and guided PhysicalLab (S1..S6).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var activeTab = 'people';
  var devLogFilter = 'ALL'; // 'ALL' | 'BLE' | 'BOX' | 'ERR'

  var shell = global.STRIDE_SETTINGS_SHELL.create({
    id: 'v2GlobalSettings',
    prefix: 'gs',
    onClose: function () {
      if (global.STRIDE_KEYBOARD) global.STRIDE_KEYBOARD.close();
    }
  });

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function applyGlobalPatch(patch) {
    var st = STRIDE_BRIDGE.saveGlobal(patch);
    if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st, true);
    render();
  }

  function renderNav() {
    shell.setHeader(t('gs_title'), t('btn_close'));
    var tabs = [
      ['people', t('gs_tab_people')],
      ['common', t('gs_tab_common')],
      ['dev',    t('gs_tab_dev')]
    ];
    shell.renderNav(tabs, activeTab, function (tabId) {
      activeTab = tabId;
      render();
    }, function (nav) {
      var quitNavBtn = document.createElement('button');
      quitNavBtn.type = 'button';
      quitNavBtn.className = 'sx-tab sx-nav-quit';
      quitNavBtn.textContent = '\u23fb  ' + t('btn_quit');
      STRIDE_TOUCH.tap(quitNavBtn, function () { STRIDE_BRIDGE.quitApp(); });
      nav.appendChild(quitNavBtn);
    });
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
        var hudTxt = (global.STRIDE_HUDS && global.STRIDE_HUDS.displayName)
          ? global.STRIDE_HUDS.displayName(p.hudId || 'track', global.STRIDE_I18N)
          : (p.hudId || 'track');
        left.innerHTML =
          '<div class="sx-mini-av" style="background:' + esc(p.color || '#39e0ff') + '">' +
            global.STRIDE_ICONS.avatarContent(p, 20) +
          '</div>' +
          '<div>' +
            '<div class="sx-rl">' + esc(p.name) + '</div>' +
            '<div class="sx-rd">' + esc((p.language || 'fr').toUpperCase()) + ' · ' + esc(unitTxt) + ' · ' + esc(hudTxt) + esc(hrTxt) + '</div>' +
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
              if (global.STRIDE_APP) global.STRIDE_APP.syncState(res.state, true);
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
            if (res && res.state && global.STRIDE_APP) global.STRIDE_APP.syncState(res.state, true);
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
    STRIDE_TOUCH.tap(addBtn, openAddPerson);
    addRow.appendChild(addBtn);
    box.appendChild(addRow);

    global.STRIDE_UI.segRow(box, t('gs_allow_guest'), t('gs_allow_guest_desc'),
      g.allowGuest !== false ? 'true' : 'false',
      [['true', t('on')], ['false', t('off')]],
      function (v) { applyGlobalPatch({ allowGuest: v === 'true' }); });
  }

  // ---- Tab 2: Shared Options (Console & Treadmill Machine) ----------------
  function renderCommon(box, state) {
    var g = state.global || {};
    box.innerHTML = '<div class="sx-sub">' + esc(t('gs_common_sub')) + '</div>';

    global.STRIDE_UI.segRow(box, t('gs_home_lang'), t('gs_home_lang_desc'), g.language || 'fr',
      [['fr', 'Fran\u00e7ais'], ['en', 'English']],
      function (v) { applyGlobalPatch({ language: v }); });

    global.STRIDE_UI.segRow(box, t('gs_brightness'), '', g.brightness || 'normal',
      [['dim', t('bright_dim')], ['normal', t('bright_normal')], ['bright', t('bright_bright')]],
      function (v) { applyGlobalPatch({ brightness: v }); });

    global.STRIDE_UI.segRow(box, t('gs_sleep'), t('gs_sleep_desc'), g.sleepMin != null ? g.sleepMin : 5,
      [[2, '2 min'], [5, '5 min'], [15, '15 min'], [30, '30 min'], [0, t('off')]],
      function (v) { applyGlobalPatch({ sleepMin: Number(v) }); });

    global.STRIDE_UI.segRow(box, t('gs_ui_scale'), t('gs_ui_scale_desc'), g.uiScale || 100,
      [[85, '85%'], [95, '95%'], [100, '100%'], [110, '110%'], [120, '120%'], [125, '125%']],
      function (v) { applyGlobalPatch({ uiScale: Number(v) }); });

    global.STRIDE_UI.segRow(box, t('gs_clock_format'), '', g.clock24h !== false ? '24' : '12',
      [['24', t('clock_24h')], ['12', t('clock_12h')]],
      function (v) { applyGlobalPatch({ clock24h: v === '24' }); });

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
    STRIDE_TOUCH.tap(wakeBtn, function () {
      STRIDE_BRIDGE.wakeBoard();
      if (global.STRIDE_OVERLAYS && global.STRIDE_OVERLAYS.checkBoardWake) {
        global.STRIDE_OVERLAYS.checkBoardWake();
      }
    });
    wakeRow.appendChild(wakeBtn);
    box.appendChild(wakeRow);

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
        if (st && global.STRIDE_APP) global.STRIDE_APP.syncState(st, true);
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
    shell.setPoll(function () {
      if (shell.isOpen() && activeTab === 'dev') {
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

    var logGrp = document.createElement('div');
    logGrp.className = 'sx-group';
    logGrp.textContent = t('dev_logs_group');
    box.appendChild(logGrp);

    var logCtrl = document.createElement('div');
    logCtrl.className = 'sx-row';
    logCtrl.innerHTML = '<div><div class="sx-rl">' + esc(t('dev_logs_filter')) + '</div><div class="sx-rd" id="devLogPath"></div></div>';
    var logSeg = document.createElement('div');
    logSeg.className = 'sx-seg';
    var logFilters = [
      ['ALL', t('dev_logs_all')],
      ['BLE', 'BLE'],
      ['BOX', 'Box'],
      ['ERR', t('dev_logs_err')]
    ];
    var logPre = document.createElement('pre');
    logPre.className = 'dev-log-box';
    logPre.id = 'devLogBox';

    function refreshLogs() {
      var data = STRIDE_BRIDGE.recentLogs(80, devLogFilter) || {};
      var pathEl = document.getElementById('devLogPath');
      if (pathEl) pathEl.textContent = data.path || '';
      var lines = data.lines || [];
      logPre.textContent = lines.length ? lines.join('\n') : t('dev_logs_empty');
      logPre.scrollTop = logPre.scrollHeight;
    }

    var filterBtns = [];
    for (var fi = 0; fi < logFilters.length; fi++) {
      (function (item) {
        var fb = document.createElement('button');
        fb.type = 'button';
        fb.className = 'sx-btn' + (devLogFilter === item[0] ? ' on' : '');
        fb.textContent = item[1];
        STRIDE_TOUCH.tap(fb, function () {
          devLogFilter = item[0];
          for (var j = 0; j < filterBtns.length; j++) {
            if (filterBtns[j].key === devLogFilter) filterBtns[j].el.classList.add('on');
            else filterBtns[j].el.classList.remove('on');
          }
          refreshLogs();
        });
        filterBtns.push({ key: item[0], el: fb });
        logSeg.appendChild(fb);
      })(logFilters[fi]);
    }
    var refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'sx-btn pri';
    refBtn.textContent = t('dev_logs_refresh');
    STRIDE_TOUCH.tap(refBtn, refreshLogs);
    logSeg.appendChild(refBtn);
    logCtrl.appendChild(logSeg);
    box.appendChild(logCtrl);
    box.appendChild(logPre);
    refreshLogs();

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
    shell.ensureDom();
    shell.stopPoll();
    renderNav();
    var box = shell.mainEl();
    var state = (global.STRIDE_APP && global.STRIDE_APP.getState)
      ? global.STRIDE_APP.getState()
      : STRIDE_BRIDGE.getAppState();

    if (activeTab === 'people') renderPeople(box, state);
    else if (activeTab === 'common') renderCommon(box, state);
    else renderDev(box);
  }

  function open(tab) {
    activeTab = tab || 'people';
    shell.open();
    render();
  }

  function close(silent) {
    shell.close(silent);
  }

  function openAddPerson() {
    var state = (global.STRIDE_APP && global.STRIDE_APP.getState)
      ? global.STRIDE_APP.getState()
      : STRIDE_BRIDGE.getAppState();
    var profiles = (state && state.profiles) || [];
    var pal = global.STRIDE_ICONS.PALETTE;
    var nextColor = pal[profiles.length % pal.length];
    STRIDE_KEYBOARD.open({
      title: t('gs_add_title'),
      initialValue: '',
      showColors: true,
      initialColor: nextColor,
      onSubmit: function (name, color) {
        var res = STRIDE_BRIDGE.createProfile(name, color);
        if (!res || !res.ok) return t('gs_name_error');
        var isOpen = shell.isOpen();
        if (global.STRIDE_APP) global.STRIDE_APP.syncState(res.state, isOpen);
        if (isOpen) render();
        return null;
      }
    });
  }

  var api = { open: open, close: close, render: render, openAddPerson: openAddPerson };
  global.STRIDE_GLOBAL_SETTINGS = api;
  // Compatibility alias so `stride-lab.js` can close settings when starting tests
  global.STRIDE_SETTINGS = api;
})(window);
