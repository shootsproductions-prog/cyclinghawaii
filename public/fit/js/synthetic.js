// A simulated rider on a trainer, as MediaPipe-style landmarks. Used by the
// tests (known answers) and by the in-app "Try a demo ride" button so the whole
// app can be explored before filming anything.

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function gauss(r) {
  return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
}
// Point where two circles meet; pick the solution on the `pref` side of a→b.
function joint(a, ra, b, rb, pref) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
  const dd = Math.min(d, ra + rb - 1e-6);
  const l = (ra * ra - rb * rb + dd * dd) / (2 * dd);
  const h = Math.sqrt(Math.max(0, ra * ra - l * l));
  const mx = a.x + (dx * l) / d, my = a.y + (dy * l) / d;
  const p1 = { x: mx + (h * dy) / d, y: my - (h * dx) / d };
  const p2 = { x: mx - (h * dy) / d, y: my + (h * dx) / d };
  return pref(p1) >= pref(p2) ? p1 : p2;
}

/**
 * Units: millimetres in a bike frame (x forward, y up, bottom bracket at 0,0).
 * Returns frames in MediaPipe format for a camera image of width×height.
 */
export function syntheticRide(opts = {}) {
  const o = {
    view: 'side', fps: 60, seconds: 12, cadence: 90, width: 1920, height: 1080,
    crank: 172.5, thigh: 440, shank: 440, foot: 100, // ankle → spindle
    saddleHeight: 700, setback: 230, // hip joint position relative to BB (mm)
    torsoDeg: 40, torsoLen: 560, upperArm: 300, forearm: 280, hoodsAhead: 640, hoodsUp: 700,
    ankleMid: -20, ankleAmp: 12, noisePx: 1.2, facing: 1, mmPerPx: 1.0, seed: 7,
    kneeWobble: 12, hipRockDeg: 2, kneeInset: 0, ...opts,
  };
  const r = rng(o.seed);
  const n = Math.round(o.seconds * o.fps);
  const frames = [];
  const cx = o.width * 0.5, cy = o.height * 0.78; // BB on screen
  const toImg = (p) => ({ x: (cx + o.facing * p.x / o.mmPerPx) / o.width, y: (cy - p.y / o.mmPerPx) / o.height });

  for (let i = 0; i < n; i++) {
    const t = i / o.fps;
    const phi = ((t * o.cadence) / 60) * 2 * Math.PI; // 0 = top, forward first
    const lm = new Array(33).fill(null).map(() => ({ x: 0, y: 0, z: 0, visibility: 0.2 }));
    const put = (idx, p, vis = 0.95) => {
      const q = toImg(p);
      lm[idx] = { x: q.x + (gauss(r) * o.noisePx) / o.width, y: q.y + (gauss(r) * o.noisePx) / o.height, z: 0, visibility: vis };
    };

    if (o.view === 'side') {
      const hip = { x: -o.setback, y: o.saddleHeight };
      const sp = { x: o.crank * Math.sin(phi), y: o.crank * Math.cos(phi) };
      // foot pitch: negative = toe down; ankling varies with crank angle
      const pitch = ((o.ankleMid + o.ankleAmp * Math.sin(phi - 0.6)) * Math.PI) / 180;
      const ank = { x: sp.x - o.foot * Math.cos(pitch), y: sp.y - o.foot * Math.sin(pitch) + 25 };
      const toe = { x: sp.x + 75 * Math.cos(pitch), y: sp.y + 75 * Math.sin(pitch) + 10 };
      const heel = { x: ank.x - 70 * Math.cos(pitch), y: ank.y - 70 * Math.sin(pitch) - 35 };
      const knee = joint(hip, o.thigh, ank, o.shank, (p) => p.x); // knee in front
      const tr = (o.torsoDeg * Math.PI) / 180;
      const sh = { x: hip.x + o.torsoLen * Math.cos(tr), y: hip.y + o.torsoLen * Math.sin(tr) };
      const hoods = { x: o.hoodsAhead, y: o.hoodsUp };
      const el = joint(sh, o.upperArm, hoods, o.forearm, (p) => -p.y); // elbow below line
      const near = { sh: 11, el: 13, wr: 15, hip: 23, knee: 25, ank: 27, heel: 29, toe: 31 };
      const far = { sh: 12, el: 14, wr: 16, hip: 24, knee: 26, ank: 28, heel: 30, toe: 32 };
      const pts = { sh, el, wr: hoods, hip, knee, ank, heel, toe };
      for (const k of Object.keys(near)) put(near[k], pts[k], 0.95);
      // far leg: half a stroke later, mostly hidden
      const sp2 = { x: -sp.x, y: -sp.y };
      const ank2 = { x: sp2.x - o.foot, y: sp2.y + 25 };
      const knee2 = joint(hip, o.thigh, ank2, o.shank, (p) => p.x);
      const pts2 = { sh, el, wr: hoods, hip, knee: knee2, ank: ank2, heel: { x: ank2.x - 70, y: ank2.y - 35 }, toe: { x: sp2.x + 75, y: sp2.y + 10 } };
      for (const k of Object.keys(far)) put(far[k], pts2[k], 0.4);
      put(0, { x: sh.x + 120, y: sh.y + 150 }, 0.9);
    } else {
      // Front view: x = rider's right-to-left across the image, y up. Rider faces camera,
      // so rider's left appears on image right.
      const pelvisY = o.saddleHeight;
      const rock = ((o.hipRockDeg / 2) * Math.sin(phi) * Math.PI) / 180;
      const halfHip = 95;
      const lHip = { x: halfHip * Math.cos(rock), y: pelvisY + halfHip * Math.sin(rock) };
      const rHip = { x: -halfHip * Math.cos(rock), y: pelvisY - halfHip * Math.sin(rock) };
      const stance = 130; // half Q-factor-ish at the foot
      const leg = (hipP, sideSign, ph) => {
        const footY = o.crank * Math.cos(ph) + 80;
        const ank = { x: sideSign * stance, y: footY };
        const ky = (hipP.y + ank.y) / 2 + 40 * Math.cos(ph);
        const lineX = hipP.x + (ank.x - hipP.x) * ((ky - hipP.y) / (ank.y - hipP.y));
        const knee = { x: lineX + sideSign * ((o.kneeWobble / 2) * Math.sin(ph * 1) - o.kneeInset), y: ky };
        return { hip: hipP, knee, ank, toe: { x: ank.x, y: ank.y - 20 } };
      };
      const L = leg(lHip, 1, phi), Rg = leg(rHip, -1, phi + Math.PI);
      const map = [[L, { hip: 23, knee: 25, ank: 27, toe: 31, heel: 29 }], [Rg, { hip: 24, knee: 26, ank: 28, toe: 32, heel: 30 }]];
      for (const [p, idx] of map) {
        put(idx.hip, p.hip); put(idx.knee, p.knee); put(idx.ank, p.ank); put(idx.toe, p.toe); put(idx.heel, { x: p.ank.x, y: p.ank.y - 10 }, 0.5);
      }
      put(11, { x: 200, y: pelvisY + 450 }); put(12, { x: -200, y: pelvisY + 450 });
      put(13, { x: 230, y: pelvisY + 300 }); put(14, { x: -230, y: pelvisY + 300 });
      put(15, { x: 210, y: pelvisY + 230 }); put(16, { x: -210, y: pelvisY + 230 });
      put(0, { x: 0, y: pelvisY + 620 });
    }
    frames.push({ t, lm });
  }
  return { frames, width: o.width, height: o.height, opts: o };
}
