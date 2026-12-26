/* ===========================================================================
   STRIDE Next UI v2 — Studio Top-Bar Metrics Catalog (`STRIDE_STUDIO_METRICS`).
   Provides categorized telemetry metrics, SVG icons, calculations (GAP, VAM,
   METs, projections, efficiency), and per-profile `hudPrefs.studio` slot
   serialization (up to 3 metrics per slot, 5 slots total).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var SLOT_COUNT = 5;
  var MAX_PER_SLOT = 3;

  var DEFAULT_SLOTS = [
    ['dist', 'lap'],
    ['time', 'ztm'],
    ['pace', 'apce', 'gap'],
    ['cal', 'wat'],
    ['elev', 'vam']
  ];

  function t(k, vars) { return global.STRIDE_I18N.t(k, vars); }

  function svg(color, body) {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="' + color +
      '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';
  }

  var ICONS = {
    route: svg('#a78bfa', '<circle cx="6" cy="19" r="2.2"></circle><path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"></path><circle cx="18" cy="5" r="2.2"></circle>'),
    clock: svg('#2dd4bf', '<circle cx="12" cy="13" r="8"></circle><path d="M12 9v4l2.5 2"></path><path d="M9 2.5h6"></path>'),
    track: svg('#c084fc', '<rect x="3" y="6" width="18" height="12" rx="6"></rect><rect x="7" y="9.5" width="10" height="5" rx="2.5"></rect>'),
    flag:  svg('#818cf8', '<path d="M5 21V4"></path><path d="M5 5h12l-2.5 4L17 13H5"></path>'),
    pace:  svg('#60a5fa', '<path d="M12 14l4-4"></path><path d="M3.34 19a10 10 0 1 1 17.32 0"></path>'),
    gap:   svg('#38bdf8', '<path d="M3 18l7-7 4 4 7-9"></path><path d="M16 6h5v5"></path>'),
    split: svg('#7dd3fc', '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5h4"></path>'),
    speed: svg('#67e8f9', '<path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z"></path>'),
    bolt:  svg('#fbbf24', '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>'),
    flame: svg('#fb923c', '<path d="M12 2c.5 3.5-2 5.5-2 8.5 0 1.4 1.1 2.5 2.5 2.5S15 11.9 15 10.5c0-1 .4-2 1-2.8 1.9 1.6 3 4 3 6.8A7 7 0 1 1 5 14.5C5 10.2 8.2 5.8 12 2z"></path>'),
    met:   svg('#facc15', '<circle cx="12" cy="5" r="2.2"></circle><path d="M7 21l3-6 2 2 3-5"></path><path d="M6 12l4-2 4 2 4-2"></path>'),
    mount: svg('#34d399', '<path d="m3 19 6-11 4 6 3-4 5 9z"></path>'),
    vam:   svg('#4ade80', '<path d="M12 19V5"></path><path d="M6 11l6-6 6 6"></path><path d="M5 19h14"></path>'),
    slope: svg('#d6b27c', '<path d="M3 19L21 7v12H3z"></path>'),
    heart: svg('#f43f5e', '<path d="M12 20.5l-1.35-1.23C5.8 14.9 2.5 11.9 2.5 8.3A4.8 4.8 0 0 1 7.3 3.5c1.6 0 3.1.75 4.05 1.95L12 6.2l.65-.75A5.2 5.2 0 0 1 16.7 3.5a4.8 4.8 0 0 1 4.8 4.8c0 3.6-3.3 6.6-8.15 10.98L12 20.5z"></path>'),
    ecg:   svg('#fb7185', '<polyline points="2 12 6 12 9 5 13 19 16 12 22 12"></polyline>'),
    eff:   svg('#f472b6', '<path d="M4 17l5-5 4 3 7-8"></path><circle cx="20" cy="7" r="2"></circle>')
  };

  /**
   * Minetti (2002) energy cost ratio for Grade Adjusted Pace (GAP).
   * Converts treadmill speed + grade (%) to equivalent flat-ground speed (km/h).
   */
  function gradeAdjustedSpeedKph(speedKph, inclinePct) {
    if (!speedKph || speedKph <= 0.1) return 0;
    var i = (Number(inclinePct) || 0) / 100;
    if (i < -0.15) i = -0.15;
    if (i > 0.30) i = 0.30;
    var i2 = i * i;
    var i3 = i2 * i;
    var i4 = i2 * i2;
    var i5 = i4 * i;
    var cost = 155.4 * i5 - 30.4 * i4 - 43.3 * i3 + 46.3 * i2 + 19.5 * i + 3.6;
    if (cost < 1.2) cost = 1.2;
    return speedKph * (cost / 3.6);
  }

  /** ACSM walking/running VO2 estimate converted to METs (smooth blend 6.5..8.0 km/h). */
  function estimateMets(speedKph, inclinePct) {
    if (!speedKph || speedKph <= 0.1) return 1.0;
    var vMpm = (speedKph * 1000) / 60;
    var grade = Math.max(0, Number(inclinePct) || 0) / 100;
    var vo2Walk = 0.1 * vMpm + 1.8 * vMpm * grade + 3.5;
    var vo2Run = 0.2 * vMpm + 0.9 * vMpm * grade + 3.5;
    var vo2;
    if (speedKph <= 6.5) {
      vo2 = vo2Walk;
    } else if (speedKph >= 8.0) {
      vo2 = vo2Run;
    } else {
      var w = (speedKph - 6.5) / 1.5;
      vo2 = vo2Walk * (1 - w) + vo2Run * w;
    }
    return Math.max(1.0, vo2 / 3.5);
  }

  /** Vertical Ascent Rate (VAM) in m/h (or ft/h if imperial). */
  function computeVam(speedKph, inclinePct, isImp) {
    if (!speedKph || speedKph <= 0.1 || !inclinePct || inclinePct <= 0) return 0;
    var mh = speedKph * 10 * inclinePct;
    return Math.round(isImp ? (mh * 3.28084) : mh);
  }

  function formatProjection(speedKph, distKm) {
    if (!speedKph || speedKph < 1.0) return '--:--';
    var sec = Math.round((distKm / speedKph) * 3600);
    if (sec > 35999) return '--:--';
    return global.STRIDE_UNITS.mmss(sec);
  }

  var SECTIONS = [
    { id: 'td', titleKey: 'stu_sec_td', metrics: ['dist', 'time', 'lap', 'p5k', 'p10k'] },
    { id: 'sp', titleKey: 'stu_sec_sp', metrics: ['pace', 'apce', 'gap', 'spl', 'spd', 'aspd', 'mspd'] },
    { id: 'pe', titleKey: 'stu_sec_pe', metrics: ['wat', 'awat', 'cal', 'calh', 'met'] },
    { id: 'el', titleKey: 'stu_sec_el', metrics: ['elev', 'vam', 'ainc', 'minc'] },
    { id: 'hr', titleKey: 'stu_sec_hr', metrics: ['hr', 'ahr', 'mhr', 'hrp', 'ztm', 'heff'] }
  ];

  var DEFS = {
    dist: {
      id: 'dist', nameKey: 'stu_m_dist', icon: ICONS.route,
      format: function (d, p) {
        var r = global.STRIDE_UNITS.distance(d.s.distanceM, p);
        return { value: r.value, unit: r.unit };
      }
    },
    time: {
      id: 'time', nameKey: 'stu_m_time', icon: ICONS.clock,
      format: function (d) {
        return { value: global.STRIDE_UNITS.mmss(d.s.elapsedSec), unit: t('stu_elapsed_short') };
      }
    },
    lap: {
      id: 'lap', nameKey: 'stu_m_lap', icon: ICONS.track,
      format: function (d) {
        var laps = (d.s.distanceM || 0) / 400;
        return { value: laps.toFixed(1), unit: t('stu_u_laps') };
      }
    },
    p5k: {
      id: 'p5k', nameKey: 'stu_m_p5k', icon: ICONS.flag,
      format: function (d) {
        var refKph = d.s.speedKph > 0.5 ? d.s.speedKph : d.s.avgSpeedKph;
        return { value: formatProjection(refKph, 5), unit: t('stu_u_p5k') };
      }
    },
    p10k: {
      id: 'p10k', nameKey: 'stu_m_p10k', icon: ICONS.flag,
      format: function (d) {
        var refKph = d.s.speedKph > 0.5 ? d.s.speedKph : d.s.avgSpeedKph;
        return { value: formatProjection(refKph, 10), unit: t('stu_u_p10k') };
      }
    },
    pace: {
      id: 'pace', nameKey: 'stu_m_pace', icon: ICONS.pace,
      format: function (d, p) {
        return { value: global.STRIDE_UNITS.paceNumber(d.s.speedKph, p), unit: global.STRIDE_UNITS.paceUnit(p) };
      }
    },
    apce: {
      id: 'apce', nameKey: 'stu_m_apce', icon: ICONS.pace,
      format: function (d, p) {
        return { value: global.STRIDE_UNITS.paceNumber(d.s.avgSpeedKph, p), unit: t('stu_avg_label') + ' ' + global.STRIDE_UNITS.paceUnit(p) };
      }
    },
    gap: {
      id: 'gap', nameKey: 'stu_m_gap', icon: ICONS.gap,
      format: function (d, p) {
        var gKph = gradeAdjustedSpeedKph(d.s.speedKph, d.s.inclinePct);
        return { value: global.STRIDE_UNITS.paceNumber(gKph, p), unit: 'GAP ' + global.STRIDE_UNITS.paceUnit(p) };
      }
    },
    spl: {
      id: 'spl', nameKey: 'stu_m_spl', icon: ICONS.split,
      format: function (d, p) {
        var kph = d.splitKph > 0.25 ? d.splitKph : 0;
        var isImp = global.STRIDE_UNITS.isImperial(p);
        return { value: global.STRIDE_UNITS.paceNumber(kph, p), unit: isImp ? t('stu_u_spl_mi') : t('stu_u_spl_km') };
      }
    },
    spd: {
      id: 'spd', nameKey: 'stu_m_spd', icon: ICONS.speed,
      format: function (d, p) {
        return { value: global.STRIDE_UNITS.speedNumber(d.s.speedKph, p), unit: global.STRIDE_UNITS.speedUnit(p) };
      }
    },
    aspd: {
      id: 'aspd', nameKey: 'stu_m_aspd', icon: ICONS.speed,
      format: function (d, p) {
        return { value: global.STRIDE_UNITS.speedNumber(d.s.avgSpeedKph, p), unit: t('stu_avg_label') + ' ' + global.STRIDE_UNITS.speedUnit(p) };
      }
    },
    mspd: {
      id: 'mspd', nameKey: 'stu_m_mspd', icon: ICONS.speed,
      format: function (d, p) {
        return { value: global.STRIDE_UNITS.speedNumber(d.s.maxSpeedKph, p), unit: t('stu_max_label') + ' ' + global.STRIDE_UNITS.speedUnit(p) };
      }
    },
    wat: {
      id: 'wat', nameKey: 'stu_m_wat', icon: ICONS.bolt,
      format: function (d) {
        return { value: String(d.watts), unit: 'W' };
      }
    },
    awat: {
      id: 'awat', nameKey: 'stu_m_awat', icon: ICONS.bolt,
      format: function (d) {
        return { value: String(d.avgWatts), unit: 'W ' + t('stu_avg_label').toLowerCase() };
      }
    },
    cal: {
      id: 'cal', nameKey: 'stu_m_cal', icon: ICONS.flame,
      format: function (d, p) {
        return { value: global.STRIDE_UNITS.formatInt(d.s.caloriesKcal, p && p.language), unit: 'kcal' };
      }
    },
    calh: {
      id: 'calh', nameKey: 'stu_m_calh', icon: ICONS.flame,
      format: function (d, p) {
        if (!d.s.speedKph || d.s.speedKph < 0.2) return { value: '0', unit: 'kcal/h' };
        var rate = Math.round(estimateMets(d.s.speedKph, d.s.inclinePct) * 73.5);
        return { value: global.STRIDE_UNITS.formatInt(rate, p && p.language), unit: 'kcal/h' };
      }
    },
    met: {
      id: 'met', nameKey: 'stu_m_met', icon: ICONS.met,
      format: function (d) {
        var m = d.s.speedKph > 0.1 ? estimateMets(d.s.speedKph, d.s.inclinePct) : 0;
        return { value: m > 0 ? m.toFixed(1) : '--', unit: 'MET' };
      }
    },
    elev: {
      id: 'elev', nameKey: 'stu_m_elev', icon: ICONS.mount,
      format: function (d, p) {
        var isImp = global.STRIDE_UNITS.isImperial(p);
        return { value: String(d.elevDisp), unit: isImp ? t('stu_vert_gain_ft') : t('stu_vert_gain_m') };
      }
    },
    vam: {
      id: 'vam', nameKey: 'stu_m_vam', icon: ICONS.vam,
      format: function (d, p) {
        var isImp = global.STRIDE_UNITS.isImperial(p);
        var v = computeVam(d.s.speedKph, d.s.inclinePct, isImp);
        return { value: global.STRIDE_UNITS.formatInt(v, p && p.language), unit: isImp ? 'ft/h VAM' : 'm/h VAM' };
      }
    },
    ainc: {
      id: 'ainc', nameKey: 'stu_m_ainc', icon: ICONS.slope,
      format: function (d) {
        return { value: d.s.avgInclinePct.toFixed(1) + '%', unit: t('stu_incline_short') + ' ' + t('stu_avg_label').toLowerCase() };
      }
    },
    minc: {
      id: 'minc', nameKey: 'stu_m_minc', icon: ICONS.slope,
      format: function (d) {
        return { value: d.s.maxInclinePct.toFixed(1) + '%', unit: t('stu_incline_short') + ' ' + t('stu_max_label').toLowerCase() };
      }
    },
    hr: {
      id: 'hr', nameKey: 'stu_m_hr', icon: ICONS.heart,
      format: function (d) {
        var bpm = (d.hr && d.hr.hasHr && d.hr.displayBpm > 0) ? d.hr.displayBpm : d.s.pulseBpm;
        return { value: bpm > 0 ? String(bpm) : '--', unit: 'bpm' };
      }
    },
    ahr: {
      id: 'ahr', nameKey: 'stu_m_ahr', icon: ICONS.ecg,
      format: function (d) {
        return { value: d.s.avgPulseBpm > 0 ? String(d.s.avgPulseBpm) : '--', unit: 'bpm ' + t('stu_avg_label').toLowerCase() };
      }
    },
    mhr: {
      id: 'mhr', nameKey: 'stu_m_mhr', icon: ICONS.ecg,
      format: function (d) {
        return { value: d.s.maxPulseBpm > 0 ? String(d.s.maxPulseBpm) : '--', unit: 'bpm ' + t('stu_max_label').toLowerCase() };
      }
    },
    hrp: {
      id: 'hrp', nameKey: 'stu_m_hrp', icon: ICONS.heart,
      format: function (d, p) {
        var hasHr = !!(d.hr && d.hr.hasHr);
        var bpm = hasHr ? d.hr.displayBpm : 0;
        var cfg = d.hrTracker ? d.hrTracker.config : null;
        var info = global.STRIDE_HR_ZONES.displayPercent(bpm, cfg, p && p.language);
        var lbl = String(info.suffix || '%').replace(/^%\s*/, '') || '%';
        return { value: (hasHr && info.pct != null ? (info.pct + '%') : '--'), unit: lbl };
      }
    },
    ztm: {
      id: 'ztm', nameKey: 'stu_m_ztm', icon: ICONS.clock,
      format: function (d) {
        var val = (d.hr && d.hr.hasHr && d.zoneStintIdx >= 0)
          ? global.STRIDE_HUD_COMMON.formatMmssPad(d.zoneStintSec)
          : '--:--';
        return { value: val, unit: t('stu_u_in_zone') };
      }
    },
    heff: {
      id: 'heff', nameKey: 'stu_m_heff', icon: ICONS.eff,
      format: function (d) {
        var bpm = (d.hr && d.hr.hasHr && d.hr.displayBpm > 0) ? d.hr.displayBpm : d.s.pulseBpm;
        if (!bpm || bpm < 40 || !d.watts || d.watts <= 0) {
          return { value: '--', unit: 'W/bpm' };
        }
        return { value: (d.watts / bpm).toFixed(2), unit: 'W/bpm' };
      }
    }
  };

  function get(id) {
    return (id && DEFS[id]) ? DEFS[id] : DEFS.dist;
  }

  function defaultSlots() {
    var out = [];
    for (var i = 0; i < SLOT_COUNT; i++) {
      out.push(DEFAULT_SLOTS[i].slice());
    }
    return out;
  }

  function parseSlotList(raw, fallback) {
    if (typeof raw !== 'string' || !raw) return fallback.slice();
    var parts = raw.split(',');
    var out = [];
    var seen = {};
    for (var i = 0; i < parts.length && out.length < MAX_PER_SLOT; i++) {
      var id = parts[i].replace(/^\s+|\s+$/g, '');
      if (id && DEFS[id] && !seen[id]) {
        seen[id] = true;
        out.push(id);
      }
    }
    return out.length ? out : fallback.slice();
  }

  function readSlots(profile) {
    var ext = profile && profile.extensions;
    var all = ext && ext.hudPrefs;
    var saved = (all && all.studio && typeof all.studio === 'object') ? all.studio : {};
    var out = [];
    for (var i = 0; i < SLOT_COUNT; i++) {
      out.push(parseSlotList(saved['top' + i], DEFAULT_SLOTS[i]));
    }
    return out;
  }

  function serializeSlots(slots) {
    var patch = {};
    for (var i = 0; i < SLOT_COUNT; i++) {
      var list = (slots && slots[i] && slots[i].length) ? slots[i] : DEFAULT_SLOTS[i];
      var clean = [];
      for (var k = 0; k < list.length && clean.length < MAX_PER_SLOT; k++) {
        if (DEFS[list[k]]) clean.push(list[k]);
      }
      patch['top' + i] = (clean.length ? clean : DEFAULT_SLOTS[i]).join(',');
    }
    return patch;
  }

  global.STRIDE_STUDIO_METRICS = {
    SLOT_COUNT: SLOT_COUNT,
    MAX_PER_SLOT: MAX_PER_SLOT,
    ICONS: ICONS,
    SECTIONS: SECTIONS,
    DEFS: DEFS,
    get: get,
    defaultSlots: defaultSlots,
    readSlots: readSlots,
    serializeSlots: serializeSlots,
    gradeAdjustedSpeedKph: gradeAdjustedSpeedKph,
    estimateMets: estimateMets,
    computeVam: computeVam
  };
})(window);
