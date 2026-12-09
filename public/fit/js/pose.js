// MediaPipe Pose Landmarker, loaded from ./vendor so nothing is fetched from
// the internet and no frame ever leaves the browser.
const BASE = new URL('../vendor/', import.meta.url).href;
let vision = null;
const cache = {};
let clock = 0; // detectForVideo needs ever-increasing timestamps across runs

async function loadVision() {
  if (vision) return vision;
  try {
    vision = await import(BASE + 'mediapipe/vision_bundle.mjs');
  } catch (e) {
    throw new Error('The pose engine files are missing. Run "sh scripts/vendor.sh" in the project folder once.');
  }
  return vision;
}

export async function getLandmarker(model = 'full', onStatus = () => {}) {
  if (cache[model]) return cache[model];
  onStatus('Loading pose engine…');
  const { FilesetResolver, PoseLandmarker } = await loadVision();
  const files = await FilesetResolver.forVisionTasks(BASE + 'mediapipe/wasm');
  const make = (delegate) => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${BASE}models/pose_landmarker_${model}.task`, delegate },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  let lm;
  try { lm = await make('GPU'); } catch { onStatus('GPU not available, using CPU (slower)…'); lm = await make('CPU'); }
  cache[model] = lm;
  onStatus('');
  return lm;
}

export function detect(landmarker, source) {
  clock = Math.max(clock + 1, Math.floor(performance.now()));
  const res = landmarker.detectForVideo(source, clock);
  const lm = res.landmarks?.[0];
  return lm ? lm.map((p) => ({ x: p.x, y: p.y, z: p.z, v: p.visibility ?? 1 })) : null;
}

function seek(video, t) {
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener('seeked', done);
      if (video.requestVideoFrameCallback) {
        let fired = false;
        video.requestVideoFrameCallback(() => { fired = true; resolve(); });
        setTimeout(() => { if (!fired) resolve(); }, 120);
      } else resolve();
    };
    video.addEventListener('seeked', done);
    video.currentTime = t;
  });
}

/**
 * Step through a video file and run pose on each sampled frame.
 * @returns frames [{t, lm}|null]
 */
export async function processFile(video, landmarker, { start, end, fps, onProgress, signal }) {
  const frames = [];
  const step = 1 / fps;
  const total = Math.max(1, Math.floor((end - start) / step));
  video.pause();
  for (let i = 0; i <= total; i++) {
    if (signal?.aborted) throw new Error('Stopped');
    const t = start + i * step;
    await seek(video, t);
    const lm = detect(landmarker, video);
    frames.push(lm ? { t, lm } : null);
    if (i % 5 === 0) onProgress?.(i / total, lm);
  }
  return frames;
}
