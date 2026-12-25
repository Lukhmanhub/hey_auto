// Keeping the picture alive on phones (and weak desktop GPUs), shared by Standard and Open World.
//
// - A frame that comes out (nearly) one flat colour, the "blue screen", means the effect chain isn't
//   working on this GPU: step the graphics down a level (fewer effects, smaller buffers) and look again.
// - When the browser throws the GPU away (out of memory, the tab went to the background) the page reloads
//   one level lower. At most a few times: a phone that keeps losing it gets a button for safe mode
//   instead of a reload loop.
const KEY = 'heyauto-gfx', LOST = 'heyauto-lost';

export function savedLevel() { try { const v = localStorage.getItem(KEY); return v === null ? null : Math.max(0, Math.min(3, +v || 0)); } catch { return null; } }
export function saveLevel(level) { try { localStorage.setItem(KEY, String(Math.max(0, Math.min(3, level)))); } catch { /* private mode */ } }

// true if we may reload once more (not 3 times already in the last 3 minutes)
function reloadBudget() {
  let list = [];
  try { list = JSON.parse(sessionStorage.getItem(LOST) || '[]'); } catch { /* private mode */ }
  const now = Date.now();
  list = list.filter((t) => now - t < 180000);
  if (list.length >= 3) return false;
  list.push(now);
  try { sessionStorage.setItem(LOST, JSON.stringify(list)); } catch { /* private mode */ }
  return true;
}

function gaveUp() {
  if (document.getElementById('gpu-gaveup')) return;
  const box = document.createElement('div');
  box.id = 'gpu-gaveup'; box.setAttribute('role', 'alertdialog');
  box.style.cssText = 'position:fixed;inset:0;z-index:999;display:grid;place-content:center;gap:14px;padding:24px;text-align:center;background:#101410;color:#f6f3ea;font:600 16px/1.4 system-ui,sans-serif';
  box.innerHTML = '<b style="font-size:20px">The graphics keep stopping</b><span>Your device ran short of graphics memory.<br>Close other apps or tabs, then restart in safe mode.</span><button style="justify-self:center;padding:12px 26px;border:0;border-radius:12px;background:#f7c600;color:#111;font:800 16px system-ui,sans-serif">Restart in safe mode</button>';
  box.querySelector('button').onclick = () => { saveLevel(3); try { sessionStorage.removeItem(LOST); } catch { /* private mode */ } location.reload(); };
  document.body.appendChild(box);
}

// call once with the canvas. level(): the current graphics level. beforeReload(): save the game.
// track(msg): analytics. Returns nothing; the page reloads (or asks) when the context is lost.
export function guardContext(canvas, { level, beforeReload, track }) {
  let lost = false;
  const reload = () => {
    if (!lost || document.hidden) return;
    if (reloadBudget()) location.reload(); else gaveUp();
  };
  const onLost = () => {
    if (lost) return;
    lost = true;
    try { beforeReload?.(); } catch { /* keep going */ }
    // lost while you were looking at it: probably memory, so come back one level lower
    if (!document.hidden) saveLevel(Math.min(3, level() + 1));
    track?.(document.hidden ? 'context lost in background' : 'context lost');
    setTimeout(reload, 800);
  };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onLost(); });
  // some browsers drop the context without the event (a GPU process crash): ask the context every second
  let gl = null;
  try { gl = canvas.getContext('webgl2') || canvas.getContext('webgl'); } catch { /* none */ }
  if (gl) setInterval(() => { if (!lost && gl.isContextLost()) onLost(); }, 1000);
  canvas.addEventListener('webglcontextrestored', reload);
  document.addEventListener('visibilitychange', reload);
  window.addEventListener('pageshow', reload);
}

// how much of the frame is one flat colour: a grid of small averaged patches against the middle colour
const _px = new Uint8Array(4 * 9);
export function frameFlatness(renderer) {
  const gl = renderer.getContext();
  renderer.setRenderTarget(null);
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, pts = [];
  for (let i = 1; i <= 8; i++) for (let j = 1; j <= 6; j++) {
    gl.readPixels(Math.floor((w * i) / 9) - 1, Math.floor((h * j) / 7) - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, _px);
    const p = [0, 0, 0];
    for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) p[c] += _px[k * 4 + c] / 9;
    pts.push(p);
  }
  const mid = [0, 1, 2].map((c) => pts.map((p) => p[c]).sort((a, b) => a - b)[pts.length >> 1]);
  return pts.filter((p) => Math.abs(p[0] - mid[0]) < 16 && Math.abs(p[1] - mid[1]) < 16 && Math.abs(p[2] - mid[2]) < 16).length / pts.length;
}

// a few checks a couple of seconds after the start (and after each step down): two blank ones in a row and
// the graphics step down. Call after every rendered frame; step(level) applies a new level.
export function blankWatch(renderer, { level, step, track }) {
  let frame = 0, checks = 0, blanks = 0;
  return () => {
    if (checks >= 12 || document.hidden) return;
    if (++frame < 120 || frame % 20) return;
    checks++;
    if (frameFlatness(renderer) > 0.85) blanks++; else blanks = 0;
    if (blanks >= 2) {
      blanks = 0;
      if (level() >= 3) { checks = 99; track?.('still blank on safe mode'); return; }
      const next = level() + 1;
      saveLevel(next); step(next); checks = 0; frame = 0;
      track?.(`blank screen → level ${next}`);
    }
  };
}

// The whole session long (desktop, where the canvas can be see-through): a frame whose pixels are fully
// transparent is the effect chain putting out "nothing", and the page's blue shows instead of the game.
// Two such looks in a row and the graphics step down a level (level 2 draws without the chain), right away,
// without a reload. Reading pixels back makes the browser wait for the GPU (a dropped frame or two), so it
// looks only every 20 seconds, soon after a camera change (call .soon()), and again straight after a bad
// look. The read goes through a pixel buffer and is collected a few frames later, the cheapest way there is.
// Call after every rendered frame.
export function clearWatch(renderer, { level, step, track }) {
  const gl = renderer.getContext();
  if (!gl.getContextAttributes()?.alpha || !gl.fenceSync) return Object.assign(() => {}, { soon() {} });
  const SPOTS = [[0.5, 0.5], [0.25, 0.3], [0.75, 0.7]], out = new Uint8Array(4 * SPOTS.length);
  const pbo = gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, out.length, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  let frame = 0, hits = 0, sync = null, next = 300;
  const check = () => {
    frame++;
    if (sync) {
      const st = gl.clientWaitSync(sync, 0, 0);
      if (st === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(sync); sync = null;
      if (st === gl.WAIT_FAILED) return;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      hits = SPOTS.every((_, i) => out[i * 4 + 3] === 0) ? hits + 1 : 0;
      next = frame + (hits ? 20 : 1200);
      if (hits >= 2 && level() < 2) { hits = 0; saveLevel(2); step(2); track?.('see-through frame → level 2'); }
      return;
    }
    if (frame < next || document.hidden || level() >= 2 || gl.isContextLost()) return;
    renderer.setRenderTarget(null);
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    SPOTS.forEach(([u, v], i) => gl.readPixels(Math.floor(w * u), Math.floor(h * v), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, i * 4));
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  };
  check.soon = () => { next = Math.min(next, frame + 45); };
  return check;
}
