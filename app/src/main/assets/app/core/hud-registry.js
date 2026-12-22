/* ===========================================================================
   STRIDE Next UI v2 — Modular Workout HUD Plugin Registry (`STRIDE_HUDS`).
   Adding a new workout interface is a single JS file calling:
     STRIDE_HUDS.register({
       id: 'my_hud',
       nameKey: 'hud_my_name',
       descKey: 'hud_my_desc',
       theme: 'dark',
       previewHtml: '...',
       mount: function (container, actions, ctx) { ... },
       render: function (state, profile, ctx) { ... },
       unmount: function () { ... }
     });
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var order = [];
  var byId = {};
  var mountedId = null;
  var mountedContainer = null;

  function register(def) {
    if (!def || !def.id || typeof def.mount !== 'function' || typeof def.render !== 'function') {
      return false;
    }
    var id = String(def.id).toLowerCase();
    def.id = id;
    if (!byId[id]) {
      order.push(id);
    }
    byId[id] = def;
    return true;
  }

  function list() {
    var out = [];
    for (var i = 0; i < order.length; i++) {
      out.push(byId[order[i]]);
    }
    return out;
  }

  function get(id) {
    var key = id ? String(id).toLowerCase() : '';
    if (key && byId[key]) return byId[key];
    if (byId.track) return byId.track;
    return order.length ? byId[order[0]] : null;
  }

  function resolveId(id) {
    var def = get(id);
    return def ? def.id : '';
  }

  function indexOf(id) {
    if (!order.length) return -1;
    var key = resolveId(id);
    for (var i = 0; i < order.length; i++) {
      if (order[i] === key) return i;
    }
    return 0;
  }

  function displayName(defOrId, i18n) {
    var def = (defOrId && typeof defOrId === 'object') ? defOrId : get(defOrId);
    if (!def) return String(defOrId || '');
    var key = def.nameKey || def.id;
    return (i18n && typeof i18n.t === 'function') ? i18n.t(key) : key;
  }

  function previewHtml(def, ctx) {
    var fallback = '<div class="hud-prev"></div>';
    if (!def) return fallback;
    if (typeof def.previewHtml === 'function') {
      try {
        var html = def.previewHtml(ctx);
        return (typeof html === 'string' && html) ? html : fallback;
      } catch (e) {
        return fallback;
      }
    }
    return (typeof def.previewHtml === 'string' && def.previewHtml) ? def.previewHtml : fallback;
  }

  function unmountActive() {
    if (!mountedId) return;
    var prev = byId[mountedId];
    mountedId = null;
    if (global.STRIDE_TOUCH && global.STRIDE_TOUCH.stopAllSteppers) {
      global.STRIDE_TOUCH.stopAllSteppers();
    }
    if (prev && typeof prev.unmount === 'function') {
      try { prev.unmount(); } catch (e) {}
    }
    if (mountedContainer) {
      mountedContainer.innerHTML = '';
      mountedContainer = null;
    }
  }

  function mountActive(hudId, container, actions, ctx) {
    var def = get(hudId);
    if (!def || !container) return null;
    var key = String(def.id).toLowerCase();
    if (mountedId === key && mountedContainer === container) {
      return def;
    }
    unmountActive();
    mountedId = key;
    mountedContainer = container;
    container.innerHTML = '';
    try {
      def.mount(container, actions, ctx);
    } catch (e) {
      if (global.console && console.error) console.error('HUD mount failed:', def.id, e);
    }
    return def;
  }

  function renderActive(state, profile, ctx) {
    if (!mountedId) return;
    var def = byId[mountedId];
    if (!def) return;
    try {
      def.render(state, profile, ctx);
    } catch (e) {
      if (global.console && console.error) console.error('HUD render failed:', def.id, e);
    }
  }

  global.STRIDE_HUDS = {
    register: register,
    list: list,
    get: get,
    resolveId: resolveId,
    indexOf: indexOf,
    displayName: displayName,
    previewHtml: previewHtml,
    mountActive: mountActive,
    renderActive: renderActive,
    unmountActive: unmountActive
  };
})(window);
