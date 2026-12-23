// The town crowd: hundreds of people on the footpaths, at bus stops, round the chaya kadas, crossing at
// the junctions, gathered round an accident. They are instanced (one draw call per body type), and
// their legs and arms swing in the vertex shader, so a full Kochi rush hour costs about as much to draw
// as three or four autos. The few skinned people in pedestrians.js are still the ones who talk.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { N, B, gx, hasFootpath, blockKind, mulberry32, LANDMARKS } from './config.js';

// ---------------- when people are out ----------------
// share of the town's people on the street at game hour h (rush 8–10:30 and 4:30–7:30)
export function streetShare(h) {
  if (h < 5) return 0.12;
  if (h < 7) return 0.35;
  if (h < 8) return 0.85;
  if (h < 10.5) return 1;
  if (h < 16.5) return 0.72;
  if (h < 19.5) return 1;
  if (h < 21.5) return 0.55;
  return 0.25;
}
export const isRush = (h) => (h >= 8 && h < 10.5) || (h >= 16.5 && h < 19.5);

// ---------------- bodies ----------------
// every vertex carries aPart = (part, colour slot, pivot height)
// part: 0 still, 1/2 left/right leg, 3/4 left/right arm · slot: 0 own colour, 1 top, 2 bottom, 3 skin
const SKIN = '#9a6440', HAIR = '#15110e', SANDAL = '#2b211a';
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
class Body {
  constructor() { this.geos = []; }
  add(geo, color, slot, part, pivot, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const g = (geo.index ? geo : geo.toNonIndexed()).clone();
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    g.deleteAttribute('uv');
    g.applyMatrix4(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)));
    const n = g.attributes.position.count, c = new THREE.Color(color), col = new Float32Array(n * 3), ap = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { col.set([c.r, c.g, c.b], k * 3); ap.set([part, slot, pivot], k * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(ap, 3));
    this.geos.push(g);
  }
  box(w, h, d, color, slot, part, pivot, x, y, z, rx, ry, rz) { this.add(new THREE.BoxGeometry(w, h, d), color, slot, part, pivot, x, y, z, rx, ry, rz); }
  merge(scale = 1) {
    const g = mergeGeometries(this.geos, false);
    if (scale !== 1) {
      g.scale(scale, scale, scale);
      const ap = g.attributes.aPart; for (let k = 0; k < ap.count; k++) ap.setZ(k, ap.getZ(k) * scale);
    }
    g.computeBoundingSphere();
    return g;
  }
}
const HIP = 0.86, SH = 1.4;
function head(b, { moustache, bun, long, jasmine }) {
  b.add(new THREE.CylinderGeometry(0.052, 0.06, 0.12, 8), SKIN, 3, 0, 0, 0, 1.5, 0);
  b.add(new THREE.SphereGeometry(0.112, 10, 8), SKIN, 3, 0, 0, 0, 1.62, 0.005, 0, 0, 0, 0.92, 1.08, 0.96);
  b.add(new THREE.SphereGeometry(0.118, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52), HAIR, 0, 0, 0, 0, 1.635, -0.012, -0.25, 0, 0, 0.98, 0.95, 1);
  if (moustache) b.box(0.075, 0.018, 0.02, '#17110d', 0, 0, 0, 0, 1.578, 0.104);
  if (bun) b.add(new THREE.SphereGeometry(0.068, 8, 6), HAIR, 0, 0, 0, 0, 1.6, -0.125);
  if (jasmine) b.add(new THREE.TorusGeometry(0.07, 0.016, 5, 10, Math.PI * 1.3), '#fbfbf1', 0, 0, 0, 0, 1.6, -0.13, 0, 0, -0.6);
  if (long) b.box(0.2, 0.44, 0.05, HAIR, 0, 0, 0, 0, 1.4, -0.11);
}
function arms(b, sleeveLen = 0.24, sleeveSlot = 1) {
  for (const [s, part] of [[-1, 3], [1, 4]]) {
    b.box(0.1, sleeveLen, 0.11, '#ffffff', sleeveSlot, part, SH, s * 0.255, SH - 0.02 - sleeveLen / 2, 0);
    const fl = 0.62 - sleeveLen;
    b.box(0.08, fl, 0.085, SKIN, 3, part, SH, s * 0.258, SH - 0.02 - sleeveLen - fl / 2, 0.005);
    b.add(new THREE.SphereGeometry(0.048, 6, 5), SKIN, 3, part, SH, s * 0.258, SH - 0.66, 0.01);
  }
}
function legs(b, slot = 2, len = 0.82) {
  for (const [s, part] of [[-1, 1], [1, 2]]) {
    b.box(0.14, len, 0.16, '#ffffff', slot, part, HIP, s * 0.095, 0.06 + len / 2, 0);
    b.box(0.11, 0.06, 0.22, SANDAL, 0, part, HIP, s * 0.095, 0.03, 0.04);
  }
}
function manPants() {
  const b = new Body();
  legs(b);
  b.box(0.36, 0.16, 0.22, '#ffffff', 2, 0, 0, 0, 0.86, 0);
  b.box(0.4, 0.56, 0.23, '#ffffff', 1, 0, 0, 0, 1.18, 0);
  arms(b); head(b, { moustache: true });
  return b;
}
function manMundu() {
  const b = new Body();
  for (const [s, part] of [[-1, 1], [1, 2]]) {
    b.box(0.11, 0.26, 0.12, SKIN, 3, part, HIP, s * 0.09, 0.16, 0);
    b.box(0.11, 0.06, 0.22, SANDAL, 0, part, HIP, s * 0.09, 0.03, 0.04);
  }
  b.add(new THREE.CylinderGeometry(0.2, 0.235, 0.7, 10), '#ffffff', 2, 0, 0, 0, 0.6, 0);
  b.add(new THREE.CylinderGeometry(0.205, 0.205, 0.05, 10), '#d8b24a', 0, 0, 0, 0, 0.93, 0);      // kasavu waist fold
  b.box(0.4, 0.5, 0.23, '#ffffff', 1, 0, 0, 0, 1.2, 0);
  b.box(0.42, 0.05, 0.24, '#ffffff', 1, 0, 0, 0, 0.96, 0);
  arms(b); head(b, { moustache: true });
  return b;
}
function womanSaree() {
  const b = new Body();
  b.add(new THREE.CylinderGeometry(0.19, 0.27, 0.86, 10), '#ffffff', 2, 0, 0, 0, 0.47, 0);
  b.add(new THREE.CylinderGeometry(0.272, 0.272, 0.06, 10), '#d4a017', 0, 0, 0, 0, 0.07, 0);      // gold border
  for (const s of [-1, 1]) b.box(0.09, 0.05, 0.14, '#3a2a22', 0, 0, 0, s * 0.08, 0.025, 0.16);
  b.box(0.35, 0.48, 0.21, '#ffffff', 1, 0, 0, 0, 1.15, 0);
  b.box(0.2, 0.66, 0.225, '#ffffff', 2, 0, 0, 0.03, 1.15, 0.006, 0, 0, 0.45);                     // the drape across
  b.box(0.17, 0.55, 0.03, '#ffffff', 2, 0, 0, -0.11, 1.1, -0.115);                                 // pallu down the back
  arms(b, 0.16); head(b, { bun: true, jasmine: true });
  return b;
}
function womanChuri() {
  const b = new Body();
  legs(b, 2, 0.78);
  b.box(0.38, 0.8, 0.23, '#ffffff', 1, 0, 0, 0, 1.02, 0);
  b.box(0.44, 0.07, 0.26, '#ffffff', 2, 0, 0, 0, 1.38, 0);
  for (const s of [-1, 1]) b.box(0.1, 0.52, 0.02, '#ffffff', 2, 0, 0, s * 0.12, 1.1, 0.125);
  arms(b, 0.3); head(b, { long: true });
  return b;
}
function kid() {
  const b = manPants();
  b.geos.pop();                                     // no moustache
  b.box(0.3, 0.34, 0.13, '#1e5aa8', 0, 0, 0, 0, 1.16, -0.18);   // school bag
  return b;
}
function umbrellaGeo() {
  const g = [];
  const can = new THREE.ConeGeometry(0.6, 0.26, 10, 1, false).translate(0.12, 2.12, 0.14);
  const stick = new THREE.CylinderGeometry(0.012, 0.012, 0.78, 5).translate(0.12, 1.66, 0.14);
  for (const x of [can, stick]) { x.deleteAttribute('uv'); g.push(x.index ? x : x); }
  const m = mergeGeometries(g.map((x) => (x.index ? x.toNonIndexed() : x)), false);
  const n = m.attributes.position.count, col = new Float32Array(n * 3), c = new THREE.Color('#141414');
  for (let k = 0; k < n; k++) col.set([c.r, c.g, c.b], k * 3);
  m.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return m;
}

const VARIANTS = [
  { name: 'pants', build: () => manPants().merge() },
  { name: 'mundu', build: () => manMundu().merge() },
  { name: 'saree', build: () => womanSaree().merge() },
  { name: 'churi', build: () => womanChuri().merge() },
  { name: 'kid', build: () => kid().merge(0.66) },
];
const SHIRT = ['#f2f2ee', '#9cc3e6', '#d6c7a1', '#4f7cac', '#b03a2e', '#2e7d32', '#e0b04f', '#6d4c41', '#8e9aa6', '#f5e6c8', '#1f3a5f', '#ffffff', '#c9d6e8', '#7a2e3b'];
const PANTS = ['#2b2f38', '#4a4f57', '#3e3426', '#22252b', '#6b5b45', '#1d2a44', '#5a5f66'];
const MUNDU = ['#f4f0e4', '#efe8d4', '#f7f3ea', '#f4f0e4', '#3a5e8c', '#6a2a2a', '#2f5d3a', '#e8dcc0'];
const SAREE = ['#e7c560', '#c2185b', '#2e7d32', '#6a1b9a', '#f5f0e1', '#e65100', '#1565c0', '#00897b', '#ad1457', '#f2e3c6'];
const BLOUSE = ['#c2185b', '#2e7d32', '#6a1b9a', '#e65100', '#1565c0', '#b71c1c', '#f9a825'];
const KURTA = ['#e91e63', '#ffb300', '#7e57c2', '#26a69a', '#ef5350', '#5c6bc0', '#ffffff', '#8d6e63', '#ec407a'];
const LEGGING = ['#f5f5f5', '#212121', '#c2185b', '#ffe082', '#37474f'];
const UNIFORM = [['#f5f5f5', '#1d2a5a'], ['#bcd7f0', '#1d2a5a'], ['#f5f5f5', '#5a3d2b'], ['#e8d9a8', '#3b4d2a']];
const pick = (r, a) => a[Math.floor(r() * a.length)];

// ---------------- material: colour slots + walking in the vertex shader ----------------
const DEFORM = /* glsl */ `
  {
    float ph = iAnim.x, wk = iAnim.y, pose = iAnim.z;
    float part = aPart.x, pv = aPart.z;
    float sw = sin(ph) * 0.55 * wk;
    float a = 0.0;
    if (part > 0.5 && part < 1.5) a = sw;
    else if (part > 1.5 && part < 2.5) a = -sw;
    else if (part > 2.5 && part < 3.5) a = -sw * 0.8 + (pose > 4.5 && pose < 5.5 ? -0.35 + sin(ph * 1.7) * 0.22 : 0.0);
    else if (part > 3.5) {
      a = sw * 0.8;
      if (pose > 0.5 && pose < 1.5) a = -1.25;                          // looking at the phone
      else if (pose > 1.5 && pose < 2.5) a = -2.75 + sin(ph * 4.0) * 0.25; // waving
      else if (pose > 2.5 && pose < 3.5) a = -1.5;                       // holding an umbrella
      else if (pose > 4.5 && pose < 5.5) a = -0.5 + sin(ph * 1.3 + 1.0) * 0.3; // talking with the hands
    }
    if (a != 0.0) {
      float c = cos(a), s = sin(a);
      vec2 q = vec2(transformed.y - pv, transformed.z);
      transformed.y = pv + q.x * c - q.y * s;
      transformed.z = q.x * s + q.y * c;
    }
    transformed.y += abs(sin(ph)) * 0.03 * wk;
  }
`;
function patch(shader, withColor) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec3 aPart;\nattribute vec4 iAnim;\nattribute vec3 iTop;\nattribute vec3 iLow;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + DEFORM);
  if (withColor) shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
    { float sl = aPart.y;
      if (sl > 0.5 && sl < 1.5) vColor.xyz = iTop;
      else if (sl > 1.5 && sl < 2.5) vColor.xyz = iLow;
      else if (sl > 2.5) vColor.xyz *= iAnim.w; }`);
}
const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
bodyMat.onBeforeCompile = (s) => patch(s, true);
bodyMat.customProgramCacheKey = () => 'crowd-body';
bodyMat.userData.noDust = true;        // the dust layer would share one shader key with every other vertex-coloured material
const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
depthMat.onBeforeCompile = (s) => patch(s, false);
depthMat.customProgramCacheKey = () => 'crowd-depth';
const umbMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 });

// ---------------- bus stops (shared with the traffic, so buses stop where people wait) ----------------
// every stop sits on the +z footpath of horizontal road `row`; buses heading −x pull in there
export function busStops(world) {
  const stops = world.props.shelters.map((s) => ({ x: s.x, z: s.z - 0.6, row: s.j, dir: -1, shelter: true }));
  const r = mulberry32(611);
  for (const [k, lm] of Object.entries(LANDMARKS)) {
    if (!['busstand', 'railway', 'hospital', 'mall', 'stadium', 'temple', 'school'].includes(lm.kind)) continue;
    const [i, j] = k.split(',').map(Number);
    if (!hasFootpath(i, j)) continue;
    stops.push({ x: gx(i) + 18 + r() * 24, z: gx(j) + 6.4, row: j, dir: -1, lm: lm.kind });
  }
  return stops;
}

// ---------------- the crowd ----------------
const BUSY = new Set(['busstand', 'railway', 'hospital', 'temple', 'church', 'mosque', 'mall', 'stadium', 'fishmarket', 'jetty', 'school', 'toddy']);
const R_SHOW = 125;   // drawn within this distance of the camera

export class Crowd {
  constructor(scene, world, { density = 1, seed = 2026 } = {}) {
    this.scene = scene; this.world = world;
    const r = (this.r = mulberry32(seed));
    this.all = [];
    this.onRoad = [];                // people standing in or crossing a carriageway: the traffic stops for them
    this.share = 1; this.raining = false; this.day = 'normal';
    this.stops = busStops(world);
    const col = world.colliders, tmp = new THREE.Vector3();
    const free = (x, z) => { tmp.set(x, 0, z); col.resolve(tmp, 0.28); return [tmp.x, tmp.z]; };

    // walkers: every footpath loop, thicker round the busy places
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      if (!hasFootpath(i, j)) continue;
      const kind = blockKind(i, j), busy = BUSY.has(kind);
      const n = Math.round((busy ? 40 : 18 + r() * 9) * density);
      for (let k = 0; k < n; k++) {
        const p = this.person(r);
        const inset = 5.7 + r() * 1.9;
        Object.assign(p, { mode: 'walk', i, j, inset, S: B - 2 * inset, u: r() * (B - 2 * inset) * 4, dir: r() < 0.5 ? 1 : -1, speed: (p.v === 4 ? 1.15 : 1.0) + r() * 0.45, crossy: r() < (busy ? 0.4 : 0.25) });
        this.placeWalker(p);
      }
    }
    // people waiting at the bus stops
    this.stops.forEach((s, si) => {
      s.people = [];
      const n = Math.round((s.shelter ? 9 : 12) * density + r() * 5);
      for (let k = 0; k < n; k++) {
        const p = this.person(r);
        const [x, z] = free(s.x + (r() - 0.5) * (s.shelter ? 6 : 8), s.z + 0.2 + r() * 1.1);
        Object.assign(p, { mode: 'stand', x, z, h: Math.PI + (r() - 0.5) * 0.9, pose: r() < 0.3 ? 1 : r() < 0.2 ? 5 : 0, stop: si, home: [x, z] });
        s.people.push(p);
      }
    });
    // round the chaya kadas: a glass of tea, a newspaper, an argument about politics
    for (const t of world.teaStalls ?? []) {
      const n = Math.round((3 + r() * 4) * density);
      const tx = -t.nz, tz = t.nx;
      for (let k = 0; k < n; k++) {
        const along = (r() - 0.5) * 3.2, out = 1.3 + r() * 1.4;
        const [x, z] = free(t.x + t.nx * out + tx * along, t.z + t.nz * out + tz * along);
        Object.assign(this.person(r, k % 4 === 0 ? 1 : 0), { mode: 'stand', x, z, h: Math.atan2(t.x - x, t.z - z) + (r() - 0.5) * 1.4, pose: r() < 0.45 ? 5 : r() < 0.3 ? 1 : 0 });
      }
    }
    // a few at the shop fronts
    for (const s of world.shops ?? []) {
      if (r() > 0.3 * density) continue;
      const n = 1 + Math.floor(r() * 3);
      for (let k = 0; k < n; k++) {
        const tx = -s.nz, tz = s.nx, along = (r() - 0.5) * Math.min(4, s.len * 0.8);
        const [x, z] = free(s.fx + s.nx * (0.8 + r() * 1.2) + tx * along, s.fz + s.nz * (0.8 + r() * 1.2) + tz * along);
        Object.assign(this.person(r), { mode: 'stand', x, z, h: Math.atan2(s.nx, s.nz) + Math.PI * (r() < 0.5 ? 1 : 0) + (r() - 0.5), pose: r() < 0.35 ? 1 : r() < 0.3 ? 5 : 0 });
      }
    }

    // instanced meshes, sized for everyone
    this.meshes = VARIANTS.map((v, vi) => {
      const cap = Math.max(1, this.all.filter((p) => p.v === vi).length + 120);   // headroom for roadblock crowds
      const geo = v.build();
      const m = new THREE.InstancedMesh(geo, bodyMat, cap);
      m.customDepthMaterial = depthMat;
      m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true;
      m.userData.anim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      m.userData.top = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
      m.userData.low = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iAnim', m.userData.anim); geo.setAttribute('iTop', m.userData.top); geo.setAttribute('iLow', m.userData.low);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0; scene.add(m);
      return m;
    });
    this.umb = new THREE.InstancedMesh(umbrellaGeo(), umbMat, 1400);
    this.umb.frustumCulled = false; this.umb.castShadow = true; this.umb.count = 0;
    this.umb.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.umb);
    this.extra = [];                  // groups added later (roadblocks, processions)
  }

  person(r, force = -1) {
    const k = r();
    const v = force >= 0 ? force : k < 0.3 ? 0 : k < 0.5 ? 1 : k < 0.72 ? 2 : k < 0.88 ? 3 : 4;
    const top = new THREE.Color(), low = new THREE.Color();
    if (v === 0) { top.set(pick(r, SHIRT)); low.set(pick(r, PANTS)); }
    else if (v === 1) { top.set(pick(r, SHIRT)); low.set(pick(r, MUNDU)); }
    else if (v === 2) { top.set(pick(r, BLOUSE)); low.set(pick(r, SAREE)); }
    else if (v === 3) { top.set(pick(r, KURTA)); low.set(pick(r, LEGGING)); }
    else { const u = pick(r, UNIFORM); top.set(u[0]); low.set(u[1]); }
    const p = {
      v, top, low, skin: 0.72 + r() * 0.5, ph: r() * 20, walk: 0, pose: 0, x: 0, z: 0, h: 0, rk: r(),
      umbLikes: r() < 0.75, sunUmb: v === 2 ? r() < 0.25 : r() < 0.06, fallen: 0, on: true,
    };
    this.all.push(p);
    return p;
  }

  // a group of people for a roadblock scene: [{x, z, h, pose, v?, top?, low?}]
  addGroup(list, opts = {}) {
    const r = this.r, g = [];
    for (const s of list) {
      const p = this.person(r, s.v ?? -1);
      if (s.top) p.top.set(s.top);
      if (s.low) p.low.set(s.low);
      Object.assign(p, { mode: 'stand', x: s.x, z: s.z, h: s.h, pose: s.pose ?? 0, home: [s.x, s.z], always: opts.always, road: s.road, group: opts.tag });
      g.push(p);
    }
    return g;
  }

  placeWalker(p) {
    const x0 = gx(p.i) + p.inset, z0 = gx(p.j) + p.inset, S = p.S, x1 = x0 + S, z1 = z0 + S;
    const L = S * 4, u = ((p.u % L) + L) % L;
    const side = Math.floor(u / S), t = u - side * S;
    let fx, fz;
    if (side === 0) { p.x = x0 + t; p.z = z0; fx = 1; fz = 0; }
    else if (side === 1) { p.x = x1; p.z = z0 + t; fx = 0; fz = 1; }
    else if (side === 2) { p.x = x1 - t; p.z = z1; fx = -1; fz = 0; }
    else { p.x = x0; p.z = z1 - t; fx = 0; fz = -1; }
    p.side = side; p.t = t;
    p.h = Math.atan2(fx * p.dir, fz * p.dir);
  }

  setDay(kind, raining, hour) {
    this.day = kind; this.raining = raining;
    let s = streetShare(hour);
    if (kind === 'hartal') s *= 0.25;
    if (raining) s *= 0.7;
    this.share = s;
  }
  setRain(on) { this.raining = on; }

  // people near a point: proxies for speech bubbles
  near(pos, d) { let n = 0; for (const p of this.all) if (p.on && Math.abs(p.x - pos.x) < d && Math.abs(p.z - pos.z) < d && Math.hypot(p.x - pos.x, p.z - pos.z) < d) n++; return n; }
  proxy(p) { if (!p.px) p.px = { group: { position: new THREE.Vector3() }, fallen: 0 }; p.px.group.position.set(p.x, 0, p.z); p.px.fallen = p.fallen; return p.px; }
  bystanders(pos, n) {
    const out = [];
    for (const p of this.all) { if (out.length >= n) break; if (p.on && !p.fallen && Math.hypot(p.x - pos.x, p.z - pos.z) < 22 && Math.hypot(p.x - pos.x, p.z - pos.z) > 1.5) out.push(this.proxy(p)); }
    return out;
  }

  // ---------------- crossing the road ----------------
  // a walker at the end of a footpath side may carry straight on across the road to the next block
  tryCross(p, traffic) {
    const dir = p.dir, s = p.side;
    let di = [1, 0, -1, 0][s], dj = [0, 1, 0, -1][s];
    if (dir < 0) { di = -di; dj = -dj; }
    const ni = p.i + di, nj = p.j + dj;
    if (ni < 0 || nj < 0 || ni >= N || nj >= N || !hasFootpath(ni, nj)) return false;
    // where the walk lands on the far side
    const S = p.S, tt = dir > 0 ? 0 : S - 0.01;
    const to = { i: ni, j: nj, u: s * S + tt };
    const fx = Math.sin(p.h), fz = Math.cos(p.h);
    const width = 2 * p.inset;
    p.mode = 'wait'; p.cross = { to, x0: p.x, z0: p.z, x1: p.x + fx * width, z1: p.z + fz * width, d: 0, len: width, waited: 0 };
    p.walk = 0;
    return true;
  }
  clearToCross(p, traffic, player) {
    const c = p.cross, mx = (c.x0 + c.x1) / 2, mz = (c.z0 + c.z1) / 2;
    const near = (x, z, sp, h) => {
      const dx = mx - x, dz = mz - z, d = Math.hypot(dx, dz);
      if (d > 22 + sp * 1.6 || sp < 1) return false;
      return dx * Math.sin(h) + dz * Math.cos(h) > -2;       // still coming toward the crossing
    };
    for (const o of traffic.cars) if (near(o.pos.x, o.pos.z, o.speed, o.heading)) return false;
    if (near(player.pos.x, player.pos.z, Math.abs(player.speed), player.heading)) return false;
    return true;
  }

  // ---------------- per frame ----------------
  update(dt, t, player, traffic, events, camera) {
    const px = player.pos.x, pz = player.pos.z, ps = Math.abs(player.speed);
    const pfx = Math.sin(player.heading), pfz = Math.cos(player.heading);
    const cx = camera.position.x, cz = camera.position.z;
    this.onRoad.length = 0;
    this.refillAt = (this.refillAt ?? 0) - dt;
    if (this.refillAt <= 0) { this.refillAt = 2; this.refill(t, camera); }
    this.missCd = (this.missCd ?? 0) - dt;
    const counts = [0, 0, 0, 0, 0];
    let umbN = 0;
    const share = this.share;
    for (const p of this.all) {
      // who is out right now (changes only out of sight)
      const want = p.always || p.mode === 'cross' || p.mode === 'board' || p.rk < share;
      const dc = Math.abs(p.x - cx) + Math.abs(p.z - cz);
      if (want !== p.on && (dc > 150 || !p.seen)) p.on = want;
      if (!p.on) continue;
      if (p.mode === 'gone') { p.seen = false; continue; }
      const dx = px - p.x, dz = pz - p.z, d2 = dx * dx + dz * dz;

      if (p.fallen > 0) {
        p.fallen -= dt;
        if (p.fallen <= 0) p.fallen = 0;
      } else if (d2 < 1.5 && ps > 2.2 && !player.towed) {   // a towed auto: they just step out of the way
        // knocked down
        p.fallen = 4; p.fallH = Math.atan2(-dx, -dz);
        events.push({ type: 'ped', person: this.proxy(p), footpath: player.zone === 'footpath' });
      } else {
        if (d2 < 1.1) {                                   // nudged aside by a slow auto
          const d = Math.sqrt(d2) || 1;
          p.x -= (dx / d) * (1.05 - d) ; p.z -= (dz / d) * (1.05 - d);
          if (p.home && p.mode === 'stand') p.home = [p.x, p.z];
        }
        if (d2 < 7 && ps > 6 && this.missCd <= 0 && !(p.missCd > t)) { p.missCd = t + 10; this.missCd = 2.5; events.push({ type: 'nearmiss', person: this.proxy(p) }); }
        this.step(p, dt, t, player, traffic, px, pz, ps, pfx, pfz, d2);
      }

      // draw
      if (dc > R_SHOW * 1.35) { p.seen = false; continue; }
      const ddx = p.x - cx, ddz = p.z - cz;
      if (ddx * ddx + ddz * ddz > R_SHOW * R_SHOW) { p.seen = false; continue; }
      p.seen = true;
      const m = this.meshes[p.v], i = counts[p.v]++;
      if (i >= m.instanceMatrix.count) { counts[p.v]--; continue; }
      const e = m.instanceMatrix.array, o = i * 16;
      if (p.fallen > 0) {
        _m.makeRotationY(p.fallH ?? 0).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
        _m.setPosition(p.x, 0.15, p.z);
        _m.toArray(e, o);
      } else {
        const c = Math.cos(p.h), s = Math.sin(p.h);
        e[o] = c; e[o + 1] = 0; e[o + 2] = -s; e[o + 3] = 0;
        e[o + 4] = 0; e[o + 5] = 1; e[o + 6] = 0; e[o + 7] = 0;
        e[o + 8] = s; e[o + 9] = 0; e[o + 10] = c; e[o + 11] = 0;
        e[o + 12] = p.x; e[o + 13] = p.y ?? 0.16; e[o + 14] = p.z; e[o + 15] = 1;
      }
      const umb = !p.fallen && p.v !== 4 && (this.raining ? p.umbLikes : p.sunUmb) && p.pose !== 2;
      const an = m.userData.anim.array;
      an[i * 4] = p.ph; an[i * 4 + 1] = p.fallen ? 0 : p.walk; an[i * 4 + 2] = umb && p.pose === 0 ? 3 : p.pose; an[i * 4 + 3] = p.skin;
      const tp = m.userData.top.array, lw = m.userData.low.array;
      tp[i * 3] = p.top.r; tp[i * 3 + 1] = p.top.g; tp[i * 3 + 2] = p.top.b;
      lw[i * 3] = p.low.r; lw[i * 3 + 1] = p.low.g; lw[i * 3 + 2] = p.low.b;
      if (umb && umbN < this.umb.instanceMatrix.count) {
        const u = this.umb.instanceMatrix.array, uo = umbN++ * 16;
        for (let k = 0; k < 16; k++) u[uo + k] = e[o + k];
      }
    }
    this.meshes.forEach((m, k) => {
      m.count = counts[k];
      m.instanceMatrix.needsUpdate = true;
      m.userData.anim.needsUpdate = true; m.userData.top.needsUpdate = true; m.userData.low.needsUpdate = true;
    });
    this.umb.count = umbN; this.umb.instanceMatrix.needsUpdate = true;
    this.drawn = counts.reduce((a, b) => a + b, 0);
  }

  step(p, dt, t, player, traffic, px, pz, ps, pfx, pfz, d2) {
    if (p.mode === 'walk') {
      // wait for an auto nosing along the footpath
      const dx = px - p.x, dz = pz - p.z;
      const ahead = dx * Math.sin(p.h) + dz * Math.cos(p.h);
      if (d2 < 9 && ahead > 0 && ps > 0.3) { p.walk = Math.max(0, p.walk - dt * 4); return; }
      p.walk = Math.min(1, p.walk + dt * 3);
      const before = p.side;
      p.u += p.dir * p.speed * dt;
      p.ph += dt * p.speed * 5.4;
      const L = p.S * 4, u = ((p.u % L) + L) % L, side = Math.floor(u / p.S);
      if (side !== before && p.crossy && Math.random() < 0.55) {
        // reached a corner: carry straight on across the road instead of turning the corner
        const keep = p.u;
        p.u = before * p.S + (p.dir > 0 ? p.S - 0.001 : 0.001);
        this.placeWalker(p);
        if (this.tryCross(p, traffic)) return;
        p.u = keep;
      }
      this.placeWalker(p);
      return;
    }
    if (p.mode === 'wait') {
      p.walk = Math.max(0, p.walk - dt * 4);
      p.cross.waited += dt;
      if ((p.checkAt ?? 0) < t) {
        p.checkAt = t + 0.4;
        if (this.clearToCross(p, traffic, player) || p.cross.waited > 14) p.mode = 'cross';
      }
      return;
    }
    if (p.mode === 'cross') {
      const c = p.cross;
      // hold still when an auto bears down: they jump back a step, then go on
      const dx = px - p.x, dz = pz - p.z;
      const toward = -(dx * pfx + dz * pfz);
      const scared = d2 < 30 && ps > 4 && toward > 0;
      p.walk = scared ? Math.max(0, p.walk - dt * 6) : Math.min(1, p.walk + dt * 3);
      if (!scared) { c.d += dt * 1.35; p.ph += dt * 1.35 * 5.6; }
      const k = Math.min(1, c.d / c.len);
      p.x = c.x0 + (c.x1 - c.x0) * k; p.z = c.z0 + (c.z1 - c.z0) * k;
      if (k > 0.12 && k < 0.88) {
        p.ob = p.ob ?? { pos: { x: 0, z: 0 }, halfLen: 0.35, halfW: 0.35, speed: 0 };
        p.ob.pos.x = p.x; p.ob.pos.z = p.z;
        this.onRoad.push(p.ob);
      }
      if (k >= 1) { p.mode = 'walk'; p.i = c.to.i; p.j = c.to.j; p.u = c.to.u; p.cross = null; this.placeWalker(p); }
      return;
    }
    if (p.mode === 'board') {
      const b = p.board, dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz);
      if (d < 0.4 || t > b.until) { p.mode = 'gone'; p.goneUntil = t + 25 + Math.random() * 30; this.gone = true; return; }
      p.h = Math.atan2(dx, dz); p.walk = 1; p.ph += dt * 7;
      p.x += (dx / d) * 1.5 * dt; p.z += (dz / d) * 1.5 * dt;
      return;
    }
    if (p.mode === 'stand') {
      p.walk = 0.06;                 // a little sway
      p.ph += dt * 1.2;
      if (p.road) { this.onRoad.push(p.ob ?? (p.ob = { pos: { x: p.x, z: p.z }, halfLen: 0.35, halfW: 0.35, speed: 0 })); p.ob.pos.x = p.x; p.ob.pos.z = p.z; }
    }
  }

  // a bus pulled in at stop `si`: a few of the people waiting climb aboard
  board(si, bus, t) {
    const s = this.stops[si]; if (!s) return;
    const fx = Math.sin(bus.heading), fz = Math.cos(bus.heading);
    const door = { x: bus.pos.x + fx * 2.6 + Math.cos(bus.heading) * 1.4, z: bus.pos.z + fz * 2.6 - Math.sin(bus.heading) * 1.4, until: t + 9 };
    let n = 2 + Math.floor(Math.random() * 4);
    for (const p of s.people) {
      if (!n) break;
      if (p.mode !== 'stand' || !p.on) continue;
      p.mode = 'board'; p.board = door; n--;
    }
  }
  // people who boarded come back to the stop later (only out of sight)
  refill(t, camera) {
    for (const s of this.stops) for (const p of s.people) {
      if (p.mode !== 'gone' || t < p.goneUntil) continue;
      if (Math.hypot(p.home[0] - camera.position.x, p.home[1] - camera.position.z) < 60) continue;
      p.mode = 'stand'; p.x = p.home[0]; p.z = p.home[1]; p.h = Math.PI + (Math.random() - 0.5) * 0.9;
    }
  }
}

// share of the town's vehicles on the road at game hour h
export function trafficShare(h) {
  if (h < 5) return 0.3;
  if (h < 7) return 0.5;
  if (h < 8) return 0.9;
  if (h < 10.5) return 1;
  if (h < 16.5) return 0.78;
  if (h < 19.5) return 1;
  if (h < 22) return 0.6;
  return 0.35;
}
