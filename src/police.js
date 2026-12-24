// Kerala Police patrols, shared by every mode. A patrol jeep is an ordinary traffic vehicle until it sees
// you break a rule: then it switches on the light bar and siren and follows the road you drove (your own
// trail, so it never cuts through a building), and you either pull over and take the challan, or run.
// Running adds a fine if they catch you; lose them and they keep an eye out for you for a while.
//
// The mode owns the jeeps (they drive in its traffic) and tells us how to see: los(ax, az, bx, bz) says
// whether a straight line between two points is clear of buildings, release(car) hands a jeep back to
// its traffic. Everything the player should hear about comes out of `events`.
import { VIOLATIONS } from './rules.js';
import { policeQuestion, OFFICER_REPLY } from './dialogues.js';

const SEE = 62;            // a patrol notices you this close (with a clear line of sight)
const STOP_IN = 9;         // seconds to pull over before it counts as running
const LOSE_AT = 170;       // metres of road between you and them: they've lost you
const HEAT = 120;          // seconds the patrols remember your plate after you got away
const GAP = 7;             // where the jeep stops behind you
const BACKUP = 2;          // run from a patrol and up to this many more join in over the radio
const BACKUP_R = 380;      // …from this far away
const SPACING = 9;         // metres between jeeps in the chase

// fines the police write on the spot: the camera fines where there is one, their own for the rest
// Drifting over the centre line or touching the footpath at the kerb isn't worth a challan: the patrol only
// stops you for real offences (the passenger still minds the rest).
export const POLICE_FINE = { red: 100, wrongway: 100, overspeed: 50, crash: 200, ped: 250, evade: 300 };
export const POLICE_TITLE = { ...Object.fromEntries(Object.entries(VIOLATIONS).map(([k, v]) => [k, v.title])), evade: 'Didn’t stop for the police', crash: 'Hit a vehicle' };

export const OFFICER = {
  pull: { ml: 'വണ്ടി സൈഡാക്ക്!', mg: 'Vandi side-aakku!', en: 'Pull over!' },
  fine: { ml: 'ലൈസൻസ് എടുക്ക്… ഫൈൻ അടച്ചിട്ട് പോ.', mg: 'License edukku… fine adachittu po.', en: 'Licence, please. Pay the fine and go.' },
  warn: { ml: 'ഇത്തവണ വിടുന്നു. ഇനി ആവർത്തിക്കരുത്.', mg: 'Ithavana vidunnu. Ini aavarthikkaruthu.', en: 'Letting you off this time. Don’t do it again.' },
  caught: { ml: 'ഓടിച്ചു രക്ഷപ്പെടാമെന്ന് കരുതിയോ?', mg: 'Odichu rakshappedaamennu karuthiyo?', en: 'Thought you could outrun us?' },
};

const SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>';

export class Police {
  // route(ax, az, bx, bz) → [{x, z}] along the roads, for backup jeeps coming from elsewhere in town
  constructor({ sound, los, release, say, cars, route }) {
    Object.assign(this, { sound, los, release, say, cars, route });
    this.trail = [];         // where you drove: { x, z, c (cumulative metres) }
    this.chase = null;
    this.heat = 0;
    this.warned = 0;         // the odd warning instead of a fine, once in a while
    this.events = [];
    this.t = 0;
    this.lookT = 0;
    this.el = document.createElement('div');
    this.el.className = 'police-banner';
    this.el.hidden = true;
    this.el.innerHTML = `<span class="pb-bar"><i></i><i></i></span><span class="pb-ic">${SHIELD}</span><span class="pb-tx"><small>Kerala Police</small><b></b><em></em></span><span class="pb-n"></span>`;
    document.body.appendChild(this.el);
  }

  get active() { return !!this.chase; }
  get chasing() { return this.chase?.car ?? null; }

  // a rule broken in front of a patrol? true when the police took it over (no camera fine then)
  witness(v, player) {
    if (!POLICE_FINE[v.type] || v.type === 'bump' || this.calm > 0) return false;
    const ch = this.chase;
    if (ch) {
      if (ch.stage !== 'booking' && !ch.items.some((i) => i.type === v.type)) ch.items.push({ type: v.type, detail: v.detail });
      return true;
    }
    const car = this.spot(player);
    if (!car) return false;
    this.start(car, player, [{ type: v.type, detail: v.detail }]);
    return true;
  }
  spot(player) {
    let best = null, bd = SEE;
    for (const c of this.cars()) {
      if (c.ext || c.towing) continue;
      const d = Math.hypot(c.pos.x - player.pos.x, c.pos.z - player.pos.z);
      if (d < bd && this.los(c.pos.x, c.pos.z, player.pos.x, player.pos.z)) { best = c; bd = d; }
    }
    return best;
  }
  start(car, player, items) {
    car.ext = true;
    car.speed = Math.max(car.speed, 4);
    // join the trail at the nearest point the jeep can see
    let ti = this.trail.length - 1, bd = Infinity;
    for (let k = this.trail.length - 1; k >= Math.max(0, this.trail.length - 80); k--) {
      const p = this.trail[k], d = Math.hypot(p.x - car.pos.x, p.z - car.pos.z);
      if (d < bd && (d < 12 || this.los(car.pos.x, car.pos.z, p.x, p.z))) { bd = d; ti = k; }
    }
    this.chase = { car, ti: Math.max(0, ti), items, stage: 'pull', timer: STOP_IN, stoppedT: 0, evading: false, lostT: 0, t: 0, backups: [], callT: 0 };
    if (items.some((i) => i.type === 'evade')) this.chase.evading = true;   // they already know the plate: backup comes
    this.sirenOn();
    this.say?.(OFFICER.pull, 'Police');
    this.events.push({ type: 'start', items });
  }

  update(dt, player) {
    this.t += dt;
    this.record(player);
    if (this.heat > 0) this.heat -= dt;
    if (this.calm > 0) this.calm -= dt;
    const ch = this.chase;
    if (!ch) {
      // they remember the plate of an auto that ran
      if (this.heat > 0 && (this.lookT -= dt) <= 0) {
        this.lookT = 0.5;
        const car = this.spot(player);
        if (car) this.start(car, player, [{ type: 'evade' }]);
      }
      this.drawBanner(null);
      return;
    }
    ch.t += dt;
    const car = ch.car;
    // the jeeps in the chase, nearest you first, keep their distance from the one ahead
    let path = this.drive(ch, dt, player, GAP + (ch.lead ?? 0));
    if (ch.evading && ch.stage === 'pull' && (ch.callT -= dt) <= 0) { ch.callT = 2; this.callBackup(ch, player); }
    const all = [{ f: ch, path }];
    for (const b of ch.backups) {
      b.stage = ch.stage;
      all.push({ f: b, path: b.pts ? this.driveRoute(b, dt, player) : this.drive(b, dt, player, GAP + (b.lead ?? 0)) });
      this.flash(b.car, true);
    }
    all.sort((a, b) => a.path - b.path);
    // spacing only among the jeeps already on your trail (one still driving over from elsewhere doesn't count)
    let prev = null;
    for (const a of all) { if (a.f.pts) continue; a.f.lead = prev === null ? 0 : Math.max(0, prev + SPACING - GAP); prev = a.path; }
    path = all[0].path;   // the nearest jeep decides when you're caught or lost
    const still = Math.abs(player.speed) < 0.8;
    ch.stoppedT = still ? ch.stoppedT + dt : 0;
    this.flash(car, true);
    this.sirenUpdate(car, player);
    if (ch.stage === 'pull') {
      ch.timer -= dt;
      if (ch.timer <= 0 && !ch.evading) {
        ch.evading = true;
        if (!ch.items.some((i) => i.type === 'evade')) ch.items.push({ type: 'evade' });
        this.events.push({ type: 'evading' });
      }
      const near = path < GAP + 9;
      if ((near && ch.stoppedT > 1.1) || (ch.evading && path < GAP - 1 && Math.abs(player.speed) < 4)) this.book(ch);
      // lost: a long way back along the road, or out of sight for a while
      const sees = [ch, ...ch.backups].some((f) => Math.hypot(f.car.pos.x - player.pos.x, f.car.pos.z - player.pos.z) < 90 && this.los(f.car.pos.x, f.car.pos.z, player.pos.x, player.pos.z));
      ch.lostT = sees ? 0 : ch.lostT + dt;
      if (path > LOSE_AT || ch.lostT > 9) this.escaped(ch);
    } else if (ch.stage === 'booking') {
      ch.timer -= dt;
      if (Math.abs(player.speed) > 3) {   // drove off mid-challan
        ch.stage = 'pull'; ch.timer = 0; ch.evading = true;
        if (!ch.items.some((i) => i.type === 'evade')) ch.items.push({ type: 'evade' });
        this.events.push({ type: 'evading' });
      } else if (ch.timer <= 0) this.finish(ch);
    }
    this.drawBanner(ch, path);
  }

  // the jeep follows your trail; returns the road distance between it and you
  drive(ch, dt, player, gap = GAP) {
    const car = ch.car, tr = this.trail;
    if (!tr.length) return 0;
    while (ch.ti < tr.length - 1 && Math.hypot(tr[ch.ti].x - car.pos.x, tr[ch.ti].z - car.pos.z) < 2.5) ch.ti++;
    const tgt = tr[ch.ti], last = tr[tr.length - 1];
    const path = Math.hypot(tgt.x - car.pos.x, tgt.z - car.pos.z) + (last.c - tgt.c) + Math.hypot(player.pos.x - last.x, player.pos.z - last.z);
    let want;
    if (ch.stage === 'booking') want = 0;
    else if (path > 30) want = Math.min(21, Math.max(10, Math.abs(player.speed) + 5));
    else want = Math.max(0, Math.min(21, (path - gap) * 1.3));
    car.speed += Math.max(-11 * dt, Math.min(6.5 * dt, want - car.speed));
    let step = car.speed * dt;
    for (let guard = 0; step > 1e-3 && guard < 6; guard++) {
      const p = tr[ch.ti];
      const dx = p.x - car.pos.x, dz = p.z - car.pos.z, d = Math.hypot(dx, dz);
      if (d < 1e-3) { if (ch.ti < tr.length - 1) { ch.ti++; continue; } break; }
      const m = Math.min(step, d);
      car.pos.x += (dx / d) * m; car.pos.z += (dz / d) * m;
      step -= m;
      const want = Math.atan2(dx, dz);
      let dh = want - car.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      car.heading += dh * Math.min(1, dt * 7);
      if (m >= d - 1e-3 && ch.ti < tr.length - 1) ch.ti++;
    }
    car.mesh.position.set(car.pos.x, 0, car.pos.z);
    car.mesh.rotation.y = car.heading;
    for (const w of car.mesh.children) if (w.isMesh && w.userData.wheel) w.rotation.x += (car.speed * dt) / 0.38;
    return path;
  }
  record(player) {
    const tr = this.trail, p = player.pos, last = tr[tr.length - 1];
    if (last && Math.hypot(p.x - last.x, p.z - last.z) > 25) { tr.length = 0; if (this.chase) { this.chase.ti = 0; for (const b of this.chase.backups) b.ti = 0; } }   // a jump (tow, unstick): start a new trail
    const l = tr[tr.length - 1];
    if (!l || Math.hypot(p.x - l.x, p.z - l.z) > 2) tr.push({ x: p.x, z: p.z, c: l ? l.c + Math.hypot(p.x - l.x, p.z - l.z) : 0 });
    if (tr.length > 700) { tr.splice(0, 150); if (this.chase) for (const f of [this.chase, ...this.chase.backups]) f.ti = Math.max(0, f.ti - 150); }
  }

  book(ch) {
    ch.stage = 'booking';
    ch.timer = 3.2;
    const evaded = ch.items.some((i) => i.type === 'evade');
    // a single small thing, stopped straight away: sometimes just a warning
    ch.warning = !evaded && ch.items.length === 1 && this.warned < 2 && Math.random() < 0.3;
    if (ch.warning || !this.ask) { this.say?.(evaded ? OFFICER.caught : ch.warning ? OFFICER.warn : OFFICER.fine, 'Police'); return; }
    // the officer writes the challan and you answer: pay, or ask to be let off (it works now and then)
    const total = ch.items.reduce((s, i) => s + (POLICE_FINE[i.type] ?? 0), 0);
    const q = policeQuestion(evaded, total);
    ch.timer = 1e9;
    this.ask.ask({ key: 'police', urgent: true, who: 'Kerala Police', line: q.line, choices: q.choices, def: 0, time: 12,
      check: () => this.chase === ch && ch.stage === 'booking',
      onPick: (i) => {
        if (this.chase !== ch) return;
        const chance = evaded ? 0.05 : ch.items.length === 1 && this.warned < 3 ? 0.4 : 0.15;
        if (i === 1 && Math.random() < chance) { ch.warning = true; this.say?.(OFFICER_REPLY.forgiven, 'Police'); }
        else this.say?.(i === 1 ? OFFICER_REPLY.refused : OFFICER_REPLY.paid, 'Police');
        ch.timer = 1.4;
      } });
  }
  finish(ch) {
    const items = ch.items.map((i) => ({ ...i, title: POLICE_TITLE[i.type] ?? i.type, fine: POLICE_FINE[i.type] ?? 0 }));
    const total = ch.warning ? 0 : items.reduce((s, i) => s + i.fine, 0);
    if (ch.warning) this.warned++;
    this.events.push({ type: 'booked', items, total, warning: ch.warning });
    this.heat = 0;
    this.end();
  }
  escaped(ch) {
    this.heat = HEAT;
    this.events.push({ type: 'escaped', items: ch.items });
    this.end();
  }
  // the player rammed a patrol jeep
  rammed(car, player) {
    if (!car?.police || this.calm > 0) return;
    if (this.chase?.car === car) {
      if (!this.chase.items.some((i) => i.type === 'crash')) this.chase.items.push({ type: 'crash' });
      if (this.chase.stage === 'pull' && Math.abs(player.speed) < 5) this.book(this.chase);
    } else if (!this.chase && !car.ext) this.start(car, player, [{ type: 'crash' }]);
  }
  // you ran: the patrol radios it in, and jeeps near the road you're on come after you too. They join your
  // trail where they are (so they keep to the roads like the first one), ahead of it or behind.
  callBackup(ch, player) {
    if (ch.backups.length >= BACKUP || !this.trail.length) return;
    const tr = this.trail, from = Math.max(0, tr.length - 300);
    const cands = this.cars().filter((c) => !c.ext && !c.towing && c !== ch.car && Math.hypot(c.pos.x - player.pos.x, c.pos.z - player.pos.z) < BACKUP_R)
      .sort((a, b) => Math.hypot(a.pos.x - player.pos.x, a.pos.z - player.pos.z) - Math.hypot(b.pos.x - player.pos.x, b.pos.z - player.pos.z));
    for (const c of cands) {
      if (ch.backups.length >= BACKUP) break;
      let ti = -1, bd = 30;
      for (let k = tr.length - 1; k >= from; k--) { const d = Math.hypot(tr[k].x - c.pos.x, tr[k].z - c.pos.z); if (d < bd) { bd = d; ti = k; } }
      // on a road you drove: follow your trail. Elsewhere: drive the roads towards you, then take up the trail
      const b = { car: c, ti: Math.max(0, ti), stage: ch.stage, lead: 0, pts: null, routeT: 0 };
      if (ti < 0) { if (!this.route) continue; b.pts = []; b.pi = 0; }
      c.ext = true; c.speed = Math.max(c.speed, 6);
      ch.backups.push(b);
      this.events.push({ type: 'backup', n: ch.backups.length });
    }
  }
  // a backup jeep on its way: along the road route to where you are now (worked out again every couple of
  // seconds as you move), until it reaches the road you drove; returns its distance to you along the way
  driveRoute(b, dt, player) {
    const car = b.car, tr = this.trail;
    if ((b.routeT -= dt) <= 0) {
      b.routeT = 2;
      const r = this.route(car.pos.x, car.pos.z, player.pos.x, player.pos.z) ?? [];
      b.pts = [...r, { x: player.pos.x, z: player.pos.z }]; b.pi = 0;
    }
    // close to your trail (a recent stretch of it): follow it from here like the first jeep
    for (let k = tr.length - 1; k >= Math.max(0, tr.length - 60); k--) {
      if (Math.hypot(tr[k].x - car.pos.x, tr[k].z - car.pos.z) < 12) { b.pts = null; b.ti = k; return this.drive(b, dt, player, GAP + (b.lead ?? 0)); }
    }
    let left = 0;
    for (let k = b.pi; k < b.pts.length; k++) { const a = k === b.pi ? car.pos : b.pts[k - 1], q = b.pts[k]; left += Math.hypot(q.x - a.x, q.z - a.z); }
    const want = b.stage === 'booking' ? 0 : Math.min(19, Math.max(8, left * 0.4));
    car.speed += Math.max(-11 * dt, Math.min(6 * dt, want - car.speed));
    let step = car.speed * dt;
    for (let guard = 0; step > 1e-3 && guard < 6 && b.pi < b.pts.length; guard++) {
      const p = b.pts[b.pi], dx = p.x - car.pos.x, dz = p.z - car.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.5) { b.pi++; continue; }
      const m = Math.min(step, d);
      car.pos.x += (dx / d) * m; car.pos.z += (dz / d) * m; step -= m;
      let dh = Math.atan2(dx, dz) - car.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      car.heading += dh * Math.min(1, dt * 6);
      if (m >= d - 1e-3) b.pi++;
    }
    car.mesh.position.set(car.pos.x, 0, car.pos.z);
    car.mesh.rotation.y = car.heading;
    for (const w of car.mesh.children) if (w.isMesh && w.userData.wheel) w.rotation.x += (car.speed * dt) / 0.38;
    return left + 40;   // still coming: never the one that catches or loses you
  }
  end() {
    const car = this.chase.car;
    for (const b of this.chase.backups) { this.flash(b.car, false); b.car.ext = false; this.release(b.car); }
    this.chase = null;
    this.flash(car, false);
    this.sirenOff();
    car.ext = false;
    this.release(car);
    this.drawBanner(null);
  }
  // the "leavemealone" cheat: drop any chase, forget the plate, and look the other way for a while
  leaveAlone(s = 90) { this.cancel(); this.calm = s; }
  // a reset that isn't the player's doing (mode switch, tow): forget the chase
  cancel() { if (this.chase) this.end(); this.heat = 0; this.trail.length = 0; }

  flash(car, on) {
    const bar = car.bar;
    if (!bar) return;
    const ph = Math.floor(this.t * 7) % 2;
    bar.red.emissiveIntensity = on ? (ph ? 5 : 0.3) : 0;
    bar.blue.emissiveIntensity = on ? (ph ? 0.3 : 5) : 0;
  }

  // ---------- siren: a rising and falling wail ----------
  sirenOn() {
    const ctx = this.sound?.ctx;
    if (!ctx || this.siren) return;
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(), p = ctx.createStereoPanner?.();
    o.type = 'sawtooth'; o2.type = 'square';
    f.type = 'lowpass'; f.frequency.value = 2400;
    g.gain.value = 0;
    o.connect(f); o2.connect(f); f.connect(g);
    if (p) { g.connect(p); p.connect(this.sound.master); } else g.connect(this.sound.master);
    o.start(); o2.start();
    this.siren = { o, o2, g, p };
  }
  sirenUpdate(car, player) {
    const s = this.siren, ctx = this.sound?.ctx;
    if (!s || !ctx) return;
    const now = ctx.currentTime;
    const wail = 0.5 + 0.5 * Math.sin(this.t * Math.PI * 2 * 0.32);
    s.o.frequency.setTargetAtTime(640 + wail * 620, now, 0.03);
    s.o2.frequency.setTargetAtTime((640 + wail * 620) * 1.005, now, 0.03);
    const sp = this.sound.spatial(car.pos.x, car.pos.z, player, 22);
    s.g.gain.setTargetAtTime(0.055 * sp.gain, now, 0.08);
    s.p?.pan.setTargetAtTime(sp.pan * 0.8, now, 0.08);
  }
  sirenOff() {
    const s = this.siren;
    if (!s) return;
    this.siren = null;
    try { s.g.gain.setTargetAtTime(0, this.sound.ctx.currentTime, 0.1); setTimeout(() => { s.o.stop(); s.o2.stop(); }, 600); } catch { /* already stopped */ }
  }

  drawBanner(ch, path = 0) {
    const el = this.el;
    if (!ch) { if (!el.hidden) { el.hidden = true; el.dataset.s = ''; } return; }
    el.hidden = false;
    let title, sub, n = '';
    if (ch.stage === 'booking') { title = ch.warning ? 'Just a warning this time' : 'Writing your challan'; sub = ch.items.map((i) => POLICE_TITLE[i.type]).join(' · '); }
    else if (ch.evading) { title = 'You didn’t stop'; sub = `Stop, or lose them · ${Math.round(path)} m behind`; }
    else { title = 'Pull over and stop'; sub = POLICE_TITLE[ch.items[0].type] ?? ''; n = `${Math.ceil(Math.max(0, ch.timer))}`; }
    const s = ch.stage === 'booking' ? 'book' : ch.evading ? 'run' : 'pull';
    if (el.dataset.s !== s) el.dataset.s = s;
    const b = el.querySelector('b'), em = el.querySelector('em'), nn = el.querySelector('.pb-n');
    if (b.textContent !== title) b.textContent = title;
    if (em.textContent !== sub) em.textContent = sub;
    if (nn.textContent !== n) nn.textContent = n;
  }
}
