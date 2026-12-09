// Sessions live only in this browser (localStorage) or in files you download.
const KEY = 'chbf.sessions.v1';
const SETTINGS = 'chbf.settings.v1';

export function listSessions() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}
export function saveSession(s) {
  const all = listSessions().filter((x) => x.id !== s.id);
  all.unshift(s);
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch (e) {
    // Storage full: drop pictures from older sessions and retry once.
    all.slice(5).forEach((x) => delete x.snapshot);
    localStorage.setItem(KEY, JSON.stringify(all));
  }
  return s;
}
export function deleteSession(id) {
  localStorage.setItem(KEY, JSON.stringify(listSessions().filter((x) => x.id !== id)));
}
export function getSession(id) {
  return listSessions().find((x) => x.id === id);
}
export function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS) || '{}'); } catch { return {}; }
}
export function saveSettings(s) {
  localStorage.setItem(SETTINGS, JSON.stringify(s));
}

export function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** The part of an analysis worth keeping (no raw frames). */
export function toSession(result, meta) {
  return {
    id: meta.id || `s${Date.now().toString(36)}`,
    app: 'cyclinghawaii-bikefit', version: 1,
    date: meta.date || new Date().toISOString(),
    name: meta.name || '', notes: meta.notes || '', source: meta.source || '',
    view: result.view, side: result.side, preset: result.preset,
    cadence: result.cadence, strokeCount: result.strokeCount,
    calibration: { mode: result.calibration.mode, mmPerPx: result.calibration.mmPerPx, crankMm: result.calibration.crankMm },
    metrics: result.metrics.map(({ key, label, unit, n, min, max, mean, sd, rating, values }) => ({ key, label, unit, n, min, max, mean, sd, rating, values })),
    curves: result.curves, curveAxis: result.curveAxis,
    suggestions: result.suggestions,
    snapshot: meta.snapshot || null,
  };
}
