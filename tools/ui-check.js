#!/usr/bin/env node
/* ===========================================================================
   STRIDE Next — Zero-dependency static UI checker (`tools/ui-check.js`).
   Validates Zone B WebView assets (`app/src/main/assets/app/`):
     (a) JS syntax + ES5-only (Android 7.0 / Chromium 51)          [ERROR]
     (b) Forbidden modern CSS (gap, grid, aspect-ratio, scroll-snap) [ERROR]
     (c) FR / EN i18n dictionary key parity                         [ERROR]
     (d) Undefined `t('key')` calls                                 [ERROR]
     (e) Unused i18n keys                                           [WARN]
     (f) Unused CSS classes (informative)                           [WARN]
     (g) Known orphan references from earlier refactors             [WARN]
   Pass `--strict` to also exit non-zero on warnings.
   =========================================================================== */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var STRICT = process.argv.indexOf('--strict') >= 0;
var ASSETS_DIR = path.resolve(__dirname, '..', 'app', 'src', 'main', 'assets', 'app');
var DEBUG_LAB_JS = path.resolve(__dirname, '..', 'app', 'src', 'debug', 'assets', 'app', 'lab', 'stride-lab.js');

var ORPHAN_REFS = [
  'hcAxisTap',
  { needle: 'hcRangeSeg', file: 'huds/hud-studio.js' },
  'spdModeTap',
  'bKeyInc',
  'ICO_BOLT_SM',
  'stu-sp-watts'
];

var ES6_RE = /\blet\s+|\bconst\s+|=>|`|\.includes\(|\.startsWith\(|\.endsWith\(|Object\.(assign|entries|values)\b|Array\.from\b|\.find\(|\bPromise\b|\?\.|\?\?|\.\.\.|\basync\b|\bawait\b|\bclass\s+|\.pad(Start|End)\(/;
var CSS_BAD_RULES = [
  { label: 'gap', re: /(^|[;{\s])(row-|column-)?gap\s*:/i },
  { label: 'display: grid', re: /display\s*:\s*grid\b/i },
  { label: 'aspect-ratio', re: /aspect-ratio\s*:/i },
  { label: 'scroll-snap-type', re: /scroll-snap-type\s*:/i },
  { label: 'backdrop-filter', re: /backdrop-filter\s*:/i },
  { label: 'inset', re: /(^|[;{\s])inset\s*:/i },
  { label: 'position: sticky', re: /position\s*:\s*sticky\b/i },
  { label: 'overscroll-behavior', re: /overscroll-behavior/i },
  { label: 'clamp/min/max()', re: /:\s*[^;]*(^|[\s,(])(clamp|min|max)\(/i }
];

function walk(dir, out) {
  var entries = fs.readdirSync(dir).sort();
  for (var i = 0; i < entries.length; i++) {
    var full = path.join(dir, entries[i]);
    if (fs.statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function stripJsComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function stripJsCommentsAndStrings(code) {
  var out = '';
  var i = 0;
  var n = code.length;
  while (i < n) {
    var ch = code[i];
    var nx = i + 1 < n ? code[i + 1] : '';
    if (ch === '/' && nx === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '/' && nx === '/') {
      i += 2;
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      var q = ch;
      i++;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === q) {
          i++;
          break;
        }
        if (code[i] === '\n') out += '\n';
        i++;
      }
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function stripCssComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, '');
}

function rel(file) {
  return path.relative(ASSETS_DIR, file).replace(/\\/g, '/');
}

function loadLangDict(filePath, langCode) {
  var ctx = { console: console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(filePath, 'utf8'), ctx, { filename: rel(filePath) });
  return (ctx.STRIDE_LANGS && ctx.STRIDE_LANGS[langCode]) || {};
}

var errors = [];
var warnings = [];

var allFiles = walk(ASSETS_DIR, []);
var jsFiles = allFiles.filter(function (f) { return /\.js$/.test(f); });
var cssFiles = allFiles.filter(function (f) { return /\.css$/.test(f); });
var htmlFile = path.join(ASSETS_DIR, 'index.html');

var contents = {};
for (var i = 0; i < allFiles.length; i++) {
  contents[allFiles[i]] = fs.readFileSync(allFiles[i], 'utf8');
}
var htmlText = contents[htmlFile] || '';

// (a) JS syntax & ES5-only
for (var ji = 0; ji < jsFiles.length; ji++) {
  var jf = jsFiles[ji];
  var jRel = rel(jf);
  var rawJs = contents[jf];
  try {
    new vm.Script(rawJs, { filename: jRel });
  } catch (e) {
    errors.push('[a] Syntax error in ' + jRel + ': ' + e.message);
  }
  var cleanJs = stripJsCommentsAndStrings(rawJs);
  var es6Match = cleanJs.match(ES6_RE);
  if (es6Match) {
    errors.push('[a] ES6+ token "' + es6Match[0].trim() + '" in ' + jRel);
  }
}

var checkedJsCount = jsFiles.length;
if (fs.existsSync(DEBUG_LAB_JS)) {
  checkedJsCount++;
  var labRel = path.relative(path.resolve(__dirname, '..'), DEBUG_LAB_JS).replace(/\\/g, '/');
  var labRaw = fs.readFileSync(DEBUG_LAB_JS, 'utf8');
  try {
    new vm.Script(labRaw, { filename: labRel });
  } catch (e) {
    errors.push('[a] Syntax error in ' + labRel + ': ' + e.message);
  }
  var labClean = stripJsCommentsAndStrings(labRaw);
  var labEs6 = labClean.match(ES6_RE);
  if (labEs6) {
    errors.push('[a] ES6+ token "' + labEs6[0].trim() + '" in ' + labRel);
  }
}

// (b) Chromium 51 CSS compatibility
for (var ci = 0; ci < cssFiles.length; ci++) {
  var cf = cssFiles[ci];
  var cRel = rel(cf);
  var cleanCss = stripCssComments(contents[cf]);
  for (var ri = 0; ri < CSS_BAD_RULES.length; ri++) {
    if (CSS_BAD_RULES[ri].re.test(cleanCss)) {
      errors.push('[b] Unsupported CSS (' + CSS_BAD_RULES[ri].label + ') in ' + cRel);
    }
  }
}

// (c) FR / EN key parity
var frPath = path.join(ASSETS_DIR, 'core', 'lang-fr.js');
var enPath = path.join(ASSETS_DIR, 'core', 'lang-en.js');
var frDict = {};
var enDict = {};
try {
  frDict = loadLangDict(frPath, 'fr');
  enDict = loadLangDict(enPath, 'en');
} catch (e) {
  errors.push('[c] Failed to load language dictionaries: ' + e.message);
}
var frKeys = Object.keys(frDict);
var enKeys = Object.keys(enDict);
var missingInEn = frKeys.filter(function (k) { return !Object.prototype.hasOwnProperty.call(enDict, k); });
var missingInFr = enKeys.filter(function (k) { return !Object.prototype.hasOwnProperty.call(frDict, k); });
if (missingInEn.length) errors.push('[c] Keys missing in EN: ' + missingInEn.join(', '));
if (missingInFr.length) errors.push('[c] Keys missing in FR: ' + missingInFr.join(', '));

// (d) Undefined t('key') calls & (e) Unused i18n keys
var nonLangFiles = jsFiles.filter(function (f) { return !/\/lang-(fr|en)\.js$/.test(f.replace(/\\/g, '/')); });
var nonLangText = nonLangFiles.map(function (f) { return contents[f]; }).join('\n') + '\n' + htmlText;

var undefinedKeys = {};
var tCallRe = /\bt\(\s*['"]([a-zA-Z0-9_]+)['"]/g;
var keyPropRe = /\b(?:nameKey|descKey|titleKey|bodyKey)\s*:\s*['"]([a-zA-Z0-9_]+)['"]/g;
for (var ni = 0; ni < nonLangFiles.length; ni++) {
  var srcNoComments = stripJsComments(contents[nonLangFiles[ni]]);
  var m;
  while ((m = tCallRe.exec(srcNoComments)) !== null) {
    var key = m[1];
    if (!Object.prototype.hasOwnProperty.call(frDict, key) || !Object.prototype.hasOwnProperty.call(enDict, key)) {
      undefinedKeys[key] = true;
    }
  }
  var km;
  while ((km = keyPropRe.exec(srcNoComments)) !== null) {
    var pKey = km[1];
    if (!Object.prototype.hasOwnProperty.call(frDict, pKey) || !Object.prototype.hasOwnProperty.call(enDict, pKey)) {
      undefinedKeys[pKey] = true;
    }
  }
}
var undefList = Object.keys(undefinedKeys).sort();
if (undefList.length) errors.push('[d] Undefined t() keys: ' + undefList.join(', '));

var unusedKeys = frKeys.filter(function (k) {
  return nonLangText.indexOf(k) < 0;
});
if (unusedKeys.length) {
  warnings.push('[e] Unused i18n keys (' + unusedKeys.length + '): ' + unusedKeys.join(', '));
}

// (f) Unused CSS classes (informative)
var cssClasses = {};
var clsRe = /\.([a-zA-Z][a-zA-Z0-9_-]+)/g;
for (var cfIdx = 0; cfIdx < cssFiles.length; cfIdx++) {
  var cBody = stripCssComments(contents[cssFiles[cfIdx]]);
  var cm;
  while ((cm = clsRe.exec(cBody)) !== null) {
    cssClasses[cm[1]] = true;
  }
}
var jsPlusHtml = jsFiles.map(function (f) { return contents[f]; }).join('\n') + '\n' + htmlText;
var unusedClasses = Object.keys(cssClasses).filter(function (c) { return jsPlusHtml.indexOf(c) < 0; });
if (unusedClasses.length) {
  warnings.push('[f] Unused CSS classes (' + unusedClasses.length + '): ' + unusedClasses.join(', '));
}

// (g) Known orphan references
var scanFiles = jsFiles.concat(cssFiles).concat(fs.existsSync(htmlFile) ? [htmlFile] : []);
for (var oi = 0; oi < ORPHAN_REFS.length; oi++) {
  var ref = ORPHAN_REFS[oi];
  var needle = (typeof ref === 'string') ? ref : ref.needle;
  var scopeFile = (typeof ref === 'string') ? null : ref.file;
  var hits = [];
  for (var si = 0; si < scanFiles.length; si++) {
    var sRel = rel(scanFiles[si]);
    if (scopeFile && sRel !== scopeFile) continue;
    if (contents[scanFiles[si]].indexOf(needle) >= 0) hits.push(sRel);
  }
  if (hits.length) {
    warnings.push('[g] Orphan reference "' + needle + '" in: ' + hits.join(', '));
  }
}

console.log('STRIDE Next UI Check (' + checkedJsCount + ' JS, ' + cssFiles.length + ' CSS, ' + frKeys.length + ' i18n keys)');
if (warnings.length) {
  console.log('\nWARNINGS (' + warnings.length + '):');
  for (var wi = 0; wi < warnings.length; wi++) console.log('  - ' + warnings[wi]);
}
if (errors.length) {
  console.error('\nERRORS (' + errors.length + '):');
  for (var ei = 0; ei < errors.length; ei++) console.error('  - ' + errors[ei]);
}

var failed = errors.length > 0 || (STRICT && warnings.length > 0);
console.log('\n' + (failed ? 'FAIL' : 'OK') + ' — ' + errors.length + ' error(s), ' + warnings.length + ' warning(s)');
process.exit(failed ? 1 : 0);
