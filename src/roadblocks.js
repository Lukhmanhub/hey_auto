// Roadblocks: the things that shut half a Kochi road on any given day. A KWA pipe trench, a lorry
// broken down with a leafy branch laid behind it, an accident with half the street gathered round,
// police checking, a goods tempo unloading, and a party jaatha walking down the middle of the road.
// Each closes one lane: the traffic queues and takes turns round it through the oncoming lane.
import * as THREE from 'three';
import { N, B, LANE, gx, edgeAllowed, mulberry32, ROAD_NAMES } from './config.js';
import { Bucket, signTexture, FONT_PAINT } from './util.js';
import { vcMat, tempoGeometry, busGeometry, carGeometry, scooterGeometry, policeGeometry, jeepGeometry, goodsAutoGeometry } from './models.js';
import { PARTIES } from './prints.js';
import { laneKey } from './traffic.js';

const TURN_IN = 6, LEN = B - 2 * TURN_IN;
const KINDS = {
  roadwork: { s0: 15, s1: 29, title: 'Road work ahead', sub: 'Water Authority pipe trench · one lane shut' },
  breakdown: { s0: 9, s1: 27, title: 'Breakdown ahead', sub: 'A lorry is stuck in the lane · wait for a gap' },
  accident: { s0: 13, s1: 31, title: 'Accident ahead', sub: 'Half the street has come to watch' },
  checking: { s0: 16, s1: 29, title: 'Police checking ahead', sub: 'Slow down · keep your papers ready' },
  unload: { s0: 14, s1: 26, title: 'Tempo unloading', sub: 'Sacks across the lane · go round' },
};
const MUD = '#6e4128', BARRICADE = ['#d32f2f', '#f5f5f5'];

// a lane, as the traffic sees it: start point, direction f, and the kerb side l
function lane(a, b) {
  const fx = Math.sign(b[0] - a[0]), fz = Math.sign(b[1] - a[1]);
  const lx = fz, lz = -fx;
  return { a, b, fx, fz, lx, lz, x0: gx(a[0]) + fx * TURN_IN + lx * LANE, z0: gx(a[1]) + fz * TURN_IN + lz * LANE, h: Math.atan2(fx, fz) };
}
// world point at distance s along the lane, `lat` towards the kerb from the lane centre
const at = (L, s, lat = 0) => [L.x0 + L.fx * s + L.lx * lat, L.z0 + L.fz * s + L.lz * lat];

function stripedBoard(b, L, s, lat, w, h = 0.32, y = 0.85, across = true) {
  const [x, z] = at(L, s, lat), ry = across ? L.h + Math.PI / 2 : L.h;
  const n = Math.max(2, Math.round(w / 0.35));
  for (let k = 0; k < n; k++) {
    const o = (k - (n - 1) / 2) * (w / n);
    const ox = across ? L.lx * o : L.fx * o, oz = across ? L.lz * o : L.fz * o;
    b.box(w / n, h, 0.05, BARRICADE[k % 2], x + ox, y, z + oz, 0, ry, 0);
  }
  for (const e of [-1, 1]) {
    const o = e * (w / 2 - 0.08), ox = across ? L.lx * o : L.fx * o, oz = across ? L.lz * o : L.fz * o;
    b.box(0.06, y + 0.1, 0.06, '#3a3a3a', x + ox, (y + 0.1) / 2, z + oz);
    b.box(0.5, 0.05, 0.08, '#3a3a3a', x + ox, 0.03, z + oz, 0, ry, 0);
  }
}
function branch(b, L, s, lat) {
  // the Kerala warning triangle: a leafy branch broken off the nearest tree
  const [x, z] = at(L, s, lat);
  b.box(0.08, 0.08, 1.8, '#5a3d22', x, 0.12, z, 0, L.h + 0.3, 0);
  for (let k = 0; k < 7; k++) {
    const t = (k / 6 - 0.5) * 1.5;
    b.add(new THREE.IcosahedronGeometry(0.32 + (k % 3) * 0.06, 0), k % 2 ? '#3f7a2c' : '#2f6322', x + Math.sin(L.h + 0.3) * t + (k % 2 ? 0.15 : -0.15), 0.3 + (k % 3) * 0.06, z + Math.cos(L.h + 0.3) * t, 0, k, 0, 1, 0.6, 1);
  }
}
function cone(b, L, s, lat) {
  const [x, z] = at(L, s, lat);
  b.add(new THREE.ConeGeometry(0.17, 0.55, 10), '#ff6d00', x, 0.3, z);
  b.add(new THREE.CylinderGeometry(0.115, 0.135, 0.09, 10), '#f5f5f5', x, 0.36, z);
  b.box(0.42, 0.04, 0.42, '#222', x, 0.02, z);
}

export class RoadBlocks {
  constructor(scene, world, traffic, crowd, { seed, avoid = [] } = {}) {
    this.scene = scene; this.traffic = traffic; this.crowd = crowd; this.world = world;
    this.list = [];
    this.group = new THREE.Group(); scene.add(this.group);
    const r = mulberry32(seed ?? Math.floor(Date.now() / 86400000) * 7 + 3);
    this.r = r;
    this.blink = [];

    // where the jaatha walks: round the blocks between Broadway, MG Road, Sahodaran Ayyappan Road and Banerji Road
    this.jaathaLoop = [[3, 2], [4, 2], [4, 3], [3, 3]];
    const loopEdges = (loop) => loop.map((n, k) => [n, loop[(k + 1) % loop.length]]);
    const banned = new Set();
    const ban = (a, b) => { banned.add(`${a[0]},${a[1]}|${b[0]},${b[1]}`); banned.add(`${b[0]},${b[1]}|${a[0]},${a[1]}`); };
    for (const [a, b] of [...loopEdges(this.jaathaLoop), ...loopEdges([[2, 6], [3, 6], [3, 7], [2, 7]])]) ban(a, b);
    for (const [a, b] of avoid) ban(a, b);

    // candidate lanes, the main roads first so the jams land where the traffic is
    const cands = [];
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (const [di, dj] of [[1, 0], [0, 1]]) {
      const a = [i, j], b = [i + di, j + dj];
      if (b[0] > N || b[1] > N) continue;
      if (di === 0 && j === 4) continue;                   // bridges over the canal
      if ((dj === 0 && j === 5) || (di === 0 && i === 5)) continue;   // the rich kids' race tracks
      if (banned.has(`${a[0]},${a[1]}|${b[0]},${b[1]}`)) continue;
      for (const [p, q] of [[a, b], [b, a]]) {
        if (!edgeAllowed(p[0], p[1], q[0], q[1])) continue;
        const L = lane(p, q);
        // not on a lane where a bus pulls in
        if (L.fz === 0 && traffic.stops.some((st) => st.row === p[1] && st.dir === L.fx && (st.x - Math.min(gx(p[0]), gx(q[0]))) * (st.x - Math.max(gx(p[0]), gx(q[0]))) < 0)) continue;
        const main = di === 0 ? [3, 4, 6].includes(i) : [2, 3, 6].includes(j);
        cands.push({ L, main, seg: `${Math.min(a[0], b[0])},${Math.min(a[1], b[1])},${di}` });
      }
    }
    const order = ['roadwork', 'accident', 'breakdown', 'checking', 'roadwork', 'unload', 'breakdown'];
    const used = [];
    order.forEach((kind, k) => {
      const pool = cands.filter((c) => (k < 4 ? c.main : true) && !used.some((u) => u.seg === c.seg || Math.hypot(...[0, 1].map((m) => at(u.L, 24)[m] - at(c.L, 24)[m])) < 75));
      if (!pool.length) return;
      const c = pool[Math.floor(r() * pool.length)];
      used.push(c);
      this.build(kind, c.L);
    });
    this.jaatha = new Jaatha(scene, crowd, traffic, this.jaathaLoop, PARTIES[Math.floor(r() * PARTIES.length)]);
  }

  build(kind, L) {
    const K = KINDS[kind], r = this.r, b = new Bucket(), people = [];
    const g = new THREE.Group();
    const person = (s, lat, h, pose = 0, extra = {}) => { const [x, z] = at(L, s, lat); people.push({ x, z, h, pose, ...extra }); };
    const faceTo = (s, lat, ts, tl) => { const [x, z] = at(L, s, lat), [tx, tz] = at(L, ts, tl); return Math.atan2(tx - x, tz - z); };
    const vehicle = (geo, s, lat, yaw = 0, roll = 0, y = 0) => {
      const m = new THREE.Mesh(geo, vcMat); const [x, z] = at(L, s, lat);
      m.position.set(x, y, z); m.rotation.set(0, L.h + yaw, roll, 'YXZ'); m.castShadow = true; g.add(m); return m;
    };
    if (kind === 'roadwork') {
      stripedBoard(b, L, K.s0 + 0.5, 0, 2.6); stripedBoard(b, L, K.s1 - 0.5, 0, 2.6);
      stripedBoard(b, L, (K.s0 + K.s1) / 2, -1.35, K.s1 - K.s0 - 1.6, 0.32, 0.85, false);
      for (let s = K.s0 - 6; s < K.s0; s += 2) cone(b, L, s, -1.2 + (K.s0 - s) * 0.18);
      const [tx, tz] = at(L, (K.s0 + K.s1) / 2, -0.2);
      b.box(1.0, 0.03, K.s1 - K.s0 - 4, '#1b1612', tx, 0.045, tz, 0, L.h, 0);                         // the trench
      const [mx, mz] = at(L, (K.s0 + K.s1) / 2 + 1, 0.9);
      b.add(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), MUD, mx, 0, mz, 0, L.h, 0, 1.0, 0.42, 3.2);   // spoil heap
      for (let k = 0; k < 3; k++) { const [px, pz] = at(L, K.s0 + 3 + k * 0.4, 1.9 + k * 0.32); b.add(new THREE.CylinderGeometry(0.16, 0.16, 5.5, 10), '#1565c0', px, 0.17 + (k === 2 ? 0.3 : 0), pz, Math.PI / 2, L.h, 0, 1, 1, 1, 'YXZ'); }
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.75), new THREE.MeshBasicMaterial({ map: signTexture('പണി നടക്കുന്നു', 'ROAD WORK · KWA', '#f9a825', '#1a1a1a', 512, 256, FONT_PAINT), side: THREE.DoubleSide }));
      const [sx, sz] = at(L, K.s0 - 7, 0.9); sign.position.set(sx, 1.25, sz); sign.rotation.y = L.h + Math.PI; g.add(sign);
      b.box(0.06, 1.0, 0.06, '#444', sx, 0.5, sz);
      for (let k = 0; k < 4; k++) person(K.s0 + 3 + k * 2.6, -0.3 + (k % 2) * 0.7, L.h + (k % 2 ? 1.7 : -1.4), k === 3 ? 5 : 0, { v: 1, low: ['#3a5e8c', '#6a2a2a', '#2f5d3a', '#e8dcc0'][k], top: ['#f2f2ee', '#c97b2f', '#8e9aa6', '#f5e6c8'][k] });
      person(K.s0 - 1.5, 1.3, faceTo(K.s0 - 1.5, 1.3, K.s0 - 10, -2), 2, { v: 0, top: '#ff6f00' });   // flagging the traffic round
    }
    if (kind === 'breakdown') {
      const bus = r() < 0.4;
      const len = bus ? 5.1 : 2.6, s = K.s1 - len - 0.5;
      vehicle(bus ? busGeometry('#00897b', '#ffeb3b', false) : tempoGeometry(r() < 0.5 ? '#1565c0' : '#c62828'), s, 0.15);
      branch(b, L, K.s0 + 1, 0); branch(b, L, K.s0 + 3.5, 0.4);
      // hazard lamps
      const lampM = new THREE.MeshBasicMaterial({ color: '#ffb300' });
      for (const e of [-1, 1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.05), lampM); const [x, z] = at(L, s - len - 0.04, 0.15 + e * 0.7); m.position.set(x, 0.7, z); m.rotation.y = L.h; g.add(m); }
      this.blink.push(lampM);
      person(s + len - 0.5, 1.7, faceTo(s + len - 0.5, 1.7, s + len, 0), 1, { v: 1 });            // the driver, on the phone to the owner
      person(K.s0 + 4.5, -0.6, faceTo(K.s0 + 4.5, -0.6, K.s0 - 12, -2), 2, { v: 1, top: '#f5e6c8' });   // the cleaner waves you round
      person(s - 1, 1.9, L.h + 2, 0, { v: 0 });
    }
    if (kind === 'accident') {
      const mid = (K.s0 + K.s1) / 2;
      vehicle(carGeometry(['#f5f5f5', '#b71c1c', '#1e3a6e'][Math.floor(r() * 3)]), mid + 2, 0.2, 0.5);
      vehicle(scooterGeometry('#c62828', '#9ec5e8'), mid - 1.8, -0.3, -1.1, 1.35, 0.3);
      // glass and a dropped helmet
      for (let k = 0; k < 14; k++) { const [x, z] = at(L, mid + (r() - 0.5) * 3, (r() - 0.5) * 1.6); b.box(0.06, 0.01, 0.05, '#cfe3ea', x, 0.04, z, 0, r() * 3, 0); }
      const [hx, hz] = at(L, mid - 3.2, 0.9); b.add(new THREE.SphereGeometry(0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#1a1a1a', hx, 0.05, hz);
      cone(b, L, K.s0, 0); cone(b, L, K.s0 + 0.5, 0.9);
      const [cx, cz] = at(L, mid, 0.3);
      for (let k = 0; k < 22; k++) {
        const s = K.s0 + 1.5 + r() * (K.s1 - K.s0 - 3), lat = k < 8 ? 1.2 + r() * 0.5 : 1.9 + r() * 2.6;
        const [x, z] = at(L, s, lat);
        if (Math.hypot(x - cx, z - cz) < 2.6) continue;
        people.push({ x, z, h: Math.atan2(cx - x, cz - z) + (r() - 0.5) * 0.5, pose: r() < 0.45 ? 1 : r() < 0.5 ? 5 : 0 });   // half of them filming it
      }
      person(mid - 3.5, 0.2, faceTo(mid - 3.5, 0.2, mid + 2, 0.2), 5, { v: 1 });
      person(mid + 4.6, 0.6, faceTo(mid + 4.6, 0.6, mid, 0), 5, { v: 0, top: '#f5f5f5' });     // the two drivers, arguing
    }
    if (kind === 'checking') {
      vehicle(policeGeometry(), K.s1 - 3, 0.9);
      // yellow and black POLICE barricades
      for (const [s, lat] of [[K.s0 + 0.5, -0.4], [K.s0 + 4, 0.6]]) {
        const [x, z] = at(L, s, lat);
        for (let k = 0; k < 6; k++) b.box(0.32, 0.5, 0.06, k % 2 ? '#111' : '#fbc02d', x + L.lx * (k - 2.5) * 0.32, 0.75, z + L.lz * (k - 2.5) * 0.32, 0, L.h + Math.PI / 2, 0);
        for (const e of [-1, 1]) b.box(0.07, 1.0, 0.5, '#333', x + L.lx * e * 0.95, 0.5, z + L.lz * e * 0.95, 0, L.h, 0);
      }
      const KH = '#b49a6a';
      person(K.s0 - 1, -0.9, faceTo(K.s0 - 1, -0.9, K.s0 - 12, 0), 2, { v: 0, top: KH, low: KH });
      person(K.s0 + 6.5, 1.6, faceTo(K.s0 + 6.5, 1.6, K.s0, 0), 1, { v: 0, top: KH, low: KH });
      person(K.s0 + 7.5, 2.2, faceTo(K.s0 + 7.5, 2.2, K.s0 + 6.5, 1.6), 5, { v: 0 });              // someone without a licence, explaining
      const [sx, sz] = at(L, K.s1 - 6.5, 1.3);
      const bike = new THREE.Mesh(scooterGeometry('#212121', '#e8d28e'), vcMat); bike.position.set(sx, 0, sz); bike.rotation.y = L.h + 0.3; g.add(bike);
    }
    if (kind === 'unload') {
      vehicle(r() < 0.5 ? goodsAutoGeometry() : tempoGeometry('#2e7d32'), K.s1 - 3, 0.6);
      for (let k = 0; k < 9; k++) { const [x, z] = at(L, K.s0 + 1.5 + (k % 3) * 0.75, 0.2 + Math.floor(k / 3) * 0.55); b.add(new THREE.CapsuleGeometry(0.24, 0.42, 3, 8), '#d7c9a8', x, 0.22 + (k > 5 ? 0.38 : 0), z, Math.PI / 2, L.h + (k % 2) * 0.4, 0, 1, 1, 1, 'YXZ'); }
      for (let k = 0; k < 3; k++) person(K.s0 + 4 + k * 1.6, 1.6 + (k % 2) * 0.6, L.h + (k % 2 ? Math.PI / 2 : -Math.PI / 2), k === 1 ? 5 : 0, { v: 1, low: '#3a5e8c', top: '#f2f2ee' });
      person(K.s0 - 0.8, -0.5, faceTo(K.s0 - 0.8, -0.5, K.s0 - 10, -2), 2, { v: 1 });
    }
    if (!b.empty) g.add(b.mesh(vcMat));
    this.group.add(g);
    // the lane is shut from s0 to s1; the player can't drive through the stuff either
    const [ax, az] = at(L, K.s0, 0), [bx, bz] = at(L, K.s1, 0);
    const minX = Math.min(ax, bx) - (L.fz ? 1.45 : 0), maxX = Math.max(ax, bx) + (L.fz ? 1.45 : 0);
    const minZ = Math.min(az, bz) - (L.fx ? 1.45 : 0), maxZ = Math.max(az, bz) + (L.fx ? 1.45 : 0);
    this.world.colliders.add(minX, minZ, maxX, maxZ, 'block');
    this.colliders = this.colliders ?? [];
    this.colliders.push({ minX, minZ, maxX, maxZ });
    const closure = { key: laneKey(L.a, L.b), s0: K.s0, s1: K.s1, kind };
    this.traffic.closures.push(closure);
    this.crowd.addGroup(people, { always: true, tag: kind });
    const [cx, cz] = at(L, (K.s0 + K.s1) / 2, 0);
    const road = L.fz ? ROAD_NAMES.v[L.a[0]] : ROAD_NAMES.h[L.a[1]];
    this.list.push({ kind, x: cx, z: cz, L, closure, title: K.title, sub: `${road} · ${K.sub}`, told: false });
  }

  // a roadblock nearby (going round it on the wrong side isn't an offence)
  excuse(x, z) {
    for (const b of this.list) if (Math.abs(b.x - x) < 22 && Math.abs(b.z - z) < 22) return true;
    return this.jaatha.near(x, z, 24);
  }

  update(dt, t, hour, player) {
    const on = Math.sin(t * 6) > 0;
    for (const m of this.blink) m.color.set(on ? '#ffb300' : '#3a2a00');
    this.jaatha.update(dt, t, hour);
    // news as you come up to one
    for (const b of [...this.list, this.jaatha]) {
      if (b.hidden) continue;
      const d = Math.hypot(b.x - player.pos.x, b.z - player.pos.z);
      if (d < 110 && !b.told) { b.told = true; return b; }
      if (d > 220) b.told = false;
    }
    return null;
  }
}

// ---------------- the jaatha: a party procession walking the road behind its loudspeaker jeep ----------------
class Jaatha {
  constructor(scene, crowd, traffic, loop, party) {
    this.crowd = crowd; this.traffic = traffic; this.party = party; this.kind = 'jaatha';
    this.title = `${party.en.split(' ').map((w) => w[0] + w.slice(1).toLowerCase()).join(' ')} jaatha`;
    this.sub = 'A procession is walking the road · crawl behind or go round';
    // the path round the loop: down each lane, straight across the junctions
    this.pts = [];
    for (let k = 0; k < loop.length; k++) {
      const L = lane(loop[k], loop[(k + 1) % loop.length]);
      this.pts.push({ p: at(L, 0), L, s: 0 }, { p: at(L, LEN), L, s: LEN });
    }
    this.cum = [0];
    for (let k = 1; k <= this.pts.length; k++) {
      const a = this.pts[k - 1].p, b = this.pts[k % this.pts.length].p;
      this.cum.push(this.cum[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.total = this.cum[this.cum.length - 1];
    this.d = 40;
    // the marchers: rows of three, a banner across the front, party flags all along
    const r = mulberry32(99), spec = [];
    for (let k = 0; k < 36; k++) spec.push({ x: 0, z: 0, h: 0, pose: k % 5 === 2 ? 2 : 0, v: k % 7 === 3 ? 2 : r() < 0.55 ? 1 : 0, top: k % 4 === 0 ? party.col : undefined, low: r() < 0.7 ? '#f4f0e4' : undefined });
    this.people = crowd.addGroup(spec, { always: true, tag: 'jaatha' });
    for (const p of this.people) { p.mode = 'parade'; p.ph = r() * 9; }
    this.group = new THREE.Group(); scene.add(this.group);
    const c = document.createElement('canvas'); c.width = 1024; c.height = 256;
    const x = c.getContext('2d');
    x.fillStyle = party.col; x.fillRect(0, 0, 1024, 256);
    x.fillStyle = party.col2; x.fillRect(0, 200, 1024, 18); x.fillRect(0, 38, 1024, 18);
    x.fillStyle = party.col2; x.font = `800 92px ${FONT_PAINT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(`${party.ml} ജാഥ`, 512, 128, 980);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    this.banner = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 0.72), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
    this.banner.castShadow = true;
    const poles = new Bucket();
    for (const s of [-1, 1]) poles.box(0.04, 2.3, 0.04, '#6d4c2f', s * 1.45, 1.15 - 0.16, 0);
    this.bannerGroup = new THREE.Group(); this.bannerGroup.add(this.banner, poles.mesh(vcMat)); this.banner.position.y = 1.85;
    this.group.add(this.bannerGroup);
    const fb = new Bucket();
    fb.box(0.025, 1.7, 0.025, '#d8d8d8', 0, 0.85, 0);
    fb.box(0.02, 0.38, 0.6, party.col, 0, 1.5, -0.3);
    fb.box(0.021, 0.12, 0.6, party.col2, 0, 1.5, -0.3);
    const fg = fb.merge();
    this.flags = this.people.filter((p, k) => k % 4 === 1).map(() => { const m = new THREE.Mesh(fg, vcMat); m.castShadow = true; this.group.add(m); return m; });
    this.jeep = new THREE.Mesh(jeepGeometry(party.col), vcMat); this.jeep.castShadow = true; this.group.add(this.jeep);
    this.cl = [{ key: '', s0: 0, s1: 0, kind: 'jaatha' }, { key: '', s0: 0, s1: 0, kind: 'jaatha' }];
    this.x = 0; this.z = 0; this.hidden = true;
  }
  // position on the loop at distance d: [x, z, heading, lane, s]
  where(d) {
    d = ((d % this.total) + this.total) % this.total;
    let k = 0; while (this.cum[k + 1] < d) k++;
    const a = this.pts[k], b = this.pts[(k + 1) % this.pts.length], u = (d - this.cum[k]) / (this.cum[k + 1] - this.cum[k] || 1);
    const x = a.p[0] + (b.p[0] - a.p[0]) * u, z = a.p[1] + (b.p[1] - a.p[1]) * u;
    const h = Math.atan2(b.p[0] - a.p[0], b.p[1] - a.p[1]);
    const inLane = k % 2 === 0;             // even pieces run down a lane, odd ones cross a junction
    return { x, z, h, L: inLane ? a.L : null, s: inLane ? u * LEN : 0 };
  }
  near(x, z, r) { return !this.hidden && Math.hypot(this.x - x, this.z - z) < r + 25; }
  update(dt, t, hour) {
    const out = (hour >= 9.5 && hour < 12) || (hour >= 16 && hour < 18.5);
    if (!out) {
      if (!this.hidden) { this.hidden = true; this.group.visible = false; for (const p of this.people) p.mode = 'gone'; this.setClosures(null, null); this.d += 210; }
      return;
    }
    if (this.hidden) { this.hidden = false; this.group.visible = true; for (const p of this.people) p.mode = 'parade'; }
    // a slow walk, stopping now and then for the speeches
    this.pause = (this.pause ?? 0) - dt;
    if (this.pause < -40) this.pause = 8;
    const v = this.pause > 0 ? 0 : 1.05;
    this.d += v * dt;
    const head = this.where(this.d + 9), front = this.where(this.d);
    this.x = front.x; this.z = front.z;
    this.jeep.position.set(head.x, 0, head.z); this.jeep.rotation.y = head.h;
    this.people.forEach((p, k) => {
      const row = Math.floor(k / 3), col = (k % 3) - 1;
      const w = this.where(this.d - row * 1.25 - (k % 2) * 0.2);
      const lx = Math.cos(w.h), lz = -Math.sin(w.h);
      p.x = w.x + lx * col * 0.82; p.z = w.z + lz * col * 0.82; p.h = w.h;
      p.walk = v ? 1 : 0.05; p.ph += dt * (v ? 5.6 : 1.2);
      p.pose = v ? (k % 5 === 2 ? 2 : 0) : (k % 3 === 0 ? 2 : 0);   // fists in the air when they stop for slogans
    });
    // banner held by the first row; flags along the column
    const f = this.where(this.d + 0.5);
    this.bannerGroup.position.set(f.x, 0, f.z); this.bannerGroup.rotation.y = f.h;
    this.people.filter((p, k) => k % 4 === 1).forEach((p, k) => {
      const m = this.flags[k]; m.position.set(p.x + Math.cos(p.h) * -0.28, 0.55, p.z - Math.sin(p.h) * -0.28);
      m.rotation.set(0, p.h + Math.sin(t * 2.5 + k) * 0.25, 0);
    });
    // the lane it fills, from the last row to the jeep
    const tail = this.where(this.d - 15.5), top = this.where(this.d + 11.5);
    this.setClosures(tail, top);
    // they're people on the road: the traffic must not drive into them
    for (const p of this.people) {
      p.ob = p.ob ?? { pos: { x: 0, z: 0 }, halfLen: 0.35, halfW: 0.35, speed: 0 };
      p.ob.pos.x = p.x; p.ob.pos.z = p.z;
      this.crowd.onRoad.push(p.ob);
    }
    this.jeepOb = this.jeepOb ?? { pos: { x: 0, z: 0 }, halfLen: 1.9, halfW: 0.85, speed: 0 };
    this.jeepOb.pos.x = head.x; this.jeepOb.pos.z = head.z;
    this.crowd.onRoad.push(this.jeepOb);
  }
  setClosures(tail, top) {
    const cls = this.traffic.closures;
    for (const c of this.cl) { const k = cls.indexOf(c); if (k >= 0) cls.splice(k, 1); }
    if (!tail) return;
    const add = (c, L, s0, s1) => { c.key = laneKey(L.a, L.b); c.s0 = s0; c.s1 = s1; cls.push(c); };
    if (tail.L && top.L && tail.L === top.L) add(this.cl[0], tail.L, tail.s, top.s);
    else {
      if (tail.L) add(this.cl[0], tail.L, tail.s, LEN);
      if (top.L) add(this.cl[1], top.L, 0, top.s);
    }
  }
}
