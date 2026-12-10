import { analyze, SKELETON, LM, angle3 } from './analysis.js';
import { METRICS, PRESETS } from './presets.js';
import { syntheticRide } from './synthetic.js';
import { getLandmarker, detect, processFile } from './pose.js';
import { strokeChart, rangeBar } from './charts.js';
import * as store from './storage.js';
import { say, countdown, PedalDetector, listen, onRemoteKey, beep } from './handsfree.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const video = $('#video'), overlay = $('#overlay'), og = overlay.getContext('2d');

const state = {
  source: 'file', frames: [], valid: [], width: 1280, height: 720, result: null,
  fileName: '', manualMmPerPx: null, measuring: null, // [] of clicked points
  demo: null, demoT: 0, demoPlaying: false,
  live: { stream: null, running: false, capturing: false, frames: [], start: 0, recorder: null, chunks: [], detector: new PedalDetector(4), stopVoice: null, abort: null },
  loadedSession: null,
};

// ---------- settings ----------
const settings = Object.assign({ preset: 'road', view: 'side', crank: '172.5', model: 'heavy', hf: 'auto', countdown: 10, rec: 20, kneeFront: 35, sampleFps: '60' }, store.loadSettings());
function applySettings() {
  $('#preset').value = settings.preset; $('#crank').value = settings.crank; $('#model').value = settings.model;
  $('#hf-mode').value = settings.hf; $('#countdown').value = settings.countdown; $('#rec-seconds').value = settings.rec;
  $('#knee-front').value = settings.kneeFront; $('#sample-fps').value = settings.sampleFps;
  $(`input[name=view][value=${settings.view}]`).checked = true;
}
function persist() {
  Object.assign(settings, {
    preset: $('#preset').value, view: view(), crank: $('#crank').value, model: $('#model').value,
    hf: $('#hf-mode').value, countdown: +$('#countdown').value, rec: +$('#rec-seconds').value,
    kneeFront: +$('#knee-front').value, sampleFps: $('#sample-fps').value,
  });
  store.saveSettings(settings);
}
const view = () => $('input[name=view]:checked').value;

function status(msg, err = false) { const s = $('#status'); s.textContent = msg; s.classList.toggle('err', err); }
function progress(f, text) {
  const p = $('#progress'); p.hidden = f == null;
  if (f != null) { p.firstElementChild.style.width = `${Math.round(f * 100)}%`; p.lastElementChild.textContent = text || `${Math.round(f * 100)}%`; }
}

// ---------- tabs ----------
$$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
function showTab(name) {
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  $$('.tab').forEach((t) => t.classList.toggle('on', t.id === `tab-${name}`));
  if (name === 'sessions') renderSessions();
  if (name === 'analyze' && state.result) drawCharts();
}

// ---------- source switching ----------
$$('input[name=source]').forEach((r) => r.addEventListener('change', () => setSource(r.value)));
function setSource(src) {
  if (state.source === 'live' && src !== 'live') stopCamera();
  state.source = src;
  for (const s of ['file', 'live', 'demo']) $(`#src-${s}`).hidden = s !== src;
  $('#analyze').textContent = src === 'file' ? 'Analyze clip' : src === 'demo' ? 'Run demo ride' : 'Analyze last recording';
  $('#analyze').hidden = src === 'live';
  video.hidden = src === 'demo';
}
$$('input[name=view]').forEach((r) => r.addEventListener('change', () => { $('#side-wrap').hidden = view() === 'front'; persist(); reanalyze(); }));
['#preset', '#crank', '#side', '#knee-front'].forEach((s) => $(s).addEventListener('change', () => { persist(); reanalyze(); }));
['#model', '#hf-mode', '#countdown', '#rec-seconds', '#sample-fps'].forEach((s) => $(s).addEventListener('change', persist));

// ---------- file input ----------
const fileInput = $('#file'), drop = $('#drop');
fileInput.addEventListener('change', () => fileInput.files[0] && loadFile(fileInput.files[0]));
['dragover', 'dragenter'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((e) => drop.addEventListener(e, () => drop.classList.remove('over')));
drop.addEventListener('drop', (ev) => { ev.preventDefault(); const f = ev.dataTransfer.files[0]; if (f) loadFile(f); });

function loadFile(f, { converted = false } = {}) {
  state.fileName = f.name;
  state.sourceFile = converted ? state.sourceFile : f;
  $('#file-label').textContent = f.name;
  if (!converted) $('#convert-box').hidden = true;
  video.srcObject = null;
  video.src = URL.createObjectURL(f);
  state.frames = []; state.valid = []; state.result = null; state.loadedSession = null;
  $('#results').hidden = true;
  video.addEventListener('loadedmetadata', () => {
    if (!video.videoWidth) return offerConvert('— this browser can read the file but not its video (often HEVC/H.265).');
    setStageSize(video.videoWidth, video.videoHeight);
    $('#trim-start').value = 0;
    $('#trim-end').value = Math.min(20, Math.floor(video.duration * 10) / 10);
    $('#trim-end').max = video.duration;
    $('#empty').hidden = true; $('#player').hidden = false;
    video.currentTime = 0.01;
    status(`${converted ? 'Converted. ' : ''}${video.videoWidth}×${video.videoHeight}, ${video.duration.toFixed(1)} s. Pick a stretch of steady pedalling and press Analyze.`);
  }, { once: true });
  video.onerror = () => offerConvert('— this browser can\'t play this file.');
}

// ---------- FFmpeg conversion for clips the browser can't play ----------
let converting = false;
async function offerConvert(why) {
  const f = state.sourceFile;
  if (!f) return status('Choose a video file first.', true);
  $('#convert-box').hidden = false;
  $('#convert-why').textContent = why || '';
  status('This clip needs converting before it can be analysed — see below the file box.', true);
  $('#convert-box').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  $('#convert-info').textContent = 'Reading the file…';
  try {
    const conv = await import('./convert.js');
    const info = await conv.probe(f, { onStatus: (m) => { $('#convert-info').textContent = m; } });
    state.convInfo = info;
    const bits = [];
    if (info.codec) bits.push(info.codec.toUpperCase());
    if (info.width) bits.push(`${info.width}×${info.height}`);
    if (info.fps) bits.push(`${info.fps} fps`);
    if (info.duration) bits.push(`${info.duration.toFixed(1)} s long`);
    $('#convert-info').textContent = (bits.length ? bits.join(', ') + '. ' : '') +
      'Pick a stretch of steady pedalling (up to 60 s) to convert.';
    if (info.duration) {
      $('#conv-start').max = Math.max(0, Math.floor(info.duration - 5));
      $('#conv-len').value = Math.min(30, Math.floor(info.duration));
    }
  } catch (e) {
    $('#convert-info').textContent = `Couldn't read the file: ${e.message}`;
  }
}
$('#convert-open').addEventListener('click', (e) => { e.preventDefault(); offerConvert(''); });
$('#convert-go').addEventListener('click', async () => {
  if (converting) return;
  const f = state.sourceFile;
  if (!f) return;
  const info = state.convInfo || {};
  let start = Math.max(0, +$('#conv-start').value || 0);
  let length = Math.min(60, Math.max(3, +$('#conv-len').value || 30));
  if (info.duration) { start = Math.min(start, Math.max(0, info.duration - 3)); length = Math.min(length, info.duration - start); }
  const conv = await import('./convert.js');
  converting = true;
  $('#convert-go').disabled = true; $('#convert-stop').hidden = false;
  const bar = $('#conv-progress'); bar.hidden = false;
  const t0 = performance.now();
  const setBar = (p) => {
    const left = p > 0.03 ? ((performance.now() - t0) / p) * (1 - p) / 1000 : null;
    bar.firstElementChild.style.width = `${Math.round(p * 100)}%`;
    bar.lastElementChild.textContent = `${Math.round(p * 100)}%${left ? ` · ~${Math.ceil(left / 60) > 1 ? Math.ceil(left / 60) + ' min' : Math.ceil(left) + ' s'} left` : ''}`;
  };
  setBar(0);
  try {
    const out = await conv.convert(f, { start, length, onProgress: setBar, onStatus: (m) => status(m) });
    $('#convert-box').hidden = true;
    loadFile(out, { converted: true });
  } catch (e) {
    status(e.message === 'called FFmpeg.terminate()' ? 'Conversion stopped.' : `Conversion failed: ${e.message}`, e.message !== 'called FFmpeg.terminate()');
  } finally {
    converting = false;
    $('#convert-go').disabled = false; $('#convert-stop').hidden = true; bar.hidden = true;
  }
});
$('#convert-stop').addEventListener('click', async () => { (await import('./convert.js')).cancel(); });

function setStageSize(w, h) {
  state.width = w; state.height = h;
  overlay.width = w; overlay.height = h;
  $('#video-wrap').style.aspectRatio = `${w} / ${h}`;
}

// ---------- analysis ----------
function opts() {
  return {
    width: state.width, height: state.height, view: view(), side: $('#side').value, preset: $('#preset').value,
    mmPerPx: state.manualMmPerPx, crankMm: +$('#crank').value, kneeFrontMm: +$('#knee-front').value,
  };
}

$('#analyze').addEventListener('click', async () => {
  if (state.source === 'demo') return runDemo();
  if (state.source === 'file') return analyzeFile();
});

let fileAbort = null;
async function analyzeFile() {
  if (!video.src || state.source !== 'file') return status('Choose a video file first.', true);
  if (fileAbort) { fileAbort.abort(); return; }
  const start = +$('#trim-start').value, end = Math.min(+$('#trim-end').value, video.duration);
  if (!(end - start >= 3)) return status('Pick at least 3 seconds (10–20 is better).', true);
  persist();
  const btn = $('#analyze');
  try {
    btn.disabled = true;
    const lm = await getLandmarker($('#model').value, (m) => status(m));
    fileAbort = new AbortController();
    btn.disabled = false; btn.textContent = 'Stop';
    const t0 = performance.now();
    status('Finding your joints in each frame…');
    const frames = await processFile(video, lm, {
      start, end, fps: +$('#sample-fps').value, signal: fileAbort.signal,
      onProgress: (f, l) => {
        const left = f > 0.05 ? ((performance.now() - t0) / f) * (1 - f) / 1000 : null;
        progress(f, `${Math.round(f * 100)}%${left ? ` · ~${Math.ceil(left)} s left` : ''}`);
        drawOverlay(l);
      },
    });
    setFrames(frames);
    finishAnalysis();
  } catch (e) {
    status(e.message === 'Stopped' ? 'Stopped.' : e.message, e.message !== 'Stopped');
  } finally {
    fileAbort = null; btn.disabled = false; btn.textContent = 'Analyze clip'; progress(null);
  }
}

function setFrames(frames) {
  state.frames = frames;
  state.valid = frames.filter(Boolean);
}

function finishAnalysis(speak = false) {
  const r = analyze(state.frames, opts());
  if (!r.ok) { status(r.error, true); $('#results').hidden = true; state.result = null; return; }
  state.result = r; state.loadedSession = null;
  const found = state.valid.length, total = state.frames.length;
  status(`Done: rider found in ${found} of ${total} frames, ${r.strokeCount} pedal strokes.` + (found / total < 0.85 ? ' Some frames were missed — better light or contrast helps.' : ''));
  renderResults(r);
  drawTimeline();
  if (speak) speakSummary(r);
}

function reanalyze() {
  if (state.frames.length) finishAnalysis();
}

function speakSummary(r) {
  const k = r.metrics.find((m) => m.key === 'kneeExt');
  const first = r.suggestions.find((s) => s.level === 'amber' || s.level === 'red');
  let text = `Done. ${r.strokeCount} strokes at ${Math.round(r.cadence)} r p m.`;
  if (k?.mean) text += ` Knee at the bottom, ${Math.round(k.mean)} degrees.`;
  if (first) text += ' ' + first.text.split('. ').slice(0, 2).join('. ').replace(/~/g, 'about ').replace(/(\d+) mm/g, '$1 millimetres').replace(/°/g, ' degrees');
  else text += ' Everything is in range.';
  say(text);
}

// ---------- demo ----------
const DEMOS = {
  good: { view: 'side' },
  low: { view: 'side', saddleHeight: 685 },
  reach: { view: 'side', hoodsAhead: 720, hoodsUp: 690 },
  front: { view: 'front', kneeWobble: 34, kneeInset: 15, hipRockDeg: 6 },
};
function runDemo() {
  const kind = $('#demo-kind').value;
  const d = DEMOS[kind];
  $(`input[name=view][value=${d.view}]`).checked = true; $('#side-wrap').hidden = d.view === 'front';
  const sim = syntheticRide({ ...d, mmPerPx: 1.3 });
  state.demo = sim; state.demoT = 0; state.fileName = `Demo: ${$('#demo-kind').selectedOptions[0].text}`;
  setStageSize(sim.width, sim.height);
  setFrames(sim.frames);
  $('#empty').hidden = true; $('#player').hidden = false;
  finishAnalysis();
  state.demoPlaying = true; $('#play').textContent = '❚❚';
}

// ---------- overlay drawing ----------
function frameAt(t) {
  const v = state.valid;
  if (!v.length) return null;
  let lo = 0, hi = v.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; v[m].t < t ? (lo = m + 1) : (hi = m); }
  const f = lo > 0 && Math.abs(v[lo - 1].t - t) < Math.abs(v[lo].t - t) ? v[lo - 1] : v[lo];
  return Math.abs(f.t - t) < 0.2 ? f : null;
}

function drawOverlay(lm, t) {
  const W = overlay.width, H = overlay.height;
  og.clearRect(0, 0, W, H);
  if (state.source === 'demo') { og.fillStyle = '#0b111b'; og.fillRect(0, 0, W, H); drawDemoBike(); }
  if (!lm) { drawMeasure(); return; }
  const P = (i) => ({ x: lm[i].x * W, y: lm[i].y * H, v: lm[i].v ?? 1 });
  const s = Math.max(W, H) / 1000;
  const r = state.result;
  const side = r?.side || (view() === 'side' ? 'left' : null);
  const sideIdx = side ? new Set(Object.values(LM[side])) : new Set();

  og.lineCap = 'round';
  for (const [a, b] of SKELETON) {
    const pa = P(a), pb = P(b);
    if (pa.v < 0.3 || pb.v < 0.3) continue;
    const main = view() === 'front' || (sideIdx.has(a) && sideIdx.has(b));
    og.strokeStyle = 'rgba(0,0,0,.55)'; og.lineWidth = (main ? 7 : 4) * s;
    og.beginPath(); og.moveTo(pa.x, pa.y); og.lineTo(pb.x, pb.y); og.stroke();
    og.strokeStyle = main ? '#4ea1ff' : 'rgba(255,255,255,.45)'; og.lineWidth = (main ? 4 : 2) * s;
    og.beginPath(); og.moveTo(pa.x, pa.y); og.lineTo(pb.x, pb.y); og.stroke();
  }
  for (let i = 11; i < 33; i++) {
    const p = P(i); if (p.v < 0.3) continue;
    const main = view() === 'front' || sideIdx.has(i);
    og.fillStyle = main ? '#fff' : 'rgba(255,255,255,.4)';
    og.beginPath(); og.arc(p.x, p.y, (main ? 5 : 3) * s, 0, Math.PI * 2); og.fill();
  }

  if (view() === 'side' && side) {
    const L = LM[side];
    const label = (at, txt) => {
      og.font = `700 ${Math.round(22 * s)}px system-ui, sans-serif`;
      const w = og.measureText(txt).width + 12 * s;
      og.fillStyle = 'rgba(0,0,0,.7)'; og.fillRect(at.x + 12 * s, at.y - 28 * s, w, 30 * s);
      og.fillStyle = '#fff'; og.fillText(txt, at.x + 18 * s, at.y - 6 * s);
    };
    const ang = (a, b, c) => angle3(P(a), P(b), P(c));
    label(P(L.knee), `${Math.round(ang(L.hip, L.knee, L.ank))}°`);
    label(P(L.hip), `${Math.round(ang(L.sh, L.hip, L.knee))}°`);
    if (P(L.el).v > 0.3) label(P(L.el), `${Math.round(ang(L.sh, L.el, L.wr))}°`);
    // crank circle + spindle estimate
    const c = r?.calibration?.circle;
    if (c) {
      og.strokeStyle = 'rgba(255,200,60,.6)'; og.lineWidth = 2 * s; og.setLineDash([6 * s, 6 * s]);
      og.beginPath(); og.arc(c.cx, c.cy, c.r, 0, Math.PI * 2); og.stroke(); og.setLineDash([]);
      const heel = P(L.heel), toe = P(L.toe);
      const sp = { x: heel.x + (toe.x - heel.x) * 0.7, y: heel.y + (toe.y - heel.y) * 0.7 };
      og.fillStyle = '#ffc83c'; og.beginPath(); og.arc(sp.x, sp.y, 6 * s, 0, Math.PI * 2); og.fill();
      // plumb line near 3 o'clock
      const ph = (Math.atan2(r.facing * (sp.x - c.cx), -(sp.y - c.cy)) * 180 / Math.PI + 360) % 360;
      if (Math.abs(ph - 90) < 8) {
        const k = P(L.knee);
        const front = k.x + r.facing * (+$('#knee-front').value / (r.calibration.mmPerPx || 1));
        og.strokeStyle = '#ffc83c'; og.lineWidth = 2 * s;
        og.beginPath(); og.moveTo(front, k.y); og.lineTo(front, sp.y + 30 * s); og.stroke();
        label({ x: sp.x, y: sp.y + 60 * s }, '3 o\'clock');
      }
    }
  }
  if (view() === 'front') {
    for (const sd of ['left', 'right']) {
      const L = LM[sd], h = P(L.hip), a = P(L.ank);
      og.strokeStyle = 'rgba(255,200,60,.8)'; og.setLineDash([5 * s, 5 * s]); og.lineWidth = 2 * s;
      og.beginPath(); og.moveTo(h.x, h.y); og.lineTo(a.x, a.y); og.stroke(); og.setLineDash([]);
    }
  }
  drawMeasure();
}

function drawDemoBike() {
  // faint trainer + floor so the demo doesn't float in space
  const W = overlay.width, H = overlay.height;
  og.strokeStyle = '#1f2a3b'; og.lineWidth = 3;
  og.beginPath(); og.moveTo(0, H * 0.93); og.lineTo(W, H * 0.93); og.stroke();
  og.fillStyle = '#5d6b80'; og.font = '20px system-ui'; og.fillText('Simulated rider', 20, 34);
}

function drawMeasure() {
  const m = state.measuring;
  if (!m?.length) return;
  og.strokeStyle = '#ff3b8d'; og.fillStyle = '#ff3b8d'; og.lineWidth = 3;
  m.forEach((p) => { og.beginPath(); og.arc(p.x, p.y, 7, 0, Math.PI * 2); og.fill(); });
  if (m.length === 2) { og.beginPath(); og.moveTo(m[0].x, m[0].y); og.lineTo(m[1].x, m[1].y); og.stroke(); }
}

// ---------- playback ----------
function currentTime() { return state.source === 'demo' ? state.demoT : video.currentTime; }
function duration() {
  if (state.source === 'demo') return state.demo ? state.frames[state.frames.length - 1].t : 0;
  return isFinite(video.duration) ? video.duration : (state.frames.at(-1)?.t || 0);
}
function seekTo(t) {
  t = Math.max(0, Math.min(duration(), t));
  if (state.source === 'demo') state.demoT = t; else video.currentTime = t;
}
$('#play').addEventListener('click', togglePlay);
function togglePlay() {
  if (state.source === 'demo') { state.demoPlaying = !state.demoPlaying; }
  else if (video.paused) video.play(); else video.pause();
  $('#play').textContent = (state.source === 'demo' ? state.demoPlaying : !video.paused) ? '❚❚' : '▶︎';
}
$('#speed').addEventListener('change', () => { video.playbackRate = +$('#speed').value; });
const frameStep = () => 1 / (state.result?.fps || 60);
$('#step-back').addEventListener('click', () => { pause(); seekTo(currentTime() - frameStep()); });
$('#step-fwd').addEventListener('click', () => { pause(); seekTo(currentTime() + frameStep()); });
function pause() { video.pause(); state.demoPlaying = false; $('#play').textContent = '▶︎'; }
function jump(kind) {
  const ev = state.result?.events || [];
  const t = currentTime() + 0.02;
  const times = ev.map((e) => e[kind]).filter((x) => x != null).sort((a, b) => a - b);
  const next = times.find((x) => x > t) ?? times[0];
  if (next != null) { pause(); seekTo(next); }
}
$('#jump-bdc').addEventListener('click', () => jump('bdc'));
$('#jump-three').addEventListener('click', () => jump('three'));

const timeline = $('#timeline');
timeline.addEventListener('click', (e) => {
  const r = timeline.getBoundingClientRect();
  seekTo(((e.clientX - r.left) / r.width) * duration());
});
function drawTimeline() {
  const dpr = devicePixelRatio || 1, w = timeline.clientWidth, h = timeline.clientHeight;
  if (!w) return;
  timeline.width = w * dpr; timeline.height = h * dpr;
  const g = timeline.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#1d2a3d'; g.fillRect(0, h / 2 - 3, w, 6);
  const D = duration() || 1;
  if (state.frames.length) {
    const a = state.frames.find(Boolean)?.t ?? 0, b = state.frames.at(-1)?.t ?? 0;
    g.fillStyle = '#2b4a78'; g.fillRect((a / D) * w, h / 2 - 3, ((b - a) / D) * w, 6);
  }
  g.fillStyle = '#ffc83c';
  for (const e of state.result?.events || []) if (e.bdc != null) g.fillRect((e.bdc / D) * w - 1, h / 2 - 7, 2, 14);
  g.fillStyle = '#fff'; g.fillRect((currentTime() / D) * w - 1.5, 2, 3, h - 4);
}

let lastDraw = 0, lastT = -1;
function loop(now) {
  requestAnimationFrame(loop);
  if (state.source === 'demo' && state.demo) {
    if (state.demoPlaying) {
      state.demoT += ((now - lastDraw) / 1000) * +$('#speed').value;
      if (state.demoT > duration()) state.demoT = 0;
    }
    lastDraw = now;
  }
  if (state.source === 'live' && state.live.running) return; // live loop draws itself
  const t = currentTime();
  if (t !== lastT || state.measuring) {
    lastT = t;
    const f = frameAt(t);
    if (state.frames.length && !fileAbort) drawOverlay(f?.lm, t);
    else if (!fileAbort && state.source !== 'demo') { og.clearRect(0, 0, overlay.width, overlay.height); drawMeasure(); }
    $('#clock').textContent = `${t.toFixed(2)} s`;
    drawTimeline();
  }
}
requestAnimationFrame(loop);
video.addEventListener('play', () => { $('#play').textContent = '❚❚'; });
video.addEventListener('pause', () => { $('#play').textContent = '▶︎'; });

// ---------- calibration by clicking ----------
$('#cal-measure').addEventListener('click', () => {
  if (!state.frames.length && !video.src) return calState('Load a video (or demo) first, then pause on a clear frame.');
  pause();
  state.measuring = [];
  $('#video-wrap').classList.add('measuring');
  calState('Click the first end of the known length on the video…');
});
overlay.addEventListener('click', (e) => {
  if (!state.measuring) return;
  const r = overlay.getBoundingClientRect();
  const p = { x: ((e.clientX - r.left) / r.width) * overlay.width, y: ((e.clientY - r.top) / r.height) * overlay.height };
  state.measuring.push(p);
  if (state.measuring.length === 1) { calState('Now click the other end…'); lastT = -1; return; }
  const [a, b] = state.measuring;
  const px = Math.hypot(a.x - b.x, a.y - b.y), mm = +$('#cal-mm').value;
  state.manualMmPerPx = mm / px;
  calState(`Calibrated: ${mm} mm = ${px.toFixed(0)} px (${(state.manualMmPerPx).toFixed(3)} mm per pixel). Stays until you reload or re-measure.`);
  $('#cal-tag').textContent = 'measured'; $('#cal-tag').classList.add('ok');
  $('#video-wrap').classList.remove('measuring');
  setTimeout(() => { state.measuring = null; lastT = -1; }, 1500);
  reanalyze();
});
function calState(m) { $('#cal-state').textContent = m; }

// ---------- results ----------
function fmt(v, unit) { return v == null ? '—' : `${unit === 'mm' ? Math.round(v) : v.toFixed(1)}${unit === '°' ? '°' : ' ' + unit}`; }
const RATING_TEXT = { green: 'in range', amber: 'close', red: 'outside', none: 'info' };

function renderResults(r) {
  $('#results').hidden = false;
  const cal = r.calibration;
  const calText = { auto: 'auto (crank length)', manual: 'measured', rough: 'rough (hip width)', none: 'none' }[cal.mode];
  $('#cal-tag').textContent = calText.split(' ')[0];
  $('#summary').innerHTML = `
    <div><b>${PRESETS[r.preset].name}</b>bike type</div>
    <div><b>${r.view === 'side' ? `Side (${r.side} leg)` : 'Front'}</b>view</div>
    <div><b>${Math.round(r.cadence)} rpm</b>cadence</div>
    <div><b>${r.strokeCount}</b>strokes measured</div>
    <div><b>${calText}</b>calibration</div>`;
  const cards = $('#cards'); cards.innerHTML = '';
  for (const m of r.metrics) {
    const baseKey = m.key.replace(/[LR]$/, '');
    const range = PRESETS[r.preset].ranges[baseKey];
    const el = document.createElement('div');
    el.className = `mcard ${m.rating}`;
    el.title = METRICS[baseKey]?.help || '';
    el.innerHTML = `
      <div class="lbl"><span>${m.label}</span><span class="badge ${m.rating}">${RATING_TEXT[m.rating]}</span></div>
      <div class="val">${fmt(m.mean, m.unit)}</div>
      <div class="sub">min ${fmt(m.min, m.unit)} · max ${fmt(m.max, m.unit)} · ±${m.sd == null ? '—' : m.sd.toFixed(1)} · ${m.n} strokes</div>
      <div class="rb"></div>`;
    rangeBar(el.querySelector('.rb'), m.mean, range, m.unit === '°' ? '°' : '');
    cards.appendChild(el);
  }
  const ul = $('#suggestions'); ul.innerHTML = '';
  for (const s of r.suggestions) {
    const li = document.createElement('li'); li.className = s.level;
    li.innerHTML = `<span class="dot"></span><span><b>${s.area}.</b> ${s.text}</span>`;
    ul.appendChild(li);
  }
  // compare dropdown: saved sessions with the same view
  const sel = $('#compare-with'); const keep = sel.value;
  sel.innerHTML = '<option value="">—</option>' + store.listSessions().filter((s) => s.view === r.view)
    .map((s) => `<option value="${s.id}">${esc(s.name || 'Untitled')} · ${new Date(s.date).toLocaleDateString()}</option>`).join('');
  sel.value = keep;
  drawCharts();
}
$('#compare-with').addEventListener('change', () => drawCharts());

function chartSpecs(r) {
  return r.view === 'side'
    ? [['knee', 'Knee angle'], ['hip', 'Hip angle'], ['ankle', 'Ankle angle'], ['elbow', 'Elbow angle'], ['shoulder', 'Shoulder angle'], ['torso', 'Torso angle']]
    : [['kneeOffsetL', 'Left knee vs hip-foot line (mm, + = outside)'], ['kneeOffsetR', 'Right knee vs hip-foot line (mm, + = outside)'], ['hipTilt', 'Pelvis tilt (°)']];
}
function drawCharts(target = $('#charts'), r = state.result || state.loadedSession) {
  if (!r) return;
  const cmp = store.getSession($('#compare-with').value);
  target.innerHTML = '';
  const out = [];
  for (const [k, title] of chartSpecs(r)) {
    if (!r.curves[k]) continue;
    const c = document.createElement('canvas');
    target.appendChild(c);
    strokeChart(c, r.curves[k], {
      title, unit: r.view === 'side' || k === 'hipTilt' ? '°' : '', axis: r.curveAxis,
      compare: cmp?.curves?.[k], labels: ['this ride', cmp?.name || 'saved'],
    });
    out.push(c);
  }
  return out;
}

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------- snapshot of the bottom of a typical stroke ----------
async function snapshot() {
  const r = state.result;
  if (!r) return null;
  const ev = r.events.filter((e) => e.bdc != null);
  const t = ev[Math.floor(ev.length / 2)]?.bdc ?? 0;
  const f = frameAt(t);
  const c = document.createElement('canvas');
  const scale = 640 / state.width;
  c.width = 640; c.height = Math.round(state.height * scale);
  const g = c.getContext('2d');
  if (state.source !== 'demo' && video.src) {
    await new Promise((res) => { video.addEventListener('seeked', res, { once: true }); video.currentTime = t; setTimeout(res, 800); });
    g.drawImage(video, 0, 0, c.width, c.height);
  } else { g.fillStyle = '#0b111b'; g.fillRect(0, 0, c.width, c.height); }
  drawOverlay(f?.lm, t);
  if (state.source === 'demo') g.clearRect(0, 0, c.width, c.height);
  g.drawImage(overlay, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

// ---------- save / export ----------
async function currentSession() {
  if (state.loadedSession) return state.loadedSession;
  const r = state.result;
  if (!r) return null;
  return store.toSession(r, {
    name: $('#sess-name').value.trim(), notes: $('#sess-notes').value.trim(),
    source: state.fileName || state.source, snapshot: await snapshot(),
  });
}
$('#save').addEventListener('click', async () => {
  const s = await currentSession(); if (!s) return;
  if (!s.name) s.name = `${PRESETS[s.preset].name} ${s.view} ${new Date().toLocaleDateString()}`;
  store.saveSession(s); state.loadedSession = s;
  status(`Saved “${s.name}”. Find it under Sessions.`);
  renderResults(state.result || s);
});
$('#dl-json').addEventListener('click', async () => {
  const s = await currentSession(); if (!s) return;
  store.download(`bikefit-${(s.name || 'session').replace(/\W+/g, '-')}-${s.date.slice(0, 10)}.json`, JSON.stringify(s, null, 2));
});
$('#dl-pdf').addEventListener('click', async () => {
  const s = await currentSession(); if (!s) return;
  printReport(s, store.getSession($('#compare-with').value));
});

function printReport(s, cmp) {
  const rep = $('#report');
  const holder = document.createElement('div');
  const canvases = [];
  for (const [k, title] of chartSpecs(s)) {
    if (!s.curves[k]) continue;
    const c = document.createElement('canvas');
    c.style.width = '520px'; c.style.height = '220px';
    document.body.appendChild(c);
    strokeChart(c, s.curves[k], { title, unit: s.view === 'side' || k === 'hipTilt' ? '°' : '', axis: s.curveAxis, compare: cmp?.curves?.[k], labels: [s.name || 'this', cmp?.name] });
    canvases.push(c.toDataURL('image/png')); c.remove();
  }
  const cm = cmp ? Object.fromEntries(cmp.metrics.map((m) => [m.key, m])) : {};
  rep.innerHTML = `
    <h1>Bike fit report — ${esc(s.name || 'Untitled')}</h1>
    <p>${new Date(s.date).toLocaleString()} · ${PRESETS[s.preset].name} · ${s.view === 'side' ? `side view (${s.side} leg)` : 'front view'} · ${Math.round(s.cadence)} rpm · ${s.strokeCount} strokes · calibration: ${s.calibration.mode}${s.source ? ` · ${esc(s.source)}` : ''}</p>
    ${s.notes ? `<p><b>Notes:</b> ${esc(s.notes)}</p>` : ''}
    ${s.snapshot ? `<section><img class="snap" src="${s.snapshot}"></section>` : ''}
    <section><h2>Fit numbers</h2><table>
      <tr><th>Measure</th><th>Average</th><th>Min</th><th>Max</th><th>±</th><th>Target</th>${cmp ? `<th>${esc(cmp.name || 'Compared')}</th><th>Change</th>` : ''}</tr>
      ${s.metrics.map((m) => {
        const rg = PRESETS[s.preset].ranges[m.key.replace(/[LR]$/, '')];
        const o = cm[m.key];
        return `<tr><td>${m.label}</td><td class="num ${m.rating}">${fmt(m.mean, m.unit)}</td><td class="num">${fmt(m.min, m.unit)}</td><td class="num">${fmt(m.max, m.unit)}</td><td class="num">${m.sd?.toFixed(1) ?? '—'}</td><td>${rg ? `${rg[0]}–${rg[1]}` : ''}</td>
          ${cmp ? `<td class="num">${fmt(o?.mean, m.unit)}</td><td class="num">${o?.mean != null && m.mean != null ? (m.mean - o.mean >= 0 ? '+' : '') + (m.mean - o.mean).toFixed(1) : '—'}</td>` : ''}</tr>`;
      }).join('')}
    </table></section>
    <section><h2>What to try</h2><ul>${s.suggestions.map((x) => `<li><b>${x.area}.</b> ${x.text}</li>`).join('')}</ul></section>
    <section><h2>Through the pedal stroke</h2><div class="charts-print">${canvases.map((u) => `<img src="${u}">`).join('')}</div></section>
    <p style="color:#666">Made with the Cycling Hawaii bike-fit tool. Estimates from video — change position in small steps.</p>`;
  setTimeout(() => window.print(), 150);
}

// ---------- sessions tab ----------
const selected = new Set();
function renderSessions() {
  const list = store.listSessions();
  const box = $('#session-list');
  if (!list.length) { box.innerHTML = '<p class="hint">No saved sessions yet. Analyze a clip and press “Save session”.</p>'; return; }
  box.innerHTML = '';
  for (const s of list) {
    const ke = s.metrics.find((m) => m.key === 'kneeExt');
    const row = document.createElement('div'); row.className = 'sess';
    row.innerHTML = `
      <input type="checkbox" ${selected.has(s.id) ? 'checked' : ''}>
      ${s.snapshot ? `<img src="${s.snapshot}" alt="">` : '<img alt="">'}
      <div><div class="name">${esc(s.name || 'Untitled')}</div>
        <div class="meta">${new Date(s.date).toLocaleString()} · ${PRESETS[s.preset].name} · ${s.view} view · ${Math.round(s.cadence)} rpm${ke?.mean ? ` · knee ${ke.mean.toFixed(1)}°` : ''}</div>
        ${s.notes ? `<div class="meta">${esc(s.notes)}</div>` : ''}</div>
      <div class="acts"><button class="btn small" data-a="open">Open</button><button class="btn small" data-a="json">JSON</button><button class="btn small" data-a="pdf">PDF</button><button class="btn small" data-a="del">Delete</button></div>`;
    row.querySelector('input').addEventListener('change', (e) => { e.target.checked ? selected.add(s.id) : selected.delete(s.id); $('#compare').disabled = selected.size !== 2; });
    row.querySelector('[data-a=open]').addEventListener('click', () => openSession(s));
    row.querySelector('[data-a=json]').addEventListener('click', () => store.download(`bikefit-${s.id}.json`, JSON.stringify(s, null, 2)));
    row.querySelector('[data-a=pdf]').addEventListener('click', () => printReport(s));
    row.querySelector('[data-a=del]').addEventListener('click', () => {
      if (confirm(`Delete “${s.name || 'Untitled'}” from this browser? (Download the JSON first if you want to keep it.)`)) { store.deleteSession(s.id); selected.delete(s.id); renderSessions(); }
    });
    box.appendChild(row);
  }
  $('#compare').disabled = selected.size !== 2;
}
function openSession(s) {
  state.result = null; state.loadedSession = s; state.frames = []; state.valid = [];
  showTab('analyze');
  $('#empty').hidden = false; $('#player').hidden = true;
  og.clearRect(0, 0, overlay.width, overlay.height);
  $('#sess-name').value = s.name; $('#sess-notes').value = s.notes;
  renderResults(s);
  status(`Opened saved session “${s.name}”. (Video isn't stored — load the clip again to see the overlay.)`);
}
$('#compare').addEventListener('click', () => {
  const [a, b] = [...selected].map(store.getSession).sort((x, y) => x.date.localeCompare(y.date));
  if (!a || !b) return;
  const bm = Object.fromEntries(b.metrics.map((m) => [m.key, m]));
  const rows = a.metrics.map((m) => {
    const o = bm[m.key]; if (!o) return '';
    const d = o.mean != null && m.mean != null ? o.mean - m.mean : null;
    return `<tr><td>${m.label}</td><td class="num ${m.rating}">${fmt(m.mean, m.unit)}</td><td class="num ${o.rating}">${fmt(o.mean, o.unit)}</td><td class="num">${d == null ? '—' : (d >= 0 ? '+' : '') + d.toFixed(1) + (m.unit === '°' ? '°' : ' ' + m.unit)}</td></tr>`;
  }).join('');
  $('#compare-out').innerHTML = `
    <div class="card"><h3>Before → after</h3>
    ${a.view !== b.view ? '<p class="hint">These sessions use different views, so only shared measures are compared.</p>' : ''}
    <table><tr><th>Measure</th><th>${esc(a.name)} <br><small>${new Date(a.date).toLocaleDateString()}</small></th><th>${esc(b.name)} <br><small>${new Date(b.date).toLocaleDateString()}</small></th><th>Change</th></tr>${rows}</table></div>
    <div class="charts" id="cmp-charts"></div>`;
  const cc = $('#cmp-charts');
  for (const [k, title] of chartSpecs(b)) {
    if (!b.curves[k] || !a.curves[k]) continue;
    const c = document.createElement('canvas'); cc.appendChild(c);
    strokeChart(c, b.curves[k], { title, unit: '°', axis: b.curveAxis, compare: a.curves[k], labels: [b.name || 'after', a.name || 'before'] });
  }
});
$('#import').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const s = JSON.parse(await f.text());
    if (s.app !== 'cyclinghawaii-bikefit' || !s.metrics) throw new Error('not a bike-fit session file');
    store.saveSession(s); renderSessions();
  } catch (err) { alert(`Couldn't import: ${err.message}`); }
  e.target.value = '';
});

// ---------- setup guide ranges table ----------
(function rangesTable() {
  const keys = Object.keys(METRICS);
  $('#ranges-table').innerHTML = `<table><tr><th>Measure</th>${Object.values(PRESETS).map((p) => `<th>${p.name}</th>`).join('')}<th>What it tells you</th></tr>
    ${keys.map((k) => `<tr><td>${METRICS[k].label}</td>${Object.values(PRESETS).map((p) => `<td class="num">${p.ranges[k][0]}–${p.ranges[k][1]}${METRICS[k].unit === '°' ? '°' : ' mm'}</td>`).join('')}<td class="hint">${METRICS[k].help}</td></tr>`).join('')}</table>`;
})();

// ---------- live camera ----------
async function listCameras() {
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const sel = $('#camera'), keep = sel.value;
  sel.innerHTML = '<option value="">Default camera</option>' + devs.map((d, i) => `<option value="${d.deviceId}">${esc(d.label || `Camera ${i + 1}`)}</option>`).join('');
  sel.value = keep;
}
$('#cam-start').addEventListener('click', () => (state.live.stream ? stopCamera() : startCamera()));
$('#camera').addEventListener('change', () => { if (state.live.stream) { stopCamera(); startCamera(); } });

async function startCamera() {
  try {
    const id = $('#camera').value;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { deviceId: id ? { exact: id } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
    });
    await listCameras();
    state.live.stream = stream;
    video.onerror = null; video.removeAttribute('src'); video.srcObject = stream; await video.play();
    setStageSize(video.videoWidth, video.videoHeight);
    $('#empty').hidden = true; $('#player').hidden = true; $('#results').hidden = true;
    $('#cam-start').textContent = 'Stop camera'; $('#cap-toggle').disabled = false;
    state.frames = []; state.valid = []; state.result = null;
    const lmk = await getLandmarker($('#model').value === 'heavy' ? 'full' : $('#model').value, (m) => status(m));
    state.live.landmarker = lmk; state.live.running = true;
    state.live.detector.reset();
    state.live.armed = $('#hf-mode').value === 'auto';
    if ($('#hf-mode').value === 'voice') startVoice();
    status(state.live.armed ? 'Camera on. Get on the bike and start pedalling — recording starts by itself.' : 'Camera on.');
    if (state.live.armed) say('Camera ready. Start pedalling when you are.');
    liveLoop();
  } catch (e) {
    status(`Camera: ${e.message}`, true);
  }
}
function stopCamera() {
  const L = state.live;
  if (L.capturing) stopCapture(false);
  L.running = false;
  L.stream?.getTracks().forEach((t) => t.stop());
  L.stream = null; L.stopVoice?.(); L.stopVoice = null; L.abort?.abort();
  video.srcObject = null;
  $('#cam-start').textContent = 'Start camera'; $('#cap-toggle').disabled = true; $('#hud').hidden = true;
}

function liveLoop() {
  const L = state.live;
  let lastVT = -1;
  const step = () => {
    if (!L.running) return;
    requestAnimationFrame(step);
    if (video.readyState < 2 || video.currentTime === lastVT) return;
    lastVT = video.currentTime;
    const lm = detect(L.landmarker, video);
    const now = performance.now();
    drawOverlay(lm);
    if (L.armed && !L.capturing && L.detector.push(now / 1000, lm)) { L.armed = false; startCapture(); }
    if (L.capturing) {
      const t = (now - L.start) / 1000;
      L.frames.push(lm ? { t, lm } : null);
      if (t >= +$('#rec-seconds').value) stopCapture(true);
    }
    hud(lm);
  };
  requestAnimationFrame(step);
}

function hud(lm) {
  const L = state.live, el = $('#hud'); el.hidden = false;
  let knee = '—';
  if (lm && view() === 'side') {
    const side = lm[25].v >= lm[26].v ? 'left' : 'right', S = LM[side];
    const P = (i) => ({ x: lm[i].x * state.width, y: lm[i].y * state.height });
    knee = `${Math.round(angle3(P(S.hip), P(S.knee), P(S.ank)))}°`;
  }
  const line = L.capturing
    ? `<span class="rec">● REC</span> ${Math.max(0, +$('#rec-seconds').value - (performance.now() - L.start) / 1000).toFixed(0)} s left`
    : L.counting != null ? `Recording in <b>${L.counting}</b>`
    : L.armed ? 'Start pedalling…' : lm ? 'Rider found' : 'No rider in view';
  el.innerHTML = `${line}${view() === 'side' ? `<div class="big">${knee}</div><div>knee now</div>` : ''}`;
}

async function requestCapture() {
  const L = state.live;
  if (!L.running || L.capturing || L.counting != null) return;
  if ($('#hf-mode').value === 'timer') {
    L.abort = new AbortController();
    try { await countdown(+$('#countdown').value, (n) => { L.counting = n; }, L.abort.signal); }
    catch { L.counting = null; return; }
    L.counting = null;
  }
  startCapture();
}
function startCapture() {
  const L = state.live;
  L.frames = []; L.chunks = []; L.capturing = true; L.start = performance.now();
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => window.MediaRecorder?.isTypeSupported(t));
  try {
    L.recorder = new MediaRecorder(L.stream, type ? { mimeType: type, videoBitsPerSecond: 8e6 } : undefined);
    L.recorder.ondataavailable = (e) => e.data.size && L.chunks.push(e.data);
    L.recorder.start(500);
  } catch { L.recorder = null; }
  $('#cap-toggle').textContent = 'Stop recording'; $('#cap-toggle').classList.add('rec');
  beep(1200, 200); say('Recording');
}
function stopCapture(analyzeIt) {
  const L = state.live;
  if (!L.capturing) return;
  L.capturing = false;
  $('#cap-toggle').textContent = 'Start recording'; $('#cap-toggle').classList.remove('rec');
  beep(600, 250);
  const frames = L.frames;
  const finish = () => {
    if (!analyzeIt) return;
    const blob = L.chunks.length ? new Blob(L.chunks, { type: L.recorder?.mimeType || 'video/webm' }) : null;
    stopCamera();
    state.fileName = `Live recording ${new Date().toLocaleTimeString()}`;
    if (blob) { video.onerror = null; video.srcObject = null; video.src = URL.createObjectURL(blob); }
    setFrames(frames);
    $('#player').hidden = !blob;
    finishAnalysis(true);
    if (!state.result) say('Sorry, I could not measure that. Check the camera can see your whole body and foot.');
  };
  if (L.recorder && L.recorder.state !== 'inactive') { L.recorder.onstop = finish; L.recorder.stop(); } else finish();
}
$('#cap-toggle').addEventListener('click', () => (state.live.capturing ? stopCapture(true) : requestCapture()));
onRemoteKey(() => {
  if (state.source !== 'live' || !state.live.running) return;
  state.live.capturing ? stopCapture(true) : requestCapture();
});
$('#hf-mode').addEventListener('change', () => {
  const L = state.live;
  L.stopVoice?.(); L.stopVoice = null; $('#voice-state').textContent = '';
  if (!L.running) return;
  L.armed = $('#hf-mode').value === 'auto'; L.detector.reset();
  if ($('#hf-mode').value === 'voice') startVoice();
});
function startVoice() {
  state.live.stopVoice = listen({
    start: () => requestCapture(), record: () => requestCapture(), go: () => requestCapture(),
    stop: () => stopCapture(true), done: () => stopCapture(true),
  }, (m) => { $('#voice-state').textContent = m; });
}

// ---------- boot ----------
applySettings();
$('#side-wrap').hidden = view() === 'front';
setSource($('input[name=source]:checked')?.value || 'file');
window.addEventListener('resize', () => { if (state.result || state.loadedSession) drawCharts(); drawTimeline(); });
window.__bikefit = { state, analyze: finishAnalysis }; // handy for debugging in the console
