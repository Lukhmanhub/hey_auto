// "12 playing live": a small pill at the top of the screen with the number of people driving right now,
// from /api/live (sessions with a play heartbeat in the last 2.5 min). Asked every 60 s while the tab is
// visible. You count yourself once you're driving, even when your own plays aren't tracked (local, ?notrack).
import { API } from './analytics.js';

const CSS = `
.live-count { position: fixed; top: 6px; left: 50%; transform: translateX(-50%); z-index: 30; pointer-events: none;
  display: inline-flex; align-items: center; gap: 7px; padding: 4px 12px 3px 10px; border-radius: 99px;
  background: rgba(10, 12, 10, 0.62); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1); color: #f6f3ea; font: 700 12.5px/1.2 "Baloo Chettan 2", system-ui, sans-serif;
  letter-spacing: 0.02em; white-space: nowrap; transition: opacity 0.3s; }
.live-count[hidden] { display: none; }
.live-count.tap { pointer-events: auto; cursor: pointer; }
.live-count.tap:hover { background: rgba(10, 12, 10, 0.8); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.3); }
.live-count i { width: 7px; height: 7px; border-radius: 50%; background: #ff4a3a; box-shadow: 0 0 0 0 rgba(255, 74, 58, 0.6); animation: live-pulse 1.8s infinite; }
.live-count b { font-family: "Share Tech Mono", ui-monospace, monospace; font-size: 14px; font-weight: 400; color: #fff; }
body.asking .live-count, body:has(#speech:not([hidden])) .live-count { opacity: 0; }   /* a talking card takes the top */
body:has(.overlay:not([hidden]):not(#title):not(#rotate)) .live-count { opacity: 0; }   /* a menu card is open: don't sit on its top edge */
html.touch .live-count { top: 4px; font-size: 11px; padding: 3px 10px 2px 8px; }
@keyframes live-pulse { 70% { box-shadow: 0 0 0 7px rgba(255, 74, 58, 0); } 100% { box-shadow: 0 0 0 0 rgba(255, 74, 58, 0); } }
@media (prefers-reduced-motion: reduce) { .live-count i { animation: none; } }
`;

// count(): a number to show instead of asking /api/live (Open World's shared city knows exactly who's in it)
export function liveCount({ playing = () => false, count = null, label = 'playing live', onClick = null, title = '' } = {}) {
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const el = document.createElement('div');
  el.className = 'live-count'; el.hidden = true; el.setAttribute('role', 'status');
  el.innerHTML = `<i></i><span><b></b> ${label}</span>`;
  if (onClick) { el.classList.add('tap'); el.title = title; el.addEventListener('click', onClick); }
  document.body.appendChild(el);
  let n = null, timer = 0;
  const show = () => {
    const c = count?.();
    if (c != null) n = c;
    if (n === null) { el.hidden = true; return; }
    const v = Math.max(n, playing() ? 1 : 0);
    el.hidden = v < 1;
    el.querySelector('b').textContent = v;
    el.setAttribute('aria-label', `${v} ${v === 1 ? 'person' : 'people'} ${label}`);
  };
  const ask = async () => {
    clearTimeout(timer);
    if (!document.hidden) {
      try {
        const r = await fetch(`${API}live`);
        const j = await r.json();
        if (typeof j.live === 'number') n = j.live;
      } catch { /* offline: keep the last number */ }
      show();
    }
    timer = setTimeout(ask, 60000);
  };
  if (count) { setInterval(show, 2000); show(); return { refresh: show }; }   // no server poll needed
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ask(); });
  ask();
  return { refresh: show };
}
