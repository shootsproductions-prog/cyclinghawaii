// Tiny canvas charts (no libraries).
const C = {
  ink: '#1d2430', muted: '#7a8496', grid: '#e6e9ef', band: 'rgba(34,160,90,0.12)',
  strokes: 'rgba(31,111,235,0.18)', mean: '#1f6feb', second: '#e8590c',
};

function setup(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 600, h = canvas.clientHeight || 220;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.font = '12px system-ui, sans-serif';
  return { g, w, h };
}

function meanCurve(curves) {
  const n = curves[0]?.length || 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = curves.map((c) => c[i]).filter((x) => x != null);
    out.push(v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
  }
  return out;
}

/**
 * Overlay every stroke (thin) plus the mean (bold).
 * opts: {title, unit, band:[lo,hi], axis:'crank'|'percent', compare: curves[] (optional second session), labels}
 */
export function strokeChart(canvas, curves, opts = {}) {
  const { g, w, h } = setup(canvas);
  const pad = { l: 40, r: 10, t: opts.compare?.length ? 38 : 24, b: 26 };
  const all = curves.flat().concat((opts.compare || []).flat()).filter((x) => x != null);
  if (!all.length) { g.fillStyle = C.muted; g.fillText('No data', pad.l, h / 2); return; }
  let lo = Math.min(...all), hi = Math.max(...all);
  if (opts.band) { lo = Math.min(lo, opts.band[0]); hi = Math.max(hi, opts.band[1]); }
  const span = hi - lo || 1; lo -= span * 0.08; hi += span * 0.08;
  const X = (i, n) => pad.l + (i / (n - 1)) * (w - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);

  g.fillStyle = C.ink; g.font = '600 13px system-ui, sans-serif';
  g.fillText(opts.title || '', pad.l, 15);
  g.font = '11px system-ui, sans-serif';
  // grid
  g.strokeStyle = C.grid; g.fillStyle = C.muted; g.lineWidth = 1;
  const ticks = 4;
  for (let k = 0; k <= ticks; k++) {
    const v = lo + ((hi - lo) * k) / ticks, y = Y(v);
    g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke();
    g.fillText(Math.round(v) + (opts.unit || ''), 4, y + 4);
  }
  const marks = opts.axis === 'crank'
    ? [[0, 'TDC'], [0.25, '3 o\'clock'], [0.5, 'BDC'], [0.75, '9 o\'clock'], [1, 'TDC']]
    : [[0, '0%'], [0.5, '50%'], [1, '100%']];
  for (const [f, label] of marks) {
    const x = pad.l + f * (w - pad.l - pad.r);
    g.beginPath(); g.moveTo(x, pad.t); g.lineTo(x, h - pad.b); g.stroke();
    const tw = g.measureText(label).width;
    g.fillText(label, Math.min(w - tw - 2, Math.max(pad.l, x - tw / 2)), h - 8);
  }
  if (opts.band) {
    g.fillStyle = C.band;
    g.fillRect(pad.l, Y(opts.band[1]), w - pad.l - pad.r, Y(opts.band[0]) - Y(opts.band[1]));
  }
  const line = (c, color, width) => {
    g.strokeStyle = color; g.lineWidth = width; g.beginPath();
    let pen = false;
    c.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      const x = X(i, c.length), y = Y(v);
      pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true;
    });
    g.stroke();
  };
  for (const c of curves) line(c, C.strokes, 1);
  if (opts.compare?.length) line(meanCurve(opts.compare), C.second, 2.5);
  line(meanCurve(curves), C.mean, 2.5);
  if (opts.compare?.length) {
    g.font = '11px system-ui, sans-serif';
    const a = '■ ' + (opts.labels?.[0] || 'this'), b = '■ ' + (opts.labels?.[1] || 'other');
    g.fillStyle = C.mean; g.fillText(a, pad.l, 31);
    g.fillStyle = C.second; g.fillText(b, pad.l + g.measureText(a).width + 14, 31);
  }
}

/** Range bar for a metric card: green band and a marker. */
export function rangeBar(el, value, range, unit) {
  if (!range || value == null) { el.innerHTML = ''; return; }
  const [lo, hi, amber] = range;
  const min = Math.min(lo - amber * 2, value), max = Math.max(hi + amber * 2, value);
  const pct = (v) => ((v - min) / (max - min)) * 100;
  el.innerHTML = `
    <div class="rb-track">
      <div class="rb-amber" style="left:${pct(lo - amber)}%;width:${pct(hi + amber) - pct(lo - amber)}%"></div>
      <div class="rb-green" style="left:${pct(lo)}%;width:${pct(hi) - pct(lo)}%"></div>
      <div class="rb-mark" style="left:${pct(value)}%"></div>
    </div>
    <div class="rb-labels"><span style="left:${pct(lo)}%">${lo}${unit}</span><span style="left:${pct(hi)}%">${hi}${unit}</span></div>`;
}

export { meanCurve };
