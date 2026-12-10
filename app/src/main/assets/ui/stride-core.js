/* ===========================================================================
   STRIDE Next — Shared core utilities (track stadium geometry, touch handlers,
   screen scaling, wake dialog, and desktop browser stub).
   Pure ES5 for Android 7.0 (Chromium 51) compatibility.
   =========================================================================== */
(function (global) {
  'use strict';

  function tr(key, fallback) {
    return (global.STRIDE_I18N && global.STRIDE_I18N.t)
      ? global.STRIDE_I18N.t(key) : fallback;
  }

  function track(opts) {
    opts = opts || {};
    var straight  = opts.straight  == null ? 248 : opts.straight;
    var radius    = opts.radius    == null ? 158 : opts.radius;
    var cx        = opts.cx        == null ? 0   : opts.cx;
    var cy        = opts.cy        == null ? 0   : opts.cy;
    var squash    = opts.squash    == null ? 1   : opts.squash;
    var lapMetres = opts.lapMetres || 400;
    var samples   = opts.samples   || 720;

    var half      = straight / 2;
    var bend      = Math.PI * radius;
    var perimeter = 2 * straight + 2 * bend;

    function trueAt(d) {
      d = d % perimeter;
      if (d < 0) d += perimeter;
      var th;
      if (d <= straight) return { x: -half + d, y: -radius, tx: 1, ty: 0 };
      if (d <= straight + bend) {
        th = (d - straight) / radius;
        return { x: half + radius * Math.sin(th), y: -radius * Math.cos(th),
                 tx: Math.cos(th), ty: Math.sin(th) };
      }
      if (d <= 2 * straight + bend) {
        return { x: half - (d - straight - bend), y: radius, tx: -1, ty: 0 };
      }
      th = (d - 2 * straight - bend) / radius;
      return { x: -half - radius * Math.sin(th), y: radius * Math.cos(th),
               tx: -Math.cos(th), ty: -Math.sin(th) };
    }

    function toScreen(p) {
      var tx = p.tx, ty = p.ty * squash;
      var tl = Math.sqrt(tx * tx + ty * ty) || 1;
      return {
        x: cx + p.x,
        y: cy + p.y * squash,
        nx: ty / tl,
        ny: -tx / tl
      };
    }

    var cum = new Array(samples + 1);
    cum[0] = 0;
    var prev = toScreen(trueAt(0));
    for (var i = 1; i <= samples; i++) {
      var pt = toScreen(trueAt(i / samples * perimeter));
      var dx = pt.x - prev.x, dy = pt.y - prev.y;
      cum[i] = cum[i - 1] + Math.sqrt(dx * dx + dy * dy);
      prev = pt;
    }
    var screenLength = cum[samples];

    function wrap(f) {
      f = f % 1;
      if (f < 0) f += 1;
      return f;
    }
    function r2(n) { return Math.round(n * 100) / 100; }

    return {
      pathD: function (inset) {
        var r = radius - (inset || 0), ry = r * squash;
        var l = r2(cx - half), rt = r2(cx + half);
        var t = r2(cy - ry), b = r2(cy + ry);
        r = r2(r); ry = r2(ry);
        return 'M ' + l + ' ' + t + ' H ' + rt +
               ' A ' + r + ' ' + ry + ' 0 0 1 ' + rt + ' ' + b +
               ' H ' + l +
               ' A ' + r + ' ' + ry + ' 0 0 1 ' + l + ' ' + t + ' Z';
      },
      atFraction: function (f) { return toScreen(trueAt(wrap(f) * perimeter)); },
      dashFraction: function (f) {
        var x = wrap(f) * samples;
        var idx = Math.floor(x);
        var s = idx >= samples ? cum[samples] : cum[idx] + (cum[idx + 1] - cum[idx]) * (x - idx);
        return 1000 * s / screenLength;
      },
      laps: function (metres) { return Math.floor((metres || 0) / lapMetres); },
      lapFraction: function (metres) { return wrap((metres || 0) / lapMetres); }
    };
  }

  var quietUntil = 0;
  function suppress(ms) { quietUntil = Date.now() + (ms || 500); }
  function justWoke() { return Date.now() < quietUntil; }

  function tap(el, fn) {
    if (!el) return el;
    var handled = false;
    el.addEventListener('touchstart', function (e) {
      handled = true;
      el.classList.add('down');
      if (!justWoke()) fn(e);
      e.preventDefault();
    }, { passive: false });
    var up = function () { el.classList.remove('down'); };
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    el.addEventListener('click', function (e) { if (!handled && !justWoke()) fn(e); });
    return el;
  }

  var HOLD_MS = 550, REPEAT_START_MS = 420, REPEAT_MIN_MS = 110, REPEAT_DECAY = 0.82;
  function stepper(el, fn, fine, coarse) {
    if (!el) return el;
    var holdTimer = null, repeatTimer = null, handled = false;
    function begin() {
      if (justWoke()) return;
      fn(fine);
      var gap = REPEAT_START_MS;
      function again() {
        fn(coarse);
        gap = Math.max(REPEAT_MIN_MS, gap * REPEAT_DECAY);
        repeatTimer = setTimeout(again, gap);
      }
      holdTimer = setTimeout(again, HOLD_MS);
    }
    function end() {
      clearTimeout(holdTimer);
      clearTimeout(repeatTimer);
      holdTimer = repeatTimer = null;
      el.classList.remove('down');
    }
    el.addEventListener('touchstart', function (e) {
      handled = true;
      el.classList.add('down');
      begin();
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    el.addEventListener('mousedown', function () { if (!handled) begin(); });
    el.addEventListener('mouseup', function () { if (!handled) end(); });
    el.addEventListener('mouseleave', function () { if (!handled) end(); });
    return el;
  }

  function mmss(s) {
    s = Math.max(0, Math.round(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    var mm = h ? (m < 10 ? '0' + m : '' + m) : '' + m;
    return (h ? h + ':' : '') + mm + ':' + (sec < 10 ? '0' + sec : sec);
  }

  function nf(n) {
    return String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function people() {
    try { return JSON.parse(global.Stride.settingsJson()).people || []; }
    catch (e) { return []; }
  }

  function defaultWalker() {
    try { return JSON.parse(global.Stride.settingsJson()).default_walker || ''; }
    catch (e) { return ''; }
  }

  function allowGuest() {
    try { return JSON.parse(global.Stride.settingsJson()).allow_guest !== false; }
    catch (e) { return true; }
  }

  function profiles() {
    var names = people().map(function (p) { return p.name; });
    if (allowGuest() || !names.length) names.push('Guest');
    return names;
  }

  function wakeStep(overlay, onDone) {
    try { global.Stride.dim(false); } catch (e) {}
    var st = 'awake';
    try { st = global.Stride.wakeState(); } catch (e) {}
    if (st === 'awake') { onDone(); return; }

    var box = document.getElementById('wakePrompt');
    if (!box) {
      box = document.createElement('div');
      box.id = 'wakePrompt';
      box.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;background:#050b1f;display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:90;text-align:center;padding:32px';
      overlay.appendChild(box);
    }
    var timer = null;
    function finish() {
      clearInterval(timer);
      if (box.parentNode) box.parentNode.removeChild(box);
      onDone();
    }
    function draw(state) {
      var h = state === 'waking' ? tr('sleep_waking_h', 'Réveil du tapis…')
            : state === 'unreachable' ? tr('sleep_unreach_h', "Le tapis n'a pas répondu.")
            : tr('sleep_asleep_h', 'Le tapis est en veille.');
      var p = state === 'waking' ? tr('sleep_waking_p', 'Cela prend un instant.')
            : state === 'unreachable' ? tr('sleep_unreach_p', 'Éteignez-le au mur puis rallumez-le.')
            : tr('sleep_asleep_p', 'Réveiller aussi le tapis ?');
      box.innerHTML = '<div style="font-size:44px;font-weight:200;color:#eaf0ff">' + h + '</div>' +
        '<div style="margin-top:14px;font-size:19px;color:#7f92c4;max-width:640px">' + p + '</div>' +
        (state === 'waking' ? '' :
          '<div style="margin-top:38px;display:flex;justify-content:center">' +
          '<button id="wkBtnGo" style="width:220px;height:74px;max-width:none;margin:0 12px;border:2px solid #39e0ff;color:#39e0ff;background:rgba(57,224,255,.12);border-radius:26px;font-size:18px">' + tr('btn_wake', 'RÉVEILLER') + '</button>' +
          '<button id="wkBtnNo" style="width:220px;height:74px;max-width:none;margin:0 12px;border:2px solid #1e3068;color:#eaf0ff;background:rgba(22,37,90,.5);border-radius:26px;font-size:18px">' + tr('btn_not_now', 'PAS MAINTENANT') + '</button>' +
          '</div>');
      var go = document.getElementById('wkBtnGo');
      var no = document.getElementById('wkBtnNo');
      if (go) tap(go, function () {
        try { global.Stride.wakeBoard(); } catch (e) {}
        draw('waking');
        clearInterval(timer);
        timer = setInterval(function () {
          var cur = 'awake';
          try { cur = global.Stride.wakeState(); } catch (e) {}
          if (cur === 'awake') finish();
          else if (cur === 'unreachable') { clearInterval(timer); draw('unreachable'); }
        }, 250);
      });
      if (no) tap(no, finish);
    }
    draw(st);
  }

  var fitInstalled = false;
  function fitScreen() {
    var vw = global.innerWidth || 1280;
    var vh = global.innerHeight || 800;
    var pct = 100;
    try {
      var st = JSON.parse(global.Stride.settingsJson());
      if (st && st.ui_scale) pct = Number(st.ui_scale);
      if (pct < 85 || pct > 125 || isNaN(pct)) pct = 100;
    } catch (e) {}
    var s = Math.min(vw / 1280, vh / 800) * (pct / 100);
    var x = Math.round((vw - 1280 * s) / 2);
    var y = Math.round((vh - 800 * s) / 2);
    var b = global.document.body;
    var h = global.document.documentElement;
    if (!b || !h) return;
    var bg = global.getComputedStyle ? global.getComputedStyle(b).backgroundColor : '';
    if (bg) h.style.backgroundColor = bg;
    h.style.width = '100%';
    h.style.height = '100%';
    h.style.overflow = 'hidden';
    b.style.position = 'fixed';
    b.style.left = Math.round(x / s) + 'px';
    b.style.top = Math.round(y / s) + 'px';
    b.style.width = '1280px';
    b.style.height = '800px';
    b.style.margin = '0';
    b.style.zoom = s.toFixed(4);
    if (!fitInstalled) {
      fitInstalled = true;
      global.addEventListener('resize', fitScreen);
      global.document.addEventListener('stride-ui-scale-changed', fitScreen);
      global.document.addEventListener('stride-settings-closed', fitScreen);
    }
  }

  function stub() {
    if (global.Stride && global.Stride.pause) return false;
    var store = {
      people: [{ id: 'paulo', name: 'Paulo', speed_unit: 'kph' }],
      default_walker: '',
      allow_guest: true,
      language: 'fr',
      warmup_min: 2,
      cooldown_min: 2,
      warmup_kph: 3.0,
      hr_source: 'auto',
      hr_addr: '',
      hr_name: '',
      sleep_min: 5,
      brightness: 'normal',
      ui_scale: 100
    };
    global.Stride = {
      choose: function () {},
      skipWarmup: function () {},
      skipCooldown: function () {},
      pause: function () {},
      resume: function () {},
      end: function () {},
      home: function () {},
      speed: function () {},
      setSpeed: function () {},
      setResumeSpeed: function () {},
      incline: function () {},
      fan: function () {},
      setFan: function () {},
      ackDmk: function () {},
      wakeState: function () { return 'awake'; },
      wakeBoard: function () {},
      dumpFlightBox: function () { return ''; },
      setWalker: function () {},
      setSpeedUnit: function () {},
      quitApp: function () {},
      settingsJson: function () { return JSON.stringify(store); },
      saveSetting: function (k, v) { store[k] = v; },
      addPerson: function (n) { store.people.push({ id: n.toLowerCase(), name: n, speed_unit: 'kph' }); return JSON.stringify(store); },
      removePerson: function (n) { store.people = store.people.filter(function (p) { return p.name !== n; }); return JSON.stringify(store); },
      resetSettings: function () { return JSON.stringify(store); },
      hrScan: function () {},
      hrFound: function () { return '[]'; },
      hrPair: function () {},
      hrForget: function () {},
      hrStatus: function () { return JSON.stringify({ available: true, scanning: false, connected: false, bpm: 0, battery: -1, name: '', address: '' }); },
      boardLimits: function () { return JSON.stringify({ minGrade: -2, maxGrade: 10, minKph: 1.0, maxKph: 19.31 }); },
      about: function () { return JSON.stringify({ version: '1.0.0', build: 1, board: 'FitPro · device 0x04', android: '7.0' }); },
      labScenarios: function () { return '{"scenarios":[]}'; },
      labBuild: function () { return JSON.stringify({ version: '1.0.0', build: 1, commit: 'stub', dirty: false, engineHash: 'stub', debug: true, maxTestKph: 16 }); },
      labAutostart: function () { return ''; },
      labStartRun: function () { return 'stub-run'; },
      labBegin: function () {},
      labMark: function () {},
      labEnd: function () {},
      labFinish: function () { return ''; },
      labReports: function () { return '[]'; },
      dim: function () {}
    };
    return true;
  }

  global.STRIDE = {
    track: track,
    tap: tap,
    stepper: stepper,
    suppress: suppress,
    justWoke: justWoke,
    wakeStep: wakeStep,
    fitScreen: fitScreen,
    mmss: mmss,
    nf: nf,
    people: people,
    profiles: profiles,
    defaultWalker: defaultWalker,
    allowGuest: allowGuest,
    stub: stub,
    $: function (id) { return document.getElementById(id); }
  };
})(window);
