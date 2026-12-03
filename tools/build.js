/* node tools/build.js : writes dist/index.html, one file with the styles and scripts inside.
   The security policy keeps working: each inline block is allowed by its hash. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const hashes = { script: [], style: [] };
const hash = (text) => "'sha256-" + crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('base64') + "'";

let html = read('index.html');

html = html.replace(/<link rel="stylesheet" href="css\/style\.css">/, () => {
  const css = '\n' + read('css/style.css');
  hashes.style.push(hash(css));
  return '<style>' + css + '</style>';
});

html = html.replace(/<script src="(js\/[a-z]+\.js)"><\/script>/g, (m, file) => {
  const code = '\n' + read(file);
  if (code.includes('</script')) throw new Error(file + ' contains a closing script tag');
  hashes.script.push(hash(code));
  return '<script>' + code + '</script>';
});

if (!hashes.style.length || hashes.script.length !== 3) throw new Error('did not find the style and three scripts');

html = html.replace("script-src 'self'", 'script-src ' + hashes.script.join(' '));
html = html.replace("style-src 'self'", 'style-src ' + hashes.style.join(' '));
if (html.includes("'self' ") && /script-src 'self'|style-src 'self'/.test(html)) throw new Error('policy was not rewritten');

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'index.html'), html);
console.log('dist/index.html', html.length, 'chars');
