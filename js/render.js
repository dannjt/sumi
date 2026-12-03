/* Canvas drawing. Reads layers, never changes them. */
(function (root) {
  'use strict';
  const WATER = '#E9E3D6';
  const PAPER = '#F6F1E6';
  const COLORS = [
    { fill: 'rgba(27,26,25,0.94)', edge: 'rgba(27,26,25,0.6)', solid: '#1B1A19' },
    { fill: 'rgba(217,67,43,0.92)', edge: 'rgba(150,40,24,0.55)', solid: '#D9432B' },
    { fill: WATER, edge: 'rgba(27,26,25,0.1)', solid: WATER }
  ];

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* soft paper grain that tiles; drawn with multiply so it only darkens a little */
  function grainCanvas(size, seed) {
    const r = rng(seed);
    const cell = 16, n = size / cell;
    const grid = [];
    for (let i = 0; i < n * n; i++) grid.push(r());
    const at = (x, y) => grid[((y % n + n) % n) * n + ((x % n + n) % n)];
    const smooth = (t) => t * t * (3 - 2 * t);
    const value = (x, y) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = smooth(x - x0), fy = smooth(y - y0);
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
      return a + (b - a) * fy;
    };
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const img = g.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = value(x / cell, y / cell) * 0.6 + value(x / 4, y / 4) * 0.25 + r() * 0.15;
        const shade = 244 + v * 11;
        const i = (y * size + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = shade;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    g.globalCompositeOperation = 'multiply';
    g.strokeStyle = 'rgba(120,100,70,0.07)';
    g.lineWidth = 1;
    for (let i = 0; i < size * 1.2; i++) {
      const x = r() * size, y = r() * size, a = r() * Math.PI * 2, l = 3 + r() * 9;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
    return c;
  }

  /* cut: water erases ink instead of painting water colour (used for prints) */
  function drawLayers(ctx, layers, size, cut, off) {
    const o = off || 0;
    const edgeWidth = Math.max(0.8, size * 0.0011);
    ctx.lineJoin = 'round';
    ctx.lineWidth = edgeWidth;
    for (const l of layers) {
      const p = l.p, n = p.length;
      if (n < 6) continue;
      const col = COLORS[l.k];
      const erase = cut && l.k === 2;
      ctx.beginPath();
      ctx.moveTo(p[0] * size + o, p[1] * size + o);
      for (let i = 2; i < n; i += 2) ctx.lineTo(p[i] * size + o, p[i + 1] * size + o);
      ctx.closePath();
      ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
      ctx.fillStyle = erase ? '#000' : col.fill;
      ctx.fill();
      if (!erase) {
        ctx.strokeStyle = col.edge;
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function create(canvas) {
    const ctx = canvas.getContext('2d');
    const grain = grainCanvas(256, 11);
    let pattern = null;
    let size = 0;

    function resize(cssSize, dpr) {
      const px = Math.max(64, Math.min(1600, Math.round(cssSize * dpr)));
      if (px === canvas.width && px === canvas.height) return false;
      canvas.width = canvas.height = px;
      size = px;
      pattern = ctx.createPattern(grain, 'repeat');
      return true;
    }

    /* overlay: {ring:{x,y,r,k}} for the drop preview, {cursor:{x,y}} for the stylus */
    function draw(state, overlay) {
      if (!size) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = WATER;
      ctx.fillRect(0, 0, size, size);
      if (state) drawLayers(ctx, state.layers, size);
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'source-over';
      if (overlay && overlay.ring) {
        const o = overlay.ring;
        ctx.save();
        ctx.lineWidth = Math.max(1.5, size * 0.003);
        ctx.setLineDash([size * 0.012, size * 0.012]);
        ctx.strokeStyle = o.k === 2 ? 'rgba(27,26,25,0.55)' : COLORS[o.k].solid;
        ctx.beginPath();
        ctx.arc(o.x * size, o.y * size, Math.max(2, o.r * size), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (overlay && overlay.cursor) {
        const o = overlay.cursor;
        ctx.save();
        ctx.lineWidth = Math.max(1.5, size * 0.003);
        ctx.strokeStyle = 'rgba(27,26,25,0.5)';
        ctx.beginPath();
        ctx.arc(o.x * size, o.y * size, size * 0.012, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    return { resize, draw, get size() { return size; } };
  }

  /* a paper print with a rough edge, drawn once at the given width */
  function printCanvas(state, width, seed) {
    const r = rng(seed || 3);
    const c = document.createElement('canvas');
    c.width = c.height = width;
    const g = c.getContext('2d');
    const phase = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
    const jitter = (t) => Math.sin(t * 61 + phase[0]) * 0.45 + Math.sin(t * 143 + phase[1]) * 0.3 + Math.sin(t * 311 + phase[2]) * 0.25;
    const amp = width * 0.0035, inset = width * 0.004;
    g.beginPath();
    const steps = 480;
    for (let i = 0; i < steps; i++) {
      const t = i / steps, side = Math.floor(t * 4), u = t * 4 - side;
      const off = inset + amp * (1 + jitter(t));
      const a = off, b = width - off, v = a + (b - a) * u;
      const x = side === 0 ? v : side === 1 ? b : side === 2 ? b - (v - a) : a;
      const y = side === 0 ? a : side === 1 ? v : side === 2 ? b : b - (v - a);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.save();
    g.clip();
    g.fillStyle = PAPER;
    g.fillRect(0, 0, width, width);
    /* the paper shows a little more than the tray, so ink that left the tray still prints */
    const ink = document.createElement('canvas');
    ink.width = ink.height = width;
    const ig = ink.getContext('2d');
    if (state) drawLayers(ig, state.layers, width / 1.2, true, width / 12);
    /* ink soaks into paper: transparent where the tray was bare */
    g.globalCompositeOperation = 'multiply';
    g.drawImage(ink, 0, 0);
    const grain2 = grainCanvas(256, 29);
    g.fillStyle = g.createPattern(grain2, 'repeat');
    g.fillRect(0, 0, width, width);
    g.restore();
    return c;
  }

  root.SumiRender = { create, printCanvas, grainCanvas };
})(typeof self !== 'undefined' ? self : this);
