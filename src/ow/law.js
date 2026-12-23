// Road law for Open World: traffic signals at the big junctions, Kerala's AI cameras on poles, and the
// rules engine that watches you (the same violations, fines and cooldowns as the town in Normal mode).
// The town in Normal mode is small enough to be covered by cameras everywhere; the real city is not,
// so here a camera fine needs a camera, and the police see what the cameras don't.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { VIOLATIONS } from '../rules.js';
import { vcMat } from '../models.js';

const CYCLE = 40;                      // seconds: main road green 18, amber 3, all red 2, side road green 12, amber 3, all red 2
const A_G = 18, A_Y = 21, B_R = 23, B_G = 35, B_Y = 38;
const CAM_R = 50;                      // an AI camera sees this far
const WRONG_WAY_GRACE = 3;

export const limitFor = (e) => (e && e.rank >= 3 ? 50 : 30);

const paint = (g, hex) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
const box = (w, h, d, col, x, y, z) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), col);
const cyl = (r, h, col, x, y, z) => paint(new THREE.CylinderGeometry(r, r, h, 8).translate(x, y, z), col);

function signalGeometry() {
  return mergeGeometries([
    cyl(0.075, 3.6, '#2b2b2b', 0, 1.8, 0),
    box(0.62, 1.42, 0.04, '#f2c200', 0, 3.05, -0.17),     // yellow backing board
    box(0.4, 1.12, 0.3, '#151515', 0, 3.05, 0),
    ...[3.42, 3.05, 2.68].map((y) => box(0.36, 0.05, 0.16, '#151515', 0, y + 0.15, 0.22)),   // visors
  ]);
}
function cameraGeometry() {
  return mergeGeometries([
    cyl(0.1, 6.2, '#8d9296', 0, 3.1, 0),
    box(0.1, 0.1, 2.1, '#8d9296', 0, 6.0, 1.0),
    box(0.34, 0.28, 0.62, '#e8e8e6', 0, 5.78, 1.9),         // camera body
    box(0.2, 0.2, 0.06, '#1c1c1c', 0, 5.78, 2.22),
    box(0.9, 0.04, 0.6, '#27406b', 0, 6.35, 0.1),           // solar panel
    box(0.5, 0.34, 0.04, '#f5f5f2', 0, 2.6, 0.12),          // "AI camera" plate
    box(0.48, 0.08, 0.045, '#d32f2f', 0, 2.72, 0.12),
  ]);
}

export class Law {
  constructor(scene, city) {
    this.city = city;
    const { nodes, edges } = city.data;
    this.nodes = nodes;
    const inc = nodes.map(() => []);
    for (const e of edges) if (e.r) { inc[e.a].push(e); inc[e.b].push(e); }
    this.inc = inc;
    this.signals = [];
    this.at = new Map();          // node → signal
    this.pickSignals();
    this.cameras = [];
    this.pickCameras();
    this.build(scene);
  }

  // direction of an edge leaving a node
  away(e, n) {
    const p = e.p;
    const [a, b] = e.a === n ? [p[0], p[Math.min(1, p.length - 1)]] : [p[p.length - 1], p[Math.max(0, p.length - 2)]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  }

  pickSignals() {
    const { nodes, inc, city } = this;
    const cand = [];
    for (let n = 0; n < nodes.length; n++) {
      const l = inc[n];
      if (l.length < 3 || l.length > 5) continue;
      if (l.filter((e) => e.rank >= 3).length < 2 || Math.max(...l.map((e) => e.rank)) < 4) continue;
      if (l.some((e) => e.len < 22)) continue;     // a tangle of short pieces (a split carriageway): no signal
      cand.push(n);
    }
    cand.sort((a, b) => inc[b].reduce((s, e) => s + e.rank, 0) - inc[a].reduce((s, e) => s + e.rank, 0));
    const r = (n) => { const s = Math.sin(n * 91.7) * 43758.5; return s - Math.floor(s); };
    for (const n of cand) {
      const [x, z] = nodes[n];
      if (this.signals.some((s) => Math.hypot(s.x - x, s.z - z) < 300)) continue;
      // two phases: the edges in line with the biggest road, and the rest
      const l = inc[n];
      const main = l.reduce((b, e) => (e.rank > b.rank ? e : b), l[0]);
      const ref = this.away(main, n);
      const phase = new Map();
      for (const e of l) { const d = this.away(e, n); phase.set(e.id, Math.abs(d[0] * ref[0] + d[1] * ref[1]) > 0.72 ? 'A' : 'B'); }
      if (![...phase.values()].includes('B')) continue;
      const sig = { n, x, z, half: city.nodeHalf[n], phase, off: r(n) * CYCLE, approaches: [] };
      for (const e of l) {
        if (e.o && e.b !== n) continue;            // a one-way leaving the junction has nobody to stop
        const [ax, az] = this.away(e, n);
        sig.approaches.push({ e, tx: -ax, tz: -az });
      }
      this.signals.push(sig);
      this.at.set(n, sig);
    }
  }

  pickCameras() {
    const cams = this.cameras;
    // one at every signal, watching the main road
    for (const s of this.signals) {
      const ap = s.approaches.reduce((b, a) => (a.e.rank > b.e.rank ? a : b), s.approaches[0]);
      const back = s.half + 9, side = ap.e.half + 1.4;
      cams.push({ x: s.x - ap.tx * back + ap.tz * side, z: s.z - ap.tz * back - ap.tx * side, h: Math.atan2(-ap.tz, ap.tx), kind: 'signal' });
    }
    // speed cameras along the main roads
    const edges = this.city.data.edges.filter((e) => e.r && e.rank >= 4 && e.len > 140).sort((a, b) => b.len - a.len);
    for (const e of edges) {
      const k = Math.floor(e.p.length / 2), p = e.p[k], q = e.p[Math.max(0, k - 1)];
      if (cams.some((c) => Math.hypot(c.x - p[0], c.z - p[1]) < 480)) continue;
      const L = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1, tx = (p[0] - q[0]) / L, tz = (p[1] - q[1]) / L, side = e.half + 1.4;
      cams.push({ x: p[0] + tz * side, z: p[1] - tx * side, h: Math.atan2(-tz, tx), kind: 'speed' });
      if (cams.length > this.signals.length + 45) break;
    }
  }

  build(scene) {
    const heads = this.signals.flatMap((s) => s.approaches.map((a) => ({ s, a })));
    this.heads = heads;
    const poles = new THREE.InstancedMesh(signalGeometry(), vcMat, heads.length);
    const lamps = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 12).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ toneMapped: false }), heads.length * 3);
    const o = new THREE.Object3D();
    heads.forEach(({ s, a }, i) => {
      const stop = s.half + 2.2, side = a.e.half + 0.9;
      // at the stop line, on the left kerb of the traffic coming in, facing it
      o.position.set(s.x - a.tx * stop + a.tz * side, 0, s.z - a.tz * stop - a.tx * side);
      o.rotation.set(0, Math.atan2(-a.tx, -a.tz), 0);
      o.updateMatrix();
      poles.setMatrixAt(i, o.matrix);
      [3.42, 3.05, 2.68].forEach((y, k) => {
        const l = new THREE.Object3D();
        l.position.set(0, y, 0.17); l.updateMatrix();
        l.matrix.premultiply(o.matrix);
        lamps.setMatrixAt(i * 3 + k, l.matrix);
        lamps.setColorAt(i * 3 + k, new THREE.Color(0.1, 0.1, 0.1));
      });
    });
    poles.castShadow = false; poles.receiveShadow = true;
    lamps.instanceColor.setUsage(THREE.DynamicDrawUsage);
    const cams = new THREE.InstancedMesh(cameraGeometry(), vcMat, this.cameras.length);
    this.cameras.forEach((c, i) => {
      o.position.set(c.x, 0, c.z);
      o.rotation.set(0, c.h, 0);    // the arm (local +z) reaches out over the road
      o.updateMatrix();
      cams.setMatrixAt(i, o.matrix);
    });
    for (const m of [poles, lamps, cams]) { m.computeBoundingSphere(); m.frustumCulled = false; scene.add(m); }
    this.poles = poles; this.lamps = lamps; this.camMesh = cams;
    this.colT = 0;
  }

  // 'G' | 'Y' | 'R' for traffic coming in on edge e, and seconds until it changes
  state(sig, e, t) {
    const u = (t + sig.off) % CYCLE;
    if (sig.phase.get(e.id) === 'A') return u < A_G ? 'G' : u < A_Y ? 'Y' : 'R';
    return u < B_R ? 'R' : u < B_G ? 'G' : u < B_Y ? 'Y' : 'R';
  }
  left(sig, e, t) {
    const u = (t + sig.off) % CYCLE;
    const marks = sig.phase.get(e.id) === 'A' ? [A_G, A_Y, CYCLE] : [B_R, B_G, B_Y, CYCLE];
    return marks.find((m) => m > u) - u;
  }

  update(dt, t, near) {
    if ((this.colT -= dt) > 0) return;
    this.colT = 0.2;
    const c = new THREE.Color();
    const LIT = { R: [3.2, 0.25, 0.15], Y: [3.0, 1.9, 0.2], G: [0.2, 2.8, 0.9] }, DIM = [[0.16, 0.03, 0.03], [0.16, 0.12, 0.02], [0.02, 0.13, 0.05]];
    this.heads.forEach(({ s, a }, i) => {
      if (Math.abs(s.x - near.x) > 600 || Math.abs(s.z - near.z) > 600) return;
      const st = this.state(s, a.e, t);
      ['R', 'Y', 'G'].forEach((k, j) => { c.setRGB(...(st === k ? LIT[k] : DIM[j])); this.lamps.setColorAt(i * 3 + j, c); });
    });
    this.lamps.instanceColor.needsUpdate = true;
  }

  cameraNear(x, z, r = CAM_R) { return this.cameras.find((c) => Math.abs(c.x - x) < r && Math.abs(c.z - z) < r && Math.hypot(c.x - x, c.z - z) < r) ?? null; }
}

// ---------- the rules: what you did wrong, the moment you did it ----------
export class OWRules {
  constructor(city, law, emit) {
    this.city = city; this.law = law; this.emit = emit;
    this.cd = {};
    this.timers = { wrongside: 0, wrongway: 0, overspeed: 0, footpath: 0 };
    this.inBox = null;
    this.lastEdge = null;
    this.status = {};
  }
  fire(type, extra) {
    if ((this.cd[type] ?? 0) > 0) return;
    this.cd[type] = type === 'overspeed' ? 9 : type === 'wrongside' ? 8 : 5;
    this.emit({ type, ...VIOLATIONS[type], ...extra });
  }
  update(dt, player, t) {
    for (const k in this.cd) this.cd[k] -= dt;
    const { x, z } = player.pos, v = player.speed, f = player.forward();
    const moving = Math.abs(v) > 1.5, sg = Math.sign(v) || 1;
    const onRoad = player.zone === 'road';
    const n = this.city.nearestRoad(x, z, 16, (e) => e.r);
    const e = n && n.d < n.e.half + 1.5 ? n.e : null;
    const city = this.city;
    // near a junction the lanes don't apply
    const atJunction = e && [e.a, e.b].some((m) => city.deg[m] >= 3 && Math.hypot(this.law.nodes[m][0] - x, this.law.nodes[m][1] - z) < city.nodeHalf[m] + 5);
    let wrongWay = false, wrongSide = false;
    if (e && onRoad && moving && !atJunction) {
      const s = n.seg, L = s.len || 1, tx = (s.bx - s.ax) / L, tz = (s.bz - s.az) / L;
      const along = (f.x * tx + f.z * tz) * v;
      if (Math.abs(along) > 1.2) {
        if (e.o) wrongWay = along < 0;
        else if (e.half >= 3.4) {
          const lat = (x - n.qx) * tz - (z - n.qz) * tx;   // + is left of the a→b direction
          wrongSide = along > 0 ? lat < -1.2 : lat > 1.2;   // clearly over the centre, not just drifting
        }
      }
    }
    this.timers.wrongside = wrongSide ? this.timers.wrongside + dt : 0;
    this.timers.wrongway = wrongWay ? this.timers.wrongway + dt : 0;
    if (this.timers.wrongside > 5) this.fire('wrongside');
    if (this.timers.wrongway > WRONG_WAY_GRACE) this.fire('wrongway');

    const limit = limitFor(e ?? n?.e);
    const over = player.kmh > limit + 3 && onRoad;
    const fineable = player.kmh > limit + 6 && onRoad;   // about 10% over, held for a few seconds
    this.timers.overspeed = fineable ? this.timers.overspeed + dt : 0;
    if (this.timers.overspeed > 3) this.fire('overspeed', { title: `Over the ${limit} km/h limit`, detail: `${Math.round(player.kmh)} km/h` });

    const onFoot = player.zone === 'footpath' && Math.abs(v) > 3;   // pulling up at the kerb is fine
    this.timers.footpath = onFoot ? this.timers.footpath + dt : 0;
    if (this.timers.footpath > 2) this.fire('footpath');

    // red signals: the moment you enter a signalled junction, from the road you came in on
    let box = null, ahead = null;
    for (const s of this.law.signals) {
      if (Math.abs(s.x - x) > 80 || Math.abs(s.z - z) > 80) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < s.half + 0.5) box = s;
      // the signal at the end of the road you're on, in the way you're going
      if (e && !box && (e.a === s.n || e.b === s.n) && d < 70 && moving && sg > 0) {
        const dot = ((s.x - x) * f.x + (s.z - z) * f.z) / (d || 1);
        if (dot > 0.5 && (!ahead || d < ahead.dist)) ahead = { s, e, dist: d - s.half };
      }
    }
    if (box && box !== this.inBox && moving && this.lastEdge && this.inc(box, this.lastEdge.e) && t - this.lastEdge.t < 3) {
      if (this.law.state(box, this.lastEdge.e, t) === 'R') this.fire('red');
    }
    this.inBox = box;
    if (!box && e) this.lastEdge = { e, t };
    const signal = ahead ? { state: this.law.state(ahead.s, ahead.e, t), left: Math.ceil(this.law.left(ahead.s, ahead.e, t)), dist: ahead.dist } : null;
    // an AI camera up ahead (they're signposted in Kerala, so the HUD shows it)
    let cam = null;
    if (moving) for (const c of this.law.cameras) {
      const dx = c.x - x, dz = c.z - z;
      if (Math.abs(dx) > 90 || Math.abs(dz) > 90) continue;
      const d = Math.hypot(dx, dz);
      if (d < 90 && (dx * f.x + dz * f.z) * sg > d * 0.4) { cam = c; break; }
    }
    this.status = { limit, over, wrongWay, wrongSide, signal, cam, wrongWayLeft: wrongWay ? Math.max(0, WRONG_WAY_GRACE - this.timers.wrongway) : 0 };
  }
  inc(sig, e) { return e.a === sig.n || e.b === sig.n; }
}
