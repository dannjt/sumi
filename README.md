# sumi

A marbling tray in one web page. Drop ink on water, rake it, pull a print.

## Open it

Double-click `dist/index.html`. It is one self-contained file, so you can also copy it to a phone and open it in a browser. It needs no install or account.

The loose files (`index.html`, `css/`, `js/`) work the same way.

## Use it

- Tap to drop ink. Hold to make the drop bigger.
- Drag to rake the ink with a stylus.
- Comb pulls a comb across the whole tray. The arrow picks the direction.
- Surprise plays a pattern. Print lays a sheet of paper on the water and saves a PNG.
- Keys: 1, 2, 3 pick the ink, C combs, Z undoes, P prints. With the tray focused, arrow keys move a cursor and Space drops ink.

Your tray is saved in the browser. When the page is hosted, the address holds the pattern while it stays short enough, so a link shares it. A shared link never replaces your own tray.

## How it works

Each ink is an outline made of points. A drop or a comb moves every point with the marbling formulas from Lu, Jaffer and others ("Mathematical Marbling", 2012), which keep the area of each ink the same. The stylus uses a small swirl field written for this page. The moves are stored as a list of whole numbers, so a saved pattern replays to exactly the same picture.

## Privacy

Nothing leaves the browser. The only outside request is the font from Google Fonts, and the page looks fine without it.

## Tests

```
node --test tests/core.test.js
node tests/ui.js
node tools/build.js
```

The first checks the math. The second drives headless Edge or Chrome through taps, drags, prints, phone sizes and reduced motion. The third rebuilds `dist/index.html`.
