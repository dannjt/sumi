/* node tests/shots.js : look at the page. Screenshots go to .tmp/ */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, sleep } = require('./cdp.js');

const root = path.join(__dirname, '..');
const tmp = path.join(root, '.tmp');
const target = process.argv[2] || pathToFileURL(path.join(root, 'index.html')).href;

(async () => {
  const b = await launch(tmp);
  try {
    await b.viewport(1440, 900, false);
    await b.send('Page.navigate', { url: target });
    await sleep(900);
    await b.shot(path.join(tmp, 'a-intro-start.png'));
    for (const ms of [1500, 1500, 1500, 1500, 1500]) {
      await sleep(ms);
      await b.shot(path.join(tmp, 'a-intro-' + Date.now() % 100000 + '.png'));
    }
    console.log('errors', b.errors);
  } finally { b.close(); }
})();
