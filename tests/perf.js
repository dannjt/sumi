/* node tests/perf.js : how slow is a very busy tray? */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, sleep } = require('./cdp.js');
const root = path.join(__dirname, '..');
(async () => {
  const b = await launch(path.join(root, '.tmp'));
  try {
    await b.viewport(1440, 900, false);
    await b.send('Page.navigate', { url: pathToFileURL(path.join(root, 'index.html')).href });
    for (let i = 0; i < 50 && !(await b.js("typeof SumiRender === 'object'")); i++) await sleep(100);
    const out = await b.js(`(() => {
      const C = SumiCore, c = document.createElement('canvas'), v = SumiRender.create(c); v.resize(780, 1);
      let s = C.replay(C.intro());
      const rnd = C.mulberry32(3);
      for (let i = 0; i < 40; i++) { C.step(s, C.dropOp(rnd(), rnd(), 0.04 + rnd() * 0.1, i % 3)); if (i % 5 === 4) C.step(s, { t: 'c', a: i % 4, s: 100 }); }
      const verts = C.vertexCount(s);
      let t = performance.now(); for (let i = 0; i < 10; i++) v.draw(s, {}); const draw = (performance.now() - t) / 10;
      t = performance.now(); for (let i = 0; i < 60; i++) C.segment(s, 0.2 + i * 0.01, 0.5, 0.21 + i * 0.01, 0.5 + Math.sin(i) * 0.01); const seg = (performance.now() - t) / 60;
      t = performance.now(); const k = C.cloneState(s); const clone = performance.now() - t;
      t = performance.now(); C.step(C.cloneState(s), C.dropOp(0.5, 0.5, 0.1, 0), 0.5, true); const dropFrame = performance.now() - t;
      return { verts, draw, seg, clone, dropFrame };
    })()`);
    console.log(out);
  } finally { b.close(); }
})();
