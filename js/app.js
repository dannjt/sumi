/* Page wiring: input, animation, saving. All marbling maths lives in core.js. */
(function () {
  'use strict';
  const Core = window.SumiCore;
  const Render = window.SumiRender;
  const Q = Core.Q;
  const $ = (id) => document.getElementById(id);

  const canvas = $('canvas');
  const tray = $('tray');
  const view = Render.create(canvas);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const hosted = location.protocol === 'http:' || location.protocol === 'https:';
  const DIR_NAMES = ['right', 'down', 'left', 'up'];
  const DIR_ARROWS = ['→', '↓', '←', '↑'];
  const COMB_SPACING = [150, 120, 180];
  const SEEDS = [38, 2, 40, 36, 11, 42];
  const SAVE_KEY = 'sumi.p';
  const SEEN_KEY = 'sumi.seen';
  const HINT = 'Press to drop ink. Hold to grow it. Drag to rake.';
  const HASH_MAX = 20000;
  const LINK_MAX_PATH = 40;   // tray widths of raking a link may ask for

  let ops = [];
  let state = Core.emptyState();
  let snaps = new Map();
  let ink = 0;
  let dir = 0;
  let combCount = 0;
  let seedIndex = 0;
  let anim = null;          // the move being played: {op, prev, run, idx, t0, dur}
  let queue = [];           // moves waiting to play: {op, dur}
  let drag = null;          // the pointer that is down
  let lastPos = null;       // last place the pointer was, tray units
  let intro = false;
  let frame = 0;
  let saveTimer = 0;
  let printState = 'closed';
  let printTimers = [];
  let fromLink = false;     // the tray came from a shared link, so keep it out of local storage
  let tooBig = false;
  let keyCursor = false;

  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const say = (text) => { $('status').textContent = text; };
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  /* ---------- state helpers ---------- */

  function mirror() {
    document.body.dataset.ops = String(ops.length);
    document.body.dataset.verts = String(Core.vertexCount(state));
    document.body.dataset.layers = String(state.layers.length);
    document.body.dataset.print = printState;
    document.body.dataset.playing = anim || queue.length ? 'yes' : 'no';
    document.body.dataset.intro = intro ? 'on' : 'off';
    const last = ops[ops.length - 1];
    document.body.dataset.last = last ? last.t + (last.t === 'd' ? ':' + last.r : '') : '';
    $('hint').textContent = tooBig ? 'Too big to save. Print it to keep it.' : HINT;
    $('hint').hidden = !tooBig && (ops.length > 0 || intro);
    $('undo').disabled = !intro && ops.length === 0;
    $('clear').disabled = !intro && (ops.length === 0 || ops[ops.length - 1].t === 'x');
  }

  function rebuild() {
    let k = ops.length;
    while (k > 0 && !snaps.has(k)) k--;
    for (const key of [...snaps.keys()]) if (key > ops.length) snaps.delete(key);
    state = Core.replay(ops, k, k > 0 ? snaps.get(k) : null);
  }

  function afterCommit() {
    if (ops.length % 20 === 0) snaps.set(ops.length, Core.cloneState(state));
    mirror();
    scheduleSave();
  }

  function scheduleSave() {
    if (intro) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  }

  function save() {
    if (intro) return;
    const kept = Core.compact(ops);
    const code = Core.encode(kept);
    /* never overwrite a good save with one that would not load back */
    if (Core.decode(code).length !== kept.length) {
      if (!tooBig) { tooBig = true; mirror(); }
      return;
    }
    if (tooBig) { tooBig = false; mirror(); }
    if (!fromLink) {
      try { localStorage.setItem(SAVE_KEY, code); } catch (e) { /* storage may be off */ }
    }
    if (hosted) {
      try { history.replaceState(null, '', kept.length && code.length <= HASH_MAX ? '#p=' + code : location.pathname + location.search); } catch (e) { /* ignore */ }
    }
  }

  /* ---------- playing a move ---------- */

  function finishAnim() {
    if (!anim) return;
    const a = anim;
    anim = null;
    if (a.op.t === 's') {
      applySegments(a.run, a.op, a.idx, a.op.p.length / 2 - 1);
      state = a.run;
    } else {
      state = Core.step(a.prev, a.op);
    }
    afterCommit();
  }

  function applySegments(s, op, from, to) {
    for (let i = from; i < to; i++) {
      Core.segment(s, op.p[2 * i] / Q, op.p[2 * i + 1] / Q, op.p[2 * i + 2] / Q, op.p[2 * i + 3] / Q);
    }
  }

  function play(op, dur) {
    finishAnim();
    ops.push(op);
    if (reduce.matches || intro && dur === 0) {
      state = Core.step(state, op);
      afterCommit();
    } else if (op.t === 'x') {
      state = Core.emptyState();
      afterCommit();
    } else {
      anim = { op, prev: state, run: op.t === 's' ? Core.cloneState(state) : null, idx: 0, t0: performance.now(), dur: dur || (op.t === 'd' ? 380 : 560) };
    }
    mirror();
    kick();
  }

  function shownState(now) {
    if (!anim) return state;
    const t = Math.min(1, (now - anim.t0) / anim.dur);
    if (anim.op.t === 's') {
      const target = Math.floor(t * (anim.op.p.length / 2 - 1));
      applySegments(anim.run, anim.op, anim.idx, target);
      anim.idx = Math.max(anim.idx, target);
      if (t >= 1) finishAnim();
      return anim ? anim.run : state;
    }
    if (t >= 1) { finishAnim(); return state; }
    return Core.step(Core.cloneState(anim.prev), anim.op, ease(t), true);
  }

  /* ---------- frame loop ---------- */

  function kick() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function tick(now) {
    frame = 0;
    const shown = shownState(now);
    if (!anim && queue.length && !drag) {
      const next = queue.shift();
      play(next.op, next.dur);
    } else if (intro && !anim && !queue.length && printState === 'closed') {
      introPrint();
    }
    const overlay = {};
    if (drag && drag.mode === 'hold') overlay.ring = { x: drag.x, y: drag.y, r: holdRadius(now), k: ink };
    if (drag && drag.mode === 'rake' && lastPos) overlay.cursor = lastPos;
    else if (!drag && keyCursor && lastPos) overlay.cursor = lastPos;
    view.draw(anim ? shown : state, overlay);
    if (anim || queue.length || drag || intro) kick();
  }

  /* ---------- pointer ---------- */

  function holdRadius(now, d) {
    const t = (now - (d || drag).t0) / 1000;
    return Math.min(Core.R_MAX, Core.R_MIN + 0.09 * t);
  }

  function position(e) {
    const b = canvas.getBoundingClientRect();
    return { x: clamp01((e.clientX - b.left) / b.width), y: clamp01((e.clientY - b.top) / b.height) };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || drag) return;
    e.preventDefault();
    keyCursor = false;
    if (intro) { endIntro(); return; }
    if (printState !== 'closed') return;
    queue = [];
    finishAnim();
    const p = position(e);
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    drag = { id: e.pointerId, mode: 'hold', x: Core.toGrid(p.x) / Q, y: Core.toGrid(p.y) / Q, cx: e.clientX, cy: e.clientY, t0: performance.now(), pts: null, last: null };
    lastPos = p;
    kick();
  });

  function rakeTo(p) {
    const gx = Core.toGrid(p.x), gy = Core.toGrid(p.y);
    const last = drag.last;
    if (Math.hypot(gx - last[0], gy - last[1]) < Core.MIN_MOVE) return;
    Core.segment(state, last[0] / Q, last[1] / Q, gx / Q, gy / Q);
    drag.pts.push(gx, gy);
    drag.last = [gx, gy];
    /* a very long scribble is saved in pieces that join end to end */
    if (drag.pts.length >= Core.MAX_STROKE - 4) {
      ops.push({ t: 's', p: drag.pts });
      afterCommit();
      drag.pts = [gx, gy];
    }
  }

  canvas.addEventListener('pointermove', (e) => {
    const p = position(e);
    lastPos = p;
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.mode === 'hold') {
      if (Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) < 8) return;
      drag.mode = 'rake';
      const gx = Core.toGrid(drag.x), gy = Core.toGrid(drag.y);
      drag.pts = [gx, gy];
      drag.last = [gx, gy];
    }
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    if (list.length > 1) for (const ev of list) rakeTo(position(ev));
    else rakeTo(p);
    kick();
  });

  function endDrag(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (cancelled) {
      if (d.mode === 'rake') rebuild();
    } else if (d.mode === 'hold') {
      const r = Math.round(holdRadius(performance.now(), d) * Q);
      play({ t: 'd', x: Core.toGrid(d.x), y: Core.toGrid(d.y), r, k: ink });
      say(['Sumi', 'Vermilion', 'Water'][ink] + ' dropped');
    } else if (d.pts.length >= 4) {
      ops.push({ t: 's', p: d.pts });
      afterCommit();
      say('Raked');
    } else {
      rebuild();
    }
    mirror();
    kick();
  }
  canvas.addEventListener('pointerup', (e) => endDrag(e, false));
  canvas.addEventListener('pointercancel', (e) => endDrag(e, true));
  canvas.addEventListener('lostpointercapture', (e) => endDrag(e, true));
  canvas.addEventListener('pointerleave', () => { if (!drag) { lastPos = null; kick(); } });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('blur', () => { keyCursor = false; kick(); });

  /* ---------- tools ---------- */

  function setInk(k) {
    ink = k;
    document.querySelectorAll('.ink').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.ink) === k)));
    say(['Sumi', 'Vermilion', 'Water'][k] + ' selected');
  }
  document.querySelectorAll('.ink').forEach((b) => b.addEventListener('click', () => setInk(Number(b.dataset.ink))));

  function setDir(d) {
    dir = d;
    $('dir').textContent = DIR_ARROWS[d];
    $('dir').setAttribute('aria-label', 'Comb direction: ' + DIR_NAMES[d]);
  }
  $('dir').addEventListener('click', () => setDir((dir + 1) % 4));

  function busy() { return intro || printState !== 'closed' || !!drag; }

  function skipIntro() { if (intro) endIntro(); }

  function doComb() {
    skipIntro();
    if (busy()) return;
    queue = [];
    play({ t: 'c', a: dir, s: COMB_SPACING[combCount++ % COMB_SPACING.length] });
    say('Combed ' + DIR_NAMES[dir]);
  }
  $('comb').addEventListener('click', doComb);

  function doUndo() {
    skipIntro();
    if (busy() || !ops.length) return;
    queue = [];
    finishAnim();
    ops.pop();
    rebuild();
    afterCommit();
    say('Undone');
    kick();
  }
  $('undo').addEventListener('click', doUndo);

  function doClear() {
    skipIntro();
    if (busy() || !ops.length || ops[ops.length - 1].t === 'x') return;
    queue = [];
    play({ t: 'x' });
    say('Cleared');
  }
  $('clear').addEventListener('click', doClear);

  function doSurprise() {
    skipIntro();
    if (busy()) return;
    queue = [];
    if (ops.length && ops[ops.length - 1].t !== 'x') play({ t: 'x' });
    const list = Core.surprise(SEEDS[seedIndex++ % SEEDS.length]);
    for (const op of list) queue.push({ op, dur: op.t === 'd' ? 300 : op.t === 's' ? 1100 : 700 });
    say('Surprise');
    kick();
  }
  $('surprise').addEventListener('click', doSurprise);

  /* ---------- print ---------- */

  function later(fn, ms) { printTimers.push(setTimeout(fn, ms)); }
  function clearPrintTimers() { printTimers.forEach(clearTimeout); printTimers = []; }

  function renderPrint() {
    const src = Render.printCanvas(state, 1400, ops.length + 5);
    const dst = $('print-canvas');
    dst.width = dst.height = src.width;
    dst.getContext('2d').drawImage(src, 0, 0);
  }

  function openPrint(auto) {
    if (printState !== 'closed') return;
    queue = [];
    finishAnim();
    renderPrint();
    printState = 'opening';
    const el = $('print');
    el.hidden = false;
    el.className = 'print';
    void el.offsetWidth;
    el.classList.add('down');
    if (!auto) {
      $('rail').hidden = true;
      $('print-bar').hidden = false;
      $('save').focus({ preventScroll: true });
    }
    mirror();
    const wait = reduce.matches ? 0 : 760;
    later(() => {
      printState = 'open';
      if (auto) {
        state = Core.emptyState();
        ops = [];
        snaps = new Map();
        view.draw(state, {});
        later(() => { el.classList.remove('down'); el.classList.add('away'); mirror(); later(endIntro, reduce.matches ? 0 : 800); }, reduce.matches ? 0 : 450);
      } else {
        el.classList.add('lifted');
        $('save').focus({ preventScroll: true });
        say('Print ready');
      }
      mirror();
    }, wait);
  }

  function introPrint() { openPrint(true); }

  function closePrint() {
    if (printState !== 'open' && !(printState === 'opening' && !intro)) return;
    clearPrintTimers();
    const el = $('print');
    el.classList.remove('down', 'lifted');
    el.classList.add('away');
    $('rail').hidden = false;
    $('print-bar').hidden = true;
    printState = 'closing';
    mirror();
    later(() => { el.hidden = true; el.className = 'print'; printState = 'closed'; mirror(); $('print-open').focus({ preventScroll: true }); }, reduce.matches ? 0 : 780);
  }

  function savePng() {
    if (printState !== 'open') return;
    $('print-canvas').toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'sumi.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      say('Saved');
    }, 'image/png');
  }

  $('print-open').addEventListener('click', () => { skipIntro(); if (!busy()) openPrint(false); });
  $('close').addEventListener('click', closePrint);
  $('save').addEventListener('click', savePng);

  /* ---------- intro ---------- */

  function startIntro() {
    clearTimeout(saveTimer);
    save();
    intro = true;
    ops = [];
    state = Core.emptyState();
    queue = Core.intro().map((op) => ({ op, dur: op.t === 'd' ? 230 : 1700 }));
    mirror();
    kick();
  }

  function endIntro() {
    if (!intro) return;
    intro = false;
    clearPrintTimers();
    queue = [];
    anim = null;
    ops = [];
    snaps = new Map();
    state = Core.emptyState();
    const el = $('print');
    el.hidden = true;
    el.className = 'print';
    printState = 'closed';
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* ignore */ }
    loadSaved();
    mirror();
    kick();
  }

  $('mark').addEventListener('click', () => {
    if (busy() || reduce.matches) return;
    startIntro();
  });

  /* ---------- keyboard ---------- */

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (intro) { if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') endIntro(); return; }
    if (e.key === 'Escape') { closePrint(); return; }
    if (printState !== 'closed') return;
    const key = e.key.toLowerCase();
    if (key === '1' || key === '2' || key === '3') setInk(Number(key) - 1);
    else if (key === 'z') doUndo();
    else if (key === 'p') { if (!busy()) openPrint(false); }
    else if (key === 'c') doComb();
    else if (key.indexOf('arrow') === 0 && document.activeElement === canvas) {
      e.preventDefault();
      const stepSize = e.shiftKey ? 0.01 : 0.04;
      const p = lastPos || { x: 0.5, y: 0.5 };
      lastPos = {
        x: clamp01(p.x + (key === 'arrowright' ? stepSize : key === 'arrowleft' ? -stepSize : 0)),
        y: clamp01(p.y + (key === 'arrowdown' ? stepSize : key === 'arrowup' ? -stepSize : 0))
      };
      keyCursor = true;
      kick();
    } else if ((key === ' ' || key === 'enter') && document.activeElement === canvas) {
      e.preventDefault();
      const p = lastPos || { x: 0.5, y: 0.5 };
      if (!busy()) { play({ t: 'd', x: Core.toGrid(p.x), y: Core.toGrid(p.y), r: Math.round(0.07 * Q), k: ink }); say('Dropped'); }
    }
  });

  /* ---------- size and start-up ---------- */

  function fit() {
    const w = tray.clientWidth;
    if (w > 0 && view.resize(w, Math.min(2, window.devicePixelRatio || 1))) kick();
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(tray);
  window.addEventListener('resize', fit);

  function loadSaved() {
    let list = [];
    fromLink = false;
    if (hosted && location.hash.indexOf('#p=') === 0 && location.hash.length <= HASH_MAX + 3) {
      list = Core.decode(location.hash.slice(3), LINK_MAX_PATH);
      fromLink = list.length > 0;
    }
    if (!list.length) {
      try { list = Core.decode(localStorage.getItem(SAVE_KEY) || ''); } catch (e) { list = []; }
    }
    ops = list;
    snaps = new Map();
    state = Core.emptyState();
    for (let i = 0; i < ops.length; i++) {
      Core.step(state, ops[i]);
      if ((i + 1) % 20 === 0) snaps.set(i + 1, Core.cloneState(state));
    }
  }

  fit();
  loadSaved();
  mirror();
  let seen = false;
  try { seen = localStorage.getItem(SEEN_KEY) === '1'; } catch (e) { /* ignore */ }
  if (!ops.length && !seen && !reduce.matches) startIntro();
  else kick();
  window.addEventListener('hashchange', () => {
    if (!hosted || busy()) return;
    queue = [];
    finishAnim();
    loadSaved();
    mirror();
    kick();
  });
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
})();
