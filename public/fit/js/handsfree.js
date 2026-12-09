// Hands-free control while you're on the bike: spoken cues, countdown timer,
// auto-start when pedalling is detected, keyboard / Bluetooth page-turner, and
// optional voice commands.

export function say(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.05;
  speechSynthesis.speak(u);
}

export function beep(freq = 880, ms = 120) {
  try {
    const ac = beep.ac || (beep.ac = new AudioContext());
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(ac.destination);
    g.gain.setValueAtTime(0.15, ac.currentTime);
    o.start(); o.stop(ac.currentTime + ms / 1000);
  } catch { /* no audio */ }
}

/** Countdown with spoken numbers; resolves when it hits zero. */
export function countdown(seconds, onTick, signal) {
  return new Promise((resolve, reject) => {
    let left = seconds;
    say(`Recording in ${seconds} seconds`);
    const tick = () => {
      if (signal?.aborted) return reject(new Error('cancelled'));
      onTick?.(left);
      if (left <= 0) { beep(1200, 250); return resolve(); }
      if (left <= 3) beep(); else if (left === 10 || left === 5) say(String(left));
      left--; setTimeout(tick, 1000);
    };
    setTimeout(tick, 1000);
  });
}

/**
 * Watches the ankle height for steady pedalling. Call push(frame) for every live
 * frame; it returns true once ~`steadySeconds` of regular strokes have been seen.
 */
export class PedalDetector {
  constructor(steadySeconds = 4) { this.steady = steadySeconds; this.buf = []; }
  push(t, lm) {
    if (!lm) { this.buf = []; return false; }
    const a = lm[27].v > lm[28].v ? lm[27] : lm[28];
    this.buf.push({ t, y: a.y });
    while (this.buf.length && t - this.buf[0].t > this.steady) this.buf.shift();
    if (this.buf.length < 10 || t - this.buf[0].t < this.steady * 0.95) return false;
    const ys = this.buf.map((b) => b.y);
    const mean = ys.reduce((s, y) => s + y, 0) / ys.length;
    const amp = Math.max(...ys) - Math.min(...ys);
    let crossings = 0;
    for (let i = 1; i < ys.length; i++) if ((ys[i - 1] - mean) * (ys[i] - mean) < 0) crossings++;
    const rpm = (crossings / 2 / this.steady) * 60;
    // foot moves at least ~4% of the frame height and cadence looks like pedalling
    return amp > 0.04 && rpm > 35 && rpm < 150;
  }
  reset() { this.buf = []; }
}

/** Voice commands. Returns a stop() function, or null if unsupported. */
export function listen(commands, onState) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { onState?.('Voice commands are not supported in this browser.'); return null; }
  const rec = new SR();
  rec.continuous = true; rec.interimResults = false; rec.lang = 'en-US';
  let local = false;
  if ('processLocally' in rec) { try { rec.processLocally = true; local = true; } catch { /* ignore */ } }
  let on = true;
  rec.onresult = (e) => {
    const said = e.results[e.results.length - 1][0].transcript.toLowerCase();
    for (const [word, fn] of Object.entries(commands)) if (said.includes(word)) { fn(); break; }
  };
  rec.onend = () => { if (on) try { rec.start(); } catch { /* ignore */ } };
  rec.onerror = (e) => onState?.(`Voice: ${e.error}`);
  rec.start();
  onState?.(local ? 'Listening (on this device).' : 'Listening. Note: this browser may send voice audio to its maker for recognition (video is never sent).');
  return () => { on = false; rec.stop(); };
}

/** Space, Enter, arrows and Page Up/Down — what Bluetooth page-turner remotes send. */
export function onRemoteKey(fn) {
  const keys = new Set([' ', 'Enter', 'PageDown', 'PageUp', 'ArrowRight', 'ArrowLeft', 'MediaPlayPause']);
  const h = (e) => {
    if (e.target.closest('input, textarea, select')) return;
    if (keys.has(e.key)) { e.preventDefault(); fn(e.key); }
  };
  window.addEventListener('keydown', h);
  return () => window.removeEventListener('keydown', h);
}
