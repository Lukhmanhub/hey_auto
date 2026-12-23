// Someone talks to the driver and the driver answers: a speech card with two replies.
// Shared by Standard and Open World. Answer with 1 / 2, a click or tap, or the d-pad (◀ ▶).
// The card counts down while the game runs (the mode calls update(dt) only when not paused); when the time
// runs out, the default reply is taken. One question at a time: a new one waits until the current one ends,
// unless it's urgent (the police).
//
//   ask.open({ who, line: {ml, mg, en}, choices: [{ml, mg, en, tone}, {…}], time: 12, def: 0,
//              onPick(i, timedOut), key })
//   ask.cancel(key)   closes the question with that key without an answer (the passenger walked off)
const CSS = `
.ask { position: absolute; left: 50%; top: 18px; transform: translateX(-50%); width: min(520px, 46vw); z-index: 12;
  display: flex; flex-direction: column; align-items: stretch; gap: 8px; pointer-events: none; }
.ask[hidden] { display: none; }
body.asking #speech { display: none !important; }   /* the question is the speech card while it's open */
.ask-q { background: var(--paper, #fbf8f1); color: #1a1a1a; border-radius: 20px; padding: 10px 22px 12px; text-align: center;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.32); position: relative; overflow: hidden; }
.ask-q .who { font: 800 12px var(--ui); letter-spacing: 0.1em; text-transform: uppercase; color: #8a6600; }
.ask-q .ml { font-family: var(--paint); font-size: 24px; font-weight: 600; line-height: 1.3; }
.ask-q .mg { font: italic 500 15px var(--ui); color: #3d3a33; }
.ask-q .en { font: 500 13px var(--ui); color: #6f6a5f; }
.ask-q .bar { position: absolute; left: 0; bottom: 0; height: 3px; background: #e0a800; width: 100%; transform-origin: left; }
.ask-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; pointer-events: auto; }
.ask-row button { display: flex; align-items: center; gap: 10px; text-align: left; border: 0; border-radius: 16px; padding: 9px 14px 8px;
  cursor: pointer; font-family: var(--ui); color: var(--text, #f6f3ea);
  background: linear-gradient(180deg, rgba(30, 32, 28, 0.9), rgba(12, 13, 11, 0.86)); box-shadow: 0 10px 26px rgba(0, 0, 0, 0.32), inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  transition: transform 0.12s, box-shadow 0.12s; }
.ask-row button:hover, .ask-row button:focus-visible { transform: translateY(-1px); box-shadow: 0 12px 28px rgba(0, 0, 0, 0.36), inset 0 0 0 2px var(--pick, #ffd23f); outline: none; }
.ask-row button.on { box-shadow: inset 0 0 0 2px var(--pick, #ffd23f); background: linear-gradient(180deg, #ffd83a, #f2b800); color: #111310; }
.ask-row kbd { flex: none; margin: 0; }
.ask-row .t { display: flex; flex-direction: column; min-width: 0; }
.ask-row b { font-size: 16px; font-weight: 800; line-height: 1.15; }
.ask-row b .m { font-family: var(--paint); font-weight: 700; }
.ask-row small { font-size: 12.5px; font-weight: 600; opacity: 0.72; line-height: 1.2; }
.ask-row button[data-tone='good'] kbd { background: #c9f5d9; }
.ask-row button[data-tone='bad'] kbd { background: #ffd2cc; }
#hud[data-lang='ml'] .ask .mg, #hud[data-lang='ml'] .ask .en, #hud[data-lang='mlmg'] .ask .en, #hud[data-lang='ml'] .ask-row small { display: none !important; }
html.touch .ask { top: 46px; width: min(470px, 56vw); gap: 6px; }
html.touch .ask-q { padding: 5px 16px 7px; border-radius: 14px; }
html.touch .ask-q .who { font-size: 9px; }
html.touch .ask-q .ml { font-size: 16px; }
html.touch .ask-q .mg { font-size: 11px; }
html.touch .ask-q .en { font-size: 10px; }
html.touch .ask-row button { padding: 9px 12px 7px; border-radius: 14px; min-height: 44px; }
html.touch .ask-row kbd { display: none; }
html.touch .ask-row b { font-size: 14px; }
html.touch .ask-row small { font-size: 11px; }
`;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class Ask {
  constructor({ sound } = {}) {
    this.sound = sound;
    this.cur = null; this.queue = [];
    this.prevPad = [];
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = (this.el = document.createElement('div'));
    el.className = 'ask'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-live', 'assertive');
    el.innerHTML = '<div class="ask-q"><div class="who"></div><div class="ml"></div><div class="mg"></div><div class="en"></div><i class="bar"></i></div><div class="ask-row"></div>';
    (document.getElementById('hud') ?? document.body).appendChild(el);
    el.querySelector('.ask-row').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) this.pick(+b.dataset.i); });
    // keys 1 / 2 answer; they reach here before the game's own key handlers see them
    window.addEventListener('keydown', (e) => {
      if (!this.cur || e.repeat) return;
      const i = { Digit1: 0, Numpad1: 0, Digit2: 1, Numpad2: 1 }[e.code];
      if (i !== undefined && i < this.cur.choices.length) { e.preventDefault(); this.pick(i); }
    });
  }
  get open() { return !!this.cur; }
  has(key) { return this.cur?.key === key || this.queue.some((q) => q.key === key); }

  ask(q) {
    if (q.key && this.has(q.key)) return;
    if (this.cur && q.urgent) { this.queue.unshift(this.cur); this.show(q); return; }
    if (this.cur) { this.queue.push(q); return; }
    this.show(q);
  }
  show(q) {
    this.cur = { time: 12, def: 0, ...q };
    this.cur.left ??= this.cur.time;
    const el = this.el, line = q.line ?? {};
    el.querySelector('.who').textContent = q.who ?? '';
    el.querySelector('.ml').textContent = line.ml ?? '';
    el.querySelector('.mg').textContent = line.mg ?? '';
    el.querySelector('.en').textContent = line.en ?? '';
    el.querySelector('.en').hidden = !line.en;
    el.querySelector('.ask-row').innerHTML = q.choices.map((c, i) => `<button type="button" data-i="${i}" data-tone="${c.tone ?? ''}">` +
      `<kbd>${i + 1}</kbd><span class="t"><b>${c.ml ? `<span class="m">${esc(c.ml)}</span>` : ''}${c.ml && c.mg ? ' · ' : ''}${esc(c.mg ?? '')}</b><small>${esc(c.en ?? '')}</small></span></button>`).join('');
    el.hidden = false;
    document.body.classList.add('asking');
    this.sound?.pop?.();
  }
  pick(i, timedOut = false) {
    const q = this.cur;
    if (!q) return;
    const b = this.el.querySelectorAll('.ask-row button')[i];
    b?.classList.add('on');
    this.cur = null;
    setTimeout(() => { if (!this.cur) this.hide(); this.next(); }, timedOut ? 0 : 260);
    q.onPick?.(i, timedOut);
  }
  cancel(key) {
    this.queue = this.queue.filter((q) => q.key !== key);
    if (this.cur && (key === undefined || this.cur.key === key)) { const q = this.cur; this.cur = null; this.hide(); q.onCancel?.(); this.next(); }
  }
  hide() { this.el.hidden = true; document.body.classList.remove('asking'); }
  next() { if (!this.cur && this.queue.length) this.show(this.queue.shift()); }

  // called every frame the game runs: counts down and reads the d-pad
  update(dt) {
    const q = this.cur;
    if (!q) return;
    if (q.check && !q.check()) { this.cancel(q.key); return; }
    q.left -= dt;
    this.el.querySelector('.bar').style.transform = `scaleX(${Math.max(0, q.left / q.time)})`;
    if (q.left <= 0) { this.pick(q.def, true); return; }
    const gp = navigator.getGamepads?.().find((g) => g);
    if (gp) for (const [btn, i] of [[14, 0], [15, 1]]) {
      const on = (gp.buttons[btn]?.value ?? 0) > 0.5;
      if (on && !this.prevPad[btn]) this.pick(i);
      this.prevPad[btn] = on;
    }
  }
}
