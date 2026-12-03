/* node tests/intro-lab.js : try opening patterns before choosing one */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, sleep } = require('./cdp.js');

const root = path.join(__dirname, '..');
const tmp = path.join(root, '.tmp');

(async () => {
  const b = await launch(tmp);
  try {
    await b.viewport(1500, 800, false);
    await b.send('Page.navigate', { url: pathToFileURL(path.join(root, 'index.html')).href });
    for (let i = 0; i < 50 && !(await b.js("typeof SumiRender === 'object'")); i++) await sleep(100);
    await b.js(`(() => {
      const C = SumiCore;
      const rings = (cx, cy, r0, n, shrink, inks) => { const o = []; let r = r0; for (let i = 0; i < n; i++) { o.push(C.dropOp(cx, cy, r, inks[i % inks.length])); r *= shrink; } return o; };
      const line = (pts) => C.pathStroke(pts);
      const sine = (x0, y0, x1, y1, amp, waves, n) => { const p = []; for (let i = 0; i <= n; i++) { const t = i / n; const dx = x1 - x0, dy = y1 - y0; const L = Math.hypot(dx, dy); const nx = -dy / L, ny = dx / L; const o = amp * Math.sin(t * waves * Math.PI * 2); p.push([x0 + dx * t + nx * o, y0 + dy * t + ny * o]); } return p; };
      const A = rings(0.5, 0.5, 0.15, 14, 0.9, [0, 2, 0, 1, 0, 2, 0, 2]).concat([line(sine(0.06, 0.5, 0.94, 0.5, 0.2, 1.25, 90))]);
      const B = rings(0.5, 0.5, 0.15, 14, 0.9, [0, 2, 0, 1, 0, 2, 0, 2]).concat([line(sine(0.5, 0.05, 0.5, 0.95, 0.22, 1.5, 100)), line(sine(0.35, 0.95, 0.35, 0.05, 0.1, 1, 80))]);
      const Cc = rings(0.36, 0.5, 0.11, 10, 0.89, [0, 2, 0, 1, 0, 2]).concat(rings(0.66, 0.46, 0.1, 10, 0.89, [1, 2, 0, 2, 0, 2])).concat([line(sine(0.08, 0.28, 0.92, 0.72, 0.16, 1.5, 100))]);
      const D = rings(0.5, 0.5, 0.15, 14, 0.9, [0, 2, 0, 1, 0, 2, 0, 2]).concat([{ t: 'c', a: 0, s: 140 }, { t: 'c', a: 1, s: 200 }]);
      const E = rings(0.5, 0.5, 0.15, 14, 0.9, [0, 2, 0, 1, 0, 2, 0, 2]).concat([line(sine(0.5, 0.5, 0.5, 0.5, 0, 1, 2)) || { t: 'c', a: 2, s: 150 }, { t: 'c', a: 2, s: 150 }, { t: 'c', a: 3, s: 150 }]);
      const F = rings(0.5, 0.5, 0.15, 14, 0.9, [0, 2, 0, 1, 0, 2, 0, 2]).concat([line(sine(0.08, 0.3, 0.92, 0.3, 0.1, 1, 70)), line(sine(0.92, 0.5, 0.08, 0.5, 0.1, 1, 70)), line(sine(0.08, 0.7, 0.92, 0.7, 0.1, 1, 70))]);
      document.body.innerHTML = '';
      document.body.style.cssText = 'display:grid;grid-template-columns:repeat(3,480px);gap:6px;padding:6px;background:#fff';
      [A, B, Cc, D, E, F].forEach((ops, i) => {
        const c = document.createElement('canvas'); c.style.cssText = 'width:480px;height:480px';
        const v = SumiRender.create(c); v.resize(480, 1);
        v.draw(SumiCore.replay(ops.filter(Boolean)), {});
        document.body.append(c);
      });
    })()`);
    await sleep(300);
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    await b.shot(path.join(tmp, 'intro-lab.png'));
  } finally { b.close(); }
})();
