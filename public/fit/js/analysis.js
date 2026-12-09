// Pure analysis: pose landmarks in, fit numbers out. No DOM here, so the same
// code runs in the browser and in the Node tests (tests/analysis.test.mjs).
import { METRICS, PRESETS, rate } from './presets.js';

// MediaPipe Pose landmark indices
export const LM = {
  nose: 0,
  left:  { sh: 11, el: 13, wr: 15, hip: 23, knee: 25, ank: 27, heel: 29, toe: 31 },
  right: { sh: 12, el: 14, wr: 16, hip: 24, knee: 26, ank: 28, heel: 30, toe: 32 },
};

export const SKELETON = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [27, 29], [29, 31], [27, 31], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
];

const DEG = 180 / Math.PI;
const BALL_OF_FOOT = 0.7; // spindle sits ~70% of the way from heel to toe tip

// ---------- small maths helpers ----------
export function angle3(a, b, c) {
  // interior angle at b, degrees
  const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
  const d = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (!d) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / d))) * DEG;
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

export function stats(values) {
  const v = values.filter((x) => x != null && isFinite(x));
  if (!v.length) return { n: 0, min: null, max: null, mean: null, sd: null };
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, v.length - 1));
  return { n: v.length, min: Math.min(...v), max: Math.max(...v), mean, sd };
}
export function median(values) {
  const v = values.filter((x) => x != null && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Centered moving average that skips gaps (NaN). */
export function smooth(series, half) {
  if (half < 1) return series.slice();
  const out = new Array(series.length);
  for (let i = 0; i < series.length; i++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(series.length - 1, i + half); j++) {
      if (isFinite(series[j])) { s += series[j]; n++; }
    }
    out[i] = n && isFinite(series[i]) ? s / n : NaN;
  }
  return out;
}

/** Algebraic (Kåsa) least-squares circle fit. */
export function fitCircle(points) {
  const p = points.filter((q) => q && isFinite(q.x) && isFinite(q.y));
  if (p.length < 8) return null;
  const mx = p.reduce((s, q) => s + q.x, 0) / p.length;
  const my = p.reduce((s, q) => s + q.y, 0) / p.length;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const q of p) {
    const u = q.x - mx, v = q.y - my;
    suu += u * u; svv += v * v; suv += u * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const a = suu, b = suv, c = suv, d = svv;
  const e = 0.5 * (suuu + suvv), f = 0.5 * (svvv + svuu);
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-9) return null;
  const uc = (e * d - b * f) / det, vc = (a * f - e * c) / det;
  const cx = uc + mx, cy = vc + my;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / p.length);
  const resid = Math.sqrt(p.reduce((s, q) => s + (dist(q, { x: cx, y: cy }) - r) ** 2, 0) / p.length);
  return { cx, cy, r, resid };
}

function localExtrema(series, minGap, wantMax) {
  const idx = [];
  for (let i = 1; i < series.length - 1; i++) {
    const v = series[i];
    if (!isFinite(v)) continue;
    let ok = true;
    for (let j = Math.max(0, i - minGap); j <= Math.min(series.length - 1, i + minGap); j++) {
      if (j !== i && isFinite(series[j]) && (wantMax ? series[j] > v : series[j] < v)) { ok = false; break; }
    }
    if (ok && (!idx.length || i - idx[idx.length - 1] >= minGap)) idx.push(i);
  }
  return idx;
}

// ---------- landmark access ----------
function toPx(frames, width, height) {
  return frames.map((f) => (f && f.lm ? f.lm.map((p) => ({ x: p.x * width, y: p.y * height, v: p.visibility ?? p.v ?? 1 })) : null));
}

function pickSide(px) {
  let l = 0, r = 0;
  for (const f of px) {
    if (!f) continue;
    for (const k of ['hip', 'knee', 'ank', 'toe', 'sh']) { l += f[LM.left[k]].v; r += f[LM.right[k]].v; }
  }
  return l >= r ? 'left' : 'right';
}

/** Rough fps from timestamps (seconds). */
function estimateFps(frames) {
  const ts = frames.filter(Boolean).map((f) => f.t);
  const d = [];
  for (let i = 1; i < ts.length; i++) if (ts[i] > ts[i - 1]) d.push(ts[i] - ts[i - 1]);
  const m = median(d);
  return m ? 1 / m : 30;
}

// ---------- main entry ----------
/**
 * @param frames [{t: seconds, lm: [33 landmarks normalised 0..1]} | null]
 * @param opts {width, height, view:'side'|'front', side:'auto'|'left'|'right',
 *              preset, mmPerPx (number|null), crankMm, kneeFrontMm}
 */
export function analyze(frames, opts) {
  const o = { view: 'side', side: 'auto', preset: 'road', mmPerPx: null, crankMm: 172.5, kneeFrontMm: 35, ...opts };
  const px = toPx(frames, o.width, o.height);
  const fps = estimateFps(frames);
  const valid = px.filter(Boolean).length;
  if (valid < fps * 2) {
    return { ok: false, error: `Only ${valid} frames had a rider detected. Film at least 10 seconds of steady pedalling, whole body in view.` };
  }
  return o.view === 'front' ? analyzeFront(frames, px, fps, o) : analyzeSide(frames, px, fps, o);
}

function series(px, idx, half) {
  const xs = smooth(px.map((f) => (f && f[idx].v > 0.3 ? f[idx].x : NaN)), half);
  const ys = smooth(px.map((f) => (f && f[idx].v > 0.3 ? f[idx].y : NaN)), half);
  return xs.map((x, i) => (isFinite(x) && isFinite(ys[i]) ? { x, y: ys[i] } : null));
}

function analyzeSide(frames, px, fps, o) {
  const side = o.side === 'auto' ? pickSide(px) : o.side;
  const L = LM[side];
  const half = Math.max(1, Math.round(fps * 0.017)); // ~35 ms window
  const P = {};
  for (const k of Object.keys(L)) P[k] = series(px, L[k], half);
  const n = px.length;

  const spindle = P.heel.map((h, i) => (h && P.toe[i] ? lerp(h, P.toe[i], BALL_OF_FOOT) : null));
  const facing = Math.sign(median(P.toe.map((t, i) => (t && P.heel[i] ? t.x - P.heel[i].x : NaN))) || 1);

  // Per-frame angles
  const A = { knee: [], hip: [], torso: [], shoulder: [], elbow: [], ankle: [] };
  for (let i = 0; i < n; i++) {
    const g = (k) => P[k][i];
    const ok = (...ks) => ks.every((k) => g(k));
    A.knee.push(ok('hip', 'knee', 'ank') ? angle3(g('hip'), g('knee'), g('ank')) : NaN);
    A.hip.push(ok('sh', 'hip', 'knee') ? angle3(g('sh'), g('hip'), g('knee')) : NaN);
    A.torso.push(ok('sh', 'hip') ? Math.atan2(g('hip').y - g('sh').y, Math.abs(g('sh').x - g('hip').x)) * DEG : NaN);
    A.shoulder.push(ok('hip', 'sh', 'el') ? angle3(g('hip'), g('sh'), g('el')) : NaN);
    A.elbow.push(ok('sh', 'el', 'wr') ? angle3(g('sh'), g('el'), g('wr')) : NaN);
    A.ankle.push(ok('knee', 'ank', 'toe') ? angle3(g('knee'), g('ank'), g('toe')) : NaN);
  }

  // Crank circle from the estimated spindle path
  const circle = fitCircle(spindle);
  const shankPx = median(P.knee.map((k, i) => (k && P.ank[i] ? dist(k, P.ank[i]) : NaN)));
  // a real crank circle is roughly 0.3–0.5 × shin length in radius
  const circleOk = circle && circle.r > 10 && circle.resid < circle.r * 0.25 && (!shankPx || (circle.r > shankPx * 0.15 && circle.r < shankPx * 0.8));
  const phase = spindle.map((s) => {
    if (!s || !circleOk) return NaN;
    const fx = facing * (s.x - circle.cx), up = -(s.y - circle.cy);
    return (Math.atan2(fx, up) * DEG + 360) % 360; // 0 = top, 90 = forward (3 o'clock), 180 = bottom
  });

  // Calibration
  let mmPerPx = o.mmPerPx, calibration = 'manual';
  if (!mmPerPx && circleOk) { mmPerPx = o.crankMm / circle.r; calibration = 'auto'; }
  if (!mmPerPx) calibration = 'none';

  // Strokes: top-dead-centre crossings of the crank phase, fallback = knee-angle minima
  let bounds = [];
  if (circleOk) {
    let last = -1;
    for (let i = 1; i < n; i++) {
      if (isFinite(phase[i]) && isFinite(phase[i - 1]) && phase[i - 1] - phase[i] > 180) {
        if (last < 0 || i - last > fps * 0.35) { bounds.push(i); last = i; }
      }
    }
  }
  let strokeSource = 'crank';
  if (bounds.length < 3) {
    bounds = localExtrema(A.knee, Math.round(fps * 0.3), false);
    strokeSource = 'knee';
  }
  const strokes = [];
  for (let s = 0; s < bounds.length - 1; s++) {
    const a = bounds[s], b = bounds[s + 1];
    const dur = (frames[b]?.t ?? b / fps) - (frames[a]?.t ?? a / fps);
    if (dur < 0.35 || dur > 2.5) continue; // 24–170 rpm
    const ks = A.knee.slice(a, b).filter(isFinite);
    if (ks.length < (b - a) * 0.6 || Math.max(...ks) - Math.min(...ks) < 30) continue; // not really pedalling
    strokes.push({ a, b, dur });
  }
  const cv = (d) => { const st = stats(d); return st.mean ? st.sd / st.mean : 1; };
  if (strokes.length < 2 || (strokeSource === 'knee' && (strokes.length < 4 || cv(strokes.map((x) => x.dur)) > 0.2))) {
    return { ok: false, error: 'Could not find whole pedal strokes. Check the foot is visible all the way round and the camera is side-on.' };
  }

  const per = { kneeExt: [], kneeFlex: [], hipMin: [], torso: [], shoulder: [], elbow: [], ankleRange: [], kops: [] };
  const events = [];
  for (const st of strokes) {
    const rng = (arr) => arr.slice(st.a, st.b).filter(isFinite);
    const k = rng(A.knee), h = rng(A.hip), an = rng(A.ankle);
    per.kneeExt.push(k.length ? Math.max(...k) : NaN);
    per.kneeFlex.push(k.length ? Math.min(...k) : NaN);
    per.hipMin.push(h.length ? Math.min(...h) : NaN);
    per.torso.push(stats(rng(A.torso)).mean ?? NaN);
    per.shoulder.push(stats(rng(A.shoulder)).mean ?? NaN);
    per.elbow.push(stats(rng(A.elbow)).mean ?? NaN);
    per.ankleRange.push(an.length ? Math.max(...an) - Math.min(...an) : NaN);
    // KOPS at the frame where the crank is closest to 3 o'clock
    let best = -1, bestD = 1e9;
    for (let i = st.a; i < st.b; i++) {
      const d = circleOk ? Math.abs(phase[i] - 90) : (spindle[i] ? -facing * spindle[i].x : 1e9);
      if (isFinite(d) && d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0 && P.knee[best] && spindle[best] && mmPerPx) {
      per.kops.push(facing * (P.knee[best].x - spindle[best].x) * mmPerPx + o.kneeFrontMm);
    } else per.kops.push(NaN);
    const kneeArr = A.knee.slice(st.a, st.b);
    const iBdc = st.a + kneeArr.indexOf(Math.max(...kneeArr.filter(isFinite)));
    events.push({ start: frames[st.a]?.t, end: frames[st.b]?.t, bdc: frames[iBdc]?.t, three: best >= 0 ? frames[best]?.t : null });
  }

  if (stats(per.kneeExt).mean > 175) {
    return { ok: false, error: 'The leg looks straight the whole time — the legs are probably not clearly visible. Film the whole bike and rider side-on.' };
  }
  const metrics = Object.keys(per).map((key) => metricEntry(key, METRICS[key].label, per[key], o.preset));

  // Curves vs crank angle (72 bins of 5°) or vs stroke % in fallback mode
  const curveKeys = ['knee', 'hip', 'ankle', 'torso', 'shoulder', 'elbow'];
  const curves = {};
  for (const ck of curveKeys) {
    curves[ck] = strokes.map((st) => binStroke(A[ck], phase, st, circleOk));
  }
  const thigh = median(P.hip.map((h, i) => (h && P.knee[i] ? dist(h, P.knee[i]) : NaN)));
  const shank = shankPx;
  const arm = median(P.sh.map((s, i) => (s && P.wr[i] ? dist(s, P.wr[i]) : NaN)));

  const durs = strokes.map((s) => s.dur);
  const result = {
    ok: true, view: 'side', side, facing, fps, preset: o.preset,
    calibration: { mode: calibration, mmPerPx, crankMm: o.crankMm, circle: circleOk ? circle : null },
    strokeSource, cadence: 60 / median(durs), strokeCount: strokes.length,
    metrics, curves, curveAxis: circleOk ? 'crank' : 'percent', events,
    body: { thighPx: thigh, shankPx: shank, armPx: arm },
    perFrame: { phase, knee: A.knee, hip: A.hip, ankle: A.ankle, t: frames.map((f) => f?.t ?? null) },
  };
  result.suggestions = suggestSide(result, o);
  return result;
}

function binStroke(arr, phase, st, byPhase) {
  const bins = new Array(72).fill(null).map(() => []);
  for (let i = st.a; i < st.b; i++) {
    if (!isFinite(arr[i])) continue;
    const pos = byPhase && isFinite(phase[i]) ? phase[i] / 5 : ((i - st.a) / (st.b - st.a)) * 72;
    bins[Math.min(71, Math.floor(pos))].push(arr[i]);
  }
  const v = bins.map((b) => (b.length ? b.reduce((s, x) => s + x, 0) / b.length : null));
  // fill short gaps (fewer frames than bins) by straight-line interpolation
  for (let i = 0; i < v.length; i++) {
    if (v[i] != null) continue;
    let a = i - 1, b = i + 1;
    while (b < v.length && v[b] == null) b++;
    if (a >= 0 && b < v.length && b - a <= 8) for (let j = a + 1; j < b; j++) v[j] = v[a] + ((v[b] - v[a]) * (j - a)) / (b - a);
    i = b - 1;
  }
  return v;
}

function metricEntry(key, label, values, preset) {
  const s = stats(values);
  const stat = METRICS[key].stat;
  return { key, label, unit: METRICS[key].unit, values: values.map((v) => (isFinite(v) ? v : null)), ...s, rating: rate(key, s.mean, preset), stat };
}

// ---------- front view ----------
function analyzeFront(frames, px, fps, o) {
  const half = Math.max(1, Math.round(fps * 0.025));
  const S = {};
  for (const sd of ['left', 'right']) {
    S[sd] = {};
    for (const k of ['hip', 'knee', 'ank', 'toe', 'sh']) S[sd][k] = series(px, LM[sd][k], half);
  }
  const n = px.length;
  let mmPerPx = o.mmPerPx, calibration = 'manual';
  if (!mmPerPx) {
    // Rough fallback: hip joint centres of adults sit ~190 mm apart.
    const hw = median(S.left.hip.map((h, i) => (h && S.right.hip[i] ? dist(h, S.right.hip[i]) : NaN)));
    if (hw) { mmPerPx = 190 / hw; calibration = 'rough'; } else calibration = 'none';
  }
  const leftAnkY = S.left.ank.map((p) => (p ? p.y : NaN));
  const bdc = localExtrema(leftAnkY, Math.round(fps * 0.3), true);
  const strokes = [];
  for (let s = 0; s < bdc.length - 1; s++) {
    const a = bdc[s], b = bdc[s + 1];
    const dur = (frames[b]?.t ?? b / fps) - (frames[a]?.t ?? a / fps);
    const ys = leftAnkY.slice(a, b).filter(isFinite);
    const legLen = median(S.left.hip.slice(a, b).map((h, i) => (h && S.left.ank[a + i] ? dist(h, S.left.ank[a + i]) : NaN)));
    const moving = ys.length > (b - a) * 0.6 && legLen && Math.max(...ys) - Math.min(...ys) > legLen * 0.15;
    if (dur >= 0.35 && dur <= 2.5 && moving) strokes.push({ a, b, dur });
  }
  if (strokes.length < 2) {
    return { ok: false, error: 'Could not find whole pedal strokes. From the front, both feet and knees need to stay in view.' };
  }
  const rock = [];
  for (let i = 0; i < n; i++) {
    const l = S.left.hip[i], r = S.right.hip[i];
    if (!l || !r) { rock.push(NaN); continue; }
    let a = Math.atan2(r.y - l.y, r.x - l.x) * DEG;
    if (a > 90) a -= 180; if (a < -90) a += 180;
    rock.push(a);
  }
  const midX = (i) => (S.left.hip[i] && S.right.hip[i] ? (S.left.hip[i].x + S.right.hip[i].x) / 2 : NaN);
  const offset = {};
  for (const sd of ['left', 'right']) {
    offset[sd] = [];
    for (let i = 0; i < n; i++) {
      const h = S[sd].hip[i], k = S[sd].knee[i], a = S[sd].ank[i];
      if (!h || !k || !a || a.y === h.y) { offset[sd].push(NaN); continue; }
      const t = (k.y - h.y) / (a.y - h.y);
      const lineX = h.x + (a.x - h.x) * t;
      const out = Math.sign(h.x - midX(i)) || 1;
      offset[sd].push((k.x - lineX) * out * (mmPerPx || 1));
    }
  }
  const per = { kneeDriftL: [], kneeDriftR: [], kneeTrackL: [], kneeTrackR: [], hipRock: [] };
  for (const st of strokes) {
    for (const [sd, tag] of [['left', 'L'], ['right', 'R']]) {
      const xs = S[sd].knee.slice(st.a, st.b).filter(Boolean).map((p) => p.x);
      per['kneeDrift' + tag].push(xs.length ? (Math.max(...xs) - Math.min(...xs)) * (mmPerPx || 1) : NaN);
      per['kneeTrack' + tag].push(stats(offset[sd].slice(st.a, st.b)).mean ?? NaN);
    }
    const r = rock.slice(st.a, st.b).filter(isFinite);
    per.hipRock.push(r.length ? Math.max(...r) - Math.min(...r) : NaN);
  }
  const mk = (key, base, label) => ({ ...metricEntry(base, label, per[key], o.preset), key });
  const metrics = [
    mk('kneeDriftL', 'kneeDrift', 'Knee lateral travel — left'),
    mk('kneeDriftR', 'kneeDrift', 'Knee lateral travel — right'),
    mk('kneeTrackL', 'kneeTrack', 'Knee vs foot line — left'),
    mk('kneeTrackR', 'kneeTrack', 'Knee vs foot line — right'),
    mk('hipRock', 'hipRock', METRICS.hipRock.label),
  ];
  const curves = {
    kneeOffsetL: strokes.map((st) => binStroke(offset.left, [], st, false)),
    kneeOffsetR: strokes.map((st) => binStroke(offset.right, [], st, false)),
    hipTilt: strokes.map((st) => binStroke(rock, [], st, false)),
  };
  const result = {
    ok: true, view: 'front', fps, preset: o.preset,
    calibration: { mode: calibration, mmPerPx },
    strokeSource: 'ankle', cadence: 60 / median(strokes.map((s) => s.dur)), strokeCount: strokes.length,
    metrics, curves, curveAxis: 'percent',
    events: strokes.map((st) => ({ start: frames[st.a]?.t, end: frames[st.b]?.t, bdc: frames[st.a]?.t })),
  };
  result.suggestions = suggestFront(result);
  return result;
}

// ---------- plain-language suggestions ----------
const mm = (v) => `${Math.round(Math.abs(v))} mm`;
const deg = (v) => `${Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : v.toFixed(1)}°`;

export function suggestSide(r, o) {
  const out = [];
  const M = Object.fromEntries(r.metrics.map((m) => [m.key, m]));
  const R = PRESETS[r.preset].ranges;
  const k = r.calibration.mmPerPx;
  const calNote = r.calibration.mode === 'auto' ? ' (estimate — calibrated from crank length)' : '';

  const ke = M.kneeExt;
  if (ke.mean != null) {
    const [lo, hi] = R.kneeExt;
    if (ke.mean < lo || ke.mean > hi) {
      const target = (lo + hi) / 2; // aim for the middle of the range
      const { thighPx: T, shankPx: S } = r.body;
      const d = (th) => Math.sqrt(T * T + S * S - 2 * T * S * Math.cos(th / DEG));
      const dpx = d(target) - d(ke.mean);
      const up = dpx > 0;
      out.push({
        level: ke.rating, area: 'Saddle height',
        text: k
          ? `Knee opens to ${deg(ke.mean)} at the bottom (target ${lo}–${hi}°). Saddle may be ~${mm(dpx * k)} ${up ? 'low — try raising it' : 'high — try lowering it'}${calNote}. Change 2–3 mm at a time and re-film.`
          : `Knee opens to ${deg(ke.mean)} at the bottom (target ${lo}–${hi}°). Saddle looks ${up ? 'low' : 'high'}. Calibrate to get a millimetre estimate.`,
      });
    } else {
      out.push({ level: 'green', area: 'Saddle height', text: `Knee extension ${deg(ke.mean)} is inside the ${lo}–${hi}° range. Saddle height looks right.` });
    }
  }
  const ar = M.ankleRange;
  if (ar.mean != null && ar.mean > R.ankleRange[1]) {
    out.push({ level: ar.rating, area: 'Ankling', text: `Ankle moves ${deg(ar.mean)} per stroke — a lot. Big toe-down at the bottom can hide a saddle that is too high: check the knee number again with heels level.` });
  }
  const kf = M.kneeFlex;
  if (kf.mean != null && kf.mean < R.kneeFlex[0]) {
    out.push({ level: kf.rating, area: 'Top of stroke', text: `Knee closes to ${deg(kf.mean)} at the top — tight. Usually a low saddle; if height is already right, shorter cranks open this up.` });
  }
  const hm = M.hipMin;
  if (hm.mean != null && hm.mean < R.hipMin[0]) {
    out.push({ level: hm.rating, area: 'Hip angle', text: `Hip closes to ${deg(hm.mean)} (target ${R.hipMin[0]}–${R.hipMin[1]}°). Try raising the bars a spacer (5–10 mm), a shorter crank, or a slightly higher saddle if knee extension allows.` });
  } else if (hm.mean != null && hm.mean > R.hipMin[1] + R.hipMin[2]) {
    out.push({ level: hm.rating, area: 'Hip angle', text: `Hip stays open (${deg(hm.mean)}) — quite upright for ${PRESETS[r.preset].name}. Fine for comfort; lower bars only if you want a more aggressive position.` });
  }
  const sh = M.shoulder;
  if (sh.mean != null && (sh.mean < R.shoulder[0] || sh.mean > R.shoulder[1])) {
    const long = sh.mean > R.shoulder[1];
    const target = long ? R.shoulder[1] - 2 : R.shoulder[0] + 2;
    const dmm = k && r.body.armPx ? r.body.armPx * k * Math.abs(sh.mean - target) / DEG : null;
    out.push({
      level: sh.rating, area: 'Reach',
      text: `Shoulder angle ${deg(sh.mean)} (target ${R.shoulder[0]}–${R.shoulder[1]}°): reach looks ${long ? 'long' : 'short'}.` +
        (dmm ? ` Try a stem about ${Math.max(10, Math.round(dmm / 10) * 10)} mm ${long ? 'shorter' : 'longer'}, or move the hoods ${long ? 'back' : 'forward'}.` : ''),
    });
  }
  const el = M.elbow;
  if (el.mean != null && el.mean > 170) {
    out.push({ level: 'amber', area: 'Arms', text: `Elbows nearly straight (${deg(el.mean)}). Soften them; if you can't without discomfort, the reach is probably long.` });
  }
  const ko = M.kops;
  const koDelta = ko.mean == null ? 0 : ko.mean > R.kops[1] ? ko.mean - R.kops[1] : R.kops[0] - ko.mean;
  if (koDelta >= 5) {
    const ahead = ko.mean > R.kops[1];
    const delta = koDelta;
    out.push({ level: ko.rating, area: 'Saddle setback', text: `Front of knee is ${mm(ko.mean)} ${ko.mean > 0 ? 'ahead of' : 'behind'} the pedal at 3 o'clock. Moving the saddle ~${mm(delta)} ${ahead ? 'back' : 'forward'} would bring it into range — but setback is a comfort/balance choice, and it changes reach too.` });
  }
  if (ke.sd != null && ke.sd > 4) {
    out.push({ level: 'amber', area: 'Consistency', text: `Knee extension varies ${deg(ke.sd)} stroke to stroke. Ride steady at a moderate effort while filming, or check the camera didn't move.` });
  }
  if (r.calibration.mode === 'none') out.push({ level: 'none', area: 'Calibration', text: 'No calibration — angles are fine, but millimetre suggestions need a known length.' });
  out.push({ level: 'none', area: 'Other side', text: `This was the ${r.side} side. Film the other side too — legs are rarely identical.` });
  return out;
}

export function suggestFront(r) {
  const out = [];
  const M = Object.fromEntries(r.metrics.map((m) => [m.key, m]));
  const R = PRESETS[r.preset].ranges;
  for (const [tag, name] of [['L', 'left'], ['R', 'right']]) {
    const d = M['kneeDrift' + tag], t = M['kneeTrack' + tag];
    if (d.mean != null && d.mean > R.kneeDrift[1]) {
      out.push({ level: d.rating, area: `Knee tracking (${name})`, text: `${name[0].toUpperCase() + name.slice(1)} knee moves ${mm(d.mean)} side to side each stroke. Check cleat rotation and stance width; a saddle that is too high or a collapsing arch (footbed/wedge) are common causes.` });
    }
    if (t.mean != null && t.mean < R.kneeTrack[0]) {
      out.push({ level: t.rating, area: `Knee line (${name})`, text: `${name[0].toUpperCase() + name.slice(1)} knee runs ${mm(t.mean)} inside the hip-to-foot line. Try a varus wedge or footbed, or a little more stance width (pedal washers/longer axle).` });
    } else if (t.mean != null && t.mean > R.kneeTrack[1]) {
      out.push({ level: t.rating, area: `Knee line (${name})`, text: `${name[0].toUpperCase() + name.slice(1)} knee runs ${mm(t.mean)} outside the hip-to-foot line. Check stance width (narrower) and cleat position.` });
    }
  }
  const dl = M.kneeDriftL.mean, dr = M.kneeDriftR.mean;
  if (dl != null && dr != null && Math.abs(dl - dr) > 10) {
    out.push({ level: 'amber', area: 'Left vs right', text: `Knee travel differs left ${mm(dl)} vs right ${mm(dr)}. Worth checking leg length and cleat setup on the busier side.` });
  }
  const hr = M.hipRock;
  if (hr.mean != null && hr.mean > R.hipRock[1]) {
    out.push({ level: hr.rating, area: 'Hip rocking', text: `Pelvis rocks ${deg(hr.mean)} per stroke. Most often the saddle is too high; saddle shape/width can also cause it.` });
  } else if (hr.mean != null) {
    out.push({ level: 'green', area: 'Hip rocking', text: `Pelvis is stable (${hr.mean.toFixed(1)}° per stroke).` });
  }
  if (!out.some((s) => s.level !== 'green')) out.push({ level: 'green', area: 'Front view', text: 'Knees track cleanly and the hips are stable.' });
  if (r.calibration.mode === 'rough') out.push({ level: 'none', area: 'Calibration', text: 'Millimetres are rough (from typical hip width). Calibrate with handlebar width for better numbers.' });
  return out;
}
