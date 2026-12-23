// Radio news in one small line on the right: the station you tuned, live or off air, the volume, new stations.
// It fades on its own and never takes the middle of the screen. Shared by Standard and Open World.
let el = null, timer = 0;
const CSS = `
.radio-note { position: fixed; right: 16px; top: var(--radio-note-top, 306px); z-index: 6; max-width: 230px;
  padding: 5px 10px 6px; border-radius: 10px; background: rgba(8, 11, 10, 0.58); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
  font: 600 12px/1.3 "Baloo Chettan 2", system-ui, sans-serif; color: #c9ffe9; text-align: right; pointer-events: none;
  opacity: 0; transform: translateY(-4px); transition: opacity 0.25s, transform 0.25s; }
.radio-note.show { opacity: 1; transform: none; }
.radio-note b { display: block; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.radio-note span { display: block; font-weight: 500; color: rgba(201, 255, 233, 0.66); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.radio-note i { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; background: #8ff5cf; }
.radio-note.off i { background: rgba(201, 255, 233, 0.35); }
.radio-note.live i { background: #ff4a3a; }
html.touch .radio-note { top: 176px; right: 14px; font-size: 11px; }   /* phones: under the road name, clear of the pedals */
`;
export function radioNote(title, detail = '', state = 'on') {
  if (!el) {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    el = document.createElement('div'); el.className = 'radio-note'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<b><i></i><em></em></b><span></span>';
    el.querySelector('em').style.fontStyle = 'normal';
    document.body.appendChild(el);
  }
  el.querySelector('em').textContent = title;
  el.querySelector('span').textContent = detail;
  el.querySelector('span').hidden = !detail;
  el.classList.toggle('off', state === 'off');
  el.classList.toggle('live', state === 'live');
  el.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove('show'), 3200);
}
// what's on now, as a note
export function stationNote(radio, keys = true) {
  const info = radio?.info;
  if (!info) { radioNote('Radio off', keys ? 'Tap Q to turn it on' : '', 'off'); return; }
  const status = info.live ? (info.status === 'Live' ? 'Live' : info.status || 'Tuning…') : info.genre;
  radioNote(`${info.freq} · ${info.name}`, status, info.live && info.status === 'Live' ? 'live' : 'on');
}

// Q: a tap tunes the next station (or switches the radio on), holding it for most of a second switches it off.
// Shared by Standard and Open World; `note(radio)` shows what happened.
export function radioKey(getRadio, note) {
  const HOLD = 700;
  let t = 0, held = false;
  return {
    down() {
      if (t) return;
      held = false;
      t = setTimeout(() => { held = true; const r = getRadio(); if (r?.info) { r.power(); note(r); } }, HOLD);
    },
    up() {
      if (!t) return;
      clearTimeout(t); t = 0;
      if (held) return;
      const r = getRadio(); if (!r) return;
      if (r.info) r.next(); else r.power();
      note(r);
    },
    cancel() { clearTimeout(t); t = 0; },
  };
}
