/* ===========================================================================
   STRIDE Next — « Test développeur » : guided physical test bench.
   Pure ES5 for Android 7.0 (Chromium 51).

   SAFETY CONTRACT
   - Observer only: reads the EngineState snapshots pushed to window.render().
   - The only motor call it can make is the existing Stride.setSpeed(), and only
     on an explicit "RUN" tap, only while running, never under DMK, capped at
     maxTestKph (16 km/h) — the engine clamps and the firewall filters as usual.
   - Physical STOP and the safety key always win; ABANDON never touches the motor.
   =========================================================================== */
(function (global) {
  'use strict';

  var KM_PER_MI = 1.609344;
  var TICK_MS = 200;

  var DICT = {
    nav: { fr: 'Test développeur', en: 'Developer test' },
    sub: { fr: 'Banc d\'essai physique guidé : valide le moteur sur le vrai tapis. Chaque scénario est enregistré (boîte noire) puis analysé.', en: 'Guided physical test bench: validates the engine on the real treadmill. Every scenario is recorded (black box) and analysed.' },
    build: { fr: 'Version testée', en: 'Build under test' },
    scen: { fr: 'Scénarios', en: 'Scenarios' },
    launch: { fr: 'LANCER LES TESTS', en: 'RUN TESTS' },
    reports: { fr: 'Derniers rapports', en: 'Recent reports' },
    noreports: { fr: 'Aucun rapport pour l\'instant.', en: 'No report yet.' },
    diag: { fr: 'Exporter diagnostic (boîte noire)', en: 'Export diagnostic (black box)' },
    diagbtn: { fr: 'EXPORTER', en: 'EXPORT' },
    diagdone: { fr: 'Enregistré : ', en: 'Saved: ' },
    diagfail: { fr: 'Échec de l\'export', en: 'Export failed' },
    confirmh: { fr: 'Test développeur', en: 'Developer test' },
    confirm1: { fr: 'Tu seras guidé étape par étape. Les commandes habituelles restent actives.', en: 'You will be guided step by step. All usual controls stay active.' },
    confirm2: { fr: 'Clé de sécurité attachée à toi · STOP console toujours prioritaire · vitesse max des tests : ', en: 'Safety key clipped on · console STOP always wins · max test speed: ' },
    ready: { fr: 'JE SUIS SUR LE TAPIS · LANCER', en: 'I\'M ON THE TREADMILL · START' },
    cancel: { fr: 'ANNULER', en: 'CANCEL' },
    nonesel: { fr: 'Sélectionne au moins un scénario.', en: 'Select at least one scenario.' },
    cont: { fr: 'CONTINUER', en: 'CONTINUE' },
    run: { fr: 'EXÉCUTER', en: 'RUN' },
    skip: { fr: 'PASSER', en: 'SKIP' },
    failstep: { fr: 'RIEN NE SE PASSE', en: 'NO REACTION' },
    abort: { fr: 'ABANDONNER', en: 'ABANDON' },
    briefstart: { fr: 'COMMENCER CE TEST', en: 'START THIS TEST' },
    briefnote: { fr: 'Lis toutes les étapes avant de commencer :', en: 'Read all steps before starting:' },
    skipped: { fr: 'ignoré', en: 'skipped' },
    skippeddep: { fr: 'ignoré (prérequis échoué)', en: 'skipped (prerequisite failed)' },
    prep: { fr: 'Termine la séance en cours et reviens à l\'accueil.', en: 'Finish the current workout and go back home.' },
    notready: { fr: 'Tapis pas prêt (USB, verrou ou clé). Vérifie la console…', en: 'Treadmill not ready (USB, lock or key). Check the console…' },
    cleanup: { fr: 'Termine la séance (STOP puis TERMINER) et reviens à l\'accueil.', en: 'End the workout (STOP then END) and go back home.' },
    yes: { fr: 'OUI', en: 'YES' },
    no: { fr: 'NON', en: 'NO' },
    unsure: { fr: 'PAS SÛR', en: 'NOT SURE' },
    notrun: { fr: 'Action refusée : la séance n\'est pas active.', en: 'Action refused: workout not active.' },
    sumh: { fr: 'Tests terminés', en: 'Tests finished' },
    sumabort: { fr: 'Tests abandonnés', en: 'Tests abandoned' },
    sumtxt: { fr: 'Rapport enregistré. L\'analyse définitive se fait hors ligne sur les trames brutes.', en: 'Report saved. The final analysis runs offline on the raw frames.' },
    close: { fr: 'FERMER', en: 'CLOSE' },
    pass: { fr: 'réussi', en: 'passed' },
    fail: { fr: 'échec', en: 'failed' },
    incomplete: { fr: 'incomplet', en: 'incomplete' },
    aborted: { fr: 'abandonné', en: 'aborted' },
    user: { fr: 'ton avis', en: 'your answer' },
    left: { fr: 's', en: 's' }
  };

  function lang() { return (global.STRIDE_I18N && global.STRIDE_I18N.lang) ? global.STRIDE_I18N.lang() : 'fr'; }
  function t(k) { var e = DICT[k]; return e ? (e[lang()] || e.fr) : k; }
  function tx(o) { return o ? (o[lang()] || o.fr || o.en || '') : ''; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function S() { return global.Stride || {}; }
  function call(name) {
    var a = Array.prototype.slice.call(arguments, 1);
    try { var f = S()[name]; return f ? f.apply(S(), a) : ''; } catch (e) { return ''; }
  }

  /* ---------------- Data ---------------- */
  var defs = null, build = null, selected = null;
  function loadDefs() {
    if (defs) return defs;
    try { defs = JSON.parse(call('labScenarios') || '{}').scenarios || []; } catch (e) { defs = []; }
    return defs;
  }
  function loadBuild() {
    try { build = JSON.parse(call('labBuild') || '{}'); } catch (e) { build = {}; }
    return build;
  }
  function maxKph() { var b = build || loadBuild(); return Number(b.maxTestKph) > 0 ? Number(b.maxTestKph) : 16; }
  function byId(id) {
    var d = loadDefs();
    for (var i = 0; i < d.length; i++) if (d[i].id === id) return d[i];
    return null;
  }

  /* ---------------- Conditions ---------------- */
  function cond(c, s, vars) {
    if (!c) return true;
    if (c.all) { for (var i = 0; i < c.all.length; i++) if (!cond(c.all[i], s, vars)) return false; return true; }
    if (c.any) { for (var j = 0; j < c.any.length; j++) if (cond(c.any[j], s, vars)) return true; return false; }
    if (c.not) return !cond(c.not, s, vars);
    var v = s ? s[c.f] : undefined;
    if (c.f === 'ramping' && (v == null)) v = '';
    if ('eq' in c) return v === c.eq;
    if ('ne' in c) return v !== c.ne;
    if ('in' in c) return c['in'].indexOf(v) >= 0;
    var n = Number(v);
    if (isNaN(n)) return false;
    if ('gt' in c) return n > c.gt;
    if ('gte' in c) return n >= c.gte;
    if ('lt' in c) return n < c.lt;
    if ('lte' in c) return n <= c.lte;
    var ref;
    if ('nearVar' in c) { ref = vars[c.nearVar]; return ref != null && Math.abs(n - ref) <= (c.tol || 0.1); }
    if ('ltVar' in c) { ref = vars[c.ltVar]; return ref != null && n < ref - (c.by || 0); }
    if ('lteVar' in c) { ref = vars[c.lteVar]; return ref != null && n <= ref + (c.by || 0); }
    return false;
  }

  /* ---------------- DOM ---------------- */
  var CSS = [
    '.lx-bar{position:absolute;top:0;left:0;width:1280px;height:72px;z-index:110;display:none;align-items:center;padding:0 18px;box-sizing:border-box;background:#2a1450;border-bottom:3px solid #ff9d3c;color:#fff;font-family:"Helvetica Neue",Arial,sans-serif}',
    '.lx-bar.on{display:flex}',
    '.lx-chip{flex:none;padding:6px 12px;border-radius:12px;border:2px solid #ff9d3c;color:#ff9d3c;font-size:14px;letter-spacing:.12em;margin-right:16px;white-space:nowrap}',
    '.lx-say{flex:1;font-size:22px;line-height:1.15;overflow:hidden}',
    '.lx-say.hot{color:#ffdd57;font-weight:700}',
    '.lx-meta{flex:none;font-size:20px;color:#c9b8ff;margin:0 14px;min-width:46px;text-align:right;font-variant-numeric:tabular-nums}',
    '.lx-flash{flex:none;font-size:16px;margin-right:12px;max-width:260px;white-space:nowrap;overflow:hidden}',
    '.lx-flash.ok{color:#5dff9b}.lx-flash.ko{color:#ff5c7a}',
    '.lx-b{flex:none;max-width:none;height:50px;margin:0 0 0 10px;padding:0 18px;border-radius:16px;border:2px solid #c9b8ff;background:rgba(255,255,255,.08);color:#fff;font-size:15px;letter-spacing:.08em}',
    '.lx-b.pri{border-color:#5dff9b;color:#5dff9b;background:rgba(93,255,155,.12)}',
    '.lx-b.warn{border-color:#ff5c7a;color:#ff5c7a}',
    '.lx-b.down{transform:scale(.96)}',
    '.lx-ov{position:absolute;top:0;left:0;width:1280px;height:800px;z-index:140;display:none;background:rgba(5,11,31,.97);color:#eaf0ff;font-family:"Helvetica Neue",Arial,sans-serif;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px;box-sizing:border-box}',
    '.lx-ov.on{display:flex}',
    '.lx-ov h1{font-size:40px;font-weight:300;margin:0}',
    '.lx-ov p{font-size:20px;color:#9fb0dd;margin:14px 0 0;max-width:980px;line-height:1.4}',
    '.lx-ov .lx-row{margin-top:36px;display:flex;justify-content:center}',
    '.lx-ov .lx-b{height:70px;min-width:200px;font-size:18px;margin:0 12px;border-radius:24px}',
    '.lx-brief{margin:18px 0 0;padding:18px 26px;max-width:1040px;width:100%;max-height:430px;overflow-y:auto;text-align:left;background:rgba(15,25,58,.85);border:1px solid #304582;border-radius:18px;box-sizing:border-box}',
    '.lx-brief ol{margin:10px 0 0;padding-left:26px}',
    '.lx-brief li{font-size:19px;line-height:1.45;color:#eaf0ff;margin:7px 0}',
    '.lx-brief .lx-btag{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:8px;background:#1c2d5a;color:#8bb4ff;font-size:14px}',
    '.lx-list{margin-top:22px;font-size:18px;color:#eaf0ff;text-align:left;max-width:900px}',
    '.lx-list div{padding:6px 0}',
    '.lx-ok{color:#5dff9b}.lx-ko{color:#ff5c7a}.lx-mid{color:#ff9d3c}'
  ].join('\n');

  var bar = null, ov = null;
  function ensureDom() {
    if (bar) return;
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    bar = document.createElement('div');
    bar.className = 'lx-bar';
    bar.id = 'strideLab';
    document.body.appendChild(bar);
    ov = document.createElement('div');
    ov.className = 'lx-ov';
    document.body.appendChild(ov);
  }
  function btn(label, cls, fn) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'lx-b' + (cls ? ' ' + cls : '');
    b.textContent = label;
    if (global.STRIDE && global.STRIDE.tap) global.STRIDE.tap(b, fn); else b.onclick = fn;
    return b;
  }

  /* ---------------- Runner ---------------- */
  var run = null;      // active run
  var last = null;     // last EngineState
  var timer = null;

  function now() { return Date.now(); }
  function mark(txt) { call('labMark', txt); }

  function start(ids) {
    loadDefs(); loadBuild();
    run = {
      ids: ids, idx: -1, sc: null, phase: 'idle', step: null, stepIdx: -1,
      stepAt: 0, vars: {}, steps: [], results: [], flash: null, flashAt: 0,
      runId: call('labStartRun', ids.join(',')), lastBarKey: ''
    };
    if (global.STRIDE_SETTINGS) global.STRIDE_SETTINGS.close();
    ensureDom();
    ov.classList.remove('on');
    bar.classList.add('on');
    nextScenario();
    clearInterval(timer);
    timer = setInterval(tick, TICK_MS);
  }

  function prereqFailed(reqId) {
    if (!reqId || !run) return false;
    for (var i = 0; i < run.results.length; i++) {
      var r = run.results[i];
      if (r.id === reqId) return r.live === 'fail' || r.live === 'incomplete' || r.live === 'skipped' || r.user === 'no';
    }
    return false;
  }

  function nextScenario() {
    run.idx++;
    run.sc = null;
    if (run.idx >= run.ids.length) { finish(false); return; }
    run.sc = byId(run.ids[run.idx]);
    if (!run.sc) { nextScenario(); return; }
    if (run.sc.requires && prereqFailed(run.sc.requires)) {
      var res = { live: 'skipped', user: 'auto', reason: 'requires ' + run.sc.requires, steps: [], vars: {}, title: tx(run.sc.title) };
      call('labEnd', run.sc.id, JSON.stringify(res));
      run.results.push({ id: run.sc.id, title: tx(run.sc.title), live: 'skipped', user: 'auto' });
      nextScenario();
      return;
    }
    run.vars = {}; run.steps = []; run.stepIdx = -1; run.step = null;
    run.phase = 'prep';
    run.stepAt = now();
  }

  function showBriefing() {
    run.phase = 'briefing';
    ensureDom();
    ov.innerHTML = '';
    var h = document.createElement('h1');
    h.textContent = run.sc.id + ' · ' + tx(run.sc.title);
    ov.appendChild(h);
    if (run.sc.goal) {
      var g = document.createElement('p');
      g.textContent = tx(run.sc.goal);
      ov.appendChild(g);
    }
    var box = document.createElement('div');
    box.className = 'lx-brief';
    var note = document.createElement('div');
    note.style.cssText = 'font-size:15px;color:#9fb0dd;letter-spacing:.03em';
    note.textContent = t('briefnote');
    box.appendChild(note);
    var ol = document.createElement('ol');
    var list = run.sc.steps || [];
    for (var i = 0; i < list.length; i++) {
      var st = list[i];
      if (st.kind === 'assert' || !st.say) continue;
      var li = document.createElement('li');
      li.textContent = tx(st.say);
      if (st.kind === 'hold' && st.holdSec) {
        var sp = document.createElement('span'); sp.className = 'lx-btag'; sp.textContent = st.holdSec + 's';
        li.appendChild(sp);
      }
      ol.appendChild(li);
    }
    box.appendChild(ol);
    ov.appendChild(box);
    var row = document.createElement('div');
    row.className = 'lx-row';
    row.appendChild(btn(t('briefstart'), 'pri', function () {
      ov.classList.remove('on');
      beginSteps();
    }));
    row.appendChild(btn(t('skip'), '', function () {
      ov.classList.remove('on');
      var res = { live: 'skipped', user: 'user', steps: [], vars: {}, title: tx(run.sc.title) };
      call('labEnd', run.sc.id, JSON.stringify(res));
      run.results.push({ id: run.sc.id, title: tx(run.sc.title), live: 'skipped', user: 'user' });
      nextScenario();
    }));
    row.appendChild(btn(t('abort'), 'warn', abort));
    ov.appendChild(row);
    ov.classList.add('on');
  }

  function beginSteps() {
    call('labBegin', run.sc.id);
    run.phase = 'steps';
    advance();
  }

  function advance() {
    run.stepIdx++;
    var list = run.sc.steps || [];
    if (run.stepIdx >= list.length) { toCleanup(); return; }
    run.step = list[run.stepIdx];
    run.stepAt = now();
    mark(run.sc.id + '/' + run.step.id + ' start');
    if (run.step.kind === 'assert') settle(cond(run.step.cond, last, run.vars) ? 'pass' : 'fail', 'assert');
  }

  function captureVar(step) {
    if (step.capture && last) run.vars[step.capture.var] = Number(last[step.capture.f]);
  }

  function settle(status, detail) {
    var st = run.step;
    if (!st) return;
    if (status === 'pass') captureVar(st);
    var r = { id: st.id, kind: st.kind, status: status, ms: now() - run.stepAt, detail: detail || '' };
    if (st.check) r.check = tx(st.check);
    if (last) r.at = { mode: last.mode, speed: last.speed, target: last.targetSpeed, resume: last.resumeKph, ramping: last.ramping, dmk: last.dmk };
    run.steps.push(r);
    mark(run.sc.id + '/' + st.id + ' ' + status + (detail ? ' ' + detail : ''));
    if (st.check) { run.flash = { ok: status === 'pass', txt: (status === 'pass' ? '✓ ' : '✗ ') + tx(st.check) }; run.flashAt = now(); }
    run.step = null;
    if (status === 'pass' || status === 'info') advance();
    else toCleanup();
  }

  function toCleanup() {
    run.step = null;
    run.phase = 'cleanup';
    run.stepAt = now();
  }

  function liveVerdict(steps) {
    var verdict = 'pass';
    for (var i = 0; i < steps.length; i++) {
      var r = steps[i];
      if (r.status === 'pass' || r.status === 'info') continue;
      if (r.check && r.status !== 'skip') return 'fail';
      verdict = 'incomplete';
    }
    if (run && run.sc && steps.length < (run.sc.steps || []).length && verdict === 'pass') verdict = 'incomplete';
    return verdict;
  }

  function ask() {
    run.phase = 'ask';
    ensureDom();
    ov.innerHTML = '';
    var h = document.createElement('h1');
    h.textContent = run.sc.id + ' · ' + tx(run.sc.title);
    var p = document.createElement('p');
    p.textContent = tx(run.sc.question);
    p.style.fontSize = '28px';
    p.style.color = '#eaf0ff';
    var row = document.createElement('div');
    row.className = 'lx-row';
    row.appendChild(btn(t('yes'), 'pri', function () { answer('yes'); }));
    row.appendChild(btn(t('no'), 'warn', function () { answer('no'); }));
    row.appendChild(btn(t('unsure'), '', function () { answer('unsure'); }));
    ov.appendChild(h); ov.appendChild(p); ov.appendChild(row);
    ov.classList.add('on');
  }

  function answer(user) {
    ov.classList.remove('on');
    var live = liveVerdict(run.steps);
    var res = { live: live, user: user, steps: run.steps, vars: run.vars, title: tx(run.sc.title) };
    call('labEnd', run.sc.id, JSON.stringify(res));
    run.results.push({ id: run.sc.id, title: tx(run.sc.title), live: live, user: user });
    nextScenario();
  }

  function abort() {
    if (!run) return;
    if (run.sc && run.phase !== 'prep') {
      var res = { live: 'aborted', user: '', steps: run.steps, vars: run.vars, title: tx(run.sc.title) };
      call('labEnd', run.sc.id, JSON.stringify(res));
      run.results.push({ id: run.sc.id, title: tx(run.sc.title), live: 'aborted', user: '' });
    }
    finish(true);
  }

  function finish(aborted) {
    clearInterval(timer); timer = null;
    var summary = { aborted: aborted, results: run.results };
    var path = call('labFinish', JSON.stringify(summary)) || '';
    var results = run.results;
    run = null;
    bar.classList.remove('on');
    ov.innerHTML = '';
    var h = document.createElement('h1');
    h.textContent = aborted ? t('sumabort') : t('sumh');
    var p = document.createElement('p');
    p.textContent = t('sumtxt');
    var list = document.createElement('div');
    list.className = 'lx-list';
    results.forEach(function (r) {
      var d = document.createElement('div');
      var cls = r.live === 'pass' ? 'lx-ok' : (r.live === 'fail' ? 'lx-ko' : 'lx-mid');
      d.innerHTML = '<b>' + esc(r.id) + '</b> · ' + esc(r.title) + ' — <span class="' + cls + '">' + esc(t(r.live)) + '</span>' +
        (r.user ? ' · ' + esc(t('user')) + ' : ' + esc(t(r.user === 'unsure' ? 'unsure' : r.user)) : '');
      list.appendChild(d);
    });
    var pp = document.createElement('p');
    pp.style.fontSize = '14px';
    pp.textContent = path;
    var row = document.createElement('div');
    row.className = 'lx-row';
    row.appendChild(btn(t('close'), 'pri', function () { ov.classList.remove('on'); }));
    ov.appendChild(h); ov.appendChild(p); ov.appendChild(list); ov.appendChild(pp); ov.appendChild(row);
    ov.classList.add('on');
  }

  function tick() {
    if (!run || !run.sc) return;
    var s = last || {};
    var el = (now() - run.stepAt) / 1000;
    if (run.phase === 'prep') {
      var ready = s.boardOk !== false && !s.boardLocked && !s.dmk;
      if (s.mode === 'welcome' && ready) showBriefing();
    } else if (run.phase === 'briefing') {
      return;
    } else if (run.phase === 'steps' && run.step) {
      var st = run.step;
      if (st.kind === 'wait') {
        if (st.guard && cond(st.guard, s, run.vars)) settle('fail', 'guard');
        else if (cond(st.until, s, run.vars)) settle('pass');
        else if (st.timeoutSec && el > st.timeoutSec) settle('timeout');
      } else if (st.kind === 'hold') {
        var settleSec = st.settleSec || 0;
        if (el >= settleSec && !cond(st.cond, s, run.vars)) settle('fail', 'hold-broken');
        else if (el >= (st.holdSec || 1)) settle('pass');
      }
    } else if (run.phase === 'cleanup') {
      if (s.mode === 'welcome') ask();
    }
    drawBar();
  }

  function doAction() {
    var st = run && run.step;
    if (!st || st.kind !== 'action') return;
    var a = st.action || {};
    var s = last || {};
    if (a.call === 'setSpeedMph') {
      if (s.mode !== 'running' || s.dmk || s.awaitingStart) { settle('fail', 'not-running'); flashMsg(t('notrun'), false); return; }
      var kph = Math.min(Number(a.mph) * KM_PER_MI, maxKph());
      if (!(kph > 0)) { settle('fail', 'bad-speed'); return; }
      mark(run.sc.id + '/' + st.id + ' action setSpeed kph=' + kph.toFixed(2));
      call('setSpeed', kph);
      settle('pass', 'setSpeed ' + kph.toFixed(2));
    } else {
      settle('fail', 'unknown-action');
    }
  }

  function flashMsg(txt, ok) { if (run) { run.flash = { ok: ok, txt: txt }; run.flashAt = now(); } }

  function drawBar() {
    if (!run || !run.sc || run.phase === 'ask' || run.phase === 'briefing') return;
    var st = run.step;
    var say = '', hot = false, meta = '', btns = [];
    var el = (now() - run.stepAt) / 1000;
    if (run.phase === 'prep') {
      var s = last || {};
      say = (s.mode === 'welcome') ? t('notready') : t('prep');
      btns = ['skipsc'];
    } else if (run.phase === 'cleanup') {
      say = t('cleanup');
      btns = [];
    } else if (st) {
      say = tx(st.say);
      hot = /!$/.test(say);
      if (st.kind === 'info') btns = ['cont'];
      else if (st.kind === 'action') btns = ['run', 'skip'];
      else {
        if (st.kind === 'wait' && el >= 6) btns = ['failstep', 'skip'];
        else btns = ['skip'];
        var total = st.kind === 'hold' ? (st.holdSec || 1) : (st.timeoutSec || 0);
        if (total) meta = Math.max(0, Math.ceil(total - el)) + t('left');
      }
    }
    var flash = (run.flash && now() - run.flashAt < 2500) ? run.flash : null;
    var chip = 'TEST DEV · ' + run.sc.id + ' · ' + (run.idx + 1) + '/' + run.ids.length;
    var key = [chip, say, hot, btns.join(','), flash ? flash.txt : ''].join('|');
    if (key !== run.lastBarKey) {
      run.lastBarKey = key;
      bar.innerHTML = '';
      var c = document.createElement('div'); c.className = 'lx-chip'; c.textContent = chip;
      var sy = document.createElement('div'); sy.className = 'lx-say' + (hot ? ' hot' : ''); sy.textContent = say;
      var fl = document.createElement('div'); fl.className = 'lx-flash' + (flash ? (flash.ok ? ' ok' : ' ko') : ''); fl.textContent = flash ? flash.txt : '';
      var mt = document.createElement('div'); mt.className = 'lx-meta'; mt.id = 'lxMeta';
      bar.appendChild(c); bar.appendChild(sy); bar.appendChild(fl); bar.appendChild(mt);
      btns.forEach(function (b) {
        if (b === 'cont') bar.appendChild(btn(t('cont'), 'pri', function () { if (run && run.step && run.step.kind === 'info') settle('info'); }));
        if (b === 'run') bar.appendChild(btn(t('run'), 'pri', doAction));
        if (b === 'failstep') bar.appendChild(btn(t('failstep'), 'warn', function () { if (run && run.step) settle('fail', 'no-reaction'); }));
        if (b === 'skip') bar.appendChild(btn(t('skip'), '', function () { if (run && run.step) settle('skip', 'user'); }));
        if (b === 'skipsc') bar.appendChild(btn(t('skip'), '', function () { if (run && run.phase === 'prep') nextScenario(); }));
      });
      bar.appendChild(btn(t('abort'), 'warn', abort));
    }
    var m = document.getElementById('lxMeta');
    if (m) m.textContent = meta;
  }

  /* ---------------- Launch confirmation ---------------- */
  function confirmStart(ids) {
    loadDefs(); loadBuild();
    ids = ids.filter(function (id) { return !!byId(id); });
    ensureDom();
    ov.innerHTML = '';
    var h = document.createElement('h1'); h.textContent = t('confirmh');
    var p1 = document.createElement('p'); p1.textContent = t('confirm1');
    var p2 = document.createElement('p'); p2.textContent = t('confirm2') + maxKph().toFixed(0) + ' km/h (' + (maxKph() / KM_PER_MI).toFixed(0) + ' mph)';
    p2.style.color = '#ff9d3c';
    var list = document.createElement('div'); list.className = 'lx-list';
    var mins = 0;
    ids.forEach(function (id) {
      var d = byId(id); mins += d.minutes || 2;
      var row = document.createElement('div');
      row.innerHTML = '<b>' + esc(id) + '</b> · ' + esc(tx(d.title));
      list.appendChild(row);
    });
    var b = build || {};
    var p3 = document.createElement('p'); p3.style.fontSize = '14px';
    p3.textContent = 'commit ' + (b.commit || '?') + (b.dirty ? ' (+modifs)' : '') + ' · engine ' + (b.engineHash || '?') + ' · ~' + mins + ' min';
    var row2 = document.createElement('div'); row2.className = 'lx-row';
    if (ids.length) row2.appendChild(btn(t('ready'), 'pri', function () { start(ids); }));
    row2.appendChild(btn(t('cancel'), '', function () { ov.classList.remove('on'); }));
    ov.appendChild(h); ov.appendChild(p1); ov.appendChild(p2);
    if (ids.length) ov.appendChild(list); else { var pn = document.createElement('p'); pn.textContent = t('nonesel'); ov.appendChild(pn); }
    ov.appendChild(p3); ov.appendChild(row2);
    ov.classList.add('on');
  }

  /* ---------------- Settings tab ---------------- */
  function renderSettings(box) {
    ensureDom();
    loadDefs(); loadBuild();
    if (!selected) { selected = {}; defs.forEach(function (d) { selected[d.id] = true; }); }
    var b = build || {};
    box.innerHTML = '<div class="sx-sub">' + esc(t('sub')) + '</div>' +
      '<div class="sx-group">' + esc(t('build')) + '</div>' +
      '<div class="sx-row"><div><div class="sx-rl">commit ' + esc(b.commit || '?') + (b.dirty ? ' (+modifs)' : '') + '</div>' +
      '<div class="sx-rd">engine ' + esc(b.engineHash || '?') + ' · v' + esc(b.version || '') + (b.debug ? ' · debug' : '') + '</div></div></div>' +
      '<div class="sx-group">' + esc(t('scen')) + '</div>';
    defs.forEach(function (d) {
      var row = document.createElement('div'); row.className = 'sx-row';
      var left = document.createElement('div');
      left.innerHTML = '<div class="sx-rl">' + esc(d.id) + ' · ' + esc(tx(d.title)) + '</div><div class="sx-rd">~' + esc(d.minutes || 2) + ' min</div>';
      var tg = document.createElement('button'); tg.type = 'button';
      tg.className = 'sx-btn' + (selected[d.id] ? ' on' : '');
      tg.textContent = selected[d.id] ? 'ON' : 'OFF';
      global.STRIDE.tap(tg, function () { selected[d.id] = !selected[d.id]; renderSettings(box); });
      row.appendChild(left); row.appendChild(tg); box.appendChild(row);
    });
    var go = document.createElement('div'); go.className = 'sx-row';
    go.innerHTML = '<div class="sx-rl">' + esc(t('nav')) + '</div>';
    var gb = document.createElement('button'); gb.type = 'button'; gb.className = 'sx-btn pri';
    gb.textContent = t('launch');
    global.STRIDE.tap(gb, function () {
      confirmStart(defs.filter(function (d) { return selected[d.id]; }).map(function (d) { return d.id; }));
    });
    go.appendChild(gb); box.appendChild(go);

    var dg = document.createElement('div'); dg.className = 'sx-row';
    var dl = document.createElement('div'); dl.innerHTML = '<div class="sx-rl">' + esc(t('diag')) + '</div><div class="sx-rd" id="lxDiag"></div>';
    var db = document.createElement('button'); db.type = 'button'; db.className = 'sx-btn'; db.textContent = t('diagbtn');
    global.STRIDE.tap(db, function () {
      var pth = call('dumpFlightBox');
      var el = document.getElementById('lxDiag');
      if (el) el.textContent = pth ? t('diagdone') + pth : t('diagfail');
    });
    dg.appendChild(dl); dg.appendChild(db); box.appendChild(dg);

    var g = document.createElement('div'); g.className = 'sx-group'; g.textContent = t('reports'); box.appendChild(g);
    var reps = [];
    try { reps = JSON.parse(call('labReports') || '[]'); } catch (e) {}
    if (!reps.length) {
      var n = document.createElement('div'); n.className = 'sx-rd'; n.style.padding = '8px 6px'; n.textContent = t('noreports'); box.appendChild(n);
    }
    reps.forEach(function (r) {
      var row = document.createElement('div'); row.className = 'sx-row';
      var parts = (r.scenarios || []).map(function (x) {
        var cls = x.live === 'pass' ? 'lx-ok' : (x.live === 'fail' ? 'lx-ko' : 'lx-mid');
        return '<span class="' + cls + '">' + esc(x.id) + ' ' + esc(t(x.live) || x.live) + '</span>';
      });
      row.innerHTML = '<div><div class="sx-rl">' + esc(r.runId) + (r.finished ? '' : ' …') + '</div>' +
        '<div class="sx-rd">commit ' + esc(r.commit) + ' · ' + (parts.join(' · ') || '—') + '</div></div>';
      box.appendChild(row);
    });
  }

  /* ---------------- Public API ---------------- */
  function onState(s) { last = s; }
  function active() { return !!run; }
  function autostart() {
    var req = call('labAutostart');
    if (!req || run) return;
    loadDefs();
    var ids = req === '*' ? defs.map(function (d) { return d.id; }) : req.split(',').filter(function (x) { return !!x; });
    confirmStart(ids);
  }

  global.STRIDE_LAB = {
    onState: onState,
    active: active,
    autostart: autostart,
    renderSettings: renderSettings,
    navLabel: function () { return t('nav'); },
    _cond: cond
  };

  global.addEventListener('load', function () { setTimeout(autostart, 1500); });
})(window);
