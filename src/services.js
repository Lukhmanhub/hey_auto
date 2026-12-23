// The town's services, so Normal mode and stands run on the same auto as Open World: petrol pumps and
// workshops on the edge of the paddy fields, every chaya kada in the town, and what the Open World code
// (care.js, help.js) needs from a map: places, potholes, a road graph for the tow.
import { roofs } from './roofs.js';
import * as THREE from 'three';
import { N, B, gx, HALF, KERB, ROAD_HALF, ROAD_NAMES } from './config.js';
import { route } from './missions.js';
import { Bucket, FONT_PAINT } from './util.js';
import { vcMat } from './models.js';

// paddy blocks with room by the road: [block i, block j, which side faces the road, kind, name, ml]
// side: 'n' road at the block's low-z edge, 's' high-z, 'w' low-x, 'e' high-x. Each sits on the half of the
// block away from the thatched hut and the hoarding.
const SITES = [
  [2, 1, 's', 'pump', 'Kaloor Fuels', 'കലൂർ ഫ്യൂവൽസ്'],
  [0, 1, 'e', 'pump', 'Thammanam Petrol Pump', 'തമ്മനം പമ്പ്'],
  [5, 6, 's', 'workshop', 'Babu Auto Works', 'ബാബു ഓട്ടോ വർക്‌സ്'],
  [7, 6, 'w', 'workshop', 'Joseph Motors', 'ജോസഫ് മോട്ടോഴ്സ്'],
];

function signTex(ml, en, bg, fg, w = 512, h = 160) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  x.strokeStyle = fg; x.lineWidth = 6; x.strokeRect(8, 8, w - 16, h - 16);
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `800 ${Math.round(h * 0.36)}px ${FONT_PAINT}`; x.fillText(ml, w / 2, h * 0.4, w - 40);
  x.font = `800 ${Math.round(h * 0.18)}px "Baloo Chettan 2", sans-serif`; x.fillText(en, w / 2, h * 0.76, w - 40);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 });
}

export class TownServices {
  constructor(scene, world) {
    this.scene = scene; this.world = world;
    this.places = [];
    const b = new Bucket();
    for (const [i, j, side, kind, name, ml] of SITES) this.build(b, i, j, side, kind, name, ml);
    // every chaya kada the town already has: the place is the kerb in front of it
    const seen = [];
    for (const s of world.teaStalls ?? []) {
      let x = s.x, z = s.z;
      if (s.nz) { const rz = gx(Math.round((s.z + s.nz * 12 + HALF) / B)); z = rz - s.nz * KERB; }
      else { const rx = gx(Math.round((s.x + s.nx * 12 + HALF) / B)); x = rx - s.nx * KERB; }
      if (seen.some((q) => Math.hypot(q.x - x, q.z - z) < 30)) continue;
      seen.push({ x, z });
      this.places.push({ kind: 'chaya', x, z, nx: -s.nx, nz: -s.nz, name: `Chaya kada · ${this.roadAt(x, z)}` });
    }
    if (!b.empty) scene.add(b.mesh(vcMat));
    // potholes in a coarse grid, so the per-frame check looks at a handful
    this.holes = new Map();
    for (const h of world.potholes ?? []) {
      const k = `${Math.floor(h.x / 8)},${Math.floor(h.z / 8)}`;
      if (!this.holes.has(k)) this.holes.set(k, []);
      this.holes.get(k).push(h);
    }
  }

  roadAt(x, z) {
    const i = Math.round((x + HALF) / B), j = Math.round((z + HALF) / B);
    const dx = Math.abs(x - gx(i)), dz = Math.abs(z - gx(j));
    return dx < dz ? ROAD_NAMES.v[i] : ROAD_NAMES.h[j];
  }

  // a pump or workshop on the edge of block (i, j), its front on the kerb line
  build(b, i, j, side, kind, name, ml) {
    const ox = gx(i), oz = gx(j), cx = ox + B / 2, cz = oz + B / 2;
    // n points away from the road into the block, t runs along the road
    const [nx, nz] = { n: [0, 1], s: [0, -1], w: [1, 0], e: [-1, 0] }[side];
    const tx = -nz, tz = nx;
    // the kerb point in the middle of the free half of that edge
    const along = -12;
    let x = cx + tx * along, z = cz + tz * along;
    if (side === 'n') z = oz + KERB; if (side === 's') z = oz + B - KERB;
    if (side === 'w') x = ox + KERB; if (side === 'e') x = ox + B - KERB;
    const ry = Math.atan2(nx, nz);
    const at = (u, v) => [x + tx * u + nx * v, z + tz * u + nz * v];
    const col = this.world.colliders;
    const pole = (u, v, h, r, c) => { const [px, pz] = at(u, v); b.add(new THREE.CylinderGeometry(r, r, h, 10), c, px, h / 2, pz); col.addCentered(px, pz, r * 2 + 0.1, r * 2 + 0.1, 'pole'); };
    const box = (w, h, d, c, u, v, y, rx = 0) => { const [px, pz] = at(u, v); b.add(new THREE.BoxGeometry(w, h, d), c, px, y, pz, rx, ry, 0, 1, 1, 1, 'YXZ'); };
    const sign = (mat, w, h, u, v, y, back = false) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      const [px, pz] = at(u, v); m.position.set(px, y, pz); m.rotation.y = ry + (back ? 0 : Math.PI);
      this.scene.add(m);
    };
    if (kind === 'pump') {
      // forecourt over the paddy, a canopy on four columns, two dispensers, the price board by the road
      box(16, 0.1, 12, '#bdbab2', 0, 6, 0.05);
      for (const u of [-5, 5]) for (const v of [3.5, 8.5]) pole(u, v, 5.2, 0.22, '#f2f2f2');
      box(14, 0.45, 8, '#f4f4f2', 0, 6, 5.45);
      box(14.1, 0.5, 8.1, '#0f7a3a', 0, 6, 5.05);
      { const [px, pz] = at(0, 6); roofs.add(px, pz, 14.1, 8.1, ry, 4.8, 5.7); const [ox2, oz2] = at(0, 13.6); roofs.add(ox2, oz2, 8.2, 3.7, ry, 0, 3.4); }
      for (const u of [-3, 3]) {
        box(0.9, 1.7, 0.6, '#e9e9e6', u, 6, 0.85); box(0.92, 0.35, 0.62, '#d32f2f', u, 6, 1.55);
        const [dx, dz] = at(u, 6); col.addCentered(dx, dz, 1.0, 1.0, 'pole');
      }
      box(8, 3.2, 3.5, '#f2efe6', 0, 13.6, 1.6);                     // the office and air pump at the back
      box(8.2, 0.2, 3.7, '#0f7a3a', 0, 13.6, 3.3);
      { const [px, pz] = at(0, 13.6); col.addCentered(px, pz, nz ? 8 : 3.5, nz ? 3.5 : 8, 'building'); }
      pole(-7.5, 0.4, 5, 0.12, '#9a9a9a');
      const m = signTex(ml, `${name.toUpperCase()} · PETROL · DIESEL`, '#0f7a3a', '#ffffff');
      sign(m, 3.2, 1.0, -7.5, 0.35, 5.3); sign(m, 3.2, 1.0, -7.5, 0.45, 5.3, true);
    } else {
      // an open shed: concrete floor, tin roof on posts, a stack of tyres, a red board facing the road
      box(10, 0.08, 8, '#7d7a74', 0, 4.5, 0.04);
      for (const u of [-4.5, 4.5]) for (const v of [1.5, 7.5]) pole(u, v, 3.6, 0.12, '#4a4a48');
      box(10.4, 0.08, 7, '#8c9aa1', 0, 4.5, 3.65, 0.04);
      { const [px, pz] = at(0, 4.5); roofs.add(px, pz, 10.4, 7, ry, 3.55, 3.8); }
      box(10, 2.8, 0.2, '#d7cfc0', 0, 8.4, 1.4);                         // back wall
      { const [px, pz] = at(0, 8.4); col.addCentered(px, pz, nz ? 10 : 0.4, nz ? 0.4 : 10, 'building'); }
      for (let s = 0; s < 5; s++) { const [px, pz] = at(3.6, 6.4); b.add(new THREE.TorusGeometry(0.3, 0.12, 6, 12).rotateX(Math.PI / 2), '#181818', px, 0.12 + s * 0.24, pz); }
      box(1.4, 0.9, 0.7, '#c0392b', -3, 7.6, 0.45);                       // tool chest
      const m = signTex(ml, 'AUTO WORKS · PUNCTURE', '#b71c1c', '#ffeb3b');
      sign(m, 5, 1.2, 0, 1.45, 3.1);
    }
    this.places.push({ kind, x, z, nx, nz, name });
  }

  // ---- what care.js asks of a map: potholes near a point ----
  nearestRoad(x, z) {
    const near = [];
    const i0 = Math.floor(x / 8), j0 = Math.floor(z / 8);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) for (const h of this.holes.get(`${i},${j}`) ?? []) near.push({ ...h, s: 0 });
    return { d: 0, along: 0, e: { half: Infinity, holes: near } };
  }
}

// ---- what help.js asks of a map: a road point near (x, z), and a route between two points ----
const lineIdx = (v) => Math.max(0, Math.min(N, Math.round((v + HALF) / B)));
export const townRoads = {
  nearestRoad(x, z) {
    const cx = Math.max(-HALF, Math.min(HALF, x)), cz = Math.max(-HALF, Math.min(HALF, z));
    const vx = gx(lineIdx(cx)), hz = gx(lineIdx(cz));
    return Math.abs(cx - vx) < Math.abs(cz - hz) ? { qx: vx, qz: cz } : { qx: cx, qz: hz };
  },
  route(x0, z0, x1, z1) {
    const nodes = route(x0, z0, x1, z1).map((v) => [v.x, v.z]);
    // don't turn back to a junction behind you, or drive past the place to the next one
    const between = (p, a, b) => (Math.abs(a[0] - b[0]) < 0.5 && Math.abs(p[0] - a[0]) < ROAD_HALF + KERB + 1 && (p[1] - a[1]) * (p[1] - b[1]) < 0)
      || (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(p[1] - a[1]) < ROAD_HALF + KERB + 1 && (p[0] - a[0]) * (p[0] - b[0]) < 0);
    if (nodes.length >= 2 && between([x0, z0], nodes[0], nodes[1])) nodes.shift();
    if (nodes.length >= 2 && between([x1, z1], nodes.at(-2), nodes.at(-1))) nodes.pop();
    // the end is the kerb point: finish on the road beside it
    const pts = [[x0, z0], ...nodes, [x1, z1]];
    let len = 0;
    for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    return { pts, len };
  },
};
