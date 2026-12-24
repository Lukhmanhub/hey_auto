import * as THREE from 'three';
import { N, B, LANE, gx, edgeAllowed, mulberry32 } from './config.js';
import {
  carGeometry, busGeometry, scooterGeometry, autoGeometry, vcMat, autoBackDecals, AUTO_NAMES, randomPlate, AUTO_AD_COUNT, vehicleAds,
  busDecals, BUS_NAMES, conductorGeometry, elephantGeometry, cowGeometry, fishCycleGeometry, ambassadorGeometry,
  tempoGeometry, goodsAutoGeometry, tuktukReady, tukTrafficAuto, tukBackDecals, schoolVanGeometry, jeepGeometry, miniGeometry, benzGeometry, vcPaint, policeGeometry, policeExtras,
} from './models.js';
import { roadInfo } from './rules.js';
import { PARTIES } from './prints.js';

const TURN_IN = 6;      // lanes stop this far from a junction centre; the turn curve fills the gap
const STOP_LINE = 8.9;

const TYPES = {
  car: { halfLen: 2.0, halfW: 0.9, max: 12, accel: 3.2 },
  auto: { halfLen: 1.4, halfW: 0.72, max: 9, accel: 2.4 },
  bus: { halfLen: 5.1, halfW: 1.3, max: 9.5, accel: 1.7 },
  scooter: { halfLen: 0.9, halfW: 0.45, max: 11.5, accel: 3.8 },
  taxi: { halfLen: 2.2, halfW: 0.88, max: 11, accel: 2.6 },
  tempo: { halfLen: 2.6, halfW: 1.0, max: 9, accel: 2.0 },
  goods: { halfLen: 1.6, halfW: 0.75, max: 8, accel: 2.0 },
  van: { halfLen: 2.2, halfW: 0.9, max: 10, accel: 2.6 },
  fish: { halfLen: 0.9, halfW: 0.4, max: 4.2, accel: 1.5 },
  cow: { halfLen: 1.2, halfW: 0.5, max: 0.6, accel: 0.5 },
  jeep: { halfLen: 1.9, halfW: 0.85, max: 5, accel: 1.8 },
  police: { halfLen: 1.95, halfW: 0.85, max: 10.5, accel: 3.0 },
  elephant: { halfLen: 2.4, halfW: 1.1, max: 0.9, accel: 0.4 },
  // the rich kids: far too fast, straight through red lights
  // real figures: JCW Countryman 0–100 in 5.4 s, E-Class 0–100 in 6.2 s, both braking at ~1 g, both let
  // loose to 150 km/h (41.7 m/s)
  mini: { halfLen: 2.22, halfW: 0.92, max: 41.7, accel: 5.1, brake: 10 },
  benz: { halfLen: 2.47, halfW: 0.94, max: 41.7, accel: 4.5, brake: 10.5 },
};
// each tears up and down its own long two-way road, end to end, all day, hartal or not
const RECKLESS = { mini: 5, benz: 'v5' };   // Marine Drive (row 5), Park Avenue (column 5)
const LOOK = 130;        // how far ahead a 150 km/h driver has to watch to stop in time
const PASS = 2 * LANE;   // sideways shift into the oncoming lane to overtake
const shuttle = (road) => {
  const ids = [...Array(N + 1).keys()];
  const at = typeof road === 'number' ? (i) => [i, road] : (i) => [+road.slice(1), i];
  return [...ids, ...ids.slice(1, -1).reverse()].map(at);
};
// which day events each type appears on (default: every day except hartal thins traffic out)
const ONLY = { jeep: 'election', elephant: 'festival' };
const CAR_COLORS = ['#f5f5f5', '#c0c4c8', '#b71c1c', '#1e3a6e', '#232323', '#7a8b99', '#e0d6c2', '#f5f5f5'];
const AUTO_COLORS = [['#f4c20d', '#151515'], ['#2e7d32', '#f4c20d'], ['#f4c20d', '#2e7d32']];
const SCOOTER = [['#c62828', '#9ec5e8'], ['#1565c0', '#f5f5f5'], ['#f5f5f5', '#b0473f'], ['#212121', '#e8d28e'], ['#00897b', '#f5f5f5']];
const BUSES = [['#b71c1c', '#f2c200', true], ['#1e88e5', '#fdd835', false], ['#8e24aa', '#ffffff', false], ['#00897b', '#ffeb3b', false]];

// Vehicle lights the way they really look at night: a small hot lamp with a soft halo, and a
// pool of light thrown onto the road ahead that fades with distance (no visible "beam" in clear air).
const HEAD = new THREE.MeshBasicMaterial({ color: '#2a2822' });
const TAIL = new THREE.MeshBasicMaterial({ color: '#400a08' });
function radial(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); stops.forEach(([o, col]) => g.addColorStop(o, col));
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
// pool texture: brightest just ahead of the lamps, long soft falloff, slightly wider than long-range
function poolTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const x = c.getContext('2d');
  const img = x.createImageData(128, 256);
  for (let y = 0; y < 256; y++) for (let i = 0; i < 128; i++) {
    const v = y / 255, u = (i - 64) / 64;                       // v: 0 at the bumper, 1 far ahead
    const width = 0.35 + v * 0.65;
    const lat = Math.max(0, 1 - (u / width) ** 2);
    const along = Math.pow(1 - v, 1.6) * Math.min(1, v * 6);    // ramps up off the bumper, fades out
    const a = Math.pow(lat, 1.5) * along;
    const k = (y * 128 + i) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = Math.round(a * 255);
  }
  x.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}
const HALO = new THREE.SpriteMaterial({ map: radial([[0, 'rgba(255,248,225,1)'], [0.18, 'rgba(255,236,190,0.55)'], [0.5, 'rgba(255,220,160,0.12)'], [1, 'rgba(255,220,160,0)']]), color: '#000', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: true });
const TAILHALO = new THREE.SpriteMaterial({ map: HALO.map, color: '#000', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: true });
const POOL = new THREE.MeshBasicMaterial({ map: poolTexture(), color: '#000', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4 });
const lightGeo = new THREE.BoxGeometry(0.22, 0.12, 0.04);
const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
export function vehicleLights(c, { pool: withPool = true } = {}) {
  const g = new THREE.Group();
  const front = { car: [0.56, 0.74], taxi: [0.55, 0.78], van: [0.6, 0.85], bus: [0.85, 0.9], tempo: [0.6, 1.0], jeep: [0.6, 1.0], scooter: [0, 1.1], auto: [0, 1.08], goods: [0, 1.08] }[c.type] ?? [0.5, 0.8];
  const z = c.halfLen + 0.02, [sx, y] = front;
  const two = sx > 0;
  for (const x of two ? [-sx, sx] : [0]) {
    const h = new THREE.Mesh(lightGeo, HEAD); h.position.set(x, y, z); g.add(h);
    const halo = new THREE.Sprite(HALO); halo.position.set(x, y, z + 0.08); halo.scale.setScalar(two ? 1.1 : 0.9); halo.userData.glow = true; g.add(halo);
  }
  // tail lights are always a pair, at the outer corners
  const tw = two ? sx : c.type === 'scooter' ? 0.12 : 0.5, ty = Math.min(y, 0.9);
  for (const tx of [-tw, tw]) {
    const t = new THREE.Mesh(lightGeo, TAIL); t.position.set(tx, ty, -z); g.add(t);
    const th = new THREE.Sprite(TAILHALO); th.position.set(tx, ty, -z - 0.06); th.scale.setScalar(0.5); th.userData.glow = true; g.add(th);
  }
  // light pool on the road: width/length depend on the vehicle; it starts at the bumper
  const pool = new THREE.Mesh(poolGeo, POOL);
  const len = c.type === 'scooter' ? 9 : c.type === 'auto' || c.type === 'goods' ? 10 : 14;
  pool.userData.glow = true;
  pool.scale.set(two ? sx * 2 + 2.6 : 2.6, 1, len); pool.position.set(0, 0.04, z); pool.rotation.y = Math.PI; pool.renderOrder = 2;
  if (withPool) g.add(pool);
  return g;
}

// the main roads carry the rush: Banerji Road, MG Road, Market Road · Broadway, Sahodaran Ayyappan Road, Rajaji Road
const CORR_V = new Set([3, 4, 6]), CORR_H = new Set([2, 3, 6]);
const corridor = (ai, aj, bi, bj) => (ai === bi ? CORR_V.has(ai) : CORR_H.has(aj));
const laneKey = (a, b) => `${a[0]},${a[1]}>${b[0]},${b[1]}`;
const KEEP = new Set(['police', 'elephant', 'jeep', 'cow', 'fish', 'mini', 'benz']);   // on the road whatever the hour
export { laneKey };
const neighbors = (i, j) => [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]].filter(([a, b]) => a >= 0 && a <= N && b >= 0 && b <= N);
const key = (n) => `${n[0]},${n[1]}`;

export class Traffic {
  constructor(scene, world, avoid) {
    this.scene = scene;
    this.cars = [];
    this.occ = new Map();
    this.signalAt = new Map(world.signals.map((s) => [`${s.i},${s.j}`, s]));
    this.r = mulberry32(77);
    this.closures = [];     // lanes partly shut: roadblocks, a bus at a stop, a procession
    this.extra = [];        // people on the carriageway (set by the crowd)
    this.stops = [];        // bus stops (set by the crowd)
    this.share = 1;
    // a Kochi rush: roughly two and a half times the old town traffic, most of it on the main roads
    const mix = [...Array(40).fill('car'), ...Array(36).fill('auto'), ...Array(30).fill('scooter'), ...Array(16).fill('bus'),
      ...Array(8).fill('taxi'), ...Array(7).fill('tempo'), ...Array(7).fill('goods'), ...Array(5).fill('van'), 'fish', 'fish', 'cow', 'cow', 'cow', 'jeep', 'jeep', 'police', 'police', 'police'];
    for (const type of mix) this.spawn(type, avoid);
    // scooter swarms: packs of four riding two abreast, weaving a little, sticking with their leader
    for (let n = 0; n < 14; n++) {
      const lead = this.spawn('scooter', avoid);
      if (!lead) continue;
      lead.slot = 0.45; lead.weave = this.r() * 6; lead.pack = [];
      for (let k = 1; k < 4; k++) { const f = this.spawn('scooter', null, { follow: lead, k }); if (f) lead.pack.push(f); }
    }
    // Pooram procession: elephants walk a fixed loop round the temple block, nose to tail
    const loop = [[2, 6], [3, 6], [3, 7], [2, 7]];
    ['#d81b60', '#1e88e5', '#f2c94c'].forEach((parasol, k) => this.spawn('elephant', null, { loop, k, parasol }));
    for (const [type, road] of Object.entries(RECKLESS)) this.spawn(type, null, { loop: shuttle(road), k: 0, reckless: true });
    this.all = this.cars;
    for (const c of this.all) { c.rk = this.r(); c.keep = KEEP.has(c.type) || !!c.reckless || !!c.loop; }
    this.setDay('normal');
  }

  setNight(n) {
    // halos and road pools only exist after dark: in daylight they're black and cost a draw call each
    const lit = n > 0.02;
    if (this && lit !== this.lit) { this.lit = lit;   // (Open World calls this with no traffic, for the shared lamp materials only)
      for (const c of this.all) c.mesh.traverse((o) => { if (o.userData.glow) o.visible = lit; }); }
    HEAD.color.setRGB(3 * n + 0.15, 2.8 * n + 0.14, 2.2 * n + 0.12);
    TAIL.color.setRGB(2.2 * n + 0.25, 0.08, 0.06);
    HALO.color.setRGB(1.6 * n, 1.5 * n, 1.3 * n);
    TAILHALO.color.setRGB(1.2 * n, 0.08 * n, 0.04 * n);
    POOL.color.setRGB(0.42 * n, 0.39 * n, 0.32 * n);
  }

  // Day events change who's on the road
  setDay(kind) {
    this.day = kind;
    const r = mulberry32(kind.length * 131);
    for (const c of this.all) {
      let on = !ONLY[c.type] || ONLY[c.type] === kind;
      if (c.reckless) { c.active = true; c.mesh.visible = true; continue; }
      if (kind === 'hartal' && !['cow', 'fish'].includes(c.type)) on = r() < 0.12;        // shutters down, roads empty
      if (kind === 'monsoon' && c.type === 'fish') on = false;
      c.dayOn = on;
    }
    this.reconcile(true);
    this.occ.clear();
  }
  // how busy the hour is (0..1): vehicles join or leave the roads only out of the player's sight
  setShare(s) { this.share = s; }
  reconcile(force, player) {
    let changed = false;
    for (const c of this.all) {
      const want = c.dayOn !== false && (c.keep || c.rk < this.share);
      if (want === c.active) continue;
      if (!force && player && (c.pos.distanceTo(player.pos) < 170 || c.ext)) continue;
      c.active = want; c.mesh.visible = want; changed = true;
      if (!want) { this.occ.get(key(c.b))?.delete(c); this.endDwell(c); c.passing = null; c.side = 0; this.scene.remove(c.mesh); }
    }
    if (changed || force) this.cars = this.all.filter((c) => c.active);
  }
  endDwell(c) {
    if (c.closure) { const k = this.closures.indexOf(c.closure); if (k >= 0) this.closures.splice(k, 1); c.closure = null; }
    c.dwell = 0;
  }

  spawn(type, avoid, opts = {}) {
    const r = this.r;
    const c = { type, ...TYPES[type], speed: 0, wait: 0, honkCd: 0, blockedByPlayer: 0, pos: new THREE.Vector3(), heading: 0, timer: r() * 8 };
    for (let tries = 0; tries < 80; tries++) {
      if (opts.follow) {
        const L = opts.follow;
        this.setLane(c, L.a, L.b);
        c.s = Math.max(0, L.s - Math.ceil(opts.k / 2) * 2.6 - (opts.k % 2 ? 0 : 1.2));
        c.leader = L; c.slot = opts.k % 2 ? -0.45 : 0.45; c.weave = r() * 6;
      } else if (opts.loop) {
        c.loop = opts.loop; c.li = 0;
        this.setLane(c, opts.loop[0], opts.loop[1]);
        c.s = opts.reckless ? 10 : c.laneLen - 6 - opts.k * 6.5;
        if (opts.reckless) c.reckless = true;
      } else {
        const ai = Math.floor(r() * (N + 1)), aj = Math.floor(r() * (N + 1));
        const nb = neighbors(ai, aj).filter(([bi, bj]) => edgeAllowed(ai, aj, bi, bj));
        if (!nb.length) continue;
        const [bi, bj] = nb[Math.floor(r() * nb.length)];
        if (!corridor(ai, aj, bi, bj) && r() > 0.15) continue;
        this.setLane(c, [ai, aj], [bi, bj]);
        c.s = 3 + r() * (c.laneLen - 14);
      }
      this.place(c);
      if (!opts.loop && !opts.follow && avoid && c.pos.distanceTo(avoid) < 30) continue;
      if (!opts.loop && !opts.follow && this.cars.some((o) => o.pos.distanceTo(c.pos) < 8.5)) continue;
      let geo;
      if (type === 'car') geo = carGeometry(CAR_COLORS[Math.floor(r() * CAR_COLORS.length)]);
      else if (type === 'auto') { const [a, b] = AUTO_COLORS[Math.floor(r() * AUTO_COLORS.length)]; c.cols = [a, b]; geo = autoGeometry(a, b); }
      else if (type === 'scooter') { const [a, b] = SCOOTER[Math.floor(r() * SCOOTER.length)]; geo = scooterGeometry(a, b); }
      else if (type === 'taxi') geo = ambassadorGeometry(r() < 0.5 ? '#f4f1e8' : '#111111');
      else if (type === 'tempo') geo = tempoGeometry(r() < 0.5 ? '#1565c0' : '#c62828');
      else if (type === 'goods') geo = goodsAutoGeometry();
      else if (type === 'van') geo = schoolVanGeometry();
      else if (type === 'fish') geo = fishCycleGeometry();
      else if (type === 'cow') geo = cowGeometry(r() < 0.6 ? '#e8e2d6' : '#7a5232');
      else if (type === 'jeep') { c.party = PARTIES[Math.floor(r() * PARTIES.length)]; geo = jeepGeometry(c.party.col); }
      else if (type === 'elephant') geo = elephantGeometry(opts.parasol);
      else if (type === 'police') geo = policeGeometry();
      else if (type === 'mini') geo = miniGeometry();
      else if (type === 'benz') geo = benzGeometry();
      else { const [a, b, k] = BUSES[Math.floor(r() * BUSES.length)]; geo = busGeometry(a, b, k); c.gov = k; c.cols = [a, b]; }
      if (type === 'auto' && tuktukReady()) { c.mesh = tukTrafficAuto(...c.cols); c.tuk = true; }
      else c.mesh = new THREE.Mesh(geo, c.reckless ? vcPaint : vcMat);
      if (c.reckless) c.mesh.rotation.order = 'YXZ';   // heading last, so pitch and roll stay the car's own
      c.mesh.castShadow = true;
      if (!['cow', 'elephant', 'fish'].includes(type)) c.mesh.add(vehicleLights(c));
      if (type === 'police') { const x = policeExtras(); c.mesh.add(x); c.bar = x.userData.bar; c.police = true; }
      if (type === 'bus') {
        c.mesh.add(busDecals(c.gov ? 'കെ.ആർ.ടി.സി' : BUS_NAMES[Math.floor(r() * BUS_NAMES.length)], c.gov ? ['#f2c200', '#7a0a0a'] : [c.cols[1], c.cols[0]], c.gov));
        if (!c.gov) { const cd = new THREE.Mesh(conductorGeometry(), vcMat); cd.position.set(1.3, 0.2, 3.9); cd.rotation.y = Math.PI / 2; c.mesh.add(cd); }
      }
      if (type === 'auto') { const d = autoBackDecals(AUTO_NAMES[1 + Math.floor(r() * (AUTO_NAMES.length - 1))], randomPlate(r), Math.random() < 0.9 ? Math.floor(Math.random() * AUTO_AD_COUNT) : null); c.mesh.add(c.tuk ? tukBackDecals(d) : d); }
      { const ads = vehicleAds(type); if (ads) c.mesh.add(ads); }
      if (!c.reckless) c.max *= 0.85 + r() * 0.3;
      if (opts.follow) c.max = opts.follow.max * (0.97 + r() * 0.06);
      this.scene.add(c.mesh);
      this.cars.push(c);
      this.sync(c);
      return c;
    }
  }

  setLane(c, a, b) {
    c.a = a; c.b = b;
    const fx = Math.sign(b[0] - a[0]), fz = Math.sign(b[1] - a[1]);
    c.f = [fx, fz];
    const lx = fz, lz = -fx;                              // keep left
    c.start = [gx(a[0]) + fx * TURN_IN + lx * LANE, gx(a[1]) + fz * TURN_IN + lz * LANE];
    c.laneLen = B - 2 * TURN_IN;
    c.lk = laneKey(a, b);
    c.s = 0; c.state = 'lane'; c.next = null; c.passing = null;
    c.heading = Math.atan2(fx, fz);
  }

  chooseNext(c) {
    const L = c.leader;
    if (L && L.active !== false) {
      const same = (p, q) => p[0] === q[0] && p[1] === q[1];
      // leader still on our road and already decided, or mid-turn at our junction: follow its choice
      if (L.next && same(L.b, c.b) && (same(L.a, c.a) || L.state === 'turn')) { c.next = L.next; return; }
      // leader has already turned off our junction: take the same road it took
      if (same(L.a, c.b) && !same(L.b, c.a) && edgeAllowed(c.b[0], c.b[1], L.b[0], L.b[1])) { c.next = L.b; return; }
    }
    if (c.loop) { c.li = (c.li + 1) % c.loop.length; c.next = c.loop[(c.li + 1) % c.loop.length]; return; }
    const [bi, bj] = c.b;
    let opts = neighbors(bi, bj).filter((n) => !(n[0] === c.a[0] && n[1] === c.a[1]) && edgeAllowed(bi, bj, n[0], n[1]));
    if (!opts.length) opts = [c.a];
    // prefer going straight a little more often
    const straight = opts.find((n) => Math.sign(n[0] - bi) === c.f[0] && Math.sign(n[1] - bj) === c.f[1]);
    // most traffic keeps to the main roads, so that's where the queues build
    const main = opts.filter((n) => corridor(bi, bj, n[0], n[1]));
    if (main.length && this.r() < 0.85) { c.next = straight && main.includes(straight) && this.r() < 0.7 ? straight : main[Math.floor(this.r() * main.length)]; return; }
    c.next = straight && this.r() < 0.45 ? straight : opts[Math.floor(this.r() * opts.length)];
  }

  beginTurn(c) {
    const [bi, bj] = c.b, [ni, nj] = c.next;
    const f2x = Math.sign(ni - bi), f2z = Math.sign(nj - bj);
    const p0 = [c.start[0] + c.f[0] * c.laneLen, c.start[1] + c.f[1] * c.laneLen];
    const p2 = [gx(bi) + f2x * TURN_IN + f2z * LANE, gx(bj) + f2z * TURN_IN - f2x * LANE];
    let p1;
    if (f2x === -c.f[0] && f2z === -c.f[1]) p1 = [gx(bi) + c.f[0] * 4, gx(bj) + c.f[1] * 4];
    else p1 = c.f[0] ? [p2[0], p0[1]] : [p0[0], p2[1]];
    const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    c.turn = { p0, p1, p2, len: Math.max(1, (d(p0, p1) + d(p1, p2) + d(p0, p2)) / 2), t: 0, from: key(c.f) };
    c.state = 'turn';
    const k = key(c.b);
    if (!this.occ.has(k)) this.occ.set(k, new Set());
    this.occ.get(k).add(c);
  }

  endTurn(c) {
    this.occ.get(key(c.b))?.delete(c);
    this.setLane(c, c.b, c.next);
  }

  place(c) {
    if (c.state === 'lane') {
      c.pos.set(c.start[0] + c.f[0] * c.s, 0, c.start[1] + c.f[1] * c.s);
      c.heading = Math.atan2(c.f[0], c.f[1]);
      if (c.side) { c.pos.x -= Math.cos(c.heading) * c.side; c.pos.z += Math.sin(c.heading) * c.side; }   // out to the right to pass
    } else {
      const { p0, p1, p2, t } = c.turn, u = 1 - t;
      c.pos.set(u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], 0, u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]);
      const dx = 2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
      const dz = 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
      if (dx * dx + dz * dz > 1e-4) c.heading = Math.atan2(dx, dz);
      if (c.side) { c.pos.x -= Math.cos(c.heading) * c.side; c.pos.z += Math.sin(c.heading) * c.side; }
    }
  }

  sync(c) {
    c.mesh.position.copy(c.pos);
    if (c.slot !== undefined) {
      const off = c.slot + Math.sin((this.time ?? 0) * 0.8 + c.weave) * 0.22;
      c.mesh.position.x += Math.cos(c.heading) * off;    // (cos h, −sin h) is the rider's left
      c.mesh.position.z -= Math.sin(c.heading) * off;
    }
    c.mesh.rotation.y = c.heading;
    if (c.kick) {
      const a = this.kickAmount(c.kick);
      c.mesh.position.x += c.kick.x * a; c.mesh.position.z += c.kick.z * a;
      c.mesh.rotation.y += c.kick.yaw * a;
      c.mesh.rotation.z = c.kick.roll * a;
      if (c.kick.roll) c.mesh.position.y = Math.abs(Math.sin(c.kick.roll * a)) * 0.22;
    } else if (!c.reckless && c.mesh.rotation.z) { c.mesh.rotation.z = 0; c.mesh.position.y = 0; }
    if (c.reckless) {
      // squat under power, dive under braking, lean into a lane change
      c.mesh.rotation.x = Math.max(-0.045, Math.min(0.06, -(c.acc ?? 0) * 0.0055));
      c.mesh.rotation.z = Math.max(-0.05, Math.min(0.05, (c.sideV ?? 0) * 0.012));
    }
  }

  // a 150 km/h car going straight through whatever is in its lane: the victim is flung aside and spun
  // (a scooter goes over on its side), the rich car loses a little speed and carries on
  ram(c, o, dx, dz, fx, fz, events) {
    if (o.hitCd > 0 || o.type === 'elephant') return;
    const along = dx * fx + dz * fz, lat = dx * fz - dz * fx;
    if (Math.abs(along) > c.halfLen + o.halfLen * 0.7 || Math.abs(lat) > c.halfW + o.halfW * 0.85) return;
    const ofx = Math.sin(o.heading), ofz = Math.cos(o.heading);
    const impact = Math.abs(c.speed - o.speed * (ofx * fx + ofz * fz));
    if (impact < 4) return;
    const side = lat >= 0 ? 1 : -1, r = this.r;
    // pushed forward and slightly away from the side it was struck on
    // only a nudge: a short shove and a slight twist, nothing goes over
    const lx = fz, lz = -fx, mag = Math.min(0.9, 0.3 + impact * 0.015);
    const kx = (fx * 0.75 + lx * side * 0.65) * mag, kz = (fz * 0.75 + lz * side * 0.65) * mag;
    const light = o.type === 'scooter' || o.type === 'fish';
    o.kick = { x: kx, z: kz, yaw: side * (0.05 + r() * 0.1), roll: 0, t: 0 };
    o.hitCd = 8; o.argue = 7.5; o.ghost = 10; o.speed = 0;
    c.speed *= light ? 0.9 : 0.78;
    c.halt = 4.6;                 // skids to a stop, leans out to say his piece, then floors it again
    events.push({ type: 'richhit', rich: c, victim: o, impact });
  }
  kicked(o, dt) {
    const k = o.kick;
    k.t += dt;
    if (o.hitCd > 0) o.hitCd -= dt;
    if (k.t > 8.5) { o.kick = null; return; }
  }
  kickAmount(k) {
    if (k.t < 0.35) { const u = k.t / 0.35; return 1 - (1 - u) * (1 - u); }   // flung, decelerating
    if (k.t < 7) return 1;                                                     // sits there, wrecked
    return Math.max(0, 1 - (k.t - 7) / 1.5);                                   // limps back into the lane
  }

  // the rich kid's driving: flat out, only lifting to swing round at the end of the road
  drive(c, dt, oncoming, slowAhead, limit) {
    const rev = c.next && c.next[0] === c.a[0] && c.next[1] === c.a[1];
    const toEnd = c.state === 'lane' ? c.laneLen - c.s : Infinity;
    if (rev) limit(Math.sqrt(36 + 2 * c.brake * 0.75 * Math.max(0, toEnd - 2)));
    // no overtaking, no swerving: it holds its lane and goes through whatever is in it
    const want = 0, side = c.side ?? 0;
    const sv = Math.max(-5, Math.min(5, (want - side) * 4));
    c.sideV = sv;
    c.side = Math.abs(want - side) < 0.02 ? want : side + sv * dt;
  }

  canEnter(c, sig) {
    if (c.reckless) return true;               // daddy will sort out the challan
    if (sig) {
      const st = sig.state(c.f[0] ? 'x' : 'z', this.time);
      if (st === 'R') return false;
      if (st === 'Y' && c.speed < 4) return false;
    }
    const occ = this.occ.get(key(c.b));
    if (!occ || !occ.size || c.wait > 5) return true;
    const mine = key(c.f);
    for (const o of occ) {
      if (o.turn.from === mine) continue;
      if (sig && (o.f[0] !== 0) === (c.f[0] !== 0)) continue;   // same signal phase
      return false;
    }
    return true;
  }

  // can c pull out into the other lane to get past closure cl? (nothing coming, nobody already out there)
  passClear(c, cl, player) {
    const fx = Math.sin(c.heading), fz = Math.cos(c.heading), end = cl.s1 - c.s + 30 + Math.max(0, c.max - 6) * 2;
    const blocked = (x, z) => {
      const dx = x - c.pos.x, dz = z - c.pos.z, along = dx * fx + dz * fz;
      if (along < -4 || along > end) return false;
      return Math.abs(dx * fz - dz * fx + PASS) < 2.1;
    };
    for (const o of this.cars) if (o !== c && blocked(o.pos.x, o.pos.z)) return false;
    return !blocked(player.pos.x, player.pos.z);
  }

  update(dt, t, player, events) {
    this.time = t;
    this.recon = (this.recon ?? 0) - dt;
    if (this.recon <= 0) { this.recon = 1.5; this.reconcile(false, player); }
    this.jamCd = (this.jamCd ?? 0) - dt;
    for (const c of this.cars) {
      // a patrol jeep on a chase is driven by the police, not by the lanes
      if (c.ext) { if (c.state === 'turn') { this.occ.get(key(c.b))?.delete(c); c.state = 'lane'; } continue; }
      // deadlock breaker: a car stuck for a long time drives through other AI cars briefly
      if (c.speed < 0.2) c.stuck = (c.stuck ?? 0) + dt; else c.stuck = 0;
      if (c.stuck > 7) { c.ghost = 2.5; c.stuck = 0; }
      if (c.ghost > 0) c.ghost -= dt;
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      let target = c.max;
      let gap = Infinity, oncoming = Infinity, slowAhead = false;
      // cows amble, then stop dead in the lane for a while; the fish vendor and the jeep make noise
      c.timer -= dt;
      if (c.type === 'cow') { if (c.timer < 0) { c.grazing = !c.grazing; c.timer = c.grazing ? 6 + this.r() * 12 : 4 + this.r() * 8; } if (c.grazing) target = 0; }
      if (c.type === 'fish' && c.timer < 0) { c.timer = 7 + this.r() * 6; events.push({ type: 'fishcall', car: c }); }
      if (c.type === 'jeep' && c.timer < 0) { c.timer = 10 + this.r() * 5; events.push({ type: 'announce', car: c }); }
      if (c.bumpCd > 0) c.bumpCd -= dt;
      for (const o of this.cars) {
        if (o === c) continue;
        const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z;
        if (!c.reckless && (dx > 26 || dx < -26 || dz > 26 || dz < -26)) continue;   // too far to matter (only the rich kids look further)
        // two AI vehicles touching (usually after a deadlock break) → they stop and argue
        if (c.reckless) { this.ram(c, o, dx, dz, fx, fz, events); }
        const touch = Math.min(c.halfLen, o.halfLen) + 0.5;
        if (!c.reckless && !o.reckless && dx * dx + dz * dz < touch * touch && c.speed + o.speed > 2.5 && !(c.bumpCd > 0) && !(o.bumpCd > 0)) {
          c.argue = o.argue = 5;
          c.bumpCd = o.bumpCd = 40;
          c.ghost = 8;
          events.push({ type: 'aibump', a: c, b: o });
        }
        if (c.ghost > 0) continue;
        const along = dx * fx + dz * fz;
        if (c.reckless && along > 0 && along < 170) {
          const same = Math.cos(o.heading - c.heading);
          const latL = (dx * fz - dz * fx) - (c.side ?? 0);           // across from our own lane's centre (+ = left)
          if (same < -0.6 && Math.abs(latL + PASS) < 2.2) oncoming = Math.min(oncoming, along);
          if (same > 0.6 && Math.abs(latL) < 1.6 && along < 45 && o.speed < c.speed * 0.85 + 1) slowAhead = true;
        }
        if (along <= 0 || along > (c.reckless ? LOOK : 22)) continue;
        const lat = Math.abs(dx * fz - dz * fx);
        if (lat > c.halfW + o.halfW + 0.4) continue;
        if (c.slot !== undefined && o.slot !== undefined && c.slot !== o.slot && along < 2.2) continue;   // riding abreast
        gap = Math.min(gap, along - c.halfLen - o.halfLen);
      }
      // people on the carriageway: crossing, or a crowd spilling off the footpath
      for (const o of this.extra) {
        const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z;
        const along = dx * fx + dz * fz;
        if (along <= 0 || along > (c.reckless ? 60 : 20)) continue;
        if (Math.abs(dx * fz - dz * fx) > c.halfW + 0.9) continue;
        gap = Math.min(gap, along - c.halfLen - 0.7);
        if (c.reckless) target = Math.min(target, Math.max(0, (along - c.halfLen - 3) * 1.5));
      }
      // the player
      let byPlayer = false;
      {
        const dx = player.pos.x - c.pos.x, dz = player.pos.z - c.pos.z;
        const along = dx * fx + dz * fz;
        const lat = Math.abs(dx * fz - dz * fx);
        if (c.reckless && along > 0 && along < 170 && Math.abs((dx * fz - dz * fx) - (c.side ?? 0) + PASS) < 2.2) oncoming = Math.min(oncoming, along);
        if (along > 0 && along < (c.reckless ? LOOK : 22) && lat < c.halfW + 1.1) {
          const g = along - c.halfLen - 1.4;
          if (g < gap) { gap = g; byPlayer = true; }
        }
      }
      // a fast car brakes on physics: the speed it can still shed in the gap it has
      // the rich kids don't brake for anyone: whatever is in the way gets hit (see ram)
      if (gap < Infinity && !c.reckless) target = Math.min(target, Math.max(0, (gap - 2) * 1.1));
      if (c.reckless) this.drive(c, dt, oncoming, slowAhead, (t2) => { target = Math.min(target, t2); });
      if (c.halt > 0) { c.halt -= dt; target = 0; }
      // a pack leader eases off when the others fall behind (a red light, a turn), so the pack regroups
      if (c.pack?.length) {
        let behind = 0;
        for (const f of c.pack) if (f.active !== false) behind = Math.max(behind, f.pos.distanceTo(c.pos));
        if (behind > 14 && behind < 70) target = Math.min(target, 2.5);
      }
      if (c.argue > 0) { c.argue -= dt; target = 0; }
      if (c.kick) this.kicked(c, dt);

      if (!c.reckless && !c.loop && !c.ext && c.state === 'lane') {
        // a bus pulls in where people are waiting
        if (c.type === 'bus' && !(c.dwell > 0) && c.f[1] === 0) {
          for (let si = 0; si < this.stops.length; si++) {
            const st = this.stops[si];
            if (c.a[1] !== st.row || c.f[0] !== st.dir || (c.lastStop === si && t - c.lastStopT < 150)) continue;
            const ahead = (st.x - c.pos.x) * st.dir - 2.4;
            if (ahead < -1 || ahead > 32) continue;
            target = Math.min(target, Math.max(0.6, ahead * 0.6));
            if (ahead < 0.6) {
              c.dwell = 7 + this.r() * 8; c.lastStop = si; c.lastStopT = t;
              c.closure = { key: c.lk, s0: c.s - c.halfLen, s1: c.s + c.halfLen, car: c, kind: 'bus' };
              this.closures.push(c.closure);
              events.push({ type: 'busstop', car: c, stop: si });
            }
            break;
          }
        }
        if (c.dwell > 0) { c.dwell -= dt; target = 0; if (c.dwell <= 0) this.endDwell(c); }
        // something shuts our lane ahead: wait for a gap in the oncoming traffic, then go round it
        if (c.passing) {
          target = Math.min(target, 5.5);
          if (c.s - c.halfLen > c.passing.s1 + 1.5 || !this.closures.includes(c.passing)) c.passing = null;
        } else if (!(c.dwell > 0)) {
          let cl = null;
          for (const k of this.closures) if (k.key === c.lk && k.car !== c && k.s1 > c.s && (!cl || k.s0 < cl.s0)) cl = k;
          if (cl) {
            const dist = cl.s0 - c.s - c.halfLen;
            if (dist < 30) {
              if (dist < 1) c.passWait = (c.passWait ?? 0) + dt; else if (c.speed > 1) c.passWait = 0;
              if (dist < 14 && (this.passClear(c, cl, player) || c.passWait > 15)) { c.passing = cl; c.passWait = 0; }
              else target = Math.min(target, Math.max(0, (dist - 1) * 0.9));
            }
          }
        }
      }
      if (!c.reckless) {
        const want = c.passing ? PASS : 0, side = c.side ?? 0;
        if (want !== side) c.side = Math.abs(want - side) < 0.03 ? want : side + Math.max(-2.4, Math.min(2.4, (want - side) * 3)) * dt;
      }

      if (c.state === 'lane') {
        if (!c.next && (c.reckless || c.s > c.laneLen - 20)) this.chooseNext(c);
        const sig = this.signalAt.get(key(c.b));
        const gate = sig ? c.laneLen - (STOP_LINE - TURN_IN) - c.halfLen : c.laneLen - c.halfLen * 0.5;
        if (c.s < gate + 0.3 && c.s > gate - 25 && c.next) {
          if (!this.canEnter(c, sig)) {
            target = Math.min(target, Math.max(0, (gate - c.s) * 1.3));
            if (gate - c.s < 0.5) target = 0;
            if (c.speed < 0.3 && gate - c.s < 1.5) c.wait += dt;
          } else if (gate - c.s < 1.5) c.wait = 0;
        }
      }

      const dv = target - c.speed;
      const push = c.reckless ? c.accel * (1 - 0.65 * (c.speed / c.max) ** 2) : c.accel;   // air drag eats the pull at the top end
      const v0 = c.speed;
      c.speed += Math.max(-(c.halt > 0 ? 16 : c.brake ?? 9) * dt, Math.min(push * dt, dv));   // a hit: locked-wheel skid
      if (c.speed < 0) c.speed = 0;
      if (c.reckless && dt > 0) c.acc = (c.acc ?? 0) + ((c.speed - v0) / dt - (c.acc ?? 0)) * Math.min(1, dt * 6);

      // honk if the player is blocking
      c.honkCd -= dt;
      if (byPlayer && c.speed < 0.5 && gap < 4) c.blockedByPlayer += dt; else c.blockedByPlayer = 0;
      if (c.blockedByPlayer > 2.2 && c.honkCd <= 0 && c.type !== 'cow' && c.type !== 'elephant') { events.push({ type: 'honk', car: c }); c.honkCd = 3 + this.r() * 3; }
      // stuck in a queue: somebody always leans on the horn
      if (!byPlayer && gap < 5 && c.speed < 0.5 && !['cow', 'elephant', 'fish'].includes(c.type)) c.jam = (c.jam ?? 0) + dt; else c.jam = 0;
      if (c.jam > 2.5 && c.honkCd <= 0 && this.jamCd <= 0 && this.r() < dt * 0.6) {
        const d = c.pos.distanceTo(player.pos);
        if (d < 75) { events.push({ type: 'jamhonk', car: c, dist: d }); this.jamCd = 0.6 + this.r() * 1.4; }
        c.honkCd = 5 + this.r() * 6;
      }

      if (c.state === 'lane') {
        c.s += c.speed * dt;
        if (c.s >= c.laneLen) {
          if (!c.next) this.chooseNext(c);
          this.beginTurn(c);
        }
      } else {
        c.turn.t += (c.speed * dt) / c.turn.len;
        if (c.turn.t >= 1) this.endTurn(c);
      }
      this.place(c);
      this.sync(c);
    }
    // only keep what's near enough to see in the scene (the town is mostly hidden behind buildings beyond
    // this): far vehicles leave the scene graph altogether, so their dozen lamp parts cost nothing
    for (const c of this.cars) {
      const dx = c.pos.x - player.pos.x, dz = c.pos.z - player.pos.z;
      const near = dx * dx + dz * dz < 240 * 240;
      if (near !== (c.mesh.parent === this.scene)) { if (near) this.scene.add(c.mesh); else this.scene.remove(c.mesh); }
    }
  }

  // back into a lane after the police drove it somewhere (the nearest lane, in the direction it faces)
  rejoin(c) {
    const { x, z } = c.pos;
    const info = roadInfo(x, z);
    const axis = info && !info.junction ? info.axis : Math.abs(Math.sin(c.heading)) > 0.7 ? 'x' : 'z';
    const line = info && !info.junction ? info.line : Math.max(0, Math.min(N, Math.round(((axis === 'z' ? x : z) + N * B / 2) / B)));
    const along = axis === 'z' ? z : x;
    const k0 = Math.max(0, Math.min(N - 1, Math.floor((along + N * B / 2) / B)));
    let dir = Math.sign(axis === 'z' ? Math.cos(c.heading) : Math.sin(c.heading)) || 1;
    const node = (k) => (axis === 'z' ? [line, k] : [k, line]);
    let a = node(dir > 0 ? k0 : k0 + 1), b = node(dir > 0 ? k0 + 1 : k0);
    if (!edgeAllowed(a[0], a[1], b[0], b[1])) { [a, b] = [b, a]; dir = -dir; }
    this.setLane(c, a, b);
    const s0 = axis === 'z' ? (z - c.start[1]) * c.f[1] : (x - c.start[0]) * c.f[0];
    c.s = Math.max(0, Math.min(c.laneLen - 1, s0));
    c.side = 0; c.ghost = 3; c.speed = Math.min(c.speed, 4); c.kick = null;
    this.place(c); this.sync(c);
  }

  // Treat each vehicle as a capsule along its heading; push the player out.
  collidePlayer(player, events, dt = 0.016) {
    const pr = 1.0;
    if (player.rammedCd > 0) player.rammedCd -= dt;
    const pf = player.forward();
    for (const c of this.cars) {
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      const seg = c.halfLen - c.halfW;
      const dx = player.pos.x - c.pos.x, dz = player.pos.z - c.pos.z;
      if (dx * dx + dz * dz > 100) continue;
      const along = Math.max(-seg, Math.min(seg, dx * fx + dz * fz));
      const qx = c.pos.x + fx * along, qz = c.pos.z + fz * along;
      let nx = player.pos.x - qx, nz = player.pos.z - qz;
      const d = Math.hypot(nx, nz);
      const min = c.halfW + pr;
      if (d >= min) continue;
      if (d < 1e-4) { nx = -fz; nz = fx; } else { nx /= d; nz /= d; }
      player.pos.x += nx * (min - d);
      player.pos.z += nz * (min - d);
      const rvx = pf.x * player.speed - fx * c.speed, rvz = pf.z * player.speed - fz * c.speed;
      const impact = Math.abs(rvx * nx + rvz * nz);
      const dot = pf.x * nx + pf.z * nz;
      if (c.reckless) {
        // it doesn't stop for you either: the auto gets a small shove, the rich car barely slows
        const rv = Math.abs(c.speed - player.speed * (pf.x * fx + pf.z * fz));
        if (rv > 4 && !(player.rammedCd > 0)) {
          const side = (dx * fz - dz * fx) >= 0 ? 1 : -1;
          // it just nudges the auto a little: a short shove, a slight twist
          const push = Math.min(0.5, 0.15 + rv * 0.008);
          player.pos.x += (fx * 0.6 + nx) * push;
          player.pos.z += (fz * 0.6 + nz) * push;
          player.heading += side * 0.08;
          player.speed *= 0.5;
          player.rammedCd = 1.5;
          c.speed *= 0.85;
          c.halt = 4.6;
          events.push({ type: 'crash', impact: rv, car: c, rammed: true });
          player.crashCd = 1.2;
        }
        continue;
      }
      if (player.speed * dot < 0) player.speed *= 0.35;
      c.speed *= 0.5;
      if (impact > 2.2 && (player.crashCd ?? 0) <= 0) {
        events.push({ type: 'crash', impact, car: c });
        player.crashCd = 1.2;
      }
    }
  }
}
