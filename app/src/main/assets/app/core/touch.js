/* ===========================================================================
   STRIDE Next UI v2 — Touch Input, Screen Scaling & 400 m Track Geometry.
   Pure ES5 for Android 7.0 (Chromium 51).
   Also exposes `window.STRIDE` compatibility helpers used by `stride-lab.js`.
   =========================================================================== */
(function (global) {
  'use strict';

  var quietUntil = 0;

  function suppress(ms) {
    quietUntil = Date.now() + (ms || 500);
  }

  function justWoke() {
    return Date.now() < quietUntil;
  }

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
    el.addEventListener('click', function (e) {
      if (!handled && !justWoke()) fn(e);
    });
    return el;
  }

  var HOLD_MS = 550;
  var REPEAT_START_MS = 420;
  var REPEAT_MIN_MS = 110;
  var REPEAT_DECAY = 0.82;

  function stepper(el, fn, fine, coarse) {
    if (!el) return el;
    var holdTimer = null;
    var repeatTimer = null;
    var handled = false;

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
      holdTimer = null;
      repeatTimer = null;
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

  var fitInstalled = false;
  var lastScalePct = 100;

  function fitScreen(uiScalePct) {
    if (uiScalePct != null) {
      var n = Number(uiScalePct);
      if (!isNaN(n) && n >= 85 && n <= 125) lastScalePct = n;
    }
    var vw = global.innerWidth || 1280;
    var vh = global.innerHeight || 800;
    var s = Math.min(vw / 1280, vh / 800) * (lastScalePct / 100);
    var x = Math.round((vw - 1280 * s) / 2);
    var y = Math.round((vh - 800 * s) / 2);
    var b = global.document.body;
    var h = global.document.documentElement;
    if (h) {
      h.style.width = '100%';
      h.style.height = '100%';
      h.style.overflow = 'hidden';
      h.style.background = '#050b1f';
    }
    if (b) {
      b.style.position = 'fixed';
      b.style.left = x + 'px';
      b.style.top = y + 'px';
      b.style.width = '1280px';
      b.style.height = '800px';
      b.style.margin = '0';
      b.style.transformOrigin = '0 0';
      b.style.webkitTransformOrigin = '0 0';
      b.style.transform = 'scale(' + s + ')';
      b.style.webkitTransform = 'scale(' + s + ')';
    }
    if (!fitInstalled) {
      fitInstalled = true;
      global.addEventListener('resize', function () { fitScreen(); });
    }
  }

  function trackGeometry(opts) {
    opts = opts || {};
    var straight = opts.straight == null ? 248 : opts.straight;
    var radius = opts.radius == null ? 158 : opts.radius;
    var cx = opts.cx == null ? 0 : opts.cx;
    var cy = opts.cy == null ? 0 : opts.cy;
    var squash = opts.squash == null ? 1 : opts.squash;
    var lapMetres = opts.lapMetres || 400;
    var samples = opts.samples || 720;

    var half = straight / 2;
    var bend = Math.PI * radius;
    var perimeter = 2 * straight + 2 * bend;

    function trueAt(d) {
      d = d % perimeter;
      if (d < 0) d += perimeter;
      var th;
      if (d <= straight) return { x: -half + d, y: -radius, tx: 1, ty: 0 };
      if (d <= straight + bend) {
        th = (d - straight) / radius;
        return {
          x: half + radius * Math.sin(th),
          y: -radius * Math.cos(th),
          tx: Math.cos(th),
          ty: Math.sin(th)
        };
      }
      if (d <= 2 * straight + bend) {
        return { x: half - (d - straight - bend), y: radius, tx: -1, ty: 0 };
      }
      th = (d - 2 * straight - bend) / radius;
      return {
        x: -half - radius * Math.sin(th),
        y: radius * Math.cos(th),
        tx: -Math.cos(th),
        ty: -Math.sin(th)
      };
    }

    function toScreen(p) {
      var tx = p.tx;
      var ty = p.ty * squash;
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
      var pt = toScreen(trueAt((i / samples) * perimeter));
      var dx = pt.x - prev.x;
      var dy = pt.y - prev.y;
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
        var r = radius - (inset || 0);
        var ry = r * squash;
        var l = r2(cx - half);
        var rt = r2(cx + half);
        var t = r2(cy - ry);
        var b = r2(cy + ry);
        r = r2(r);
        ry = r2(ry);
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

  var api = {
    tap: tap,
    stepper: stepper,
    suppress: suppress,
    justWoke: justWoke,
    fitScreen: fitScreen,
    track: trackGeometry
  };

  global.STRIDE_TOUCH = api;
  // Compatibility alias expected by `stride-lab.js`
  global.STRIDE = api;
})(window);
