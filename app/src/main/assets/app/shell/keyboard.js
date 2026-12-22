/* ===========================================================================
   STRIDE Next UI v2 — Reusable On-Screen Touch Keyboard + Avatar Color Picker.
   Builds key DOM once per open() and updates text/state in place (zero DOM
   rebuild jank per keystroke on Android 7.0 MediaTek tablets).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var PALETTE = (global.STRIDE_ICONS && global.STRIDE_ICONS.PALETTE) ||
    ['#39e0ff', '#5dff9b', '#ff9d3c', '#b388ff', '#ff5c7a', '#ffd54f', '#4dd0e1', '#81c784'];
  var ROWS = [
    ['\u00c9', '\u00c8', '\u00ca', '\u00c0', '\u00c7', '-', '\''],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    ['SHIFT', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'DEL'],
    ['SPACE']
  ];

  var backdrop = null;

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }
  function esc(s) { return global.STRIDE_I18N.esc(s); }

  function ensureDom() {
    if (backdrop) return;
    backdrop = document.createElement('div');
    backdrop.className = 'kb-backdrop';
    backdrop.id = 'v2Keyboard';
    document.body.appendChild(backdrop);
  }

  function close() {
    if (!backdrop) return;
    backdrop.classList.remove('open');
    backdrop.innerHTML = '';
  }

  function open(opts) {
    ensureDom();
    opts = opts || {};
    var val = String(opts.initialValue || '');
    var color = opts.initialColor || PALETTE[0];
    var maxLen = opts.maxLength || 20;
    var errMsg = '';
    var kbShift = !val.length;

    var colorHtml = '';
    if (opts.showColors) {
      colorHtml = '<div class="kb-colors" id="kbColors">';
      for (var c = 0; c < PALETTE.length; c++) {
        var hex = PALETTE[c];
        colorHtml += '<button type="button" class="kb-swatch' + (hex === color ? ' on' : '') +
          '" data-color="' + hex + '" style="background:' + hex + '"></button>';
      }
      colorHtml += '</div>';
    }

    backdrop.innerHTML =
      '<div class="kb-sheet">' +
        '<div class="kb-head">' +
          '<div>' +
            '<div class="kb-title">' + esc(opts.title || '') + '</div>' +
            '<div class="kb-preview" id="kbPreview"></div>' +
            '<div class="kb-err" id="kbErr"></div>' +
          '</div>' +
          '<div>' +
            '<button type="button" class="v2-btn" id="kbCancel" style="margin-right:12px">' + esc(t('btn_cancel')) + '</button>' +
            '<button type="button" class="v2-btn pri" id="kbOk">' + esc(t('kb_done')) + '</button>' +
          '</div>' +
        '</div>' +
        colorHtml +
        '<div id="kbRows"></div>' +
      '</div>';

    var previewEl = document.getElementById('kbPreview');
    var errEl = document.getElementById('kbErr');
    var shiftBtn = null;
    var letterBtns = [];
    var swatchBtns = opts.showColors ? backdrop.querySelectorAll('.kb-swatch') : [];

    function syncDisplay() {
      if (previewEl) previewEl.textContent = val || ' ';
      if (errEl) errEl.textContent = errMsg;
      if (shiftBtn) {
        if (kbShift) shiftBtn.classList.add('on');
        else shiftBtn.classList.remove('on');
      }
      for (var li = 0; li < letterBtns.length; li++) {
        var item = letterBtns[li];
        item.btn.textContent = kbShift ? item.key : item.key.toLowerCase();
      }
      for (var si = 0; si < swatchBtns.length; si++) {
        var sw = swatchBtns[si];
        if (sw.getAttribute('data-color') === color) sw.classList.add('on');
        else sw.classList.remove('on');
      }
    }

    for (var i = 0; i < swatchBtns.length; i++) {
      (function (btn) {
        STRIDE_TOUCH.tap(btn, function () {
          color = btn.getAttribute('data-color') || PALETTE[0];
          syncDisplay();
        });
      })(swatchBtns[i]);
    }

    STRIDE_TOUCH.tap(document.getElementById('kbCancel'), close);
    STRIDE_TOUCH.tap(document.getElementById('kbOk'), function () {
      var clean = val.trim();
      if (!clean) {
        errMsg = t('gs_name_error');
        syncDisplay();
        return;
      }
      if (typeof opts.onSubmit === 'function') {
        var err = opts.onSubmit(clean, color);
        if (err) {
          errMsg = err;
          syncDisplay();
          return;
        }
      }
      close();
    });

    var holder = document.getElementById('kbRows');
    for (var r = 0; r < ROWS.length; r++) {
      var line = document.createElement('div');
      line.className = 'kb-row';
      for (var k = 0; k < ROWS[r].length; k++) {
        (function (key) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'kb-key';
          if (key === 'SHIFT') {
            b.textContent = t('kb_shift');
            b.style.minWidth = '112px';
            shiftBtn = b;
            STRIDE_TOUCH.tap(b, function () { kbShift = !kbShift; syncDisplay(); });
          } else if (key === 'DEL') {
            b.textContent = t('kb_delete');
            b.style.minWidth = '136px';
            STRIDE_TOUCH.tap(b, function () {
              val = val.slice(0, -1);
              errMsg = '';
              kbShift = !val.length;
              syncDisplay();
            });
          } else if (key === 'SPACE') {
            b.textContent = t('kb_space');
            b.style.minWidth = '380px';
            STRIDE_TOUCH.tap(b, function () {
              if (val.length < maxLen) {
                val += ' ';
                kbShift = true;
                errMsg = '';
                syncDisplay();
              }
            });
          } else {
            letterBtns.push({ btn: b, key: key });
            STRIDE_TOUCH.tap(b, function () {
              if (val.length < maxLen) {
                val += kbShift ? key : key.toLowerCase();
                kbShift = false;
                errMsg = '';
                syncDisplay();
              }
            });
          }
          line.appendChild(b);
        })(ROWS[r][k]);
      }
      holder.appendChild(line);
    }

    syncDisplay();
    backdrop.classList.add('open');
  }

  global.STRIDE_KEYBOARD = {
    open: open,
    close: close,
    PALETTE: PALETTE
  };
})(window);
