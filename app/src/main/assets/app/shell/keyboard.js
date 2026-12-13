/* ===========================================================================
   STRIDE Next UI v2 — Reusable On-Screen Touch Keyboard + Avatar Color Picker.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var PALETTE = ['#39e0ff', '#5dff9b', '#ff9d3c', '#b388ff', '#ff5c7a', '#ffd54f', '#4dd0e1', '#81c784'];
  var backdrop = null;
  var kbShift = true;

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

  /**
   * opts: {
   *   title: string,
   *   initialValue: string,
   *   showColors: boolean,
   *   initialColor: string,
   *   maxLength: number (default 20),
   *   onSubmit: function(value, color) -> string|null (return error message to stay open)
   * }
   */
  function open(opts) {
    ensureDom();
    opts = opts || {};
    var val = String(opts.initialValue || '');
    var color = opts.initialColor || PALETTE[0];
    var maxLen = opts.maxLength || 20;
    var errMsg = '';
    kbShift = !val.length;

    function draw() {
      var rows = [
        ['\u00c9', '\u00c8', '\u00ca', '\u00c0', '\u00c7', '-', '\''],
        ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
        ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
        ['SHIFT', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'DEL'],
        ['SPACE']
      ];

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
              '<div class="kb-preview">' + esc(val || ' ') + '</div>' +
              '<div class="kb-err">' + esc(errMsg) + '</div>' +
            '</div>' +
            '<div>' +
              '<button type="button" class="v2-btn" id="kbCancel" style="margin-right:12px">' + esc(t('btn_cancel')) + '</button>' +
              '<button type="button" class="v2-btn pri" id="kbOk">' + esc(t('kb_done')) + '</button>' +
            '</div>' +
          '</div>' +
          colorHtml +
          '<div id="kbRows"></div>' +
        '</div>';

      backdrop.classList.add('open');

      if (opts.showColors) {
        var swatches = backdrop.querySelectorAll('.kb-swatch');
        for (var i = 0; i < swatches.length; i++) {
          (function (btn) {
            STRIDE_TOUCH.tap(btn, function () {
              color = btn.getAttribute('data-color') || PALETTE[0];
              draw();
            });
          })(swatches[i]);
        }
      }

      STRIDE_TOUCH.tap(document.getElementById('kbCancel'), close);
      STRIDE_TOUCH.tap(document.getElementById('kbOk'), function () {
        var clean = val.trim();
        if (!clean) {
          errMsg = t('gs_name_error');
          draw();
          return;
        }
        if (typeof opts.onSubmit === 'function') {
          var err = opts.onSubmit(clean, color);
          if (err) {
            errMsg = err;
            draw();
            return;
          }
        }
        close();
      });

      var holder = document.getElementById('kbRows');
      for (var r = 0; r < rows.length; r++) {
        var line = document.createElement('div');
        line.className = 'kb-row';
        for (var k = 0; k < rows[r].length; k++) {
          (function (key) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'kb-key' + (key === 'SHIFT' && kbShift ? ' on' : '');
            if (key === 'SHIFT') {
              b.textContent = t('kb_shift');
              b.style.minWidth = '112px';
              STRIDE_TOUCH.tap(b, function () { kbShift = !kbShift; draw(); });
            } else if (key === 'DEL') {
              b.textContent = t('kb_delete');
              b.style.minWidth = '136px';
              STRIDE_TOUCH.tap(b, function () {
                val = val.slice(0, -1);
                errMsg = '';
                kbShift = !val.length;
                draw();
              });
            } else if (key === 'SPACE') {
              b.textContent = t('kb_space');
              b.style.minWidth = '380px';
              STRIDE_TOUCH.tap(b, function () {
                if (val.length < maxLen) { val += ' '; kbShift = true; errMsg = ''; draw(); }
              });
            } else {
              var ch = kbShift ? key : key.toLowerCase();
              b.textContent = ch;
              STRIDE_TOUCH.tap(b, function () {
                if (val.length < maxLen) {
                  val += ch;
                  kbShift = false;
                  errMsg = '';
                  draw();
                }
              });
            }
            line.appendChild(b);
          })(rows[r][k]);
        }
        holder.appendChild(line);
      }
    }

    draw();
  }

  global.STRIDE_KEYBOARD = {
    open: open,
    close: close,
    PALETTE: PALETTE
  };
})(window);
