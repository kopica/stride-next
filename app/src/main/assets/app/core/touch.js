/* ===========================================================================
   STRIDE Next UI v2 — Touch Input, Screen Scaling & 400 m Track Geometry.
   Pure ES5 for Android 7.0 (Chromium 51).
   Also exposes `window.STRIDE` compatibility helpers used by `stride-lab.js`.
   =========================================================================== */
(function (global) {
  'use strict';

  function nowMs() {
    if (global.STRIDE_UTIL && global.STRIDE_UTIL.nowMs) return global.STRIDE_UTIL.nowMs();
    return (global.performance && typeof global.performance.now === 'function')
      ? global.performance.now()
      : Date.now();
  }

  var quietUntil = 0;

  function suppress(ms) {
    var target = nowMs() + (ms || 500);
    if (target > quietUntil) quietUntil = target;
  }

  function justWoke() {
    return nowMs() < quietUntil;
  }

  var TAP_MOVE_PX = 14;

  // Fires on touchend if finger did not scroll (>14px). Allows native scrolling
  // inside modals/lists and lets child long-press gestures complete without
  // parent touchstart intercepting them at t=0.
  function tap(el, fn) {
    if (!el) return el;
    var handled = false;
    var tracking = false;
    var moved = false;
    var startX = 0;
    var startY = 0;

    el.addEventListener('touchstart', function (e) {
      handled = true;
      var pt = e.touches && e.touches[0];
      if (!pt || (e.touches && e.touches.length > 1)) {
        tracking = false;
        el.classList.remove('down');
        return;
      }
      tracking = true;
      moved = false;
      startX = pt.clientX;
      startY = pt.clientY;
      el.classList.add('down');
    }, { passive: true });

    el.addEventListener('touchmove', function (e) {
      if (!tracking || moved) return;
      var pt = e.touches && e.touches[0];
      if (!pt) return;
      if (Math.abs(pt.clientX - startX) > TAP_MOVE_PX ||
          Math.abs(pt.clientY - startY) > TAP_MOVE_PX) {
        moved = true;
        tracking = false;
        el.classList.remove('down');
      }
    }, { passive: true });

    el.addEventListener('touchend', function (e) {
      var shouldFire = tracking && !moved;
      tracking = false;
      moved = false;
      el.classList.remove('down');
      if (shouldFire) {
        e.preventDefault();
        if (!justWoke()) fn(e);
      }
    }, { passive: false });

    el.addEventListener('touchcancel', function () {
      tracking = false;
      moved = false;
      el.classList.remove('down');
    });

    el.addEventListener('click', function (e) {
      if (!handled && !justWoke()) fn(e);
    });
    return el;
  }

  // Immediate touchstart trigger reserved for safety-critical controls (STOP, DMK).
  function tapInstant(el, fn) {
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
  var activeSteppers = [];

  function stopAllSteppers() {
    var kept = [];
    for (var i = 0; i < activeSteppers.length; i++) {
      var item = activeSteppers[i];
      try { item.end(); } catch (e) {}
      if (global.document.body && global.document.body.contains(item.el)) {
        kept.push(item);
      }
    }
    activeSteppers = kept;
  }
  if (global.addEventListener) {
    global.addEventListener('blur', stopAllSteppers);
  }
  if (global.document && global.document.addEventListener) {
    global.document.addEventListener('visibilitychange', function () {
      if (global.document.hidden) stopAllSteppers();
    });
  }

  function stepper(el, fn, fine, coarse) {
    if (!el) return el;
    var holdTimer = null;
    var repeatTimer = null;
    var active = false;
    var handled = false;

    function end() {
      active = false;
      clearTimeout(holdTimer);
      clearTimeout(repeatTimer);
      holdTimer = null;
      repeatTimer = null;
      el.classList.remove('down');
    }

    function begin() {
      if (active || justWoke()) return;
      end();
      active = true;
      el.classList.add('down');
      fn(fine);
      var gap = REPEAT_START_MS;
      function again() {
        if (!active || !global.document.body || !global.document.body.contains(el)) {
          end();
          return;
        }
        fn(coarse);
        if (!active) return;
        gap = Math.max(REPEAT_MIN_MS, gap * REPEAT_DECAY);
        repeatTimer = setTimeout(again, gap);
      }
      holdTimer = setTimeout(again, HOLD_MS);
    }

    // Prune detached steppers before registering to prevent growth across HUD mounts
    if (activeSteppers.length > 12 && global.document.body) {
      var live = [];
      for (var k = 0; k < activeSteppers.length; k++) {
        if (global.document.body.contains(activeSteppers[k].el)) live.push(activeSteppers[k]);
      }
      activeSteppers = live;
    }
    activeSteppers.push({ el: el, end: end });

    el.addEventListener('touchstart', function (e) {
      handled = true;
      e.preventDefault();
      // Ignore extra fingers while already held so timers can never be orphaned.
      if (active) return;
      begin();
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
  var lastFitKey = '';

  function fitScreen(uiScalePct) {
    if (uiScalePct != null) {
      var n = Number(uiScalePct);
      if (!isNaN(n) && n >= 85 && n <= 125) lastScalePct = n;
    }
    var vw = global.innerWidth || 1280;
    var vh = global.innerHeight || 800;
    var fitKey = vw + 'x' + vh + '@' + lastScalePct;
    if (fitInstalled && fitKey === lastFitKey) return;
    lastFitKey = fitKey;
    // Adapt scale to any ProForm screen resolution (800x480, 1024x600, 1280x720,
    // 1280x800, 1920x1080, etc.) while filling 100% of the viewport with zero black bars.
    var s = Math.min(vw / 1180, vh / 800) * (lastScalePct / 100);
    if (!s || s <= 0.1) s = 1;
    var logicalW = Math.ceil(vw / s);
    var logicalH = Math.ceil(vh / s);
    var b = global.document.body;
    var h = global.document.documentElement;
    if (h) {
      h.style.width = '100%';
      h.style.height = '100%';
      h.style.overflow = 'hidden';
      h.style.background = '#07080d';
    }
    if (b) {
      b.style.position = 'fixed';
      b.style.left = '0px';
      b.style.top = '0px';
      b.style.width = logicalW + 'px';
      b.style.height = logicalH + 'px';
      b.style.margin = '0';
      b.style.transform = '';
      b.style.webkitTransform = '';
      b.style.transformOrigin = '';
      b.style.webkitTransformOrigin = '';
      b.style.zoom = s.toFixed(4);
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

  function swipe(el, onStep, opts) {
    if (!el || typeof onStep !== 'function') return el;
    opts = opts || {};
    var minDx = opts.minDx != null ? opts.minDx : 48;
    var ratio = opts.ratio != null ? opts.ratio : 1.3;
    var ignoreTarget = opts.shouldIgnoreTarget || function (node, stopEl) {
      var cur = node;
      while (cur && cur !== stopEl) {
        if (cur.tagName && String(cur.tagName).toUpperCase() === 'BUTTON') return true;
        cur = cur.parentNode;
      }
      return false;
    };
    var shouldCancel = opts.shouldCancel || null;

    var touchActive = false;
    var sx = 0;
    var sy = 0;
    el.addEventListener('touchstart', function (e) {
      var pt = e.touches && e.touches[0];
      if (!pt || (e.touches && e.touches.length > 1) || ignoreTarget(e.target, el)) {
        touchActive = false;
        return;
      }
      touchActive = true;
      sx = pt.clientX;
      sy = pt.clientY;
    }, { passive: true });
    el.addEventListener('touchend', function (e) {
      if (!touchActive) return;
      touchActive = false;
      if (shouldCancel && shouldCancel()) return;
      var pt = e.changedTouches && e.changedTouches[0];
      if (!pt) return;
      var dx = pt.clientX - sx;
      var dy = pt.clientY - sy;
      if (Math.abs(dx) >= minDx && Math.abs(dx) > Math.abs(dy) * ratio) {
        onStep(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
    el.addEventListener('touchcancel', function () { touchActive = false; });

    var mouseActive = false;
    var mx = 0;
    var my = 0;
    el.addEventListener('mousedown', function (e) {
      if (ignoreTarget(e.target, el)) {
        mouseActive = false;
        return;
      }
      mouseActive = true;
      mx = e.clientX;
      my = e.clientY;
    });
    el.addEventListener('mouseup', function (e) {
      if (!mouseActive) return;
      mouseActive = false;
      if (shouldCancel && shouldCancel()) return;
      var dx = e.clientX - mx;
      var dy = e.clientY - my;
      if (Math.abs(dx) >= minDx && Math.abs(dx) > Math.abs(dy) * ratio) {
        onStep(dx < 0 ? 1 : -1);
      }
    });
    el.addEventListener('mouseleave', function () { mouseActive = false; });
    return el;
  }

  var api = {
    nowMs: nowMs,
    tap: tap,
    tapInstant: tapInstant,
    stepper: stepper,
    swipe: swipe,
    stopAllSteppers: stopAllSteppers,
    suppress: suppress,
    justWoke: justWoke,
    fitScreen: fitScreen,
    track: trackGeometry
  };

  global.STRIDE_TOUCH = api;
})(window);
