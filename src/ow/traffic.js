// AI traffic for Open World: autos, cars, scooters, buses and tempos on the real road graph.
// They keep left, follow whoever is in front (you included), take turns through junctions, and only exist
// within a few hundred metres of the player, so the whole city costs the same as one neighbourhood.
import * as THREE from 'three';
import { carGeometry, busGeometry, scooterGeometry, autoGeometry, tempoGeometry, goodsAutoGeometry, vcMat, autoBackDecals, AUTO_NAMES, randomPlate, AUTO_AD_COUNT, vehicleAds, policeGeometry, policeExtras, tuktukReady, tukTrafficAuto, tukBackDecals } from '../models.js';
import { vehicleLights } from '../traffic.js';
import { mulberry32 } from '../config.js';

const TYPES = {
  car: { halfLen: 2.0, halfW: 0.9, max: 12.5, accel: 3.0 },
  auto: { halfLen: 1.4, halfW: 0.72, max: 10, accel: 2.4 },
  bus: { halfLen: 5.1, halfW: 1.3, max: 10.5, accel: 1.6 },
  scooter: { halfLen: 0.9, halfW: 0.45, max: 12, accel: 3.6 },
  tempo: { halfLen: 2.6, halfW: 1.0, max: 9.5, accel: 2.0 },
  goods: { halfLen: 1.6, halfW: 0.75, max: 8.5, accel: 2.0 },
  police: { halfLen: 1.95, halfW: 0.85, max: 11, accel: 3.0 },
};
const MIX = ['auto', 'auto', 'auto', 'auto', 'car', 'car', 'car', 'scooter', 'scooter', 'scooter', 'bus', 'tempo', 'goods', 'police'];
const CAR_COLORS = ['#f5f5f5', '#c0c4c8', '#b71c1c', '#1e3a6e', '#232323', '#7a8b99', '#e0d6c2', '#f5f5f5'];
const AUTO_COLORS = [['#f4c20d', '#151515'], ['#f4c20d', '#151515'], ['#2e7d32', '#f4c20d']];
const SCOOTER = [['#c62828', '#9ec5e8'], ['#1565c0', '#f5f5f5'], ['#f5f5f5', '#b0473f'], ['#212121', '#e8d28e'], ['#00897b', '#f5f5f5']];
const BUSES = [['#b71c1c', '#f2c200', true], ['#1e88e5', '#fdd835', false], ['#8e24aa', '#ffffff', false], ['#00897b', '#ffeb3b', false]];
const SPAWN_MIN = 110, SPAWN_MAX = 380, DESPAWN = 460;

export class OWTraffic {
  constructor(scene, graph, { count = 50 } = {}) {
    this.scene = scene; this.graph = graph; this.city = graph.city;
    this.count = count;
    this.cars = [];
    this.r = mulberry32(4242);
    this.res = new Map();   // junction node → the car crossing it
    this.grid = new Map();
    this.density = 1;       // the city's traffic level (rush hour, events) multiplies the car count
    this.helper = null;
  }
  get target() { return Math.round(this.count * this.density); }

  pickType() { return MIX[Math.floor(this.r() * MIX.length)]; }
  canUse(type, e) {
    if (type === 'bus' || type === 'tempo') return e.rank >= 3;
    if (type === 'car' || type === 'police') return e.rank >= 1;
    return true;
  }
  makeMesh(type) {
    const r = this.r;
    let geo, cols;
    if (type === 'car') geo = carGeometry(CAR_COLORS[Math.floor(r() * CAR_COLORS.length)]);
    else if (type === 'auto') { cols = AUTO_COLORS[Math.floor(r() * AUTO_COLORS.length)]; geo = autoGeometry(...cols); }
    else if (type === 'scooter') { const [a, b] = SCOOTER[Math.floor(r() * SCOOTER.length)]; geo = scooterGeometry(a, b); }
    else if (type === 'tempo') geo = tempoGeometry(r() < 0.5 ? '#1565c0' : '#c62828');
    else if (type === 'goods') geo = goodsAutoGeometry();
    else if (type === 'police') geo = policeGeometry();
    else { const [a, b, k] = BUSES[Math.floor(r() * BUSES.length)]; geo = busGeometry(a, b, k); }
    const tuk = type === 'auto' && tuktukReady();
    const m = tuk ? tukTrafficAuto(...cols) : new THREE.Mesh(geo, vcMat);
    m.castShadow = true;
    if (type === 'auto') { const d = autoBackDecals(AUTO_NAMES[Math.floor(r() * AUTO_NAMES.length)], randomPlate(r), Math.random() < 0.9 ? Math.floor(Math.random() * AUTO_AD_COUNT) : null); m.add(tuk ? tukBackDecals(d) : d); }
    if (type === 'police') { const x = policeExtras(); m.add(x); m.userData.bar = x.userData.bar; }
    const ads = vehicleAds(type === 'bus' ? 'busOpen' : type); if (ads) m.add(ads);
    m.add(vehicleLights({ type, halfLen: TYPES[type].halfLen }));
    return m;
  }

  // a new vehicle on a random routable road some way from the player, ideally out of sight
  spawn(player, type = this.pickType(), opts = {}) {
    const g = this.graph;
    let e = opts.edge, s = opts.s ?? 0, dir = opts.dir ?? 1;
    if (!e) {
      for (let tries = 0; tries < 30 && !e; tries++) {
        const cand = this.nearEdge(player.pos, SPAWN_MIN, SPAWN_MAX);
        if (!cand || !this.canUse(type, cand)) continue;
        e = cand;
      }
      if (!e) return null;
      dir = e.o ? 1 : this.r() < 0.5 ? 1 : -1;
      s = this.r() * e.len;
    }
    const T = TYPES[type];
    const c = {
      type, ...T, e, s, dir, speed: T.max * 0.6, mesh: this.makeMesh(type), pos: new THREE.Vector3(), heading: 0,
      cruise: T.max * (0.75 + this.r() * 0.3), lane: 0, stopT: 0, honkCd: 0, wait: 0, id: Math.floor(this.r() * 1e9), fresh: true,
    };
    if (type === 'police') { c.police = true; c.bar = c.mesh.userData.bar; }
    this.place(c);
    // don't drop it onto something else
    for (const o of this.cars) if (Math.hypot(o.pos.x - c.pos.x, o.pos.z - c.pos.z) < o.halfLen + c.halfLen + 2) return null;
    if (Math.hypot(player.pos.x - c.pos.x, player.pos.z - c.pos.z) < 10) return null;
    this.scene.add(c.mesh);
    this.cars.push(c);
    return c;
  }
  // a random routable edge with a point between dmin and dmax from p
  nearEdge(p, dmin, dmax) {
    const a = this.r() * Math.PI * 2, d = dmin + this.r() * (dmax - dmin);
    const n = this.city.nearestRoad(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, 60, (e) => e.r);
    if (!n) return null;
    const dd = Math.hypot(n.qx - p.x, n.qz - p.z);
    return dd >= dmin * 0.8 ? n.e : null;
  }
  remove(c) {
    this.scene.remove(c.mesh);
    for (const [n, who] of this.res) if (who === c) this.res.delete(n);
    this.cars.splice(this.cars.indexOf(c), 1);
  }
  laneOffset(c) {
    // Kerala keeps left: two-way roads put each direction in its own lane; one-ways run a touch left of centre
    const e = c.e;
    return e.o ? Math.min(1.2, e.half * 0.3) : Math.min(e.half * 0.5, 1.9);
  }
  place(c) {
    const p = this.graph.at(c.e, c.s, c.dir, this._p ?? (this._p = {}));
    const off = this.laneOffset(c) + (c.lane ?? 0);
    // left of travel = (tz, -tx) with x east, z south
    c.pos.set(p.x + p.tz * off, 0, p.z - p.tx * off);
    const want = Math.atan2(p.tx, p.tz);
    let d = want - c.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
    c.heading += c.fresh || Math.abs(d) > 1.2 ? d : d * 0.35;   // ease round bends
    c.fresh = false;
    c.mesh.position.copy(c.pos);
    c.mesh.rotation.y = c.heading;
    c.endNode = c.dir > 0 ? c.e.b : c.e.a;
  }

  update(dt, player, events, t = 0) {
    this.time = t;
    // keep the count up around the player, drop the far ones (never a jeep that's chasing you)
    for (const c of [...this.cars]) if (!c.keep && !c.ext && Math.hypot(c.pos.x - player.pos.x, c.pos.z - player.pos.z) > DESPAWN) this.remove(c);
    for (let k = 0; k < 3 && this.cars.length < this.target; k++) this.spawn(player);
    // spatial hash for following
    this.grid.clear();
    for (const c of this.cars) { const k = `${Math.floor(c.pos.x / 24)},${Math.floor(c.pos.z / 24)}`; let l = this.grid.get(k); if (!l) this.grid.set(k, (l = [])); l.push(c); }
    for (const c of this.cars) {
      if (c.towing || c.ext) continue;   // the tow helper (help module) and a chasing jeep (police) drive themselves
      this.drive(c, dt, player, events);
    }
  }
  near(x, z, fn) {
    const i0 = Math.floor(x / 24), j0 = Math.floor(z / 24);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) for (const o of this.grid.get(`${i},${j}`) ?? []) fn(o);
  }
  drive(c, dt, player, events) {
    const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
    // the gap to whatever is ahead in our lane
    let gap = 99, ahead = null;
    const check = (ox, oz, ohl, ohw, oh, who) => {
      const dx = ox - c.pos.x, dz = oz - c.pos.z;
      const along = dx * fx + dz * fz;
      if (along <= 0 || along > 30) return;
      const lat = Math.abs(dx * fz - dz * fx);
      if (lat > c.halfW + ohw + 0.35) return;
      // oncoming traffic in its own lane doesn't count
      if (who !== 'player' && Math.cos(oh - c.heading) < -0.3 && lat > 0.9) return;
      const g = along - c.halfLen - ohl;
      if (g < gap) { gap = g; ahead = who; }
    };
    this.near(c.pos.x, c.pos.z, (o) => { if (o !== c) check(o.pos.x, o.pos.z, o.halfLen, o.halfW, o.heading, o); });
    check(player.pos.x, player.pos.z, 1.4, 0.75, player.heading, 'player');
    // junctions: one vehicle crosses at a time, others hold back a few metres short
    const toEnd = c.e.len - c.s;
    let hold = false;
    const deg = this.city.deg[c.endNode];
    const sig = this.law?.at.get(c.endNode);
    let redStop = false;
    if (sig && toEnd > sig.half + 0.5) {
      // a signal: stop at the line on red, and on amber unless it's too late to stop
      const st = this.law.state(sig, c.e, this.time), stopAt = toEnd - sig.half - 3;
      if (st === 'R' || (st === 'Y' && stopAt > c.speed * 1.1)) redStop = true;
      if (redStop) c.redGap = Math.max(0, stopAt);
    }
    if (deg >= 3 && !sig && toEnd < this.city.nodeHalf[c.endNode] + 7) {
      const who = this.res.get(c.endNode);
      if (!who || who === c || who.wait > 5 || who.ext || !this.cars.includes(who)) { this.res.set(c.endNode, c); c.resNode = c.endNode; c.resT = 0; }
      else hold = true;
    }
    if (c.resNode !== undefined && c.resNode !== c.endNode) {
      // released once we're clear of the junction on the next road
      if ((c.resT = (c.resT ?? 0) + dt) > 0.4 && c.s > this.city.nodeHalf[c.resNode] + 3) { if (this.res.get(c.resNode) === c) this.res.delete(c.resNode); c.resNode = undefined; }
    }
    // speed: cruise, slower on small lanes, slow for the turn, stop for the car in front
    let want = c.cruise * (c.e.rank <= 1 ? 0.6 : c.e.rank === 2 ? 0.8 : 1) * (this.slow ?? 1);
    if (deg >= 3 && toEnd < 18) want = Math.min(want, 4 + toEnd * 0.35);
    if (hold) want = Math.min(want, Math.max(0, (toEnd - this.city.nodeHalf[c.endNode] - 4) * 0.8));
    if (redStop) want = Math.min(want, Math.max(0, c.redGap * 0.8 - 0.4));
    if (gap < 99) want = Math.min(want, Math.max(0, (gap - 2.2) * 0.9));
    if (c.stopT > 0) { c.stopT -= dt; want = 0; }
    const acc = want > c.speed ? c.accel : -9;
    c.speed = Math.max(0, Math.min(want > c.speed ? want : c.speed, c.speed + acc * dt));
    if (want < c.speed) c.speed = Math.max(want, c.speed - 9 * dt);
    c.wait = c.speed < 0.3 ? c.wait + dt : 0;
    // stuck behind the player: honk
    c.honkCd -= dt;
    if (ahead === 'player' && c.wait > 2.5 && c.honkCd <= 0) { events.push({ type: 'honk', car: c }); c.honkCd = 4 + this.r() * 4; }
    // a long wait behind someone who isn't moving: squeeze past on the right
    c.lane += ((c.wait > 7 && ahead && ahead !== 'player' ? -1.6 : 0) - c.lane) * Math.min(1, dt * 1.5);
    // advance; at the end of the edge pick where to go next
    c.s += c.speed * dt;
    let guard = 0;
    while (c.s >= c.e.len && guard++ < 4) {
      const over = c.s - c.e.len;
      const nx = this.graph.next(c.endNode, c.e, this.r, (e) => this.canUse(c.type, e));
      if (!nx) { c.dir = -c.dir; c.s = 0; break; }
      c.e = nx.e; c.dir = nx.dir; c.s = over;
    }
    this.place(c);
    for (const w of c.mesh.children) if (w.isMesh && w.userData.wheel) w.rotation.x += (c.speed * dt) / 0.3;
  }
  // back on the road after the police drove it somewhere: the nearest road, the way it's facing
  rejoin(c) {
    const n = this.city.nearestRoad(c.pos.x, c.pos.z, 40, (e) => e.r && this.canUse(c.type, e));
    if (!n) { this.remove(c); return; }
    const s = n.seg, L = s.len || 1, fwd = (Math.sin(c.heading) * (s.bx - s.ax) + Math.cos(c.heading) * (s.bz - s.az)) / L >= 0;
    c.e = n.e; c.dir = n.e.o || fwd ? 1 : -1;
    c.s = c.dir > 0 ? n.along : n.e.len - n.along;
    c.lane = 0; c.wait = 0; c.stopT = 1.5; c.fresh = true;
    for (const [k, who] of this.res) if (who === c) this.res.delete(k);
    c.resNode = undefined;
    this.place(c);
  }
  // round bodies the player bumps into
  collidePlayer(player, events) {
    const p = player.pos;
    for (const c of this.cars) {
      const dx = p.x - c.pos.x, dz = p.z - c.pos.z;
      if (Math.abs(dx) > 7 || Math.abs(dz) > 7) continue;
      // the vehicle as a short capsule along its heading
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      const along = Math.max(-(c.halfLen - c.halfW), Math.min(c.halfLen - c.halfW, dx * fx + dz * fz));
      const qx = c.pos.x + fx * along, qz = c.pos.z + fz * along;
      const ex = p.x - qx, ez = p.z - qz, d = Math.hypot(ex, ez), R = c.halfW + 0.85;
      if (d >= R || d < 1e-5) continue;
      const nx = ex / d, nz = ez / d;
      p.x += nx * (R - d); p.z += nz * (R - d);
      const pf = player.forward();
      const impact = Math.abs(player.speed * (pf.x * nx + pf.z * nz)) + c.speed * 0.4;
      player.speed *= 0.55;
      c.speed *= 0.3;
      if (impact > 2.5 && !(c.hitCd > 0)) { c.hitCd = 1.5; c.stopT = 2.5 + this.r() * 2; events.push({ type: 'crash', car: c, impact }); }
    }
  }
  tick(dt) { for (const c of this.cars) if (c.hitCd > 0) c.hitCd -= dt; }
}
