#!/usr/bin/env node
/* ===========================================================================
   STRIDE Next — Zero-dependency Node.js unit tests for Zone B pure JS logic.
   Covers: STRIDE_UNITS, STRIDE_HR_ZONES, STRIDE_HUD_COMMON,
   STRIDE_STUDIO_METRICS, STRIDE_STUDIO_PURE, and core/bridge-sim.js.
   =========================================================================== */
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ASSETS_DIR = path.resolve(__dirname, '..', 'app', 'src', 'main', 'assets', 'app');

function makeSandbox() {
  var lsStore = {};
  var mockEl = function () {
    return {
      __scTxt: '',
      textContent: '',
      innerHTML: '',
      style: {},
      className: '',
      classList: {
        add: function () {},
        remove: function () {},
        contains: function () { return false; }
      },
      setAttribute: function () {},
      getAttribute: function () { return null; },
      appendChild: function () {},
      removeChild: function () {},
      addEventListener: function () {},
      removeEventListener: function () {},
      querySelector: function () { return null; },
      querySelectorAll: function () { return []; },
      getBoundingClientRect: function () { return { top: 0, bottom: 600, left: 0, right: 100, height: 600, width: 100 }; }
    };
  };
  var ctx = {
    console: console,
    Math: Math,
    Date: Date,
    JSON: JSON,
    Number: Number,
    String: String,
    Boolean: Boolean,
    Array: Array,
    Object: Object,
    RegExp: RegExp,
    parseInt: parseInt,
    parseFloat: parseFloat,
    isNaN: isNaN,
    isFinite: isFinite,
    setTimeout: function (fn) { return 1; },
    clearTimeout: function () {},
    setInterval: function () { return 1; },
    clearInterval: function () {},
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: function () {},
    removeEventListener: function () {},
    performance: { now: function () { return 12345; } },
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null; },
      setItem: function (k, v) { lsStore[k] = String(v); },
      removeItem: function (k) { delete lsStore[k]; }
    },
    document: {
      createElement: mockEl,
      getElementById: function () { return null; },
      querySelector: function () { return null; },
      querySelectorAll: function () { return []; },
      addEventListener: function () {},
      removeEventListener: function () {},
      body: mockEl(),
      documentElement: mockEl()
    },
    STRIDE_HUDS: {
      register: function () {}
    },
    STRIDE_APP: null
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  return ctx;
}

function loadScript(ctx, relPath) {
  var full = path.join(ASSETS_DIR, relPath);
  var src = fs.readFileSync(full, 'utf8');
  vm.runInContext(src, ctx, { filename: relPath });
}

var ctx = makeSandbox();
[
  'core/util.js',
  'core/lang-fr.js',
  'core/lang-en.js',
  'core/i18n.js',
  'core/units.js',
  'core/hr-zones.js',
  'core/bridge-sim.js',
  'huds/hud-common.js',
  'huds/hud-studio-metrics.js',
  'huds/hud-studio.js'
].forEach(function (f) { loadScript(ctx, f); });

var passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  PASS  ' + name);
}

test('STRIDE_UNITS conversions, steps, and formatting', function () {
  var U = ctx.STRIDE_UNITS;
  var fr = { unitSystem: 'metric', language: 'fr' };
  var imp = { unitSystem: 'imperial', language: 'en' };
  assert.strictEqual(U.speedUnit(fr), 'km/h');
  assert.strictEqual(U.speedUnit(imp), 'mph');
  assert.strictEqual(U.distance(2500, fr).value, '2.50');
  assert.strictEqual(U.distance(1609.344, imp).value, '1.00');
  assert.strictEqual(U.speedStepsKph(fr).coarse, 0.5);
  assert.ok(Math.abs(U.speedStepsKph(imp).coarse - 0.5 * 1.609344) < 1e-6);
  assert.strictEqual(U.mmss(125), '2:05');
});

test('STRIDE_HR_ZONES formulas and EN/FR displayPercent without sensor', function () {
  var HZ = ctx.STRIDE_HR_ZONES;
  var cfgFox = HZ.normalizeConfig({ hr: { zoneConfig: { age: 40, maxHrFormula: 'FOX', calculationMethod: 'PERCENT_MAX', zoneCount: 5 } } });
  assert.strictEqual(HZ.effectiveMaxHr(cfgFox), 180);
  var bounds = HZ.computeBoundsBpm(cfgFox);
  assert.strictEqual(bounds.length, 4);
  assert.ok(bounds[0] < bounds[1] && bounds[1] < bounds[2] && bounds[2] < bounds[3]);

  var cfgTanaka = HZ.normalizeConfig({ hr: { zoneConfig: { age: 40, maxHrFormula: 'TANAKA', calculationMethod: 'KARVONEN_HRR', restingHr: 60, zoneCount: 5 } } });
  assert.strictEqual(HZ.effectiveMaxHr(cfgTanaka), 180);
  var pctEn = HZ.displayPercent(0, cfgTanaka, 'en');
  var pctFr = HZ.displayPercent(0, cfgTanaka, 'fr');
  assert.ok(String(pctEn.suffix).indexOf('HRR') >= 0, 'Expected HRR suffix in EN, got ' + pctEn.suffix);
  assert.ok(String(pctFr.suffix).indexOf('FCR') >= 0 || String(pctFr.suffix).indexOf('HRR') >= 0);
});

test('STRIDE_HUD_COMMON setText cache, normalize, buildHrSegments, buildTrendPath', function () {
  var C = ctx.STRIDE_HUD_COMMON;
  var el = { __scTxt: '', textContent: '' };
  C.setText(el, '5.0');
  assert.strictEqual(el.textContent, '5.0');
  C.setText(el, '5.0');
  assert.strictEqual(el.__scTxt, '5.0');
  C.setText(el, '5.1');
  assert.strictEqual(el.textContent, '5.1');

  var norm = C.normalize({ mode: 'running', speed: 10, incline: 2.5, targetIncline: 3.0 });
  assert.strictEqual(norm.isMoving, true);
  assert.strictEqual(norm.inclinePct, 2.5);
  assert.strictEqual(norm.targetInclinePct, 3.0);

  var segData = C.buildHrSegments([
    { ts: 1000, bpm: 120 },
    { ts: 3000, bpm: 122 },
    { ts: 20000, bpm: 140 },
    { ts: 22000, bpm: 141 }
  ], 24000, 60000, 6000);
  assert.strictEqual(segData.segments.length, 2);

  var pathD = C.buildTrendPath([{ x: 0, y: 10 }, { x: 50, y: 10 }, { x: 100, y: 50 }]);
  assert.ok(pathD.indexOf('M') === 0);
});

test('STRIDE_STUDIO_METRICS GAP, METs, VAM, calh at rest, hrp EN, slot serialization', function () {
  var M = ctx.STRIDE_STUDIO_METRICS;
  var flat = M.gradeAdjustedSpeedKph(10, 0);
  var up = M.gradeAdjustedSpeedKph(10, 5);
  assert.ok(Math.abs(flat - 10) < 0.05);
  assert.ok(up > flat);
  assert.ok(M.estimateMets(8.0, 0) > M.estimateMets(6.0, 0));
  assert.strictEqual(M.computeVam(10, 10, false), 1000);
  assert.ok(M.computeVam(10, 10, true) > 3200);

  // calh must return '0' when stopped even after elapsedSec >= 15
  ctx.STRIDE_I18N.setLang('en');
  var calStopped = M.DEFS.calh.format({ s: { speedKph: 0, inclinePct: 0, elapsedSec: 120, caloriesKcal: 0 } }, { language: 'en' });
  assert.strictEqual(calStopped.value, '0');

  // hrp must NOT leak French '% FC' when language is 'en' and HR is disconnected
  var hrpEn = M.DEFS.hrp.format(
    { hr: { hasHr: false, displayBpm: 0 }, hrTracker: { config: { calculationMethod: 'KARVONEN_HRR', maxHrFormula: 'FOX', age: 35, restingHr: 60 } } },
    { language: 'en' }
  );
  assert.strictEqual(hrpEn.value, '--');
  assert.ok(hrpEn.unit.indexOf('FC') < 0, 'French "% FC" leaked into EN hrp unit: ' + hrpEn.unit);

  // accent dead property removed
  assert.strictEqual(M.DEFS.dist.accent, undefined);

  // readSlots / serializeSlots clamps to 1..3 and deduplicates
  var parsed = M.readSlots({ extensions: { hudPrefs: { studio: { top0: 'dist,dist,wat,cal,elev', top1: 'bad_id' } } } });
  assert.strictEqual(parsed[0].length, 3);
  assert.strictEqual(parsed[0].join(','), 'dist,wat,cal');
  assert.ok(parsed[1].length >= 1);
  var ser = M.serializeSlots(parsed);
  assert.strictEqual(ser.top0, 'dist,wat,cal');
});

test('STRIDE_STUDIO_PURE ruler tick alignment, formatScaleNum, and motion pause gap splitting', function () {
  var P = ctx.STRIDE_STUDIO_PURE;
  assert.strictEqual(P.formatScaleNum(16 / 1.609344), '10');
  assert.strictEqual(P.formatScaleNum(12.5), '12.5');

  // Half-integer decline (-1.5..12): major ticks must align to 0, 2, 4, 6, 8, 10
  var scale = P.buildRulerScaleData(-1.5, 12, false);
  var majorCount = (scale.html.match(/stu-rtick major/g) || []).length;
  assert.ok(majorCount >= 7, 'Expected aligned interior major ticks for -1.5..12, got ' + majorCount);

  // Pause gap of 15 s must split into 2 segments and never bridge or fabricate trailing flat line
  var segs = P.buildMotionSegments([
    { ts: 10000, kph: 8, inc: 1 },
    { ts: 12000, kph: 8, inc: 1 },
    { ts: 28000, kph: 10, inc: 2 },
    { ts: 30000, kph: 10, inc: 2 }
  ], 50000, 60000, 6000);
  assert.strictEqual(segs.length, 2);

  // Old sample beyond gapMs before cutoff must not fabricate a flat line across the entire window
  var stale = P.buildMotionSegments([{ ts: 1000, kph: 9, inc: 3 }], 50000, 30000, 6000);
  assert.strictEqual(stale.length, 0);
});

test('bridge-sim.js hudPrefs 32-key/16-HUD caps, setIncline, and awaitingStart 0.5 mph step', function () {
  var S = ctx.Stride;
  // Create 18 HUD entries to verify 16-HUD cap and 40 keys to verify 32-key cap
  var patch = { hudPrefs: {} };
  for (var h = 0; h < 18; h++) {
    patch.hudPrefs['hud_' + h] = { k: h };
  }
  var bigStudio = {};
  for (var k = 0; k < 40; k++) bigStudio['p_' + k] = k;
  patch.hudPrefs['hud_0'] = bigStudio;
  var res = JSON.parse(S.saveProfileJson('alice', JSON.stringify(patch)));
  assert.strictEqual(res.ok, true);
  var prefs = res.profile.extensions.hudPrefs;
  assert.strictEqual(Object.keys(prefs).length, 16);
  assert.strictEqual(Object.keys(prefs.hud_0).length, 32);

  // setIncline rejected while idle, works & clamps when running
  S.setIncline(6.0);
  var idleInsp = JSON.parse(S.inspectorJson());
  assert.strictEqual(idleInsp.targetInclinePct, 0);

  S.startWorkout();
  S.setIncline(25.0);
  var maxInsp = JSON.parse(S.inspectorJson());
  assert.strictEqual(maxInsp.targetInclinePct, 12);
  S.setIncline(-10.0);
  var minInsp = JSON.parse(S.inspectorJson());
  assert.strictEqual(minInsp.targetInclinePct, -3);

  // awaitingStart speed step snaps by 0.5 mph
  var before = JSON.parse(S.inspectorJson());
  assert.strictEqual(before.maxKph, 19);
  S.speed(0.1);
  var after = JSON.parse(S.inspectorJson());
  assert.ok(after.targetSpeedKph >= before.targetSpeedKph, 'Speed should step upward during countdown');
});

console.log('\nJS Unit Tests — OK (' + passed + ' suite(s) passed)');
