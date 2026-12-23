// Models for the street-view test scene. Everything is built from rounded, smooth-shaded shapes with
// vertex colours from one palette, merged per model so each model is one geometry (and can be instanced).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const PAL = {
  yellow: '#FFC61A', ink: '#1E1C26', road: '#4A4750', foot: '#D8CBB5', leafLight: '#5DB83B', leafDark: '#2F7D32',
  tile: '#C4573A', sky: '#8FC3EA', water: '#3E8E9C',
  cream: '#F6E7C8', peach: '#F4BF9A', mint: '#B5DEC6', paleBlue: '#AFCDE6', pink: '#EDB3BB', ochre: '#DDA64A',
  white: '#F7F5EF', bark: '#6B4B36', steel: '#8C8F96', green: '#2F7D32',
};

// ---------- geometry helpers ----------
const _c = new THREE.Color();
export function paint(geo, color, jitter = 0, seed = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  _c.set(color);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const j = jitter ? (rnd() - 0.5) * jitter : 0;
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r * (1 + j); col[i * 3 + 1] = _c.g * (1 + j); col[i * 3 + 2] = _c.b * (1 + j); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
// gradient by height (local y from y0 to y1): bottom colour → top colour
export function paintY(geo, bottom, top, y0, y1) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const p = g.attributes.position, n = p.count, col = new Float32Array(n * 3);
  const a = new THREE.Color(bottom), b = new THREE.Color(top);
  for (let i = 0; i < n; i++) {
    const t = THREE.MathUtils.clamp((p.getY(i) - y0) / (y1 - y0), 0, 1), k = t * t * (3 - 2 * t);
    _c.copy(a).lerp(b, k);
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
export function at(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)));
}
export const merge = (list) => mergeGeometries(list.filter(Boolean), false);
export const rbox = (w, h, d, r = 0.06, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
export const sphere = (r, ws = 18, hs = 12) => new THREE.SphereGeometry(r, ws, hs);
export const cyl = (rt, rb, h, seg = 14) => new THREE.CylinderGeometry(rt, rb, h, seg);
export const capsule = (r, len, seg = 8) => new THREE.CapsuleGeometry(r, len, 4, seg);
// a tube along points (a branch, a rail, a cable)
export const tube = (pts, r, seg = 24, radial = 8) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, radial, false);
// a tapering limb from a to b (used for trunks and branches)
export function limb(a, b, r0, r1, seg = 12) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r1, r0, L, seg, 3);
  g.translate(0, L / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  g.applyQuaternion(q); g.translate(A.x, A.y, A.z);
  return g;
}
export const wheel = (r, w, tyre = PAL.ink, hub = '#c9c9c9') => merge([
  paint(at(new THREE.TorusGeometry(r - w * 0.35, w * 0.45, 10, 24), 0, 0, 0, 0, Math.PI / 2, 0), tyre),
  paint(at(cyl(r * 0.5, r * 0.5, w * 0.7, 16), 0, 0, 0, 0, 0, Math.PI / 2), hub),
]);

// ---------- shade tree ----------
// A thick trunk that splits into 3–4 branches, carrying a canopy of 8–12 big overlapping rounded blobs:
// light green on top, dark green underneath. About 9 m tall and 8 m across.
export function treeGeometry(seed = 1, lean = 0, detail = [24, 16]) {
  let s = seed * 9301 + 49297;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const parts = [];
  const fork = [lean * 0.4, 3.0, 0];
  parts.push(paint(limb([0, -0.2, 0], fork, 0.42, 0.3, 14), PAL.bark));
  // root flare so it sits on the ground
  parts.push(paint(at(sphere(0.55, 14, 8), 0, 0, 0, 0, 0, 0, 1, 0.45, 1), PAL.bark));
  const nb = 3 + Math.floor(r() * 2), tips = [];
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * Math.PI * 2 + r() * 0.8, out = 1.6 + r() * 0.9;
    const mid = [fork[0] + Math.cos(a) * out * 0.5 + lean * 0.3, 4.6 + r() * 0.6, Math.sin(a) * out * 0.5];
    const tip = [fork[0] + Math.cos(a) * out + lean * 0.6, 6.0 + r() * 0.8, Math.sin(a) * out];
    parts.push(paint(limb(fork, mid, 0.24, 0.17, 10), PAL.bark));
    parts.push(paint(limb(mid, tip, 0.17, 0.1, 8), PAL.bark));
    tips.push(tip);
  }
  // canopy: a dome of blobs, the biggest in the middle, smaller ones round the rim and underneath
  const blobs = [];
  const n = 9 + Math.floor(r() * 3);
  const cx = lean * 0.9;
  blobs.push([cx, 7.4, 0, 2.6]);
  for (let i = 0; i < n - 1; i++) {
    const a = (i / (n - 1)) * Math.PI * 2 + r() * 0.5, ring = i % 2 ? 2.6 : 1.7;
    const rad = i % 2 ? 1.6 + r() * 0.5 : 2.0 + r() * 0.5;
    blobs.push([cx + Math.cos(a) * ring, (i % 2 ? 6.3 : 7.3) + r() * 0.5, Math.sin(a) * ring, rad]);
  }
  for (const [x, y, z, rad] of blobs) {
    const g = at(sphere(rad, detail[0], detail[1]), x, y, z, 0, r() * 3, 0, 1, 0.82, 1);
    parts.push(paintY(g, PAL.leafDark, PAL.leafLight, 5.0, 9.6));
  }
  return merge(parts);
}

// a low clipped bush (in tree pits and behind walls)
export function bushGeometry(seed = 1) {
  let s = seed * 7 + 3;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const parts = [];
  for (let i = 0; i < 5; i++) parts.push(paintY(at(sphere(0.45 + r() * 0.25, 14, 10), (r() - 0.5) * 1.1, 0.4 + r() * 0.2, (r() - 0.5) * 0.7, 0, 0, 0, 1, 0.8, 1), PAL.leafDark, PAL.leafLight, 0, 1.1));
  return merge(parts);
}

// coconut palm: a curved ringed trunk and drooping fronds made of leaflet strips
export function palmGeometry(seed = 1) {
  let s = seed * 31 + 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const parts = [];
  const bend = 0.8 + r() * 0.8, H = 10 + r() * 2;
  const pt = (t) => [Math.sin(t * 1.2) * bend, t * H, 0];
  for (let i = 0; i < 10; i++) parts.push(paint(limb(pt(i / 10), pt((i + 1) / 10), 0.24 - i * 0.008, 0.23 - (i + 1) * 0.008, 10), i % 2 ? '#8a7560' : '#7a6650'));
  const top = pt(1);
  parts.push(paint(at(sphere(0.35, 10, 8), top[0], top[1], top[2]), '#6b5a2a'));
  for (let f = 0; f < 11; f++) {
    const a = (f / 11) * Math.PI * 2 + r() * 0.3, len = 3.6 + r() * 0.8;
    const pts = [];
    for (let k = 0; k <= 6; k++) { const t = k / 6; pts.push([top[0] + Math.cos(a) * len * t, top[1] + 0.6 * Math.sin(t * Math.PI * 0.9) - t * t * 1.8, top[2] + Math.sin(a) * len * t]); }
    // the frond: a flattened tube (a long leaf strip)
    const g = tube(pts, 0.32, 14, 6);
    g.scale(1, 1, 1);
    parts.push(paintY(g, PAL.leafDark, PAL.leafLight, top[1] - 2, top[1] + 0.6));
  }
  return merge(parts);
}

// ---------- the auto-rickshaw ----------
// Rounded black-and-yellow body: yellow canopy, black lower body, yellow nose, three wheels, a round
// headlamp, mirrors on stalks, tail lamps. Faces +z (front). The back panel gets the quote and the plate.
export function autoGeometry({ body = PAL.yellow, lower = PAL.ink } = {}) {
  const P = [];
  // floor and rear tub
  P.push(paint(at(rbox(1.36, 0.55, 1.6, 0.16), 0, 0.6, -0.42), lower));
  // canopy (soft roof, rounded all round)
  P.push(paint(at(rbox(1.42, 0.18, 2.1, 0.09), 0, 1.86, -0.2), body));
  P.push(paint(at(rbox(1.38, 0.16, 0.08, 0.04), 0, 1.78, -1.2), lower));           // rear canopy: top rail
  P.push(paint(at(rbox(1.38, 0.2, 0.08, 0.04), 0, 1.2, -1.2), lower));            // and the seat rail, the window open between
  for (const x of [-0.6, 0.6]) P.push(paint(at(rbox(0.18, 0.62, 0.08, 0.04), x, 1.49, -1.2), lower));
  // canopy posts
  for (const x of [-0.66, 0.66]) {
    P.push(paint(at(capsule(0.035, 1.0, 6), x, 1.3, 0.62), lower));
    P.push(paint(at(capsule(0.035, 0.9, 6), x, 1.35, -1.15), lower));
  }
  // nose: windscreen frame + rounded front shell
  P.push(paint(at(rbox(1.18, 0.9, 0.5, 0.22), 0, 0.95, 0.72), body));
  P.push(paint(at(rbox(1.0, 0.6, 0.06, 0.05), 0, 1.6, 0.66, -0.15, 0, 0), '#2a3a4a'));   // windscreen glass
  P.push(paint(at(rbox(0.52, 0.5, 0.42, 0.2), 0, 0.42, 1.0), body));                    // front fork cowl
  P.push(paint(at(sphere(0.12, 16, 12), 0, 0.98, 1.0, 0, 0, 0, 1, 1, 0.6), '#fffbe8'));  // headlamp
  P.push(paint(at(new THREE.TorusGeometry(0.12, 0.03, 8, 20), 0, 0.98, 1.02), '#cfcfcf'));
  // yellow band round the tub
  P.push(paint(at(rbox(1.4, 0.14, 1.64, 0.06), 0, 0.86, -0.42), body));
  // mirrors
  for (const x of [-0.7, 0.7]) {
    P.push(paint(limb([x * 0.85, 1.3, 0.9], [x * 1.08, 1.62, 0.95], 0.015, 0.015, 6), lower));
    P.push(paint(at(sphere(0.08, 12, 8), x * 1.1, 1.66, 0.95, 0, 0, 0, 1, 1.2, 0.35), '#2b2b2b'));
  }
  // handlebar
  P.push(paint(tube([[-0.42, 1.18, 0.48], [0, 1.24, 0.56], [0.42, 1.18, 0.48]], 0.025, 12, 6), '#2b2b2b'));
  // tail lamps and bumper
  for (const x of [-0.5, 0.5]) P.push(paint(at(rbox(0.2, 0.12, 0.06, 0.03), x, 0.62, -1.24), '#d8322b'));
  P.push(paint(at(capsule(0.04, 1.2, 6), 0, 0.33, -1.26, 0, 0, Math.PI / 2), '#a7a7a7'));
  // wheels
  P.push(at(wheel(0.27, 0.16), 0, 0.27, 1.0));
  P.push(at(wheel(0.27, 0.16), -0.62, 0.27, -0.72));
  P.push(at(wheel(0.27, 0.16), 0.62, 0.27, -0.72));
  // rear seat back (visible through the open sides)
  P.push(paint(at(rbox(1.2, 0.5, 0.18, 0.08), 0, 1.0, -0.98), '#3a2f2a'));
  return merge(P);
}

// ---------- scooter (parked on its side stand) ----------
export function scooterGeometry(col = '#c62828') {
  const P = [];
  P.push(paint(at(rbox(0.36, 0.5, 0.42, 0.14), 0, 0.62, 0.55), col));           // front apron
  P.push(paint(at(rbox(0.32, 0.12, 0.7, 0.05), 0, 0.36, 0.05), '#2b2b2b'));       // floor
  P.push(paint(at(rbox(0.4, 0.42, 0.7, 0.16), 0, 0.58, -0.42), col));           // rear body
  P.push(paint(at(capsule(0.14, 0.5, 8), 0, 0.86, -0.38, Math.PI / 2, 0, 0, 1, 0.55, 1), '#1d1d1d'));   // seat
  P.push(paint(limb([0, 0.75, 0.62], [0, 1.08, 0.7], 0.03, 0.03, 6), '#3a3a3a'));
  P.push(paint(tube([[-0.32, 1.08, 0.66], [0, 1.12, 0.72], [0.32, 1.08, 0.66]], 0.022, 10, 6), '#2b2b2b'));
  P.push(paint(at(rbox(0.26, 0.16, 0.16, 0.06), 0, 1.06, 0.76), col));          // headlamp housing
  P.push(paint(at(sphere(0.06, 10, 8), 0, 1.06, 0.85), '#fffbe8'));
  P.push(at(wheel(0.2, 0.1), 0, 0.2, 0.62));
  P.push(at(wheel(0.2, 0.1), 0, 0.2, -0.55));
  return merge(P);
}

// a small hatchback for traffic
export function carGeometry(col = '#e8e6e0') {
  const P = [];
  P.push(paint(at(rbox(1.66, 0.7, 3.7, 0.28), 0, 0.62, 0), col));
  P.push(paint(at(rbox(1.5, 0.6, 2.0, 0.26), 0, 1.18, -0.25), col));
  P.push(paint(at(rbox(1.52, 0.42, 1.9, 0.2), 0, 1.2, -0.25), '#2c3a48'));      // glass band
  for (const x of [-0.6, 0.6]) { P.push(paint(at(rbox(0.3, 0.12, 0.05, 0.04), x, 0.75, 1.86), '#fffbe8')); P.push(paint(at(rbox(0.3, 0.12, 0.05, 0.04), x, 0.8, -1.86), '#d8322b')); }
  for (const [x, z] of [[-0.78, 1.2], [0.78, 1.2], [-0.78, -1.2], [0.78, -1.2]]) P.push(at(wheel(0.31, 0.2), x, 0.31, z));
  return merge(P);
}

// a Kerala town bus: long, rounded, two-tone
export function busGeometry(col = '#1f7a4d', band = '#f2f2ea') {
  const P = [];
  P.push(paint(at(rbox(2.5, 2.4, 10.5, 0.4), 0, 1.75, 0), col));
  P.push(paint(at(rbox(2.52, 0.8, 10.4, 0.2), 0, 2.2, 0), band));
  P.push(paint(at(rbox(2.54, 0.6, 9.6, 0.15), 0, 2.25, 0.1), '#2c3a48'));
  P.push(paint(at(rbox(2.3, 0.18, 10.2, 0.08), 0, 3.0, 0), '#d9d4c8'));
  for (const [x, z] of [[-1.05, 3.6], [1.05, 3.6], [-1.05, -3.3], [1.05, -3.3]]) P.push(at(wheel(0.5, 0.3), x, 0.5, z));
  return merge(P);
}

// ---------- fruit cart with a striped umbrella ----------
export function cartGeometry() {
  const P = [];
  P.push(paint(at(rbox(1.8, 0.16, 1.0, 0.05), 0, 0.82, 0), '#8a5a35'));             // bed
  P.push(paint(at(rbox(1.84, 0.26, 1.04, 0.05), 0, 0.68, 0), '#3d6fb5'));            // painted side
  for (const x of [-0.8, 0.8]) P.push(paint(limb([x, 0.55, 0.4], [x, 0.0, 0.4], 0.03, 0.03, 6), '#5a3a22'));
  P.push(at(wheel(0.38, 0.08, '#2b2b2b', '#a1683a'), 0.55, 0.38, -0.56));
  P.push(at(wheel(0.38, 0.08, '#2b2b2b', '#a1683a'), 0.55, 0.38, 0.56));
  // fruit: mounds of mangoes, oranges, bananas
  let s = 5; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const fruit = [['#f2b51e', 0.07], ['#f08a1c', 0.075], ['#7fb832', 0.08], ['#e23a2a', 0.07]];
  for (let k = 0; k < 70; k++) {
    const [c, rad] = fruit[k % 4], gx = -0.75 + (k % 10) * 0.165, gz = -0.38 + Math.floor(k / 10) % 5 * 0.19;
    P.push(paint(at(sphere(rad, 8, 6), gx + (r() - 0.5) * 0.05, 0.95 + (Math.floor(k / 50)) * 0.1 + r() * 0.04, gz), c));
  }
  // banana bunches hanging from a bar
  P.push(paint(limb([-0.85, 1.5, 0.45], [0.85, 1.5, 0.45], 0.02, 0.02, 6), '#5a3a22'));
  for (let k = 0; k < 4; k++) P.push(paint(at(capsule(0.1, 0.3, 6), -0.6 + k * 0.4, 1.3, 0.45), '#e8c83a'));
  // umbrella pole and canopy: a shallow dome with red and white panels
  P.push(paint(limb([0, 0.9, 0], [0, 2.5, 0], 0.03, 0.025, 8), '#d9d9d9'));
  const ribs = 12, dome = new THREE.SphereGeometry(1.45, ribs * 4, 8, 0, Math.PI * 2, 0, Math.PI * 0.32).toNonIndexed();
  const pos = dome.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const k = Math.floor(((Math.atan2(cz, cx) + Math.PI) / (Math.PI * 2)) * ribs) % 2;
    _c.set(k ? '#e8463a' : '#f7f2e6');
    for (let v = 0; v < 3; v++) col.set([_c.r, _c.g, _c.b], (i + v) * 3);
  }
  dome.deleteAttribute('uv'); dome.setAttribute('color', new THREE.BufferAttribute(col, 3));
  dome.translate(0, 2.55 - 1.45 * Math.cos(Math.PI * 0.32) - 0.0, 0);
  P.push(at(dome, 0, -1.45 * (1 - Math.cos(Math.PI * 0.32)) + 0.05, 0, 0, 0, 0, 1, 0.55, 1));
  return merge(P);
}

// ---------- electric pole (concrete, with a crossarm and insulators) ----------
export function poleGeometry() {
  const P = [];
  P.push(paint(limb([0, 0, 0], [0, 8.6, 0], 0.16, 0.1, 10), '#b9b6ae'));
  P.push(paint(at(rbox(1.9, 0.12, 0.12, 0.04), 0, 8.0, 0), '#6f6f6f'));
  for (const x of [-0.8, 0, 0.8]) P.push(paint(at(cyl(0.05, 0.06, 0.16, 8), x, 8.14, 0), '#e8e2d6'));
  P.push(paint(at(rbox(0.4, 0.5, 0.25, 0.06), 0, 6.4, 0.18), '#5d6168'));       // transformer box
  // a street lamp arm reaching over the road (+x)
  P.push(paint(tube([[0, 7.2, 0], [0.8, 7.5, 0], [1.6, 7.4, 0]], 0.04, 10, 6), '#7a7a7a'));
  P.push(paint(at(capsule(0.1, 0.3, 8), 1.7, 7.32, 0, 0, 0, Math.PI / 2), '#e8e2d6'));
  return merge(P);
}
// a sagging cable between two points
export function cable(a, b, sag = 0.9, r = 0.018) {
  const pts = [];
  for (let k = 0; k <= 16; k++) { const t = k / 16; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]); }
  return paint(tube(pts, r, 32, 5), '#26252b');
}

// ---------- green railing (along the footpath edge or on top of a wall) ----------
export function railingGeometry(len, h = 0.95) {
  const P = [];
  for (let z = 0; z <= len + 0.01; z += 1.5) P.push(paint(at(capsule(0.035, h - 0.07, 6), 0, h / 2, -z), PAL.green));
  for (const y of [h - 0.05, h * 0.45]) P.push(paint(at(capsule(0.03, len, 6), 0, y, -len / 2, Math.PI / 2, 0, 0), PAL.green));
  for (let z = 0.15; z < len; z += 0.18) P.push(paint(at(cyl(0.012, 0.012, h * 0.5, 5), 0, h * 0.7, -z), PAL.green));
  return merge(P);
}

// ---------- compound wall with coping and pillars ----------
export function compoundWallGeometry(len, col = PAL.cream, h = 1.6) {
  const P = [];
  P.push(paint(at(rbox(0.24, h, len, 0.05), 0, h / 2, -len / 2), col));
  P.push(paint(at(rbox(0.34, 0.1, len + 0.05, 0.04), 0, h + 0.05, -len / 2), '#e9e2d2'));
  // a soft monsoon stain along the bottom, drawn as colour
  P.push(paint(at(rbox(0.26, 0.3, len, 0.04), 0, 0.15, -len / 2), new THREE.Color(col).multiplyScalar(0.82)));
  for (let z = 0; z <= len + 0.01; z += 3) {
    P.push(paint(at(rbox(0.42, h + 0.2, 0.42, 0.06), 0, (h + 0.2) / 2, -z), col));
    P.push(paint(at(sphere(0.17, 12, 8), 0, h + 0.3, -z), '#e9e2d2'));
  }
  return merge(P);
}

// ---------- buildings ----------
// A Kerala town building, 2–4 floors: rounded walls, recessed windows with frames, grilles and a
// sunshade slab over each, a parapet or a tiled roof, a water tank, sometimes balconies and AC units.
// Faces -x (the road) when placed on the right side; mirror with ry.
export function buildingGeometry({ w = 10, d = 9, floors = 3, col = PAL.peach, roof = 'flat', seed = 1, shopFloor = false, balcony = false } = {}) {
  let s = seed * 131 + 17;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const P = [], fh = 3.1, H = floors * fh;
  const wall = new THREE.Color(col), trim = new THREE.Color(PAL.white), dark = '#2b3440';
  P.push(paint(at(rbox(d, H, w, 0.12), 0, H / 2, 0), wall));
  // floor bands
  for (let f = 1; f < floors; f++) P.push(paint(at(rbox(d + 0.12, 0.16, w + 0.12, 0.05), 0, f * fh, 0), trim));
  // ground stain, soft
  P.push(paint(at(rbox(d + 0.02, 0.5, w + 0.02, 0.06), 0, 0.25, 0), wall.clone().multiplyScalar(0.84)));
  const face = -d / 2;    // the wall facing the road (−x)
  const nWin = Math.max(2, Math.floor(w / 2.6));
  for (let f = shopFloor ? 1 : 0; f < floors; f++) {
    for (let k = 0; k < nWin; k++) {
      const z = -w / 2 + (k + 0.5) * (w / nWin), y = f * fh + 1.55, ww = 1.15, wh = 1.3;
      P.push(paint(at(rbox(0.14, wh + 0.2, ww + 0.2, 0.05, 1), face - 0.03, y, z), trim));            // frame
      P.push(paint(at(rbox(0.1, wh, ww, 0.03, 1), face - 0.02, y, z), dark));                          // recessed glass (frame stands proud of it)
      for (let g = 1; g < 4; g++) P.push(paint(at(cyl(0.015, 0.015, wh, 5), face - 0.12, y, z - ww / 2 + (g * ww) / 4), '#3a3a3a'));   // grille bars
      P.push(paint(at(rbox(0.55, 0.08, ww + 0.5, 0.03, 1), face - 0.27, y + wh / 2 + 0.22, z, 0, 0, -0.12), trim));     // sunshade slab
      if (r() < 0.15) P.push(paint(at(rbox(0.35, 0.4, 0.7, 0.06), face - 0.2, y - 0.95, z + 0.3), '#e9e9e4'));         // AC unit
    }
    if (balcony && f >= 1) {
      const z = -w / 2 + (w / nWin) * 0.5;
      P.push(paint(at(rbox(1.0, 0.14, 2.2, 0.05), face - 0.5, f * fh + 0.1, z), trim));
      P.push(paint(at(rbox(0.06, 0.8, 2.2, 0.03), face - 0.98, f * fh + 0.55, z), '#4a7a5a'));
      // clothes on a line
      for (let c = 0; c < 4; c++) P.push(paint(at(rbox(0.04, 0.5, 0.35, 0.02), face - 0.75, f * fh + 1.7, z - 0.7 + c * 0.45), ['#e8463a', '#3d6fb5', '#f2b51e', '#f7f2e6'][c]));
    }
  }
  // drain pipe
  P.push(paint(at(cyl(0.06, 0.06, H, 8), face - 0.05, H / 2, w / 2 - 0.2), '#5f6a66'));
  if (roof === 'tile') {
    // hip roof in Mangalore tile, with an overhang
    const g = hipRoof(d + 1.2, w + 1.2, 2.2);
    P.push(paint(at(g, 0, H, 0), PAL.tile));
    P.push(paint(at(rbox(d + 1.25, 0.12, w + 1.25, 0.04), 0, H, 0), '#8c3d2a'));
  } else {
    P.push(paint(at(rbox(d + 0.1, 0.6, w + 0.1, 0.08), 0, H + 0.3, 0), wall));
    P.push(paint(at(rbox(d - 0.3, 0.1, w - 0.3, 0.04), 0, H + 0.05, 0), '#cfc8bb'));
    if (r() < 0.8) P.push(paint(at(cyl(0.5, 0.5, 1.1, 18), (r() - 0.5) * d * 0.4, H + 0.6 + 0.55, (r() - 0.5) * w * 0.4), '#1f2024'));   // water tank
  }
  return merge(P);
}
// a hip roof: rectangle base (x by z), ridge along the longer side
export function hipRoof(dx, dz, h) {
  const along = dz >= dx, L = (along ? dz : dx) / 2, S = (along ? dx : dz) / 2, rl = Math.max(0.01, L - S);
  const p = along
    ? [[-S, 0, -L], [S, 0, -L], [S, 0, L], [-S, 0, L], [0, h, -rl], [0, h, rl]]
    : [[-L, 0, -S], [L, 0, -S], [L, 0, S], [-L, 0, S], [-rl, h, 0], [rl, h, 0]].map(([x, y, z]) => [z, y, x]);
  const tris = along ? [[0, 4, 1], [1, 4, 5], [1, 5, 2], [2, 5, 3], [3, 5, 4], [3, 4, 0]] : [[0, 1, 4], [1, 2, 4], [2, 5, 4], [2, 3, 5], [3, 0, 5], [0, 4, 5]];
  const pos = [];
  for (const t of tris) for (const i of t) pos.push(...p[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // make every face point outward/up: flip any triangle whose normal points down
  const a = g.attributes.position, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (let i = 0; i < a.count; i += 3) {
    A.fromBufferAttribute(a, i); B.fromBufferAttribute(a, i + 1); C.fromBufferAttribute(a, i + 2);
    if (B.clone().sub(A).cross(C.clone().sub(A)).y < 0) { a.setXYZ(i + 1, C.x, C.y, C.z); a.setXYZ(i + 2, B.x, B.y, B.z); }
  }
  g.computeVertexNormals();
  return g;
}
