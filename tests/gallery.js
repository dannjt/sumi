/* node tests/gallery.js [from] [count] : thumbnails of scripted patterns, to choose seeds by eye */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, sleep } = require('./cdp.js');

const root = path.join(__dirname, '..');
const tmp = path.join(root, '.tmp');
const from = Number(process.argv[2] || 1), count = Number(process.argv[3] || 24);

(async () => {
  const b = await launch(tmp);
  try {
    await b.viewport(1500, 1000, false);
    await b.send('Page.navigate', { url: pathToFileURL(path.join(root, 'index.html')).href });
    for (let i = 0; i < 50 && !(await b.js("typeof SumiRender === 'object'")); i++) await sleep(100);
    await b.js(`(() => {
      document.body.innerHTML = '';
      document.body.style.cssText = 'display:grid;grid-template-columns:repeat(6,240px);gap:6px;padding:6px;background:#fff';
      for (let s = ${from}; s < ${from + count}; s++) {
        const wrap = document.createElement('div'); wrap.style.cssText = 'position:relative;width:240px;height:240px';
        const c = document.createElement('canvas'); c.style.cssText = 'width:240px;height:240px';
        const v = SumiRender.create(c); v.resize(240, 1);
        const t0 = performance.now();
        const st = SumiCore.replay(SumiCore.surprise(s));
        v.draw(st, {});
        const label = document.createElement('span'); label.textContent = s + ' ' + Math.round(performance.now() - t0) + 'ms'; label.style.cssText = 'position:absolute;left:4px;top:2px;font:12px monospace;color:#c00';
        wrap.append(c, label); document.body.append(wrap);
      }
    })()`);
    await sleep(300);
    await b.shot(path.join(tmp, 'gallery-' + from + '.png'));
    console.log('errors', b.errors);
  } finally { b.close(); }
})();
