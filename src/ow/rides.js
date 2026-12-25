// Passengers in Open World: someone waves you down by the road, or walks up while you wait at a stand.
// The meter runs on real distance (the map is 1:1): ₹30 for the first 1.5 km, ₹15 a km after, +50% at night.
//
// Cases (hospital, train, chillara illa…) arrive in Phase 2. A ride already carries a `case` slot with
// start / update / end hooks, so new cases plug in here without touching the ride flow (C7).
import * as THREE from 'three';
import { makePerson } from '../models.js';
import { passengerName } from '../hud.js';
import { pick, ASK, THANKS, MEH, ANGRY, LATE, PAX_VIOLATION, paxQuestion, PAX_REPLY, changeQuestion, CHANGE_REPLY } from '../dialogues.js';

export const FARE = { base: 30, baseKm: 1.5, perKm: 15, night: 1.5 };
export const fareFor = (km, night) => Math.round((FARE.base + Math.max(0, km - FARE.baseKm) * FARE.perKm) * (night ? FARE.night : 1));
export const CASES = [];   // Phase 2: { id, weight, start(ride), update(ride, dt), end(ride) }

const L = (ml, mg, en) => ({ ml, mg, en });
const STAND_HELLO = [
  L('ചേട്ടാ, ഫ്രീ ആണോ?', 'Chetta, free aano?', 'Brother, are you free?'),
  L('ഓട്ടോ പോകുമോ?', 'Auto pokumo?', 'Will the auto go?'),
];
const WRONG_WAY = L('ചേട്ടാ, ഇതല്ല വഴി!', 'Chetta, ithalla vazhi!', "Brother, this isn't the way!");

export class Rides {
  constructor(scene, city, graph, player) {
    Object.assign(this, { scene, city, graph, player });
    this.state = 'idle'; this.timer = 4;
    this.events = [];
    this.ride = null;
    this.standT = 0;
    this.walkers = [];
    const beam = (c) => {
      const g = new THREE.Group();
      const b = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 60, 24, 1, true), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
      b.position.y = 30;
      const r = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.9, 40), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
      r.rotation.x = -Math.PI / 2; r.position.y = 0.15;
      g.add(b, r); g.visible = false; scene.add(g);
      return g;
    };
    this.beam = beam;   // main.js borrows it for the route marker
    this.pickBeam = beam('#2ea8ff');   // the same blue as the route to the passenger (fullmap ROUTE_COL)
    this.dropBeam = beam('#2fd36c');
  }
  get busy() { return this.state !== 'idle'; }
  get riding() { return this.state === 'riding'; }

  // a roadside spot on a routable road, some distance from p
  kerbSpot(p, dmin, dmax) {
    for (let k = 0; k < 24; k++) {
      const a = Math.random() * Math.PI * 2, d = dmin + Math.random() * (dmax - dmin);
      const n = this.city.nearestRoad(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, 50, (e) => e.r && e.rank >= 1);
      if (!n) continue;
      const s = n.seg, L2 = Math.hypot(s.bx - s.ax, s.bz - s.az) || 1;
      const nx = -(s.bz - s.az) / L2, nz = (s.bx - s.ax) / L2, side = Math.random() < 0.5 ? 1 : -1, off = n.e.half + (n.e.fp ? 1.3 : 0.9);
      const x = n.qx + nx * off * side, z = n.qz + nz * off * side;
      if (this.city.buildingAt(x, z) || this.city.inWater(x, z)) continue;
      const dd = Math.hypot(x - p.x, z - p.z);
      if (dd < dmin * 0.7 || dd > dmax * 1.3) continue;
      return { x, z, fx: -nx * side, fz: -nz * side, road: n.e.n };
    }
    return null;
  }
  chooseDest(from) {
    const pool = this.city.places.filter((p) => (p.kind === 'dest' || p.kind === 'stand' || (p.kind === 'chaya' && p.real)) && p.name);
    for (let k = 0; k < 60; k++) {
      const d = pool[Math.floor(Math.random() * pool.length)];
      const straight = Math.hypot(d.x - from.x, d.z - from.z);
      // a short hop across town: about 1 to 2 minutes of driving (players found 3-4 km trips dragged on)
      if (straight < 150 || straight > 480) continue;   // short city hops, under a minute or so: players found even 1 km trips long
      const r = this.graph.route(from.x, from.z, d.x, d.z);
      // and no trips that go the long way round the one-ways (unless nothing better turns up)
      if (!r || r.len < 200 || r.len > 650 || (k < 40 && r.len > straight * 1.6)) continue;
      return { place: d, route: r };
    }
    return null;
  }

  update(dt, t, ctx) {
    const pl = this.player, sp = Math.abs(pl.speed);
    this.updateWalkers(dt);
    if (this.state === 'idle') {
      // waiting at a stand: someone walks up after a short while
      const stand = this.city.places.find((p) => p.kind === 'stand' && Math.hypot(p.x - pl.pos.x, p.z - pl.pos.z) < 16);
      if (stand && sp < 0.8) { this.standT += dt; if (this.standT > 2.5) { this.standT = 0; this.fromStand(stand, ctx); } }
      else this.standT = 0;
      if (ctx.blocked) return;
      this.timer -= dt;
      if (this.timer <= 0) { this.timer = 6 + Math.random() * 8; this.offer(ctx); }
    } else if (this.state === 'offer') {
      this.ride.offerT -= dt;
      if (this.ride.offerT <= 0) { this.events.push({ type: 'offer-gone' }); this.clear(); }
    } else if (this.state === 'pickup') {
      const r = this.ride, d = Math.hypot(r.spot.x - pl.pos.x, r.spot.z - pl.pos.z);
      r.pax.anim?.hail?.(d < 60);
      if (d < 6 && sp < 1.5) this.askPax();
      if (d > 700) { this.events.push({ type: 'pax-left' }); this.clear(); }
    } else if (this.state === 'asking') {
      const r = this.ride, p = r.pax.group.position;
      r.pax.group.rotation.y = Math.atan2(pl.pos.x - p.x, pl.pos.z - p.z);
      if (Math.hypot(p.x - pl.pos.x, p.z - pl.pos.z) > 16) { this.ask?.cancel('pax'); this.state = 'pickup'; this.pickBeam.visible = true; }   // drove off: they wait
    } else if (this.state === 'boarding') {
      const r = this.ride; r.boardT -= dt;
      const seat = pl.m.body.localToWorld(pl.m.seat.clone());
      r.pax.group.position.lerpVectors(r.boardFrom, seat, Math.min(1, 1 - r.boardT / 1.1));
      if (r.boardT <= 0) this.seat();
    } else if (this.state === 'riding') {
      const r = this.ride;
      r.time += dt;
      r.km = Math.max(0, (pl.odo - r.odo0) / 1000);
      r.fare = r.fixed || fareFor(r.km, ctx.night) + (r.luggage ?? 0);
      r.case?.update?.(r, dt);
      const d = Math.hypot(r.dest.x - pl.pos.x, r.dest.z - pl.pos.z);
      r.left = d;
      // hard braking and rough roads cost the ride its stars
      if (pl.accel < -10.5 && sp > 4 && t - (r.brakeAt ?? -9) > 3) { r.brakeAt = t; r.rating -= 0.25; }
      if (d < 9 && sp < 1.5) this.arrive(ctx);
    }
  }
  offer(ctx) {
    const spot = this.kerbSpot(this.player.pos, 90, 320);
    if (!spot) return;
    const dest = this.chooseDest(spot);
    if (!dest) return;
    const pax = makePerson();
    pax.group.position.set(spot.x, 0.16, spot.z);
    pax.group.rotation.y = Math.atan2(spot.fx, spot.fz);
    const female = pax.female;
    const est = fareFor(dest.route.len / 1000, ctx.night);
    this.ride = { spot, dest: dest.place, route: dest.route, pax, name: passengerName(female), est, offerT: 14, rating: 5, time: 0, case: null };
    this.state = 'offer';
    this.events.push({ type: 'offer', ride: this.ride });
  }
  accept() {
    if (this.state !== 'offer') return;
    const r = this.ride;
    this.scene.add(r.pax.group);
    this.pickBeam.position.set(r.spot.x, 0, r.spot.z); this.pickBeam.visible = true;
    this.state = 'pickup';
    this.events.push({ type: 'accepted', ride: r });
  }
  decline() { if (this.state === 'offer') { this.clear(); this.timer = 8 + Math.random() * 6; } }
  fromStand(stand, ctx) {
    const dest = this.chooseDest(this.player.pos);
    if (!dest) return;
    const pax = makePerson();
    const side = this.player.m.body.localToWorld(new THREE.Vector3(2.2, 0, -0.4));
    pax.group.position.set(side.x, 0.16, side.z);
    this.scene.add(pax.group);
    this.ride = { spot: { x: side.x, z: side.z }, dest: dest.place, route: dest.route, pax, name: passengerName(pax.female), est: fareFor(dest.route.len / 1000, ctx.night), rating: 5, time: 0, stand: stand.name, case: null };
    this.events.push({ type: 'say', line: pick(STAND_HELLO), who: this.ride.name });
    this.state = 'pickup';
    setTimeout(() => { if (this.state === 'pickup' && this.ride?.stand) this.askPax(); }, 1600);
  }
  // before getting in they ask you something, and you answer with one of two replies
  askPax() {
    const r = this.ride;
    this.state = 'asking';
    this.pickBeam.visible = false;
    r.pax.anim?.hail?.(false);
    if (!this.ask) return this.agree({ kind: 'go' }, 0);
    const d = { name: r.dest.name, short: r.dest.name, shortMl: r.dest.name };
    const q = paxQuestion(d, r.est);
    this.ask.ask({ key: 'pax', who: `Passenger · ${r.name}`, line: q.line, choices: q.choices, def: q.def, time: 14,
      onPick: (i) => { if (this.state === 'asking' && this.ride === r) this.agree(q, i); } });
  }
  agree(q, i) {
    const r = this.ride;
    if ((q.kind === 'go' || q.kind === 'load') && i === 1) {
      // you said no: they walk off to find another auto
      const f = this.player.forward?.() ?? { x: 0, z: 1 };
      r.pax.anim?.walk?.(1.2);
      r.pax.group.rotation.y = Math.atan2(-f.x, -f.z);
      this.walkers.push({ p: r.pax, fx: -f.x, fz: -f.z, t: 6 });
      this.events.push({ type: 'say', line: pick(PAX_REPLY.declined), who: r.name });
      this.events.push({ type: 'refused', ride: r });
      r.pax = null;
      this.clear(); this.timer = 6 + Math.random() * 6;
      return;
    }
    if (q.kind === 'fixed') { if (i === 0) { r.fixed = q.deal; r.reply = PAX_REPLY.deal; } else r.reply = PAX_REPLY.meter; }
    if (q.kind === 'hurry') { r.hurry = i === 0; r.reply = i === 0 ? PAX_REPLY.hurry : PAX_REPLY.steady; }
    if (q.kind === 'load') { r.luggage = 20; r.reply = PAX_REPLY.load; }
    this.board();
  }
  board() {
    const r = this.ride;
    this.pickBeam.visible = false;
    r.boardT = 1.1; r.boardFrom = r.pax.group.position.clone();
    r.pax.anim?.hail?.(false); r.pax.anim?.walk?.(1.2);
    this.state = 'boarding';
  }
  seat() {
    const r = this.ride, pl = this.player;
    pl.m.body.add(r.pax.group);
    r.pax.group.userData.pax = true;
    r.pax.group.position.copy(pl.m.seat);
    r.pax.group.rotation.set(0, 0, 0);
    if (r.pax.anim) { r.pax.group.position.y = pl.m.seatY; r.pax.anim.sit(Math.random() < 0.5); }
    r.odo0 = pl.odo; r.km = 0; r.fare = fareFor(0, false); r.time = 0;
    r.eta = ((r.route.len / 7.5) * 1.35 + 20) * (r.hurry ? 0.72 : 1);
    const d = { name: r.dest.name, short: r.dest.name, shortMl: r.dest.name };
    this.dropBeam.position.set(r.dest.x, 0, r.dest.z); this.dropBeam.visible = true;
    this.state = 'riding';
    this.events.push({ type: 'board', ride: r });
    this.events.push({ type: 'say', line: r.reply ?? pick(ASK)(d), who: r.name });
  }
  // the ride's GPS route from where the auto is now
  reroute() { if (this.ride) this.ride.gps = this.graph.route(this.player.pos.x, this.player.pos.z, this.state === 'riding' ? this.ride.dest.x : this.ride.spot.x, this.state === 'riding' ? this.ride.dest.z : this.ride.spot.z); return this.ride?.gps; }
  crash(impact) {
    if (this.state !== 'riding') return;
    this.ride.rating -= impact > 6 ? 1.2 : 0.6;
    this.events.push({ type: 'say', line: PAX_VIOLATION.crash, who: this.ride.name });
  }
  // a rule broken with a passenger on board costs stars, as in the town
  violation(v) {
    if (this.state !== 'riding' || !this.ride) return;
    this.ride.rating -= v.hit ?? 0;
  }
  pothole(strength) {
    if (this.state !== 'riding' || strength < 0.4) return;
    this.ride.rating -= 0.3;
    if (Math.random() < 0.5) this.events.push({ type: 'say', line: PAX_VIOLATION.bump, who: this.ride.name });
  }
  arrive(ctx, quiet) {
    const r = this.ride;
    r.case?.end?.(r);
    const fare = Math.max(r.fare, fareFor(0, ctx.night));
    // sometimes they have no change and ask you to round it down
    if (!quiet && this.ask && !r.fixed && fare >= 40 && Math.random() < 0.3) {
      const q = changeQuestion(fare);
      this.state = 'paying';
      this.ask.ask({ key: 'pay', who: `Passenger · ${r.name}`, line: q.line, choices: q.choices, def: 0, time: 12,
        onPick: (i) => { if (this.ride === r) i === 0 ? this.payout(ctx, q.less, 0.5, CHANGE_REPLY.kind) : this.payout(ctx, fare, -0.5, CHANGE_REPLY.full); } });
      return;
    }
    this.payout(ctx, fare, 0);
  }
  payout(ctx, fare, rate, reply) {
    const r = this.ride, pl = this.player;
    const late = r.time > r.eta;
    if (late) r.rating -= 1;
    r.rating += rate;
    const rating = Math.max(1, Math.min(5, Math.round(r.rating * 2) / 2));
    let tip = reply ? 0 : rating >= 4.5 ? Math.round((5 + fare * 0.12 + Math.random() * 10) / 5) * 5 : rating >= 4 ? 5 : 0;
    if (tip && r.hurry && !late) tip = Math.max(20, tip * 2);   // you said you'd hurry, and you did
    const line = reply ?? (late ? LATE : rating >= 4.5 ? pick(THANKS) : rating >= 3 ? pick(MEH) : pick(ANGRY));
    // the passenger gets down on the kerb side and walks off
    r.pax.group.parent?.remove(r.pax.group);
    r.pax.group.userData.pax = false;
    const side = pl.m.body.localToWorld(new THREE.Vector3(1.4, 0, -0.5));
    r.pax.group.position.set(side.x, 0.16, side.z);
    r.pax.group.rotation.y = pl.heading + Math.PI / 2;
    this.scene.add(r.pax.group);
    r.pax.anim?.walk?.(1.2);
    this.walkers.push({ p: r.pax, fx: Math.sin(pl.heading + Math.PI / 2), fz: Math.cos(pl.heading + Math.PI / 2), t: 5 });
    r.pax = null;
    this.dropBeam.visible = false;
    this.events.push({ type: 'paid', fare, tip, rating, dest: r.dest.name, km: r.km, line, who: r.name });
    this.ride = null; this.state = 'idle'; this.timer = 5 + Math.random() * 6;
  }
  updateWalkers(dt) {
    for (const w of [...this.walkers]) {
      w.t -= dt;
      w.p.group.position.x += w.fx * dt * 1.3; w.p.group.position.z += w.fz * dt * 1.3;
      if (w.t <= 0) { this.scene.remove(w.p.group); this.walkers.splice(this.walkers.indexOf(w), 1); }
    }
  }
  clear() {
    const r = this.ride;
    if (r?.pax) { r.pax.group.parent?.remove(r.pax.group); }
    this.pickBeam.visible = false; this.dropBeam.visible = false;
    this.ride = null; this.state = 'idle';
  }
  // when the auto is towed or the player leaves: a passenger on board gets off and pays what's on the meter
  abandon(ctx) {
    if (this.state === 'riding' || this.state === 'paying') { this.ask?.cancel('pay'); this.ride.rating = 1; this.arrive(ctx, true); return; }
    this.ask?.cancel('pax');
    this.clear();
  }
}
export { WRONG_WAY };
