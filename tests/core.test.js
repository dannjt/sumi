/* node --test tests/ */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');

const Q = C.Q;
const near = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg || ''} ${a} vs ${b}`);
const finite = (s) => s.layers.every((l) => l.p.every(Number.isFinite));

test('a drop makes a disc of the right area', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0.5, 0.5, 0.1, 0));
  near(C.area(s.layers[0].p), Math.PI * 0.01, 0.005, 'disc');
});

test('a drop keeps the area of ink it does not cover', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0.3, 0.5, 0.08, 0));
  const before = C.area(s.layers[0].p);
  C.step(s, C.dropOp(0.7, 0.5, 0.12, 1));
  near(C.area(s.layers[0].p), before, 0.01, 'far ink');
});

test('a drop on top of ink pushes it out into a ring', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0.5, 0.5, 0.1, 0));
  C.step(s, C.dropOp(0.5, 0.5, 0.06, 2));
  near(C.area(s.layers[0].p), Math.PI * (0.01 + 0.0036), 0.01, 'outer edge');
  near(C.area(s.layers[1].p), Math.PI * 0.0036, 0.01, 'inner disc');
});

test('drops keep every ring around the same centre', () => {
  const s = C.emptyState();
  for (let i = 0; i < 8; i++) C.step(s, C.dropOp(0.5, 0.5, 0.08, i % 3));
  for (const l of s.layers) {
    let sx = 0, sy = 0;
    for (let i = 0; i < l.p.length; i += 2) { sx += l.p[i]; sy += l.p[i + 1]; }
    near(sx / (l.p.length / 2), 0.5, 0.01, 'x');
    near(sy / (l.p.length / 2), 0.5, 0.01, 'y');
  }
});

test('a drop exactly on a vertex does not break', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0.5, 0.5, 0.05, 0));
  const x = s.layers[0].p[0], y = s.layers[0].p[1];
  C.drop(s, x, y, 0.05, 1);
  assert.ok(finite(s));
});

test('a comb keeps area and does nothing at zero strength', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0.5, 0.5, 0.2, 0));
  const t = C.cloneState(s);
  C.comb(t, 0, 0.12, 0);
  assert.deepEqual(t.layers[0].p, s.layers[0].p);
  for (let a = 0; a < 4; a++) {
    const u = C.cloneState(s);
    C.step(u, { t: 'c', a, s: 120 });
    near(C.area(u.layers[0].p), C.area(s.layers[0].p), 0.01, 'dir ' + a);
  }
});

test('a stylus move keeps area close and moves ink along the path', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0.5, 0.5, 0.15, 0));
  const before = C.area(s.layers[0].p);
  let cy0 = 0;
  for (let i = 1; i < s.layers[0].p.length; i += 2) cy0 += s.layers[0].p[i];
  C.segment(s, 0.5, 0.3, 0.5, 0.7);
  near(C.area(s.layers[0].p), before, 0.03, 'area');
  let cy1 = 0;
  for (let i = 1; i < s.layers[0].p.length; i += 2) cy1 += s.layers[0].p[i];
  assert.ok(cy1 / s.layers[0].p.length > cy0 / s.layers[0].p.length, 'ink moved down the path');
});

test('resample leaves no long edges', () => {
  const p = [0, 0, 1, 0, 1, 1, 0, 1];
  const q = C.resample(p, 0.05);
  for (let i = 0; i < q.length / 2; i++) {
    const j = (i + 1) % (q.length / 2);
    assert.ok(Math.hypot(q[2 * j] - q[2 * i], q[2 * j + 1] - q[2 * i + 1]) <= 0.05 + 1e-9);
  }
});

test('simplify never adds points', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0.5, 0.5, 0.15, 0));
  const p = s.layers[0].p;
  assert.ok(C.simplify(p, C.EDGE, 0.0002).length <= p.length);
});

test('replay is deterministic', () => {
  const ops = C.surprise(7);
  const a = C.replay(ops), b = C.replay(ops);
  assert.deepEqual(a, b);
});

test('playing a stroke point by point equals replaying it', () => {
  const ops = [C.dropOp(0.5, 0.5, 0.12, 0), C.dropOp(0.5, 0.5, 0.07, 2)];
  const st = C.pathStroke(Array.from({ length: 40 }, (_, i) => [0.1 + i * 0.02, 0.5 + 0.1 * Math.sin(i / 5)]));
  ops.push(st);
  const live = C.replay(ops.slice(0, 2));
  for (let i = 2; i + 1 < st.p.length; i += 2) C.segment(live, st.p[i - 2] / Q, st.p[i - 1] / Q, st.p[i] / Q, st.p[i + 1] / Q);
  assert.deepEqual(live, C.replay(ops));
});

test('encode then decode gives the same ops', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const ops = C.surprise(seed).concat([{ t: 'x' }]);
    assert.deepEqual(C.decode(C.encode(ops)), ops, 'seed ' + seed);
  }
});

test('bad share links give an empty list', () => {
  const bad = ['', 'x', '!!!', 'e30', 'W1swXV0', btoa('[[0,1,2,3,9]]'), btoa('[[0,-1,2,3,0]]'), btoa('[[1,0,5]]'),
    btoa('[[2,1,2,3]]'), btoa('{"a":1}'), 'A'.repeat(200000), btoa(JSON.stringify(Array(C.MAX_OPS + 1).fill([3]))),
    btoa('[[0,1,2,3,4]'), btoa('[[0,NaN,2,3,0]]'), btoa('[["0",1,2,3,0]]'), btoa('[[0,1.5,2,3,0]]')];
  for (const b of bad) assert.deepEqual(C.decode(b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')), [], b.slice(0, 20));
  assert.deepEqual(C.decode(null), []);
  assert.deepEqual(C.decode(undefined), []);
  assert.deepEqual(C.decode(12), []);
});

test('random junk never breaks the maths', () => {
  const rnd = C.mulberry32(99);
  const s = C.emptyState();
  for (let i = 0; i < 250; i++) {
    const w = rnd();
    if (w < 0.5) C.step(s, C.dropOp(rnd(), rnd(), 0.02 + rnd() * 0.14, Math.floor(rnd() * 3)));
    else if (w < 0.75) C.step(s, { t: 'c', a: Math.floor(rnd() * 4), s: 40 + Math.floor(rnd() * 360) });
    else {
      const pts = [];
      let x = rnd(), y = rnd();
      for (let k = 0; k < 30; k++) { x += (rnd() - 0.5) * 0.1; y += (rnd() - 0.5) * 0.1; pts.push([x, y]); }
      const st = C.pathStroke(pts);
      if (st) C.step(s, st);
    }
    assert.ok(finite(s), 'step ' + i);
  }
  assert.ok(C.vertexCount(s) <= C.MAX_VERTS, 'vertex cap holds: ' + C.vertexCount(s));
});

test('zero-length and edge strokes are harmless', () => {
  const s = C.emptyState();
  C.step(s, C.dropOp(0, 0, 0.1, 0));
  C.segment(s, 0.5, 0.5, 0.5, 0.5);
  C.step(s, { t: 's', p: [0, 0, 0, 0, 4096, 4096] });
  C.step(s, { t: 'd', x: 0, y: 0, r: 0, k: 0 });
  assert.ok(finite(s));
});

test('clear empties the tray', () => {
  const s = C.replay([C.dropOp(0.5, 0.5, 0.1, 0), { t: 'x' }]);
  assert.equal(s.layers.length, 0);
});

test('partial steps (for animation) never break', () => {
  for (const f of [0, 0.001, 0.3, 1]) {
    const s = C.replay([C.dropOp(0.5, 0.5, 0.1, 0)]);
    C.step(s, C.dropOp(0.5, 0.5, 0.1, 1), f, true);
    C.step(s, { t: 'c', a: 1, s: 150 }, f, true);
    assert.ok(finite(s));
  }
});

test('the opening and every shipped surprise are valid and survive a share link', () => {
  const lists = [C.intro()].concat([38, 2, 40, 36, 11, 42].map((s) => C.surprise(s)));
  for (const ops of lists) {
    assert.ok(ops.every(Boolean));
    assert.deepEqual(C.decode(C.encode(ops)), ops);
    const s = C.replay(ops);
    assert.ok(finite(s));
    assert.ok(s.layers.length > 5);
  }
});

test('long patterns still load, and too-long ones are refused whole', () => {
  const ops = Array.from({ length: C.MAX_OPS }, (_, i) => C.dropOp((i % 97) / 97, (i % 89) / 89, 0.05, i % 3));
  assert.equal(C.decode(C.encode(ops)).length, C.MAX_OPS);
  assert.deepEqual(C.decode(C.encode(ops.concat([ops[0]]))), []);
  const stroke = { t: 's', p: Array.from({ length: C.MAX_STROKE }, (_, i) => (i * 7) % 4097) };
  assert.equal(C.decode(C.encode([stroke])).length, 1);
  assert.deepEqual(C.decode(C.encode([{ t: 's', p: stroke.p.concat([1, 2]) }])), []);
});

test('compact leaves out cleared ink and keeps the same picture', () => {
  const ops = [C.dropOp(0.3, 0.3, 0.1, 0), { t: 'x' }, C.dropOp(0.6, 0.6, 0.08, 1), { t: 'c', a: 0, s: 150 }];
  assert.equal(C.compact(ops).length, 2);
  assert.deepEqual(C.replay(C.compact(ops)), C.replay(ops));
  assert.equal(C.compact([C.dropOp(0.5, 0.5, 0.1, 0)]).length, 1);
  assert.equal(C.compact([{ t: 'x' }]).length, 0);
});

test('links from strangers cannot ask for enormous raking', () => {
  const long = { t: 's', p: [] };
  for (let i = 0; i < 40; i++) long.p.push(i % 2 ? 4096 : 0, i % 2 ? 4096 : 0);
  const code = C.encode([long]);
  assert.equal(C.decode(code).length, 1);
  assert.deepEqual(C.decode(code, 40), []);
  assert.equal(C.decode(C.encode(C.surprise(2)), 40).length > 0, true);
});
