/* node tests/ui.js [url] : drives headless Edge or Chrome. No packages.
   Default target is index.html opened from disk, plus the same files served over http
   (for share links). Pass a url (for example dist/index.html as file://) to test one page only. */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { pathToFileURL } = require('url');
const { launch, sleep } = require('./cdp.js');

const root = path.join(__dirname, '..');
const tmp = path.join(root, '.tmp');
const arg = process.argv[2];
const diskUrl = arg || pathToFileURL(path.join(root, 'index.html')).href;
let failed = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || extra === undefined ? '' : '  -> ' + JSON.stringify(extra)));
  if (!ok) failed++;
};

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
    const file = path.join(root, p === '/' ? 'index.html' : p);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

async function main() {
  const b = await launch(tmp);
  const { send, js, shot, viewport, errors } = b;
  const real = () => errors.filter((e) => !/fonts\.g|favicon|ERR_INTERNET|ERR_NAME|ERR_CONNECTION|net::/.test(e));
  const data = (k) => js(`document.body.dataset.${k}`);
  const num = async (k) => Number(await data(k));
  const open = async (url, opts = {}) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: (opts.seen === false ? '' : "try{localStorage.setItem('sumi.seen','1')}catch(e){};") + (opts.pre || '') }).then((r) => { open.last = r.identifier; });
    await send('Page.navigate', { url });
    for (let i = 0; i < 80; i++) {
      await sleep(100);
      try { if (await js("document.readyState === 'complete' && !!document.body.dataset.ops")) break; } catch (e) { /* loading */ }
    }
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: open.last });
  };
  const rect = () => js(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height}; })()`);
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const tap = async (fx, fy, hold) => {
    const r = await rect();
    const x = r.x + r.w * fx, y = r.y + r.h * fy;
    await mouse('mousePressed', x, y);
    if (hold) await sleep(hold);
    await mouse('mouseReleased', x, y);
  };
  const dragPath = async (points, pause) => {
    const r = await rect();
    const at = (p) => [r.x + r.w * p[0], r.y + r.h * p[1]];
    await mouse('mousePressed', ...at(points[0]));
    for (const p of points.slice(1)) { await mouse('mouseMoved', ...at(p)); if (pause) await sleep(pause); }
    await mouse('mouseReleased', ...at(points[points.length - 1]));
  };
  const waitFor = async (expr, ms = 8000) => {
    for (let t = 0; t < ms; t += 100) { if (await js(expr)) return true; await sleep(100); }
    return false;
  };
  const settle = () => waitFor("document.body.dataset.print === 'closed' && document.body.dataset.intro === 'off'", 15000);
  const inkAmount = () => js(`(() => { const c = document.getElementById('canvas'); const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; let dark = 0; for (let i = 0; i < d.length; i += 40) if (d[i] < 140) dark++; return dark; })()`);

  try {
    /* ---------- opening sequence ---------- */
    await viewport(1440, 900, false);
    await open(diskUrl, { seen: false });
    check('intro starts on first visit', (await data('intro')) === 'on');
    await sleep(2500);
    check('intro draws ink', (await inkAmount()) > 200, await inkAmount());
    await shot(path.join(tmp, 'ui-intro-mid.png'));
    check('intro ends by itself', await waitFor("document.body.dataset.intro === 'off'", 14000));
    check('tray is empty after the intro', (await num('ops')) === 0 && (await num('layers')) === 0);
    check('hint shows on an empty tray', (await js("!document.getElementById('hint').hidden")) === true);
    await open(diskUrl, { seen: false });
    await sleep(500);
    check('intro does not repeat on the next visit', (await data('intro')) === 'off');

    /* skip with a tap */
    await open(diskUrl, { seen: false, pre: "localStorage.clear();" });
    await sleep(800);
    await tap(0.5, 0.5);
    check('a tap skips the intro', await waitFor("document.body.dataset.intro === 'off'", 2000));
    check('skipping drops nothing', (await num('ops')) === 0);

    /* leaving in the middle of the intro must not save its ink */
    await open(diskUrl, { seen: false, pre: "localStorage.clear();" });
    await sleep(2000);
    check('ink is falling mid-intro', (await num('ops')) > 3);
    await open(diskUrl);
    check('leaving mid-intro saves nothing', (await num('ops')) === 0 && (await num('layers')) === 0, [await num('ops'), await num('layers')]);

    /* replaying the intro from the wordmark gives the tray back */
    await open(diskUrl);
    await tap(0.3, 0.3);
    await sleep(500);
    await js("document.getElementById('mark').click()");
    check('wordmark replays the intro', await waitFor("document.body.dataset.intro === 'on'", 2000));
    check('replayed intro ends by itself', await waitFor("document.body.dataset.intro === 'off'", 14000));
    check('the tray comes back after a replay', (await num('ops')) === 1 && (await num('layers')) === 1, [await num('ops'), await num('layers')]);

    /* ---------- tray basics ---------- */
    await open(diskUrl, { pre: "localStorage.removeItem('sumi.p');" });
    await tap(0.5, 0.5);
    await sleep(600);
    check('tap drops ink', (await num('ops')) === 1 && (await num('layers')) === 1);
    const smallR = Number((await data('last')).split(':')[1]);
    await tap(0.3, 0.3, 900);
    await sleep(600);
    const bigR = Number((await data('last')).split(':')[1]);
    check('holding grows the drop', bigR > smallR * 1.5, [smallR, bigR]);
    await dragPath([[0.2, 0.5], [0.3, 0.52], [0.4, 0.5], [0.5, 0.48], [0.6, 0.5], [0.7, 0.52]], 20);
    check('drag records a stroke', (await data('last')) === 's' && (await num('ops')) === 3, await data('last'));
    await shot(path.join(tmp, 'ui-basic.png'));

    await js("document.getElementById('undo').click()");
    await sleep(100);
    check('undo removes the stroke', (await num('ops')) === 2);
    await js("document.getElementById('comb').click()");
    await sleep(900);
    check('comb adds a move', (await data('last')) === 'c' && (await num('ops')) === 3);
    await js("document.getElementById('dir').click()");
    check('direction button cycles', (await js("document.getElementById('dir').getAttribute('aria-label')")) === 'Comb direction: down');
    await js("document.getElementById('clear').click()");
    await sleep(100);
    check('clear empties the tray', (await num('layers')) === 0);
    await js("document.getElementById('undo').click()");
    await sleep(100);
    check('undo brings the ink back after clear', (await num('layers')) === 2, await num('layers'));
    check('undo is disabled with nothing to undo', await (async () => {
      for (let i = 0; i < 5; i++) await js("document.getElementById('undo').click()");
      return (await js("document.getElementById('undo').disabled")) === true && (await num('ops')) === 0;
    })());

    /* a very long scribble must survive a reload */
    await js("document.getElementById('clear').click()");
    await js(`(() => {
      const c = document.getElementById('canvas'), r = c.getBoundingClientRect();
      const fire = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 5, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * x, clientY: r.top + r.height * y, isPrimary: true, pointerType: 'mouse' }));
      fire('pointerdown', 0.5, 0.5);
      for (let i = 1; i <= 3000; i++) { const a = i * 0.07, rad = 0.002 + i * 0.00012; fire('pointermove', 0.5 + Math.cos(a) * rad, 0.5 + Math.sin(a) * rad); }
      fire('pointerup', 0.5, 0.5);
    })()`);
    await sleep(800);
    const scribbleOps = await num('ops'), scribbleVerts = await num('verts');
    check('a long scribble is split into pieces', scribbleOps >= 2, scribbleOps);
    await open(diskUrl);
    check('a long scribble survives a reload', (await num('ops')) === scribbleOps && (await num('verts')) === scribbleVerts, [scribbleOps, scribbleVerts, await num('ops'), await num('verts')]);
    await js("document.getElementById('undo').click()");
    await js("document.getElementById('undo').click()");
    await js("document.getElementById('undo').click()");
    await js("document.getElementById('undo').click()");

    /* ---------- keyboard ---------- */
    await js("document.getElementById('canvas').focus()");
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: '2', text: '2' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '2' });
    check('key 2 picks vermilion', (await js("document.querySelectorAll('.ink')[1].getAttribute('aria-pressed')")) === 'true');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', text: ' ' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ' });
    await sleep(500);
    check('space drops ink from the keyboard', (await num('ops')) === 1);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', text: 'z' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z' });
    await sleep(100);
    check('z undoes', (await num('ops')) === 0);

    /* ---------- surprise, print, save ---------- */
    await js("document.getElementById('surprise').click()");
    await sleep(1500);
    await shot(path.join(tmp, 'ui-surprise-mid.png'));
    check('surprise plays moves one by one', await waitFor("Number(document.body.dataset.ops) >= 8", 12000));
    check('surprise finishes', await waitFor("document.body.dataset.playing === 'no'", 12000));
    check('surprise leaves ink on the tray', (await inkAmount()) > 500);
    await shot(path.join(tmp, 'ui-surprise.png'));
    await js(`window.__saved = []; URL.createObjectURL = (b) => { window.__saved.push(b.size + ':' + b.type); return 'blob:test'; };
      HTMLAnchorElement.prototype.click = function () { window.__saved.push('download:' + this.download); };`);
    await js("document.getElementById('print-open').click()");
    check('print opens', await waitFor("document.body.dataset.print === 'open'", 4000));
    await sleep(400);
    await shot(path.join(tmp, 'ui-print.png'));
    const printInk = await js(`(() => { const c = document.getElementById('print-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let dark = 0, clear = 0; for (let i = 0; i < d.length; i += 64) { if (d[i + 3] < 20) clear++; else if (d[i] < 120) dark++; } return {dark, clear}; })()`);
    check('print has ink and a rough edge', printInk.dark > 300 && printInk.clear > 50, printInk);
    check('rail swaps to Save and Close', (await js("document.getElementById('rail').hidden && !document.getElementById('print-bar').hidden")) === true);
    await js("document.getElementById('save').click()");
    await sleep(500);
    const saved = await js('window.__saved');
    check('save makes a png', saved.some((s) => /^\d+:image\/png$/.test(s)) && saved.includes('download:sumi.png') && Number(saved[0].split(':')[0]) > 20000, saved);
    await js("document.getElementById('close').click()");
    check('close returns to the tray', await waitFor("document.body.dataset.print === 'closed'", 3000));
    check('the ink is still there after a print', (await num('layers')) > 5);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'p', text: 'p' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'p' });
    check('key p prints', await waitFor("document.body.dataset.print === 'open'", 4000));
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
    check('escape closes the print', await waitFor("document.body.dataset.print === 'closed'", 3000));

    /* ---------- saved between visits ---------- */
    const opsNow = await num('ops'), vertsNow = await num('verts');
    await sleep(700);
    await open(diskUrl);
    check('a reload restores the same ink', (await num('ops')) === opsNow && (await num('verts')) === vertsNow, [opsNow, vertsNow, await num('ops'), await num('verts')]);
    await open(diskUrl, { pre: "localStorage.setItem('sumi.p', 'not-a-pattern!!!');" });
    check('a damaged save loads an empty tray', (await num('ops')) === 0);
    check('no errors on file://', real().length === 0, real());

    /* ---------- touch ---------- */
    await viewport(375, 812, true);
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await open(diskUrl);
    const tr = await rect();
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tr.x + tr.w * 0.5, y: tr.y + tr.h * 0.5 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(600);
    check('touch tap drops ink', (await num('ops')) === 1);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tr.x + tr.w * 0.2, y: tr.y + tr.h * 0.5 }] });
    for (let i = 1; i <= 10; i++) {
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tr.x + tr.w * (0.2 + i * 0.06), y: tr.y + tr.h * (0.5 + Math.sin(i) * 0.08) }] });
      await sleep(16);
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(200);
    check('touch drag rakes', (await data('last')) === 's', await data('last'));
    check('dragging does not scroll the page', (await js('window.scrollY')) === 0);
    await shot(path.join(tmp, 'ui-phone.png'));
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });

    /* ---------- screen sizes ---------- */
    for (const [w, h, mobile] of [[320, 568, true], [375, 812, true], [412, 915, true], [768, 1024, true], [812, 375, true], [667, 375, true], [740, 360, true], [1024, 600, false], [1440, 900, false], [2560, 1300, false]]) {
      await viewport(w, h, mobile);
      await open(diskUrl);
      await tap(0.5, 0.5);
      await sleep(500);
      const m = await js(`(() => {
        const r = (id) => document.getElementById(id).getBoundingClientRect();
        const t = r('tray');
        const btns = [...document.querySelectorAll('#rail button')].map((b) => b.getBoundingClientRect());
        return { sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight, tray: [t.left, t.top, t.width, t.height],
          btnLeft: Math.min(...btns.map((x) => x.left)), btnRight: Math.max(...btns.map((x) => x.right)), btnTop: Math.min(...btns.map((x) => x.top)), btnBottom: Math.max(...btns.map((x) => x.bottom)), btnH: Math.min(...btns.map((x) => x.height)) };
      })()`);
      const ok = m.sw <= m.iw && m.tray[2] > 200 && Math.abs(m.tray[2] - m.tray[3]) < 2 && m.btnLeft >= 0 && m.btnRight <= m.iw && m.btnH >= 43;
      check(`${w}x${h}: fits, square tray, touch-size buttons`, ok, m);
      check(`${w}x${h}: no vertical scroll`, m.sh <= m.ih + 1, [m.sh, m.ih]);
      await shot(path.join(tmp, `ui-size-${w}x${h}.png`));
    }
    await viewport(1440, 900, false);

    /* ---------- review fixes ---------- */
    await open(diskUrl, { seen: false, pre: "localStorage.clear();" });
    await sleep(700);
    await js("document.getElementById('comb').click()");
    check('a tool click skips the intro', await waitFor("document.body.dataset.intro === 'off'", 2000));
    await open(diskUrl, { pre: "localStorage.clear();" });
    await js("document.getElementById('print-open').focus(); document.getElementById('print-open').click()");
    check('print moves focus to Save at once', (await js('document.activeElement.id')) === 'save');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
    check('escape works while the print is still opening', await waitFor("document.body.dataset.print === 'closed'", 3000));
    await js("document.getElementById('canvas').focus()");
    for (const k of ['ArrowRight', 'ArrowRight', 'ArrowDown']) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k });
    }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', text: ' ' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ' });
    await sleep(500);
    check('arrow keys then space drop ink', (await num('ops')) === 1);
    for (let i = 0; i < 3; i++) await tap(0.2 + i * 0.2, 0.5);
    await js("document.getElementById('clear').click()");
    await tap(0.5, 0.5);
    await sleep(1000);
    const small = await js("localStorage.getItem('sumi.p').length");
    check('a saved tray leaves out cleared ink', small < 80, small);

    /* ---------- reduced motion ---------- */
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await open(diskUrl, { seen: false, pre: "localStorage.removeItem('sumi.p');" });
    await sleep(300);
    check('reduced motion skips the intro', (await data('intro')) === 'off');
    await tap(0.5, 0.5);
    await sleep(100);
    check('reduced motion shows the drop at once', (await num('ops')) === 1 && (await num('verts')) > 20);
    await js("document.getElementById('print-open').click()");
    check('reduced motion print still opens', await waitFor("document.body.dataset.print === 'open'", 2000));
    await js("document.getElementById('close').click()");
    check('reduced motion print closes', await waitFor("document.body.dataset.print === 'closed'", 2000));
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });

    /* ---------- try to break it ---------- */
    await open(diskUrl);
    const t0 = Date.now();
    await js(`(() => {
      const c = document.getElementById('canvas'), r = c.getBoundingClientRect();
      let s = 7; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
      const fire = (type, x, y, id) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: id, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * x, clientY: r.top + r.height * y, isPrimary: true, pointerType: 'mouse' }));
      for (let i = 0; i < 250; i++) { const x = rnd(), y = rnd(); fire('pointerdown', x, y, 1); fire('pointerup', x, y, 1); }
      for (let i = 0; i < 30; i++) { let x = rnd(), y = rnd(); fire('pointerdown', x, y, 1); for (let k = 0; k < 20; k++) { x += (rnd() - 0.5) * 0.2; y += (rnd() - 0.5) * 0.2; fire('pointermove', Math.min(1.2, Math.max(-0.2, x)), Math.min(1.2, Math.max(-0.2, y)), 1); } fire('pointerup', x, y, 1); }
      fire('pointerdown', 0.5, 0.5, 2); fire('pointerdown', 0.6, 0.6, 3); fire('pointerup', 0.5, 0.5, 2); fire('pointerup', 0.6, 0.6, 3);
      c.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 }));
    })()`);
    const frameOk = await js('new Promise((r) => { const t = performance.now(); requestAnimationFrame(() => r(performance.now() - t)); })');
    check('300 rapid taps and drags stay responsive', frameOk < 2500 && (await num('ops')) > 200, [frameOk, await num('ops'), Date.now() - t0]);
    check('vertex count stays under the cap', (await num('verts')) <= 120000, await num('verts'));
    for (let i = 0; i < 40; i++) await js("document.getElementById('undo').click()");
    await js("document.getElementById('clear').click()");
    await js("document.getElementById('comb').click(); document.getElementById('comb').click();");
    check('undo, clear and comb after the storm do not throw', real().length === 0, real());

    /* resize while the intro plays */
    await open(diskUrl, { seen: false, pre: "localStorage.clear();" });
    await sleep(1200);
    await viewport(500, 700, true);
    await sleep(300);
    await viewport(1200, 700, false);
    await sleep(300);
    check('resizing during the intro is fine', (await data('intro')) === 'on' && real().length === 0, real());
    await b.send('Page.navigate', { url: 'about:blank' });
    check('no errors anywhere', real().length === 0, real());

    /* ---------- over http: share links ---------- */
    if (!arg) {
      const server = await serve();
      const url = `http://127.0.0.1:${server.address().port}/index.html`;
      await viewport(1440, 900, false);
      await open(url);
      await tap(0.4, 0.4);
      await sleep(500);
      await tap(0.6, 0.6, 400);
      await sleep(900);
      const hash = await js('location.hash');
      check('http: the address holds the pattern', hash.startsWith('#p=') && hash.length > 10, hash);
      const before = [await num('ops'), await num('verts')];
      await open(url + hash);
      check('http: opening the link restores it', (await num('ops')) === before[0] && (await num('verts')) === before[1]);
      await open(url, { pre: "localStorage.clear();localStorage.setItem('sumi.seen','1');" });
      for (let i = 0; i < 3; i++) await tap(0.2 + i * 0.2, 0.3);
      await sleep(900);
      const mine = await num('ops');
      const shared = await js("(() => { const C = SumiCore; return C.encode([C.dropOp(0.5, 0.5, 0.1, 0)]); })()");
      await open(url + '#p=' + shared);
      check('http: a shared link shows its own pattern', (await num('ops')) === 1);
      await tap(0.3, 0.3);
      await sleep(900);
      await open(url);
      check('http: a shared link does not replace your own tray', (await num('ops')) === mine, [mine, await num('ops')]);
      const other = await js("(() => { const C = SumiCore; return C.encode([C.dropOp(0.2, 0.2, 0.1, 1), C.dropOp(0.7, 0.7, 0.1, 0)]); })()");
      await js(`location.hash = '#p=${'${other}'}'`.replace('${other}', other));
      check('http: changing the address in an open tab loads the new pattern', await waitFor("document.body.dataset.ops === '2'", 2000));
      await open(url + '#p=garbage!!', { pre: "localStorage.clear();localStorage.setItem('sumi.seen','1');" });
      check('http: a bad link gives an empty tray', (await num('ops')) === 0);
      await open(url + '#p=' + 'A'.repeat(130000), { pre: "localStorage.clear();localStorage.setItem('sumi.seen','1');" });
      check('http: a huge link gives an empty tray', (await num('ops')) === 0);
      check('http: no errors', real().length === 0, real());
      server.close();
    }
  } finally {
    b.close();
  }
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
