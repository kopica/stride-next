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
    if (id && byId[id]) return byId[id];
    if (byId.track) return byId.track;
    return order.length ? byId[order[0]] : null;
  }

  function unmountActive() {
    if (!mountedId) return;
    var prev = byId[mountedId];
    mountedId = null;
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
    if (mountedId === def.id && mountedContainer === container) {
      return def;
    }
    unmountActive();
    mountedId = def.id;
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

  function activeId() {
    return mountedId;
  }

  global.STRIDE_HUDS = {
    register: register,
    list: list,
    get: get,
    mountActive: mountActive,
    renderActive: renderActive,
    unmountActive: unmountActive,
    activeId: activeId
  };
})(window);
