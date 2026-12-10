/* ===========================================================================
   STRIDE Next — Clean 5-section Settings Modal (Walkers, Heart Rate, Treadmill,
   Display, About) + On-screen Touch Keyboard.
   Pure ES5 & Android 7.0 (Chromium 51) compatible:
   - `position: absolute` inside scaled 1280x800 body (no left clipping)
   - CSS strictly scoped to `.sx-root` (never leaks onto HUD buttons)
   =========================================================================== */
(function (global) {
  'use strict';

  var host = null, activeTab = 'people', hrPoll = null, kbShift = true;

  function t(k) {
    return (global.STRIDE_I18N && global.STRIDE_I18N.t) ? global.STRIDE_I18N.t(k) : k;
  }
  function cfg() {
    try { return JSON.parse(global.Stride.settingsJson()); } catch (e) { return {}; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  var CSS = [
    '.sx-root,.sx-root *{box-sizing:border-box}',
    '.sx-root{position:absolute;top:0;left:0;width:1280px;height:800px;background:#050b1f;color:#eaf0ff;z-index:120;display:none;font-family:"Helvetica Neue",Arial,sans-serif;user-select:none}',
    '.sx-root.open{display:flex;flex-direction:column}',
    '.sx-top{height:76px;display:flex;align-items:center;justify-content:space-between;padding:0 34px;border-bottom:2px solid #16255a;flex:none}',
    '.sx-title{font-size:28px;font-weight:300;letter-spacing:.08em;text-transform:uppercase}',
    '.sx-btn{flex:none;max-width:none;height:52px;padding:0 24px;margin:0;border-radius:18px;border:2px solid #1e3068;background:rgba(22,37,90,.55);color:#eaf0ff;font-size:15px;letter-spacing:.1em;touch-action:manipulation}',
    '.sx-btn.pri{border-color:#39e0ff;color:#39e0ff;background:rgba(57,224,255,.12)}',
    '.sx-btn.warn{border-color:#ff5c7a;color:#ff5c7a;background:rgba(255,92,122,.1)}',
    '.sx-btn.on{border-color:#39e0ff;color:#39e0ff;background:rgba(57,224,255,.18)}',
    '.sx-btn.down{transform:scale(.96)}',
    '.sx-body{flex:1;display:flex;min-height:0}',
    '.sx-nav{width:250px;border-right:2px solid #16255a;padding:20px 16px;display:flex;flex-direction:column;flex:none}',
    '.sx-tab{flex:none;max-width:none;width:100%;height:58px;margin:0 0 10px 0;padding:0 20px;text-align:left;border-radius:18px;border:2px solid transparent;background:transparent;color:#7f92c4;font-size:17px;letter-spacing:.04em}',
    '.sx-tab.on{border-color:#39e0ff;color:#eaf0ff;background:rgba(57,224,255,.12)}',
    '.sx-main{flex:1;padding:28px 42px;overflow-y:auto}',
    '.sx-sub{font-size:16px;color:#7f92c4;margin-bottom:24px;line-height:1.45}',
    '.sx-group{font-size:13px;letter-spacing:.2em;text-transform:uppercase;color:#39e0ff;margin:22px 0 12px}',
    '.sx-row{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;margin-bottom:10px;background:rgba(22,37,90,.35);border:2px solid #16255a;border-radius:20px}',
    '.sx-rl{font-size:18px;color:#eaf0ff}',
    '.sx-rd{font-size:14px;color:#7f92c4;margin-top:4px}',
    '.sx-seg{display:flex;align-items:center}',
    '.sx-seg .sx-btn{margin-left:8px;height:48px;padding:0 18px;font-size:15px}',
    '.sx-in{height:52px;padding:0 18px;border-radius:16px;border:2px solid #1e3068;background:#0a1533;color:#eaf0ff;font-size:18px;min-width:260px;display:inline-flex;align-items:center}',
    '.sx-kb{position:absolute;left:0;right:0;bottom:0;background:#08112b;border-top:2px solid #39e0ff;padding:18px 28px 24px;z-index:130;display:none}',
    '.sx-kb.open{display:block}',
    '.sx-kb-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}',
    '.sx-kb-preview{font-size:24px;color:#39e0ff;padding:8px 18px;background:#050b1f;border:2px solid #1e3068;border-radius:14px;min-width:340px;min-height:48px}',
    '.sx-kb-row{display:flex;justify-content:center;margin-top:8px}',
    '.sx-key{flex:none;max-width:none;min-width:74px;height:56px;margin:0 5px;padding:0 14px;border-radius:14px;border:2px solid #1e3068;background:rgba(22,37,90,.65);color:#eaf0ff;font-size:20px}'
  ].join('\n');

  function ensureDom() {
    if (host) return;
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    host = document.createElement('div');
    host.className = 'sx-root';
    host.id = 'stride-settings';
    host.innerHTML =
      '<div class="sx-top">' +
        '<div class="sx-title" id="sxTitle"></div>' +
        '<button type="button" class="sx-btn pri" id="sxClose"></button>' +
      '</div>' +
      '<div class="sx-body">' +
        '<div class="sx-nav" id="sxNav"></div>' +
        '<div class="sx-main" id="sxMain"></div>' +
      '</div>' +
      '<div class="sx-kb" id="sxKb"></div>';
    document.body.appendChild(host);

    STRIDE.tap(document.getElementById('sxClose'), close);
  }

  function renderNav() {
    document.getElementById('sxTitle').textContent = t('sx_title') + ' · STRIDE Next';
    document.getElementById('sxClose').textContent = t('sx_close');
    var tabs = [
      ['people', t('nav_people')],
      ['hr',     t('nav_hr')],
      ['deck',   t('nav_deck')],
      ['screen', t('nav_screen')],
      ['lab',    (global.STRIDE_LAB && global.STRIDE_LAB.navLabel) ? global.STRIDE_LAB.navLabel() : 'Test développeur'],
      ['about',  t('nav_about')]
    ];
    var nav = document.getElementById('sxNav');
    nav.innerHTML = '';
    tabs.forEach(function (pair) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sx-tab' + (activeTab === pair[0] ? ' on' : '');
      b.textContent = pair[1];
      STRIDE.tap(b, function () {
        activeTab = pair[0];
        closeKeyboard();
        render();
      });
      nav.appendChild(b);
    });
  }

  function segRow(box, label, desc, current, options, onPick) {
    var row = document.createElement('div');
    row.className = 'sx-row';
    var left = document.createElement('div');
    left.innerHTML = '<div class="sx-rl">' + esc(label) + '</div>' +
      (desc ? '<div class="sx-rd">' + esc(desc) + '</div>' : '');
    var right = document.createElement('div');
    right.className = 'sx-seg';
    options.forEach(function (opt) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sx-btn' + (String(current) === String(opt[0]) ? ' on' : '');
      b.textContent = opt[1];
      STRIDE.tap(b, function () { onPick(opt[0]); });
      right.appendChild(b);
    });
    row.appendChild(left);
    row.appendChild(right);
    box.appendChild(row);
  }

  function openKeyboard(initial, onDone) {
    var kb = document.getElementById('sxKb');
    var val = initial || '';
    kbShift = !val.length;
    function drawKb() {
      var rows = [
        ['Q','W','E','R','T','Y','U','I','O','P'],
        ['A','S','D','F','G','H','J','K','L'],
        ['SHIFT','Z','X','C','V','B','N','M','DEL'],
        ['SPACE']
      ];
      kb.innerHTML =
        '<div class="sx-kb-top">' +
          '<div class="sx-kb-preview">' + esc(val || ' ') + '</div>' +
          '<div>' +
            '<button type="button" class="sx-btn" id="kbCancel" style="margin-right:10px">' + esc(t('sx_close')) + '</button>' +
            '<button type="button" class="sx-btn pri" id="kbOk">' + esc(t('kb_done')) + '</button>' +
          '</div>' +
        '</div>' +
        '<div id="kbRows"></div>';
      kb.classList.add('open');
      STRIDE.tap(document.getElementById('kbCancel'), closeKeyboard);
      STRIDE.tap(document.getElementById('kbOk'), function () {
        var clean = val.trim();
        closeKeyboard();
        if (clean) onDone(clean);
      });
      var holder = document.getElementById('kbRows');
      rows.forEach(function (r) {
        var line = document.createElement('div');
        line.className = 'sx-kb-row';
        r.forEach(function (key) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'sx-key' + (key === 'SHIFT' && kbShift ? ' on' : '');
          if (key === 'SHIFT') {
            b.textContent = t('kb_shift');
            b.style.minWidth = '110px';
            STRIDE.tap(b, function () { kbShift = !kbShift; drawKb(); });
          } else if (key === 'DEL') {
            b.textContent = t('kb_delete');
            b.style.minWidth = '130px';
            STRIDE.tap(b, function () { val = val.slice(0, -1); kbShift = !val.length; drawKb(); });
          } else if (key === 'SPACE') {
            b.textContent = t('kb_space');
            b.style.minWidth = '360px';
            STRIDE.tap(b, function () { if (val.length < 20) { val += ' '; kbShift = true; drawKb(); } });
          } else {
            var ch = kbShift ? key : key.toLowerCase();
            b.textContent = ch;
            STRIDE.tap(b, function () {
              if (val.length < 20) {
                val += ch;
                kbShift = false;
                drawKb();
              }
            });
          }
          line.appendChild(b);
        });
        holder.appendChild(line);
      });
    }
    drawKb();
  }

  function closeKeyboard() {
    var kb = document.getElementById('sxKb');
    if (kb) { kb.classList.remove('open'); kb.innerHTML = ''; }
  }

  function renderPeople(box, c) {
    box.innerHTML = '<div class="sx-sub">' + esc(t('who_sub')) + '</div>' +
      '<div class="sx-group">' + esc(t('household')) + '</div>';
    var list = c.people || [];
    list.forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'sx-row';
      var unitLabel = p.speed_unit === 'pace' ? 'min/km' : (p.speed_unit === 'mph' ? 'mph' : 'km/h');
      row.innerHTML = '<div><div class="sx-rl">' + esc(p.name) + '</div>' +
        '<div class="sx-rd">' + esc(unitLabel) + '</div></div>';
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'sx-btn warn';
      rm.textContent = t('btn_remove');
      STRIDE.tap(rm, function () {
        global.Stride.removePerson(p.name);
        render();
      });
      row.appendChild(rm);
      box.appendChild(row);
    });

    var addRow = document.createElement('div');
    addRow.className = 'sx-row';
    addRow.innerHTML = '<div class="sx-rl">' + esc(t('add_someone')) + '</div>';
    var addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'sx-btn pri';
    addBtn.textContent = '+ ' + t('btn_add');
    STRIDE.tap(addBtn, function () {
      openKeyboard('', function (name) {
        global.Stride.addPerson(name);
        render();
      });
    });
    addRow.appendChild(addBtn);
    box.appendChild(addRow);

    var defOpts = [['', t('ask_every_time')]];
    list.forEach(function (p) { defOpts.push([p.name, p.name]); });
    segRow(box, t('default_walker_row'), '', c.default_walker || '', defOpts, function (v) {
      global.Stride.saveSetting('default_walker', String(v));
      render();
    });
    segRow(box, t('guest_walks'), '', c.allow_guest !== false ? 'true' : 'false',
      [['true', 'ON'], ['false', 'OFF']], function (v) {
        global.Stride.saveSetting('allow_guest', v);
        render();
      });
  }

  function renderHr(box, c) {
    var st = {};
    try { st = JSON.parse(global.Stride.hrStatus()); } catch (e) {}
    box.innerHTML = '<div class="sx-sub">' + esc(t('hr_sub')) + '</div>';

    segRow(box, t('hr_source'), '', c.hr_source || 'auto', [
      ['auto', t('hr_auto')],
      ['strap', t('hr_strap_only')],
      ['grips', t('hr_board_only')]
    ], function (v) {
      global.Stride.saveSetting('hr_source', v);
      render();
    });

    var g1 = document.createElement('div');
    g1.className = 'sx-group';
    g1.textContent = t('hr_paired_group');
    box.appendChild(g1);

    var pairedRow = document.createElement('div');
    pairedRow.className = 'sx-row';
    if (st.address) {
      var desc = (st.connected ? t('hr_connected') : t('hr_not_in_range')) +
        (st.bpm > 0 ? ' · ' + st.bpm + ' bpm' : '') +
        (st.battery >= 0 ? ' · ' + st.battery + '%' : '');
      pairedRow.innerHTML = '<div><div class="sx-rl">' + esc(st.name || st.address) + '</div>' +
        '<div class="sx-rd">' + esc(desc) + '</div></div>';
      var fg = document.createElement('button');
      fg.type = 'button';
      fg.className = 'sx-btn warn';
      fg.textContent = t('btn_forget');
      STRIDE.tap(fg, function () { global.Stride.hrForget(); render(); });
      pairedRow.appendChild(fg);
    } else {
      pairedRow.innerHTML = '<div class="sx-rl">' + esc(t('hr_none_paired')) + '</div>';
    }
    box.appendChild(pairedRow);

    var scanRow = document.createElement('div');
    scanRow.className = 'sx-row';
    scanRow.innerHTML = '<div class="sx-rl">Bluetooth LE</div>';
    var scBtn = document.createElement('button');
    scBtn.type = 'button';
    scBtn.className = 'sx-btn pri';
    scBtn.textContent = st.scanning ? t('btn_scanning') : t('btn_scan');
    STRIDE.tap(scBtn, function () {
      if (!st.scanning) { global.Stride.hrScan(); render(); }
    });
    scanRow.appendChild(scBtn);
    box.appendChild(scanRow);

    var found = [];
    try { found = JSON.parse(global.Stride.hrFound()); } catch (e) {}
    if (found.length) {
      found.forEach(function (f) {
        var r = document.createElement('div');
        r.className = 'sx-row';
        r.innerHTML = '<div><div class="sx-rl">' + esc(f.name) + '</div>' +
          '<div class="sx-rd">' + esc(f.address) + ' · ' + f.rssi + ' dBm</div></div>';
        var pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'sx-btn pri';
        pb.textContent = t('btn_pair');
        STRIDE.tap(pb, function () { global.Stride.hrPair(f.address, f.name); render(); });
        r.appendChild(pb);
        box.appendChild(r);
      });
    } else if (st.scanning) {
      var note = document.createElement('div');
      note.className = 'sx-rd';
      note.style.padding = '8px 6px';
      note.textContent = t('hr_none_found');
      box.appendChild(note);
    }
  }

  function renderDeck(box, c) {
    box.innerHTML = '<div class="sx-sub">' + esc(t('deck_sub')) + '</div>';
    segRow(box, t('deck_warmup'), '', c.warmup_min != null ? c.warmup_min : 2,
      [[0,'0 min'],[1,'1 min'],[2,'2 min'],[3,'3 min'],[5,'5 min']], function (v) {
        global.Stride.saveSetting('warmup_min', String(v)); render();
      });
    segRow(box, t('deck_cooldown'), '', c.cooldown_min != null ? c.cooldown_min : 2,
      [[0,'0 min'],[1,'1 min'],[2,'2 min'],[3,'3 min'],[5,'5 min']], function (v) {
        global.Stride.saveSetting('cooldown_min', String(v)); render();
      });
    segRow(box, t('deck_warmup_speed'), '', Number(c.warmup_kph || 3.0).toFixed(1),
      [['2.4','1.5 mph'],['3.2','2.0 mph'],['4.0','2.5 mph'],['4.8','3.0 mph']], function (v) {
        global.Stride.saveSetting('warmup_kph', v); render();
      });

    var lim = {};
    try { lim = JSON.parse(global.Stride.boardLimits()); } catch (e) {}
    var g = document.createElement('div');
    g.className = 'sx-group';
    g.textContent = t('deck_limits');
    box.appendChild(g);
    var r = document.createElement('div');
    r.className = 'sx-row';
    r.innerHTML = '<div class="sx-rl">' +
      Number(lim.minKph || 0).toFixed(1) + ' – ' + Number(lim.maxKph || 0).toFixed(2) + ' km/h  ·  ' +
      Number(lim.minGrade || 0).toFixed(1) + '% – ' + Number(lim.maxGrade || 0).toFixed(1) + '%</div>';
    box.appendChild(r);
  }

  function renderScreen(box, c) {
    box.innerHTML = '<div class="sx-sub">' + esc(t('screen_sub')) + '</div>';
    segRow(box, t('lang_row'), '', c.language || 'fr',
      [['fr', 'Français'], ['en', 'English']], function (v) {
        global.Stride.saveSetting('language', v);
        document.dispatchEvent(new CustomEvent('stride-language-changed'));
        render();
      });
    segRow(box, t('ui_scale_row'), '', c.ui_scale || 100,
      [[85,'85%'],[95,'95%'],[100,'100%'],[110,'110%'],[120,'120%']], function (v) {
        global.Stride.saveSetting('ui_scale', String(v));
        document.dispatchEvent(new CustomEvent('stride-ui-scale-changed'));
        render();
      });
    segRow(box, t('brightness'), '', c.brightness || 'normal',
      [['dim', t('bright_dim')], ['normal', t('bright_normal')], ['bright', t('bright_bright')]], function (v) {
        global.Stride.saveSetting('brightness', v); render();
      });
    segRow(box, t('sleep_after'), '', c.sleep_min != null ? c.sleep_min : 5,
      [[2,'2 min'],[5,'5 min'],[15,'15 min'],[30,'30 min'],[0,'OFF']], function (v) {
        global.Stride.saveSetting('sleep_min', String(v)); render();
      });
  }

  function renderAbout(box) {
    var ab = {};
    try { ab = JSON.parse(global.Stride.about()); } catch (e) {}
    box.innerHTML = '<div class="sx-sub">' + esc(t('about_sub')) + '</div>' +
      '<div class="sx-row"><div><div class="sx-rl">STRIDE Next</div>' +
      '<div class="sx-rd">v' + esc(ab.version || '1.0.0') + ' (build ' + esc(ab.build || 1) + ')</div></div></div>' +
      '<div class="sx-row"><div><div class="sx-rl">' + esc(t('treadmill_board')) + '</div>' +
      '<div class="sx-rd">' + esc(ab.board || 'FitPro') + '</div></div></div>' +
      '<div class="sx-row"><div><div class="sx-rl">' + esc(t('console')) + '</div>' +
      '<div class="sx-rd">Android ' + esc(ab.android || '') + '</div></div></div>';

    var rr = document.createElement('div');
    rr.className = 'sx-row';
    rr.innerHTML = '<div class="sx-rl">' + esc(t('reset_every')) + '</div>';
    var rb = document.createElement('button');
    rb.type = 'button';
    rb.className = 'sx-btn warn';
    rb.textContent = t('btn_reset');
    STRIDE.tap(rb, function () {
      global.Stride.resetSettings();
      document.dispatchEvent(new CustomEvent('stride-language-changed'));
      document.dispatchEvent(new CustomEvent('stride-ui-scale-changed'));
      render();
    });
    rr.appendChild(rb);
    box.appendChild(rr);
  }

  function render() {
    ensureDom();
    renderNav();
    var box = document.getElementById('sxMain');
    var c = cfg();
    clearInterval(hrPoll);
    hrPoll = null;
    if (activeTab === 'people') renderPeople(box, c);
    else if (activeTab === 'hr') {
      renderHr(box, c);
      hrPoll = setInterval(function () {
        if (host && host.classList.contains('open') && activeTab === 'hr') renderHr(box, cfg());
      }, 1500);
    }
    else if (activeTab === 'deck') renderDeck(box, c);
    else if (activeTab === 'screen') renderScreen(box, c);
    else if (activeTab === 'lab' && global.STRIDE_LAB) global.STRIDE_LAB.renderSettings(box);
    else renderAbout(box);
  }

  function open() {
    ensureDom();
    activeTab = 'people';
    host.classList.add('open');
    render();
  }

  function close() {
    clearInterval(hrPoll);
    hrPoll = null;
    closeKeyboard();
    if (host) host.classList.remove('open');
    document.dispatchEvent(new CustomEvent('stride-settings-closed'));
  }

  global.STRIDE_SETTINGS = { open: open, close: close };
})(window);
