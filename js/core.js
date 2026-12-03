/* Pure marbling logic. No DOM. Works in a browser (window.SumiCore) and in Node.
   Tray coordinates run 0..1. Recorded input is stored as integers on a 4096 grid,
   so a saved pattern replays to exactly the same picture. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SumiCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const Q = 4096;
  const EDGE = 0.006;        // longest edge before a polygon gets more points
  const FLAT = 0.00012;      // how far a point may sit off its neighbours before it is kept
  const MAX_VERTS = 120000;
  const MAX_OPS = 3000;
  const MAX_NUMS = 300000;   // numbers across all strokes in one pattern
  const MAX_STROKE = 4000;   // numbers in one stroke before the app starts a new one
  const R_MIN = 0.045;
  const R_MAX = 0.16;
  const SIGMA = 0.055;       // reach of the stylus
  const STEP = 0.008;        // longest stylus move applied in one go
  const MIN_MOVE = 16;       // grid units between recorded stroke points
  const INK = { SUMI: 0, VERMILION: 1, WATER: 2 };
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const LN2 = Math.LN2;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const toGrid = (v) => Math.round(clamp(v, 0, 1) * Q);

  /* ---------- state ---------- */

  function emptyState() { return { layers: [], edge: EDGE }; }

  function cloneState(s) {
    return { edge: s.edge, layers: s.layers.map((l) => ({ k: l.k, p: l.p.slice() })) };
  }

  function vertexCount(s) {
    let n = 0;
    for (const l of s.layers) n += l.p.length >> 1;
    return n;
  }

  /* ---------- geometry helpers ---------- */

  function circle(cx, cy, r, edge) {
    const n = clamp(Math.ceil((2 * Math.PI * r) / (edge * 0.7)), 32, 2048);
    const p = new Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      p[2 * i] = cx + r * Math.cos(a);
      p[2 * i + 1] = cy + r * Math.sin(a);
    }
    return p;
  }

  function area(p) {
    let a = 0;
    const n = p.length >> 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      a += p[2 * i] * p[2 * j + 1] - p[2 * j] * p[2 * i + 1];
    }
    return Math.abs(a) / 2;
  }

  /* add points on any edge longer than maxEdge (closed polygon) */
  function resample(p, maxEdge) {
    const n = p.length >> 1;
    const max2 = maxEdge * maxEdge;
    let need = false;
    for (let i = 0; i < n && !need; i++) {
      const j = (i + 1) % n;
      const dx = p[2 * j] - p[2 * i], dy = p[2 * j + 1] - p[2 * i + 1];
      if (dx * dx + dy * dy > max2) need = true;
    }
    if (!need) return p;
    const out = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = p[2 * i], y0 = p[2 * i + 1];
      const dx = p[2 * j] - x0, dy = p[2 * j + 1] - y0;
      out.push(x0, y0);
      const d2 = dx * dx + dy * dy;
      if (d2 > max2) {
        const parts = Math.ceil(Math.sqrt(d2) / maxEdge);
        for (let k = 1; k < parts; k++) out.push(x0 + (dx * k) / parts, y0 + (dy * k) / parts);
      }
    }
    return out;
  }

  /* drop points that sit almost on the line between their neighbours */
  function simplify(p, maxEdge, tol) {
    const n = p.length >> 1;
    if (n < 24) return p;
    const max2 = maxEdge * maxEdge;
    const out = [p[0], p[1]];
    let ax = p[0], ay = p[1];
    for (let i = 1; i < n - 1; i++) {
      const bx = p[2 * i], by = p[2 * i + 1];
      const cx = p[2 * i + 2], cy = p[2 * i + 3];
      const dx = cx - ax, dy = cy - ay;
      const len2 = dx * dx + dy * dy;
      let drop = false;
      if (len2 <= max2 && len2 > 0) {
        const cross = (bx - ax) * dy - (by - ay) * dx;
        drop = (cross * cross) / len2 < tol * tol;
      }
      if (!drop) { out.push(bx, by); ax = bx; ay = by; }
    }
    out.push(p[2 * n - 2], p[2 * n - 1]);
    return out.length >= 24 ? out : p;
  }

  /* resample, simplify, and drop layers that left the tray for good */
  function tidy(s) {
    for (let pass = 0; pass < 6; pass++) {
      const kept = [];
      let total = 0;
      const tol = FLAT * (s.edge / EDGE) * (s.edge / EDGE);
      for (const l of s.layers) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        const p = l.p;
        for (let i = 0; i < p.length; i += 2) {
          const x = p[i], y = p[i + 1];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        if (maxX < -1 || minX > 2 || maxY < -1 || minY > 2) continue;
        l.p = simplify(resample(p, s.edge), s.edge, tol);
        total += l.p.length >> 1;
        kept.push(l);
      }
      s.layers = kept;
      if (total <= MAX_VERTS) break;
      s.edge *= 1.4;
    }
  }

  /* ---------- the three moves ---------- */

  /* Ink drop (Jaffer): every point moves straight away from the centre so the
     new disc fits exactly where the old ink used to be. Area is kept. */
  function drop(s, cx, cy, r, ink) {
    const rr = r * r;
    for (const l of s.layers) {
      const p = l.p;
      for (let i = 0; i < p.length; i += 2) {
        const dx = p[i] - cx, dy = p[i + 1] - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < 1e-18) { p[i] = cx + r; p[i + 1] = cy; continue; }
        const f = Math.sqrt(1 + rr / d2);
        p[i] = cx + dx * f;
        p[i + 1] = cy + dy * f;
      }
    }
    s.layers.push({ k: ink, p: circle(cx, cy, r, s.edge) });
  }

  /* Comb (Jaffer): parallel tine lines, each pulling nearby ink along the line.
     The average pull is removed so the picture does not drift out of the tray.
     Points only slide along the lines, so area is kept exactly. */
  function comb(s, dir, spacing, f) {
    const mx = DIRS[dir][0], my = DIRS[dir][1];
    const nx = -my, ny = mx;
    const S = spacing;
    const c = S * 0.33;
    const z = S * 0.95 * f;
    const k = LN2 / c;
    const mean = (2 * c) / (LN2 * S);
    for (const l of s.layers) {
      const p = l.p;
      for (let i = 0; i < p.length; i += 2) {
        const n = nx * p[i] + ny * p[i + 1];
        const base = Math.round(n / S - 0.5);
        let sum = 0;
        for (let j = base - 2; j <= base + 2; j++) sum += Math.exp(-Math.abs(n - (j + 0.5) * S) * k);
        const move = z * (sum - mean);
        p[i] += move * mx;
        p[i + 1] += move * my;
      }
    }
  }

  /* Stylus step: a small area-keeping swirl that drags ink along from a to b.
     The field is the curl of n*exp(-r^2/s^2), so it has no sources or sinks. */
  function swirl(s, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-9) return;
    const mx = dx / len, my = dy / len;
    const nx = -my, ny = mx;
    const cx = (ax + bx) / 2, cy = (ay + by) / 2;
    const s2 = SIGMA * SIGMA;
    const cut = 10 * s2;
    const k2 = 2 / s2;
    for (const l of s.layers) {
      const p = l.p;
      for (let i = 0; i < p.length; i += 2) {
        const ox = p[i] - cx, oy = p[i + 1] - cy;
        const d2 = ox * ox + oy * oy;
        if (d2 > cut) continue;
        const g = Math.exp(-d2 / s2);
        const n = nx * ox + ny * oy;
        p[i] += len * g * (mx - n * k2 * oy);
        p[i + 1] += len * g * (my + n * k2 * ox);
      }
    }
  }

  /* one stylus move from a to b, then tidy up */
  function segment(s, ax, ay, bx, by) {
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len / STEP));
    for (let i = 0; i < steps; i++) {
      swirl(s, ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps,
        ax + ((bx - ax) * (i + 1)) / steps, ay + ((by - ay) * (i + 1)) / steps);
    }
    tidy(s);
  }

  /* ---------- the op log ---------- */
  /* d: {t:'d', x, y, r, k}   comb: {t:'c', a, s}   stroke: {t:'s', p:[x,y,...]}   clear: {t:'x'} */

  /* f scales the move from 0 to 1 so a drop or comb can be animated.
     Strokes ignore f; the app plays them point by point instead. */
  function step(s, op, f, fast) {
    const k = f === undefined ? 1 : f;
    if (op.t === 'd') {
      const r = (op.r / Q) * k;
      if (r > 0) drop(s, op.x / Q, op.y / Q, r, op.k);
    } else if (op.t === 'c') {
      comb(s, op.a, op.s / 1000, k);
    } else if (op.t === 's') {
      for (let i = 2; i + 1 < op.p.length; i += 2) {
        segment(s, op.p[i - 2] / Q, op.p[i - 1] / Q, op.p[i] / Q, op.p[i + 1] / Q);
      }
      return s;
    } else if (op.t === 'x') {
      s.layers = [];
      s.edge = EDGE;
      return s;
    }
    if (!fast) tidy(s);
    return s;
  }

  function replay(ops, from, start) {
    const s = start ? cloneState(start) : emptyState();
    for (let i = from || 0; i < ops.length; i++) step(s, ops[i]);
    return s;
  }

  /* ---------- sharing ---------- */

  function encode(ops) {
    const rows = ops.map((o) => {
      if (o.t === 'd') return [0, o.x, o.y, o.r, o.k];
      if (o.t === 'c') return [1, o.a, o.s];
      if (o.t === 's') return [2].concat(o.p);
      return [3];
    });
    return btoa(JSON.stringify(rows)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

  /* ink that was cleared can never come back, so a saved copy leaves it out */
  function compact(ops) {
    let k = -1;
    for (let i = 0; i < ops.length; i++) if (ops[i].t === 'x') k = i;
    return k < 0 ? ops : ops.slice(k + 1);
  }

  /* strict: anything odd gives an empty list. maxPath (in tray widths) refuses patterns
     whose strokes would take too long to replay, for links from strangers */
  function decode(text, maxPath) {
    try {
      if (typeof text !== 'string' || text.length === 0 || text.length > 2500000) return [];
      if (!/^[A-Za-z0-9_-]+$/.test(text)) return [];
      const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
      const rows = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
      if (!Array.isArray(rows) || rows.length > MAX_OPS) return [];
      const ops = [];
      let nums = 0;
      for (const r of rows) {
        if (!Array.isArray(r) || r.length < 1) return [];
        if (r[0] === 0 && r.length === 5 && isInt(r[1], 0, Q) && isInt(r[2], 0, Q) && isInt(r[3], 1, Math.round(R_MAX * Q)) && isInt(r[4], 0, 2)) {
          ops.push({ t: 'd', x: r[1], y: r[2], r: r[3], k: r[4] });
        } else if (r[0] === 1 && r.length === 3 && isInt(r[1], 0, 3) && isInt(r[2], 40, 400)) {
          ops.push({ t: 'c', a: r[1], s: r[2] });
        } else if (r[0] === 2 && r.length >= 5 && r.length % 2 === 1 && r.length <= MAX_STROKE + 1) {
          const p = r.slice(1);
          if (!p.every((v) => isInt(v, 0, Q))) return [];
          nums += p.length;
          if (nums > MAX_NUMS) return [];
          ops.push({ t: 's', p });
        } else if (r[0] === 3 && r.length === 1) {
          ops.push({ t: 'x' });
        } else return [];
      }
      if (maxPath) {
        let path = 0;
        for (const o of ops) {
          if (o.t !== 's') continue;
          for (let i = 2; i + 1 < o.p.length; i += 2) path += Math.hypot(o.p[i] - o.p[i - 2], o.p[i + 1] - o.p[i - 1]);
        }
        if (path > maxPath * Q) return [];
      }
      return ops;
    } catch (e) {
      return [];
    }
  }

  /* ---------- scripted patterns ---------- */

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const dropOp = (x, y, r, k) => ({ t: 'd', x: toGrid(x), y: toGrid(y), r: Math.round(clamp(r, 0.01, R_MAX) * Q), k });

  /* a stroke along a smooth path, as recorded points */
  function pathStroke(points) {
    const p = [];
    let lx = -1e9, ly = -1e9;
    for (const [x, y] of points) {
      const gx = toGrid(x), gy = toGrid(y);
      if (Math.hypot(gx - lx, gy - ly) >= MIN_MOVE) { p.push(gx, gy); lx = gx; ly = gy; }
    }
    return p.length >= 4 ? { t: 's', p } : null;
  }

  /* concentric drops, then one or two moves of the stylus or comb */
  function surprise(seed) {
    const rnd = mulberry32(seed);
    const ops = [];
    const spots = 1 + Math.floor(rnd() * 2);
    for (let s = 0; s < spots; s++) {
      const cx = 0.3 + rnd() * 0.4, cy = 0.3 + rnd() * 0.4;
      let r = 0.1 + rnd() * 0.04;
      const rings = 6 + Math.floor(rnd() * 5);
      for (let i = 0; i < rings; i++) {
        const k = i % 2 === 0 ? INK.SUMI : (i % 4 === 1 ? INK.WATER : INK.VERMILION);
        ops.push(dropOp(cx + (rnd() - 0.5) * 0.01, cy + (rnd() - 0.5) * 0.01, r, k === INK.VERMILION && rnd() < 0.4 ? INK.WATER : k));
        r = Math.max(0.03, r * (0.86 + rnd() * 0.08));
      }
    }
    const mode = Math.floor(rnd() * 3);
    if (mode === 0) {
      const a = Math.floor(rnd() * 4);
      ops.push({ t: 'c', a, s: 110 + Math.floor(rnd() * 70) });
    } else if (mode === 1) {
      const pts = [];
      const horizontal = rnd() < 0.5;
      const amp = 0.12 + rnd() * 0.1, waves = 1.5 + rnd() * 1.5, off = 0.4 + rnd() * 0.2;
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const along = 0.05 + t * 0.9, across = off + amp * Math.sin(t * waves * Math.PI * 2);
        pts.push(horizontal ? [along, across] : [across, along]);
      }
      const st = pathStroke(pts);
      if (st) ops.push(st);
    } else {
      const a = Math.floor(rnd() * 4);
      ops.push({ t: 'c', a, s: 120 + Math.floor(rnd() * 60) });
      ops.push({ t: 'c', a: (a + 1) % 4, s: 160 + Math.floor(rnd() * 80) });
    }
    return ops;
  }

  /* the opening: fourteen drops on one spot, then one slow pull of the stylus */
  function intro() {
    const ops = [];
    const inks = [0, 2, 0, 1, 0, 2, 0, 2];
    let r = 0.15;
    for (let i = 0; i < 14; i++) {
      ops.push(dropOp(0.5, 0.5, r, inks[i % inks.length]));
      r *= 0.9;
    }
    const pts = [];
    for (let i = 0; i <= 90; i++) {
      const t = i / 90;
      pts.push([0.06 + 0.88 * t, 0.5 + 0.2 * Math.sin(t * 1.25 * Math.PI * 2)]);
    }
    ops.push(pathStroke(pts));
    return ops;
  }

  return {
    Q, EDGE, MAX_VERTS, MAX_OPS, MAX_STROKE, R_MIN, R_MAX, SIGMA, MIN_MOVE, INK, DIRS,
    toGrid, emptyState, cloneState, vertexCount, circle, area, resample, simplify, tidy,
    drop, comb, swirl, segment, step, replay, encode, compact, decode, mulberry32, dropOp, pathStroke, surprise, intro
  };
});
