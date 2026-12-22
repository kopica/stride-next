/* ===========================================================================
   STRIDE Next UI v2 — Embedded SVG Avatar Icons (`STRIDE_ICONS`).
   100% offline, crisp at any resolution, pure ES5 for Chromium 51.
   =========================================================================== */
(function (global) {
  'use strict';

  var ICONS = [
    { id: '', labelFr: 'Initiales', labelEn: 'Initials', path: '' },
    { id: 'bolt', labelFr: '\u00c9clair', labelEn: 'Bolt', path: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>' },
    { id: 'flame', labelFr: 'Flamme', labelEn: 'Flame', path: '<path d="M12 2c.5 3.5-2 5.5-2 8.5 0 1.4 1.1 2.5 2.5 2.5S15 11.9 15 10.5c0-1 .4-2 1-2.8 1.9 1.6 3 4 3 6.8A7 7 0 1 1 5 14.5C5 10.2 8.2 5.8 12 2z"/>' },
    { id: 'heart', labelFr: 'C\u0153ur', labelEn: 'Heart', path: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21.2l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z"/>' },
    { id: 'star', labelFr: '\u00c9toile', labelEn: 'Star', path: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/>' },
    { id: 'trophy', labelFr: 'Troph\u00e9e', labelEn: 'Trophy', path: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.7V17c0 .5-.5 1-1 1.4-1.1.7-2 1.8-2 3.6h10c0-1.8-.9-2.9-2-3.6-.5-.4-1-.9-1-1.4v-2.3"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/>' },
    { id: 'mountain', labelFr: 'Montagne', labelEn: 'Mountain', path: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>' },
    { id: 'sun', labelFr: 'Soleil', labelEn: 'Sun', path: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.9 4.9 1.4 1.4"/><path d="m17.7 17.7 1.4 1.4"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.3 17.7-1.4 1.4"/><path d="m19.1 4.9-1.4 1.4"/>' },
    { id: 'moon', labelFr: 'Lune', labelEn: 'Moon', path: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>' },
    { id: 'music', labelFr: 'Musique', labelEn: 'Music', path: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>' },
    { id: 'timer', labelFr: 'Chrono', labelEn: 'Timer', path: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5"/><path d="M9 2h6"/>' },
    { id: 'compass', labelFr: 'Boussole', labelEn: 'Compass', path: '<circle cx="12" cy="12" r="10"/><polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8"/>' },
    { id: 'crown', labelFr: 'Couronne', labelEn: 'Crown', path: '<path d="m2 7 5 5 5-7 5 7 5-5v12H2z"/>' },
    { id: 'smile', labelFr: 'Sourire', labelEn: 'Smile', path: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>' },
    { id: 'feather', labelFr: 'Plume', labelEn: 'Feather', path: '<path d="M20.2 12.2a6 6 0 0 0-8.4-8.4L5 10.6V19h8.4z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/>' },
    { id: 'rocket', labelFr: 'Fus\u00e9e', labelEn: 'Rocket', path: '<path d="M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2 0-2.8-.8-.7-2-.7-3-.2z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.9A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22.4 22.4 0 0 1-4 2z"/><path d="M9 12H4s.6-3 2-4c1.6-1 5 0 5 0"/><path d="M12 15v5s3-.6 4-2c1-1.6 0-5 0-5"/>' }
  ];

  var PALETTE = ['#39e0ff', '#5dff9b', '#ff9d3c', '#b388ff', '#ff5c7a', '#ffd54f', '#4dd0e1', '#81c784'];

  var GEAR_SVG =
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="3"></circle>' +
      '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>' +
    '</svg>';

  var CHECK_SVG =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' +
      '<polyline points="20 6 9 17 4 12"/>' +
    '</svg>';

  var BY_ID = {};
  for (var i = 0; i < ICONS.length; i++) {
    BY_ID[ICONS[i].id] = ICONS[i];
  }

  function initials(name) {
    var clean = String(name || '').trim() || '?';
    var parts = clean.split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function svg(id, sizePx) {
    var def = BY_ID[id];
    if (!def || !def.path) return '';
    var sz = sizePx || 36;
    return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + def.path + '</svg>';
  }

  function avatarContent(profile, sizePx) {
    if (profile && profile.icon && BY_ID[profile.icon] && BY_ID[profile.icon].path) {
      return svg(profile.icon, sizePx || 38);
    }
    return global.STRIDE_I18N.esc(initials(profile ? profile.name : '?'));
  }

  function guestSvg(sizePx) {
    var sz = sizePx || 48;
    return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="currentColor" stroke="none">' +
      '<circle cx="12" cy="8" r="4"/>' +
      '<path d="M4 20c0-3.9 3.6-6.5 8-6.5s8 2.6 8 6.5z"/>' +
    '</svg>';
  }

  global.STRIDE_ICONS = {
    list: ICONS,
    PALETTE: PALETTE,
    GEAR_SVG: GEAR_SVG,
    CHECK_SVG: CHECK_SVG,
    svg: svg,
    initials: initials,
    avatarContent: avatarContent,
    guestSvg: guestSvg
  };
})(window);
