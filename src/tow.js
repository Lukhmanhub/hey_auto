// Towing between real drivers (a friends' stand in Standard, the shared city in Open World). Only players
// tow: there is no town driver to do it. A stopped auto's request goes to every driver in the room and stays
// open until one accepts; a driver who rejects it isn't asked again. The stopped driver can give up waiting
// at any time and have a mechanic patch the auto where it stands (the mode does that, not this file).
//
// It rides on the position updates the stand already sends 8 times a second (no server change):
//   stuck driver:  hq (pump | workshop), hx, hz, hn: where they need to go, while asking or being towed
//   helper:        tw: the id of the driver they are going to, or towing
// The stuck driver's game moves their own auto along the helper's track at rope length (the same way the town
// driver's tow does), and everyone else sees it through the normal position updates.
import * as THREE from 'three';

const ROPE = 5.5, TIE = 9, ARRIVE = 14, TOP = 7;   // TOP: the helper keeps it under ~25 km/h with an auto on the rope
const payFor = (m) => 50 + Math.round((m / 1000) * 15);

export class StandTow {
  // range: only drivers this close are asked and offered (a stand is one small town; the shared city is not)
  constructor(scene, mp, player, help, { range = Infinity } = {}) {
    Object.assign(this, { scene, mp, player, help, range });
    this.ask = null;            // I'm stuck: { kind, place, t, helper, tied, trail, gone }
    this.give = null;           // I'm helping: { id, name, tied, dist, place, lost }
    this.declined = new Set();   // requests I rejected: not offered again while that driver keeps asking
    this.events = [];
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.rope = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#d9c07a' }));
    this.rope.visible = false; this.rope.frustumCulled = false;
    scene.add(this.rope);
  }
  get towed() { return !!this.ask?.tied; }
  get active() { return !!this.ask || !!this.give; }
  name(id) { return this.mp.member(id)?.name ?? 'A driver'; }
  others() { return [...this.mp.remotes.values()].filter((r) => this.mp.fresh(r)); }
  near() { const p = this.player.pos; return this.others().filter((r) => Math.hypot(r.pos.x - p.x, r.pos.z - p.z) <= this.range); }

  // what this driver adds to their position update
  state() {
    if (this.ask) return { hq: this.ask.kind, hx: Math.round(this.ask.place.x), hz: Math.round(this.ask.place.z), hn: this.ask.place.name.slice(0, 40) };
    if (this.give) return { tw: this.give.id };
    return {};
  }

  // ---------- the stuck side ----------
  // returns false when there is no room to ask in (playing alone, offline) or no road to a pump or workshop
  request(kind) {
    if (!this.mp.active) return false;
    const n = this.help.nearest(kind);
    if (!n) return false;
    this.ask = { kind, place: n.place, t: 0, helper: null, tied: false, trail: [], gone: 0 };
    return true;
  }
  // how many drivers can see the request right now
  get asked() { return this.near().length; }
  // stop asking (the mode then sends the mechanic)
  giveUp() { const a = this.ask; this.ask = null; this.rope.visible = false; return a?.kind; }
  helperFor() { for (const r of this.others()) if (r.s.tw === this.mp.me.id) return r; return null; }

  updateAsk(dt) {
    const a = this.ask, pl = this.player;
    const r = a.helper ? this.mp.remotes.get(a.helper) : this.helperFor();
    if (!a.helper) {
      a.t += dt;   // how long the request has been open
      if (r) { a.helper = r.id; this.events.push({ type: 'coming', name: this.name(r.id) }); }
      return;
    }
    // the helper went quiet, left, or let go of the rope: the request is open to everyone again
    if (!r || !this.mp.fresh(r) || r.s.tw !== this.mp.me.id) {
      if ((a.gone += dt) > 3) { const name = this.name(a.helper); Object.assign(a, { helper: null, tied: false, trail: [], gone: 0 }); this.rope.visible = false; this.player.speed = 0; this.events.push({ type: 'left', name, kind: a.kind }); }
      return;
    }
    a.gone = 0;
    const h = r.pos;
    a.dist = Math.hypot(h.x - pl.pos.x, h.z - pl.pos.z);
    if (!a.tied) {
      if (a.dist < TIE) { a.tied = true; a.trail = [[pl.pos.x, pl.pos.z], [h.x, h.z]]; this.events.push({ type: 'tied', name: this.name(r.id), place: a.place }); }
      return;
    }
    // follow the helper's track at rope length, easing onto it (as the town driver's tow does)
    const last = a.trail.at(-1);
    if (Math.hypot(h.x - last[0], h.z - last[1]) > 0.25) a.trail.push([h.x, h.z]);
    if (a.trail.length > 800) a.trail.splice(0, a.trail.length - 800);
    let need = ROPE, k = a.trail.length - 1, q = [h.x, h.z];
    while (k > 0) {
      const b = a.trail[k - 1], L = Math.hypot(q[0] - b[0], q[1] - b[1]);
      if (L >= need) { q = [q[0] + (b[0] - q[0]) * (need / L), q[1] + (b[1] - q[1]) * (need / L)]; need = 0; break; }
      need -= L; q = b; k--;
    }
    const px = pl.pos.x, pz = pl.pos.z;
    if (need === 0) { const e = Math.min(1, dt * 10); pl.pos.x += (q[0] - pl.pos.x) * e; pl.pos.z += (q[1] - pl.pos.z) * e; }
    const mv = Math.hypot(pl.pos.x - px, pl.pos.z - pz);
    if (mv > 0.005) { let d = Math.atan2(h.x - pl.pos.x, h.z - pl.pos.z) - pl.heading; d = Math.atan2(Math.sin(d), Math.cos(d)); pl.heading += d * Math.min(1, dt * 4); }
    pl.speed += (mv / Math.max(dt, 1e-3) - pl.speed) * Math.min(1, dt * 5);
    pl.odo = (pl.odo ?? 0) + mv;
    this.drawRope(r.root, pl.pos, pl.heading);
    if (Math.hypot(pl.pos.x - a.place.x, pl.pos.z - a.place.z) < ARRIVE) {
      this.ask = null; pl.speed = 0; this.rope.visible = false;
      this.events.push({ type: 'arrived', name: this.name(r.id), place: a.place });
    }
  }

  // ---------- the helper side ----------
  // drivers on the stand whose auto has stopped and who nobody has gone for yet
  offers() {
    const taken = new Set(this.others().map((r) => r.s.tw).filter(Boolean));
    for (const id of this.declined) if (!this.mp.remotes.get(id)?.s.hq) this.declined.delete(id);   // they got help: a new breakdown is a new request
    return this.near().filter((r) => r.s.hq && !taken.has(r.id) && !this.declined.has(r.id))
      .map((r) => ({ id: r.id, name: this.name(r.id), kind: r.s.hq, place: r.s.hn || (r.s.hq === 'pump' ? 'a petrol pump' : 'a workshop'), dist: this.mp.distTo(r.id) }))
      .sort((a, b) => a.dist - b.dist);
  }
  accept(id) { this.give = { id, name: this.name(id), tied: false, dist: 0, place: null, lost: 0 }; this.declined.delete(id); }
  decline(id) { this.declined.add(id); }
  drop() { this.give = null; this.rope.visible = false; }

  updateGive(dt) {
    const g = this.give, pl = this.player, r = this.mp.remotes.get(g.id);
    if (r?.s.hx !== undefined && r.s.hq) g.place = { x: r.s.hx, z: r.s.hz, name: r.s.hn };
    const there = r && g.place && Math.hypot(r.pos.x - g.place.x, r.pos.z - g.place.z) < ARRIVE + 6;
    // they stopped asking: either we got them there, or they found other help
    if (!r || !this.mp.fresh(r) || !r.s.hq) {
      if ((g.lost += dt) < 1.2) return;
      this.give = null; this.rope.visible = false;
      if (g.tied && there) this.events.push({ type: 'paid', name: g.name, pay: payFor(g.dist), place: g.place });
      else this.events.push({ type: 'cancelled', name: g.name });
      return;
    }
    g.lost = 0;
    // someone else got there first
    if (!g.tied && this.others().some((o) => o.id !== g.id && o.s.tw === g.id)) { this.give = null; this.events.push({ type: 'taken', name: g.name }); return; }
    const d = Math.hypot(r.pos.x - pl.pos.x, r.pos.z - pl.pos.z);
    g.far = d;
    if (!g.tied && d < TIE) { g.tied = true; this.events.push({ type: 'hooked', name: g.name, place: g.place }); }
    if (g.tied) {
      if (pl.speed > TOP) pl.speed = Math.max(TOP, pl.speed - 8 * dt);
      g.dist += Math.abs(pl.speed) * dt;
      g.left = g.place ? Math.hypot(pl.pos.x - g.place.x, pl.pos.z - g.place.z) : 0;
      this.drawRope(r.root, pl.pos, pl.heading, true);
    }
  }

  update(dt) {
    if (this.ask) this.updateAsk(dt);
    if (this.give) this.updateGive(dt);
    if (!this.towed && !this.give?.tied) this.rope.visible = false;
  }
  // rope from the front of the towed auto to the back of the one pulling
  drawRope(other, pos, heading, iPull = false) {
    const p = this.rope.geometry.attributes.position, oh = other.rotation.y;
    if (iPull) { p.setXYZ(0, pos.x - Math.sin(heading) * 1.3, 0.55, pos.z - Math.cos(heading) * 1.3); p.setXYZ(1, other.position.x + Math.sin(oh) * 1.3, 0.55, other.position.z + Math.cos(oh) * 1.3); }
    else { p.setXYZ(0, other.position.x - Math.sin(oh) * 1.3, 0.55, other.position.z - Math.cos(oh) * 1.3); p.setXYZ(1, pos.x + Math.sin(heading) * 1.3, 0.55, pos.z + Math.cos(heading) * 1.3); }
    p.needsUpdate = true;
    this.rope.visible = true;
  }
}
