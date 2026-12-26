/* ===========================================================================
   STRIDE Next UI v2 — Shared Settings Modal Shell (`STRIDE_SETTINGS_SHELL`).
   Provides lazy DOM skeleton, header/nav tab bar, polling timer management,
   and open/close lifecycle shared by Global Settings and Person Settings.
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  function create(opts) {
    var cfg = opts || {};
    var host = null;
    var titleEl = null;
    var extraEl = null;
    var extraHandler = null;
    var closeEl = null;
    var navElCache = null;
    var mainElCache = null;
    var pollTimer = null;

    function stopPoll() {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }

    function setPoll(fn, intervalMs) {
      stopPoll();
      if (typeof fn === 'function' && intervalMs > 0) {
        pollTimer = setInterval(fn, intervalMs);
      }
    }

    function ensureDom() {
      if (host) return host;
      var prefix = cfg.prefix || 'sx';
      host = document.createElement('div');
      host.className = 'sx-root';
      if (cfg.id) host.id = cfg.id;
      host.innerHTML =
        '<div class="sx-top">' +
          '<div class="sx-title" id="' + prefix + 'Title"></div>' +
          '<div class="sx-top-actions">' +
            '<button type="button" class="sx-btn sx-extra-btn" id="' + prefix + 'Extra" style="display:none"></button>' +
            '<button type="button" class="sx-btn pri" id="' + prefix + 'Close"></button>' +
          '</div>' +
        '</div>' +
        '<div class="sx-body">' +
          '<div class="sx-nav" id="' + prefix + 'Nav"></div>' +
          '<div class="sx-main" id="' + prefix + 'Main"></div>' +
        '</div>';
      document.body.appendChild(host);
      titleEl = document.getElementById(prefix + 'Title');
      extraEl = document.getElementById(prefix + 'Extra');
      closeEl = document.getElementById(prefix + 'Close');
      navElCache = document.getElementById(prefix + 'Nav');
      mainElCache = document.getElementById(prefix + 'Main');
      STRIDE_TOUCH.tap(extraEl, function () {
        if (typeof extraHandler === 'function') extraHandler();
      });
      STRIDE_TOUCH.tap(closeEl, function () { close(false); });
      return host;
    }

    function hostEl() {
      return ensureDom();
    }

    function mainEl() {
      ensureDom();
      return mainElCache;
    }

    function navEl() {
      ensureDom();
      return navElCache;
    }

    function isOpen() {
      return !!(host && host.classList.contains('open'));
    }

    function setHeader(titleText, closeText) {
      ensureDom();
      if (titleEl) titleEl.textContent = titleText || '';
      if (closeEl) closeEl.textContent = closeText || '';
    }

    function setExtraAction(label, onTap, isActive) {
      ensureDom();
      if (!extraEl) return;
      extraHandler = onTap || null;
      if (!label) {
        extraEl.style.display = 'none';
        return;
      }
      extraEl.style.display = 'inline-flex';
      extraEl.textContent = label;
      if (isActive) extraEl.classList.add('on');
      else extraEl.classList.remove('on');
    }

    function renderNav(tabs, activeTab, onSelect, extraBuilder) {
      ensureDom();
      if (!navElCache) return;
      navElCache.innerHTML = '';
      for (var i = 0; i < tabs.length; i++) {
        (function (pair) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'sx-tab' + (activeTab === pair[0] ? ' on' : '');
          b.textContent = pair[1];
          STRIDE_TOUCH.tap(b, function () {
            if (typeof onSelect === 'function') onSelect(pair[0]);
          });
          navElCache.appendChild(b);
        })(tabs[i]);
      }
      if (typeof extraBuilder === 'function') {
        extraBuilder(navElCache);
      }
    }

    function open() {
      ensureDom();
      host.classList.add('open');
    }

    function close(silent) {
      stopPoll();
      if (typeof cfg.onClose === 'function') cfg.onClose();
      if (!host || !host.classList.contains('open')) return;
      host.classList.remove('open');
      if (!silent && global.STRIDE_APP) global.STRIDE_APP.refresh();
    }

    return {
      ensureDom: ensureDom,
      hostEl: hostEl,
      mainEl: mainEl,
      navEl: navEl,
      isOpen: isOpen,
      setHeader: setHeader,
      setExtraAction: setExtraAction,
      renderNav: renderNav,
      setPoll: setPoll,
      stopPoll: stopPoll,
      open: open,
      close: close
    };
  }

  global.STRIDE_SETTINGS_SHELL = {
    create: create
  };
})(window);
