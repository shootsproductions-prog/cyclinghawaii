// In-browser video conversion with FFmpeg (WebAssembly), for clips this browser
// can't play (e.g. 4K HEVC from a GoPro). Runs on this computer; nothing is uploaded.
// Loaded only when needed: the engine is ~32 MB.
const BASE = new URL('../vendor/ffmpeg/', import.meta.url).href;
let ff = null;

// Single-threaded core: the multi-threaded build (core-mt) hangs while loading in some
// browsers, so it isn't used. Speed is fine for the 10–60 s a fit needs.

async function engine(onStatus) {
  if (ff) return ff;
  onStatus?.('Loading the converter (one-time, ~32 MB)…');
  const { FFmpeg } = await import(BASE + 'ffmpeg/index.js');
  const f = new FFmpeg();
  const dir = BASE + 'core/';
  await f.load({ coreURL: dir + 'ffmpeg-core.js', wasmURL: dir + 'ffmpeg-core.wasm' });
  ff = f;
  return ff;
}

export function cancel() {
  if (ff) { try { ff.terminate(); } catch { /* ignore */ } ff = null; }
  mounted = null;
}

function parseInfo(log) {
  const d = log.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const v = log.match(/Video:\s*([a-z0-9]+)[^\n]*?(\d{2,5})x(\d{2,5})[^\n]*?([\d.]+)\s*fps/);
  return {
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : null,
    codec: v?.[1] || null, width: v ? +v[2] : null, height: v ? +v[3] : null, fps: v ? +v[4] : null,
  };
}

/** Reads duration, codec, size and frame rate without converting. */
export async function probe(file, { onStatus } = {}) {
  const f = await engine(onStatus);
  await mountFile(f, file);
  let log = '';
  const h = ({ message }) => { log += message + '\n'; };
  f.on('log', h);
  try { await f.exec(['-hide_banner', '-i', `/in/${file.name}`]); } catch { /* "no output file" is expected */ }
  f.off('log', h);
  return parseInfo(log);
}

let mounted = null;
async function mountFile(f, file) {
  if (mounted === file) return;
  if (mounted) { try { await f.unmount('/in'); } catch { /* ignore */ } }
  try { await f.createDir('/in'); } catch { /* exists */ }
  await f.mount('WORKERFS', { files: [file] }, '/in'); // reads the file in place, no copy into memory
  mounted = file;
}

/**
 * Converts [start, start+length] seconds to 720p H.264 MP4 at the original frame rate.
 * @returns File
 */
export async function convert(file, { start = 0, length = 30, height = 720, onProgress, onStatus } = {}) {
  const f = await engine(onStatus);
  await mountFile(f, file);
  const prog = ({ time }) => { if (time > 0) onProgress?.(Math.min(1, time / 1e6 / length)); };
  f.on('progress', prog);
  onStatus?.(`Converting ${length} s of video…`);
  const out = 'out.mp4';
  try {
    const code = await f.exec([
      '-hide_banner', '-ss', String(start), '-t', String(length), '-i', `/in/${file.name}`,
      '-map', '0:v:0', '-an', '-vf', `scale=-2:'min(${height},ih)'`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', out,
    ]);
    if (code !== 0) throw new Error('The converter could not read this file.');
    const data = await f.readFile(out);
    await f.deleteFile(out);
    const name = file.name.replace(/\.[^.]+$/, '') + ` (${start}-${start + length}s).mp4`;
    return new File([data], name, { type: 'video/mp4' });
  } finally {
    f.off('progress', prog);
  }
}
