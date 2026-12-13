/* ===========================================================================
   STRIDE Next UI v2 — Centralized Unit Conversions (`STRIDE_UNITS`).
   TreadmillBox always reports SI (`km/h`, `metres`, `%`, `seconds`).
   Every displayed speed, distance, pace, step, and preset converts here from
   the active person's `unitSystem` (`metric` | `imperial`) and `speedMode`
   (`speed` | `pace`).
   Pure ES5 for Android 7.0 (Chromium 51).
   =========================================================================== */
(function (global) {
  'use strict';

  var KM_PER_MI = 1.609344;
  var METRES_PER_MI = 1609.344;

  function isImperial(profile) {
    return !!(profile && profile.unitSystem === 'imperial');
  }

  function isPace(profile) {
    return !!(profile && profile.speedMode === 'pace');
  }

  function kphToDisplay(kph, profile) {
    var v = Number(kph) || 0;
    return isImperial(profile) ? (v / KM_PER_MI) : v;
  }

  function displayToKph(val, profile) {
    var v = Number(val) || 0;
    return isImperial(profile) ? (v * KM_PER_MI) : v;
  }

  function speedNumber(kph, profile) {
    return kphToDisplay(kph, profile).toFixed(1);
  }

  function speedUnit(profile) {
    return isImperial(profile) ? 'mph' : 'km/h';
  }

  function speedLabel(kph, profile) {
    return speedNumber(kph, profile) + ' ' + speedUnit(profile);
  }

  function paceUnit(profile) {
    return isImperial(profile) ? 'min/mi' : 'min/km';
  }

  function paceNumber(kph, profile) {
    var spd = kphToDisplay(kph, profile);
    if (spd < 0.25) return '--:--';
    var secPerUnit = Math.round(3600 / spd);
    if (secPerUnit > 5999) return '--:--';
    var m = Math.floor(secPerUnit / 60);
    var s = secPerUnit % 60;
    return m + ':' + (s < 10 ? '0' + s : '' + s);
  }

  /**
   * Returns both primary and secondary representations according to the person's
   * `unitSystem` and `speedMode` (`speed` vs `pace`).
   */
  function displaySpeed(kph, profile) {
    var spdStr = speedNumber(kph, profile);
    var spdUnit = speedUnit(profile);
    var pStr = paceNumber(kph, profile);
    var pUnit = paceUnit(profile);
    if (isPace(profile)) {
      return {
        isPace: true,
        primary: pStr,
        unit: pUnit,
        secondary: spdStr + ' ' + spdUnit
      };
    }
    return {
      isPace: false,
      primary: spdStr,
      unit: spdUnit,
      secondary: pStr + ' ' + pUnit
    };
  }

  function distance(metres, profile) {
    var m = Math.max(0, Number(metres) || 0);
    if (isImperial(profile)) {
      return { value: (m / METRES_PER_MI).toFixed(2), unit: 'mi' };
    }
    return { value: (m / 1000).toFixed(2), unit: 'km' };
  }

  function distanceLabel(metres, profile) {
    var d = distance(metres, profile);
    return d.value + ' ' + d.unit;
  }

  /** Fine & coarse speed delta in SI `km/h` matching 0.1 / 0.5 in the person's unit. */
  function speedStepsKph(profile) {
    if (isImperial(profile)) {
      return { fine: 0.1 * KM_PER_MI, coarse: 0.5 * KM_PER_MI };
    }
    return { fine: 0.1, coarse: 0.5 };
  }

  /**
   * Warm-up speed presets clamped inside TreadmillBox's `[1.6..6.0 km/h]` safety band,
   * formatted naturally in the person's unit system.
   */
  function warmupSpeedPresets(profile) {
    if (isImperial(profile)) {
      return [
        { kph: 2.4, label: '1.5 mph' },
        { kph: 3.2, label: '2.0 mph' },
        { kph: 4.0, label: '2.5 mph' },
        { kph: 4.8, label: '3.0 mph' },
        { kph: 5.6, label: '3.5 mph' }
      ];
    }
    return [
      { kph: 2.0, label: '2.0 km/h' },
      { kph: 3.0, label: '3.0 km/h' },
      { kph: 4.0, label: '4.0 km/h' },
      { kph: 5.0, label: '5.0 km/h' },
      { kph: 6.0, label: '6.0 km/h' }
    ];
  }

  /** Dynamic speed presets within board `[minKph..maxKph]` in the person's units. */
  function quickSpeedPresets(minKph, maxKph, profile) {
    var lo = Number(minKph) || 1.6;
    var hi = Number(maxKph) || 16.0;
    var raw = isImperial(profile)
      ? [2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]
      : [3.0, 5.0, 6.5, 8.0, 10.0, 12.0, 14.0];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var kph = displayToKph(raw[i], profile);
      if (kph >= lo - 0.05 && kph <= hi + 0.05) {
        out.push({
          kph: Math.round(Math.min(hi, Math.max(lo, kph)) * 100) / 100,
          label: raw[i].toFixed(raw[i] % 1 === 0 ? 0 : 1)
        });
      }
    }
    return out;
  }

  function mmss(sec) {
    var s = Math.max(0, Math.round(Number(sec) || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var mm = h > 0 ? (m < 10 ? '0' + m : '' + m) : '' + m;
    return (h > 0 ? h + ':' : '') + mm + ':' + (r < 10 ? '0' + r : '' + r);
  }

  function formatInt(n, lang) {
    var sep = lang === 'fr' ? '\u202f' : ',';
    return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  }

  function unitBadge(profile) {
    if (isImperial(profile)) return isPace(profile) ? 'mph · min/mi' : 'mph · mi';
    return isPace(profile) ? 'km/h · min/km' : 'km/h · km';
  }

  global.STRIDE_UNITS = {
    KM_PER_MI: KM_PER_MI,
    isImperial: isImperial,
    isPace: isPace,
    kphToDisplay: kphToDisplay,
    displayToKph: displayToKph,
    speedNumber: speedNumber,
    speedUnit: speedUnit,
    speedLabel: speedLabel,
    paceNumber: paceNumber,
    paceUnit: paceUnit,
    displaySpeed: displaySpeed,
    distance: distance,
    distanceLabel: distanceLabel,
    speedStepsKph: speedStepsKph,
    warmupSpeedPresets: warmupSpeedPresets,
    quickSpeedPresets: quickSpeedPresets,
    mmss: mmss,
    formatInt: formatInt,
    unitBadge: unitBadge
  };
})(window);
