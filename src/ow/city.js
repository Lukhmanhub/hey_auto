// The real Kochi map for Open World, built from public/maps/kochi/kochi.json (© OpenStreetMap contributors, ODbL).
// Only the chunks around the player exist as meshes (W3): they're built a few per frame as you drive towards
// them, and thrown away once they're far behind. Roads, colliders and places are indexed once, up front.
import { roofs as camRoofs } from '../roofs.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Bucket, signTexture, FONT_ML } from '../util.js';
import { makeMaterials, TexBucket } from '../materials.js';
import { vcMat, palmGeometry, shadeTreeGeometry, bananaGeometry, autoGeometry } from '../models.js';
import { mulberry32 } from '../config.js';
import { Posters } from '../posters.js';
import { PARTIES, wallSlogan } from '../prints.js';
import { billboardKit, billboardAt, BOARD, BOARD_COUNT, AD_BOARDS } from '../billboards.js';
import { adPrint, AD_COUNT } from '../adprints.js';
import { StreetLights } from '../streetlights.js';

export const RANK = { primary: 5, primary_link: 4, secondary: 4, secondary_link: 3, tertiary: 3, tertiary_link: 2, unclassified: 2, residential: 1, living_street: 0, service: 0 };
const CHUNK = 128;
export const VIEW = 440;        // chunks this close are built
const DROP = 600;               // and dropped past this
// Level of detail: chunks nearer than LOD_NEAR get everything; further out they lose the small stuff
// (shop boards, kerb stones, tanks, potholes, markings) and cast no shadows. LOD_FAR gives hysteresis.
const LOD_NEAR = 200, LOD_FAR = 260;
const TILE_KEEP = 900;          // building tiles further than this are forgotten (colliders and all)
const OCC_R = 110;              // walls this close make the skyline used for occlusion culling
const BINS = 720;               // skyline resolution: half a degree
const FOOT_W = 2.3;             // footpath width on bigger roads
const roadY = (rank) => 0.02 + rank * 0.004;

export async function loadCityData(onProgress) {
  const url = `${import.meta.env.BASE_URL}maps/kochi/core.json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Map failed to load (${res.status})`);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !total || !onProgress) return res.json();
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress(Math.min(1, got / total));
  }
  return JSON.parse(new TextDecoder().decode(await new Blob(parts).arrayBuffer()));
}

// ---------- geometry helpers ----------
export function pointInRing(x, z, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
// distance from a point to a square cell (0 inside)
function rectDist(x, z, x0, z0, size) { const dx = Math.max(x0 - x, 0, x - (x0 + size)), dz = Math.max(z0 - z, 0, z - (z0 + size)); return Math.hypot(dx, dz); }
function ringArea(r) { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }

// A spatial hash of line segments: roads (for zones and the nearest road) and walls (for collisions)
class SegGrid {
  constructor(cell) { this.cell = cell; this.map = new Map(); this.stamp = 0; }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(s, pad = 0) {
    const c = this.cell;
    const x0 = Math.min(s.ax, s.bx) - pad, x1 = Math.max(s.ax, s.bx) + pad, z0 = Math.min(s.az, s.bz) - pad, z1 = Math.max(s.az, s.bz) + pad;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
      const k = this.key(i, j); let l = this.map.get(k); if (!l) this.map.set(k, (l = [])); l.push(s);
    }
  }
  each(x, z, r, fn) {
    const c = this.cell; this.stamp++;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
      const l = this.map.get(this.key(i, j)); if (!l) continue;
      for (const s of l) { if (s.st === this.stamp) continue; s.st = this.stamp; fn(s); }
    }
  }
}
function closest(s, x, z) {
  const dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / L2));
  const qx = s.ax + dx * t, qz = s.az + dz * t;
  return { t, qx, qz, d: Math.hypot(x - qx, z - qz) };
}

// ---------- canvases for signs and the ground ----------
const texCache = new Map();
function sign(key, ml, en, bg, fg, w = 512, h = 160) {
  if (!texCache.has(key)) texCache.set(key, new THREE.MeshStandardMaterial({ map: signTexture(ml, en, bg, fg, w, h), roughness: 0.6 }));
  return texCache.get(key);
}
const SHOPS = [
  ['ചായക്കട', 'Tea Stall', '#1b5e20', '#ffffff'], ['ബേക്കറി', 'Bakery', '#e65100', '#ffffff'], ['മെഡിക്കൽസ്', 'Medicals', '#ffffff', '#0d47a1'],
  ['ടെക്സ്റ്റൈൽസ്', 'Textiles', '#6a1b9a', '#ffeb3b'], ['ഹോട്ടൽ', 'Hotel · Meals Ready', '#b71c1c', '#ffffff'], ['മൊബൈൽസ്', 'Mobiles', '#0d47a1', '#ffffff'],
  ['ജ്വല്ലറി', 'Jewellery', '#4a148c', '#ffd54f'], ['സ്റ്റോഴ്സ്', 'Stores', '#f9a825', '#212121'], ['ലോട്ടറി', 'Lottery Agency', '#ffeb3b', '#c62828'],
  ['ബാർബർ ഷോപ്പ്', 'Barber Shop', '#263238', '#ffffff'], ['ഫാൻസി', 'Fancy Store', '#ad1457', '#ffffff'], ['ഹാർഡ്‌വെയർ', 'Hardware', '#37474f', '#ffca28'],
  ['ബുക്ക് സ്റ്റാൾ', 'Book Stall', '#2e7d32', '#fffde7'], ['കൂൾബാർ', 'Cool Bar · Juice', '#00838f', '#ffffff'], ['ഫോട്ടോസ്റ്റാറ്റ്', 'Photostat · DTP', '#1a237e', '#ffffff'],
  ['ടെയ്‌ലേഴ്സ്', 'Tailors', '#880e4f', '#ffffff'],
];
// one atlas for every shop board in the city: 4 × 4 boards, picked per facade by UV
function shopAtlas() {
  const W = 1024, H = 640, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  SHOPS.forEach(([ml, en, bg, fg], k) => {
    const cx = (k % 4) * 256, cy = Math.floor(k / 4) * 160;
    x.fillStyle = bg; x.fillRect(cx, cy, 256, 160);
    x.strokeStyle = fg; x.globalAlpha = 0.45; x.lineWidth = 4; x.strokeRect(cx + 6, cy + 6, 244, 148); x.globalAlpha = 1;
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `700 54px ${FONT_ML}`; x.fillText(ml, cx + 128, cy + 62, 226);
    x.font = '800 30px "Baloo Chettan 2", sans-serif'; x.fillText(en.toUpperCase(), cx + 128, cy + 122, 226);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55 });
}

// ---------- the Kerala street layer, shared with the town: posters, party slogans, flex, flag bunting ----------
// One atlas per set (the same real posters the town shows), built once; every chunk adds its own merged
// mesh with the set's shared material, so posters cost one draw per set per chunk.
let KERALA = null;
function kerala() {
  if (KERALA) return KERALA;
  const base = import.meta.env.BASE_URL;
  const mk = (P) => ({ P, mat: new THREE.MeshStandardMaterial({ map: P.tex, roughness: 0.85, alphaTest: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 }) });
  const sets = {
    films: mk(new Posters()),
    politics: mk(new Posters({ dir: `${base}posters/political`, count: 7, cols: 4, cw: 384, ch: 480, fit: 'contain' })),
    ads: mk(new Posters({ dir: `${base}posters/real-ads`, count: 25, cols: 9, cw: 320, ch: 400, fit: 'contain', lead: 7 })),
  };
  // painted party slogans: one texture per party and style
  const slogans = [];
  for (const p of PARTIES) for (const v of [0, 1]) {
    const c = document.createElement('canvas'); c.width = 640; c.height = 300;
    wallSlogan(p, v)(c.getContext('2d'), c.width, c.height);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    slogans.push(new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1 }));
  }
  const tri = new THREE.Shape(); tri.moveTo(-0.17, 0); tri.lineTo(0.17, 0); tri.lineTo(0, -0.34); tri.closePath();
  KERALA = {
    sets, slogans,
    flag: new THREE.ShapeGeometry(tri),
    flagMat: new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }),
    wireMat: new THREE.LineBasicMaterial({ color: '#1a1a1a', transparent: true, opacity: 0.7 }),
    schemes: PARTIES.map((p) => [p.col, p.col2 === '#ffffff' ? '#f6f6f2' : p.col2]),
  };
  return KERALA;
}
// pastes into a chunk's own bucket using a set's atlas (same maths as Posters.add)
function posterLayer(P, bucket) {
  return {
    count: P.count, spots: [], bucket,
    add(x, y, z, nx, nz, w, h, idx, worn, tilt = 0) {
      const [px, py] = P.cell(P.pick(idx), worn), W = P.canvas.width, H = P.canvas.height;
      const u0 = px / W, u1 = (px + P.cw) / W, v1 = 1 - py / H, v0 = 1 - (py + P.ch) / H;
      const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * (u1 - u0), v0 + uv.getY(k) * (v1 - v0));
      bucket.add(g, '#ffffff', x, y, z, 0, Math.atan2(nx, nz), tilt, 1, 1, 1, 'YXZ');
    },
    cluster(...args) { return Posters.prototype.cluster.apply(this, args); },
  };
}

const WALL_COLORS = ['#f2e6c9', '#e9d3a3', '#cfe3c0', '#f6c7b0', '#bfe0e8', '#f3e08a', '#e8b9c9', '#fbfaf5', '#d9e8a6', '#f5d0a0', '#c9d7f0', '#fbfaf5', '#efefe8', '#dcdcd4'];
const ROOF_COLORS = ['#ffffff', '#f2d9c8', '#e0bfa8', '#cfae98', '#c9b39a'];

export class City {
  constructor(scene, data, { low = false } = {}) {
    this.scene = scene; this.data = data; this.low = low;
    this.bounds = data.bounds;
    this.mats = makeMaterials();
    this.mats.shops = shopAtlas();
    this.mats.water = new THREE.MeshStandardMaterial({ color: '#3d6b6a', roughness: 0.12, metalness: 0.1, envMapIntensity: 1.2 });
    this.mats.marks = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mats.flat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, envMapIntensity: 0.3 });
    this.group = new THREE.Group(); scene.add(this.group);
    this.chunks = new Map();
    this.queue = [];
    this.tiles = new Map();         // building tiles: key → { state: 'loading' | 'ready', list, promise }
    this.tileKeys = new Set(data.tiles?.keys ?? []);
    this.stats = { chunks: 0, near: 0, far: 0, fog: 0, frustum: 0, occluded: 0, drawn: 0, tiles: 0 };
    this.horizon = new Float32Array(BINS);
    this.frustum = new THREE.Frustum(); this._pv = new THREE.Matrix4();
    this.indexRoads();
    this.indexWalls();
    this.settlePlaces();   // before the chunk index: a place that moves must land in the right chunk
    this.indexChunks();
    this.places = data.places.map((p, i) => ({ ...p, id: i }));
    this.buildGround();
    this.buildAreas();
    this.buildStadium();
    this.lmSpots = this.soundSpots();
  }

  // how far a point is into the nearest carriageway: > 0 means it is standing on the asphalt
  intoRoad(x, z) { let m = -99; this.roadGrid.each(x, z, 4, (s) => { const d = s.half - closest(s, x, z).d; if (d > m) m = d; }); return m; }
  // The map puts each place on the kerb of its nearest road, but its layout runs several metres along that
  // kerb, and near a junction that runs into the crossing road (auto stands parked on the asphalt). Slide
  // such a place along its own kerb until its whole layout is clear; if nothing fits, the build below
  // leaves out the pieces that would stand on the road.
  settlePlaces() {
    const step = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
    const FOOTPRINT = { stand: [step(-3.5, 10.5, 8), [-0.6, 1, 2.4]], chaya: [step(-1.8, 1.8, 2), [0, 2.2, 4.4]], workshop: [step(-4.7, 4.7, 4), [0.5, 4, 7.5]], pump: [step(-8.5, 8.5, 6), [1.5, 6, 12]] };
    const clear = (pl, x, z, nx, nz) => { const [us, vs] = FOOTPRINT[pl.kind]; for (const u of us) for (const v of vs) if (this.intoRoad(x - nz * u + nx * v, z + nx * u + nz * v) > -0.5) return false; return true; };
    let moved = 0, stuck = 0;
    for (const pl of this.data.places) {
      if (!FOOTPRINT[pl.kind] || clear(pl, pl.x, pl.z, pl.nx, pl.nz)) continue;
      const own = this.data.edges[pl.edge];
      let done = false;
      for (let k = 1; k <= 14 && !done; k++) for (const sgn of [1, -1]) {
        const sh = sgn * k * 2;
        const cx = pl.x - pl.nz * sh, cz = pl.z + pl.nx * sh;
        const n = this.nearestRoad(cx, cz, 30, own ? (e) => e === own : undefined);
        if (!n || n.d < 0.5) continue;
        let nx = (cx - n.qx) / n.d, nz = (cz - n.qz) / n.d;
        if (nx * pl.nx + nz * pl.nz < 0) { nx = -nx; nz = -nz; }   // stay on the same side of the road
        const off = n.e.half + 1.6, x = n.qx + nx * off, z = n.qz + nz * off;
        if (!clear(pl, x, z, nx, nz)) continue;
        Object.assign(pl, { x: +x.toFixed(1), z: +z.toFixed(1), nx: +nx.toFixed(3), nz: +nz.toFixed(3) }); moved++; done = true; break;
      }
      if (!done) stuck++;
    }
    this.placeFix = { moved, stuck };
  }
  // A real building footprint can overlap the widened carriageway. Pull its corners back behind the kerb; if
  // the road still runs through it after that, leave it out altogether (walls and all).
  clearOfRoad(b) {
    const KERB = 0.5, r = b.ring;
    for (const p of r) {
      let worst = null;
      this.roadGrid.each(p[0], p[1], 4, (s) => { const c = closest(s, p[0], p[1]); const into = s.half + KERB - c.d; if (into > 0 && (!worst || into > worst.into)) worst = { into, c }; });
      if (!worst) continue;
      if (worst.c.d < 0.3 || worst.into > 3) return false;   // the road runs right through it
      const k = (worst.c.d + worst.into) / worst.c.d;
      p[0] = +(worst.c.qx + (p[0] - worst.c.qx) * k).toFixed(2); p[1] = +(worst.c.qz + (p[1] - worst.c.qz) * k).toFixed(2);
    }
    for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; for (const f of [0.25, 0.5, 0.75]) if (this.intoRoad(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f) > 0.2) return false; }
    return Math.abs(ringArea(r)) > 6;
  }

  // ---------- roads ----------
  indexRoads() {
    const { nodes, edges } = this.data;
    this.roadGrid = new SegGrid(32);
    this.deg = new Uint8Array(nodes.length);
    this.nodeHalf = new Float32Array(nodes.length);
    this.nodeRank = new Int8Array(nodes.length).fill(-1);
    for (const e of edges) {
      e.rank = RANK[e.c] ?? 0;
      e.fp = e.rank >= 3 && !e.br;   // footpaths on the bigger roads
      for (const n of [e.a, e.b]) { this.deg[n]++; this.nodeHalf[n] = Math.max(this.nodeHalf[n], e.half); this.nodeRank[n] = Math.max(this.nodeRank[n], e.rank); }
    }
    for (const [ei, e] of edges.entries()) {
      // resample long straight stretches so every piece fits in a chunk; cumulative length for traffic
      const pts = [e.pts[0]];
      for (let k = 1; k < e.pts.length; k++) {
        const a = e.pts[k - 1], b = e.pts[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / 48);
        for (let s = 1; s <= n; s++) pts.push([a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n]);
      }
      e.p = pts;
      e.cum = [0];
      for (let k = 1; k < pts.length; k++) e.cum.push(e.cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
      e.len = e.cum.at(-1);
      e.id = ei;
      // potholes: plenty on the lanes, the odd one on main roads (A7)
      const hr = mulberry32((ei * 2654435761) >>> 0), every = e.rank <= 1 ? 110 : e.rank === 2 ? 170 : 320;   // fewer than before: a nudge, not a minefield
      e.holes = [];
      for (let s = 8 + hr() * every; s < e.len - 8; s += every * (0.6 + hr() * 0.8)) {
        const k = Math.max(1, e.cum.findIndex((c) => c >= s)), a = pts[k - 1], b = pts[k], L = e.cum[k] - e.cum[k - 1] || 1, t = (s - e.cum[k - 1]) / L;
        const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, off = (hr() * 2 - 1) * e.half * 0.6;
        e.holes.push({ s, x: a[0] + (b[0] - a[0]) * t + tz * off, z: a[1] + (b[1] - a[1]) * t - tx * off, r: 0.35 + hr() * 0.35 });
      }
      for (let k = 1; k < pts.length; k++) {
        const s = { ax: pts[k - 1][0], az: pts[k - 1][1], bx: pts[k][0], bz: pts[k][1], half: e.half, e, k, s0: e.cum[k - 1] };
        s.len = e.cum[k] - e.cum[k - 1];
        this.roadGrid.add(s, e.half + FOOT_W);
      }
    }
    this.buildStreetLights();
  }
  // Street lights along every road (src/streetlights.js): alternating sides on the highways and main roads,
  // one side of the smaller roads, a sparse line down the lanes. Kept clear of junctions.
  buildStreetLights() {
    const lamps = [];
    this.lampGrid = new Map();   // the posts, by 16 m cell, for collisions
    for (const e of this.data.edges) {
      if (e.br || e.len < 24) continue;
      const big = e.rank >= 4, main = e.rank >= 3;
      const step = big ? 24 : main ? 30 : e.rank === 2 ? 40 : 52;
      const off = e.half + (e.fp ? FOOT_W + 0.35 : 0.9);
      const n = Math.max(1, Math.floor((e.len - 16) / step));
      for (let i = 0; i < n; i++) {
        const d = 8 + (e.len - 16) * ((i + 0.5) / n);
        let k = 1; while (k < e.cum.length - 1 && e.cum[k] < d) k++;
        const a = e.p[k - 1], b = e.p[k], L = e.cum[k] - e.cum[k - 1] || 1, t = (d - e.cum[k - 1]) / L;
        const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
        // highways and main roads: staggered left and right (closer together on the highways); smaller roads: one side
        const first = main ? (i % 2 ? 1 : -1) : (e.id % 2 ? 1 : -1);
        for (const side of [first, -first]) {
          const nx = -tz * side, nz = tx * side, lx = x + nx * off, lz = z + nz * off;
          // not in the other carriageway or a side road: try the other side, or leave this one out
          const r = this.nearestRoad(lx, lz, 14, (o) => o !== e);
          if (r && r.d < r.e.half + (r.e.fp ? FOOT_W : 0) + 0.3) continue;
          lamps.push({ x: lx, z: lz, dx: -nx, dz: -nz, pole: true });
          const key = `${Math.floor(lx / 16)},${Math.floor(lz / 16)}`;
          if (!this.lampGrid.has(key)) this.lampGrid.set(key, []);
          this.lampGrid.get(key).push({ x: lx, z: lz });
          break;
        }
      }
    }
    this.streetLights = new StreetLights(this.scene, lamps, { h: 7.6, arm: 2.1, reach: 3.6, size: 30 });
  }
  // The nearest road to (x, z): its segment, distance from the centre line, how far along the edge, which side
  nearestRoad(x, z, r = 24, filter) {
    let best = null;
    this.roadGrid.each(x, z, r, (s) => {
      if (filter && !filter(s.e)) return;
      const c = closest(s, x, z);
      const score = c.d - s.half;
      if (!best || score < best.score) best = { score, seg: s, e: s.e, d: c.d, qx: c.qx, qz: c.qz, along: s.s0 + c.t * s.len, side: Math.sign((s.bx - s.ax) * (z - s.az) - (s.bz - s.az) * (x - s.ax)) };
    });
    return best;
  }
  zoneAt(x, z) {
    const n = this.nearestRoad(x, z, 14);
    if (n) {
      if (n.d <= n.e.half + 0.2) return 'road';
      if (n.e.fp && n.d <= n.e.half + FOOT_W && this.fpAt(n)) return 'footpath';
    }
    return 'yard';
  }
  // footpaths stop short of junctions (see buildRoads), so the kerb only exists between those ends
  fpAt(n) { const e = n.e; return n.along > this.trimAt(e.a) && n.along < e.len - this.trimAt(e.b); }
  trimAt(node) { return this.deg[node] >= 3 ? this.nodeHalf[node] + FOOT_W + 1 : 0; }
  roadName(x, z) { const n = this.nearestRoad(x, z, 30); return n && n.d < n.e.half + 10 ? n.e.n || '' : ''; }

  // ---------- collisions: building and shore outlines as wall segments ----------
  indexWalls() {
    this.wallGrid = new SegGrid(16);
    this.bGrid = new Map();
    this.stadiumArea = this.data.areas.find((a) => a.k === 'stadium');
    // the backwater's shore, so nobody drives into Vembanad
    this.water = this.data.areas.filter((a) => a.k === 'water');
    for (const w of this.water) for (const ring of [w.ring, ...(w.holes ?? [])]) for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      // a shore edge that a road crosses (a bridge) stays open
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
      const n = this.nearestRoad(mx, mz, 10);
      if (n && n.d < n.e.half + 2) continue;
      this.wallGrid.add({ ax: p[0], az: p[1], bx: q[0], bz: q[1], tag: 'water' });
    }
    // the edge of the map
    const B = this.data.bounds, m = 40;
    const box = [[B.minX - m, B.minZ - m], [B.maxX + m, B.minZ - m], [B.maxX + m, B.maxZ + m], [B.minX - m, B.maxZ + m]];
    for (let i = 0; i < 4; i++) {
      const p = box[i], q = box[(i + 1) % 4];
      const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 30);
      for (let k = 0; k < n; k++) this.wallGrid.add({ ax: p[0] + ((q[0] - p[0]) * k) / n, az: p[1] + ((q[1] - p[1]) * k) / n, bx: p[0] + ((q[0] - p[0]) * (k + 1)) / n, bz: p[1] + ((q[1] - p[1]) * (k + 1)) / n, tag: 'wall' });
    }
    const city = this;
    this.colliders = {
      // the same interface as the town's box colliders, so the Player class works unchanged
      resolve(pos, r) {
        let hit = null;
        const b = city.buildingAt(pos.x, pos.z);
        if (b) {
          // the centre got inside a building (a fast hit on a thin corner): leave by the nearest wall
          let best = null;
          for (let i = 0; i < b.ring.length; i++) {
            const p = b.ring[i], q = b.ring[(i + 1) % b.ring.length];
            const c = closest({ ax: p[0], az: p[1], bx: q[0], bz: q[1] }, pos.x, pos.z);
            if (!best || c.d < best.d) best = c;
          }
          let nx = best.qx - pos.x, nz = best.qz - pos.z; const L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L;
          pos.x = best.qx + nx * r; pos.z = best.qz + nz * r;
          hit = { nx, nz, tag: 'building' };
        }
        city.wallGrid.each(pos.x, pos.z, r, (s) => {
          const c = closest(s, pos.x, pos.z);
          if (c.d >= r) return;
          let nx = pos.x - c.qx, nz = pos.z - c.qz;
          const d = c.d || 1e-6; nx /= d; nz /= d;
          if (c.d < 1e-6) { nx = -(s.bz - s.az); nz = s.bx - s.ax; const L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L; }
          pos.x += nx * (r - c.d); pos.z += nz * (r - c.d);
          hit = { nx, nz, tag: s.tag };
        });
        for (const o of city.dynamic) {
          const dx = pos.x - o.x, dz = pos.z - o.z, d = Math.hypot(dx, dz), R = r + o.r;
          if (d >= R || d < 1e-6) continue;
          pos.x += (dx / d) * (R - d); pos.z += (dz / d) * (R - d);
          hit = { nx: dx / d, nz: dz / d, tag: o.tag };
        }
        // street lamp posts: steel, they don't move
        if (city.lampGrid) for (let i = Math.floor((pos.x - r - 0.2) / 16); i <= Math.floor((pos.x + r + 0.2) / 16); i++) for (let j = Math.floor((pos.z - r - 0.2) / 16); j <= Math.floor((pos.z + r + 0.2) / 16); j++) {
          const l = city.lampGrid.get(`${i},${j}`);
          if (l) for (const o of l) {
            const dx = pos.x - o.x, dz = pos.z - o.z, d = Math.hypot(dx, dz), R = r + 0.14;
            if (d >= R || d < 1e-6) continue;
            pos.x += (dx / d) * (R - d); pos.z += (dz / d) * (R - d);
            hit = { nx: dx / d, nz: dz / d, tag: 'pole' };
          }
        }
        return hit;
      },
      inside(x, z, tags) { return tags.has('building') && !!city.buildingAt(x, z); },
    };
    this.dynamic = [];   // round obstacles: canopy pillars, floodlight masts, parked autos
  }
  buildingAt(x, z) {
    const l = this.bGrid.get(`${Math.floor(x / 16)},${Math.floor(z / 16)}`);
    if (!l) return null;
    for (const b of l) if (x > b.box[0] && x < b.box[2] && z > b.box[1] && z < b.box[3] && pointInRing(x, z, b.ring)) return b;
    return null;
  }
  // ---------- level streaming: building tiles ----------
  tileOf(x, z) { const T = this.data.tiles?.size ?? 256; return `${Math.floor(x / T)}_${Math.floor(z / T)}`; }
  tileReady(key) { return !this.tileKeys.has(key) || this.tiles.get(key)?.state === 'ready'; }
  // fetch the tiles within r of pos (and forget the far ones); resolves when they are all in
  requestTiles(pos, r) {
    const T = this.data.tiles?.size ?? 256, out = [];
    for (let i = Math.floor((pos.x - r) / T); i <= Math.floor((pos.x + r) / T); i++) for (let j = Math.floor((pos.z - r) / T); j <= Math.floor((pos.z + r) / T); j++) {
      const k = `${i}_${j}`;
      if (!this.tileKeys.has(k)) continue;
      if (rectDist(pos.x, pos.z, i * T, j * T, T) > r) continue;
      let t = this.tiles.get(k);
      if (!t) {
        t = { state: 'loading' };
        t.promise = fetch(`${import.meta.env.BASE_URL}maps/kochi/tiles/${k}.json`).then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.status))))
          .then((list) => { if (this.tiles.get(k) === t) this.addTile(k, t, list); })
          .catch(() => { if (this.tiles.get(k) === t) this.tiles.delete(k); });   // try again next time
        this.tiles.set(k, t);
      }
      if (t.state === 'loading') out.push(t.promise);
    }
    for (const [k, t] of this.tiles) {
      if (t.state !== 'ready') continue;
      const [i, j] = k.split('_').map(Number);
      if (rectDist(pos.x, pos.z, i * T, j * T, T) > TILE_KEEP) this.removeTile(k, t);
    }
    return Promise.all(out);
  }
  addTile(k, t, list) {
    const st = this.stadiumArea;
    t.list = [];
    for (const b of list) {
      if (!this.clearOfRoad(b)) continue;
      const c = b.ring.reduce((s, p) => [s[0] + p[0] / b.ring.length, s[1] + p[1] / b.ring.length], [0, 0]);
      b.c = c; b.tile = k;
      if (st && pointInRing(c[0], c[1], st.ring)) continue;   // the stadium is built by hand
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const p of b.ring) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
      b.box = [x0, z0, x1, z1];
      b.h = b.lv * 3.3 + 0.4;
      for (let i = 0; i < b.ring.length; i++) {
        const p = b.ring[i], q = b.ring[(i + 1) % b.ring.length];
        this.wallGrid.add({ ax: p[0], az: p[1], bx: q[0], bz: q[1], tag: 'building', b });
      }
      for (let i = Math.floor(x0 / 16); i <= Math.floor(x1 / 16); i++) for (let j = Math.floor(z0 / 16); j <= Math.floor(z1 / 16); j++) {
        const kk = `${i},${j}`; if (!this.bGrid.has(kk)) this.bGrid.set(kk, []); this.bGrid.get(kk).push(b);
      }
      const ck = this.ck(c[0], c[1]);
      let cd = this.cdata.get(ck); if (!cd) this.cdata.set(ck, (cd = { roads: [], nodes: [], buildings: [], places: [] }));
      cd.buildings.push(b);
      t.list.push(b);
    }
    t.state = 'ready';
    this.lastCx = null;   // look again at what can be built
    // a chunk built before its tile arrived (it shouldn't be, but a tow can jump) gets its buildings now
    for (const b of t.list) { const ch = this.chunks.get(this.ck(b.c[0], b.c[1])); if (ch && !ch.full) ch.stale = true; }
  }
  removeTile(k, t) {
    const gone = (b) => b.tile === k;
    for (const [kk, l] of this.wallGrid.map) { const f = l.filter((s) => !(s.b && gone(s.b))); if (f.length !== l.length) { if (f.length) this.wallGrid.map.set(kk, f); else this.wallGrid.map.delete(kk); } }
    for (const [kk, l] of this.bGrid) { const f = l.filter((b) => !gone(b)); if (f.length !== l.length) { if (f.length) this.bGrid.set(kk, f); else this.bGrid.delete(kk); } }
    for (const cd of this.cdata.values()) if (cd.buildings.length && cd.buildings[0].tile === k) cd.buildings = cd.buildings.filter((b) => !gone(b));
    this.tiles.delete(k);
  }
  // fetch the tiles round pos, then build the chunks there (the first frame, a long jump)
  async ready(pos, r = 300) {
    await this.requestTiles(pos, r + 200);
    this.warm(pos, r);
  }

  inWater(x, z) { return this.water.some((w) => pointInRing(x, z, w.ring) && !(w.holes ?? []).some((h) => pointInRing(x, z, h))); }

  // ---------- chunks ----------
  indexChunks() {
    const ck = (x, z) => `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    this.ck = ck;
    this.cdata = new Map();
    const get = (k) => { let c = this.cdata.get(k); if (!c) this.cdata.set(k, (c = { roads: [], nodes: [], buildings: [], places: [] })); return c; };
    for (const e of this.data.edges) {
      // pieces of up to ~6 resampled points, each in the chunk of its middle
      for (let k = 0; k < e.p.length - 1; k += 5) {
        const k1 = Math.min(e.p.length - 1, k + 5), m = e.p[Math.floor((k + k1) / 2)];
        get(ck(m[0], m[1])).roads.push({ e, k0: k, k1 });
      }
    }
    this.data.nodes.forEach((p, i) => { if (this.deg[i]) get(ck(p[0], p[1])).nodes.push(i); });
    this.data.places.forEach((p, i) => get(ck(p.x, p.z)).places.push(i));
  }
  // Call every frame with the player's position: asks for building tiles, queues chunks to build (or to
  // rebuild at another level of detail), drops far ones, and builds a few within the time budget.
  lodFor(d, cur) { if (this.lodOff) return 0; return cur === 0 ? (d < LOD_FAR ? 0 : 1) : (d < LOD_NEAR ? 0 : 1); }
  update(pos, budgetMs = 6) {
    const cx = Math.floor(pos.x / CHUNK), cz = Math.floor(pos.z / CHUNK), R = Math.ceil(VIEW / CHUNK);
    const moved = !this.lastPos || Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z) > 16;
    if (cx !== this.lastCx || cz !== this.lastCz || moved) {
      this.lastCx = cx; this.lastCz = cz; this.lastPos = { x: pos.x, z: pos.z };
      this.requestTiles(pos, VIEW + 260);
      const want = [];
      for (let i = cx - R; i <= cx + R; i++) for (let j = cz - R; j <= cz + R; j++) {
        const d = rectDist(pos.x, pos.z, i * CHUNK, j * CHUNK, CHUNK);
        if (d > VIEW) continue;
        const k = `${i},${j}`, ch = this.chunks.get(k);
        const lod = this.lodFor(d, ch?.lod);
        if (!ch || ch.lod !== lod || ch.stale) want.push([d, k, i, j, lod]);
      }
      want.sort((a, b) => a[0] - b[0]);
      this.queue = want;
      for (const [k, ch] of this.chunks) {
        const [i, j] = k.split(',').map(Number);
        if (rectDist(pos.x, pos.z, i * CHUNK, j * CHUNK, CHUNK) > DROP) this.dropChunk(k, ch);
      }
    }
    const t0 = performance.now();
    for (let q = 0; q < this.queue.length && performance.now() - t0 < budgetMs; ) {
      const [, k, i, j, lod] = this.queue[q];
      // wait for this chunk's building tile; build the others meanwhile
      if (!this.tileReady(this.tileOf((i + 0.5) * CHUNK, (j + 0.5) * CHUNK))) { q++; continue; }
      this.queue.splice(q, 1);
      const ch = this.chunks.get(k);
      if (!ch || ch.lod !== lod || ch.stale) this.buildChunk(k, i, j, lod);
    }
    return this.queue.length;
  }
  // build everything within `r` right now (whatever tiles are in; the rest streams in after)
  warm(pos, r = VIEW) {
    this.lastCx = null;
    this.requestTiles(pos, VIEW + 260);
    this.update(pos, 0);
    for (const [d, k, i, j, lod] of this.queue) if (d < r && this.tileReady(this.tileOf((i + 0.5) * CHUNK, (j + 0.5) * CHUNK))) this.buildChunk(k, i, j, lod);
    this.lastCx = null;
  }
  get pending() { return this.queue.length; }
  dropChunk(k, ch) {
    this.group.remove(ch.group);
    ch.group.traverse((o) => { if (o.isMesh || o.isInstancedMesh || o.isLineSegments) { if (!o.userData.shared) o.geometry.dispose(); } });
    this.dynamic = this.dynamic.filter((o) => o.chunk !== k);
    camRoofs.removeTag(k);
    this.chunks.delete(k);
  }
  buildChunk(k, i, j, lod = 0) {
    const old = this.chunks.get(k);
    if (old) this.dropChunk(k, old);   // a new level of detail replaces the old one in the same frame
    const cd = this.cdata.get(k);
    const g = new THREE.Group();
    g.renderOrder = -2;   // the ground of a chunk is drawn before the lamps' pools of light (streetlights.js)
    const ch = { group: g, lod, i, j, top: 8, full: this.tileReady(this.tileOf((i + 0.5) * CHUNK, (j + 0.5) * CHUNK)) };
    this.chunks.set(k, ch);
    if (cd) {
      const seed = ((i * 7919) ^ (j * 104729)) >>> 0;
      this.buildRoads(g, cd, lod);
      this.buildBuildings(g, cd, mulberry32(seed), lod);
      this.buildPlaces(g, cd, k);
      if (lod === 0 && !this.low) this.buildKerala(g, cd, mulberry32(seed + 2), k);
      if (!this.low) this.buildTrees(g, i, j, mulberry32(seed + 1), lod);
      for (const b of cd.buildings) ch.top = Math.max(ch.top, b.h + 6);
      if (!this.low) ch.top = Math.max(ch.top, 17);   // palms
    }
    if (lod > 0) g.traverse((o) => { o.castShadow = false; });
    g.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    this.group.add(g);
  }

  // ---------- culling: fog, frustum and occlusion, a whole chunk at a time ----------
  // Run after the camera moves. Fog: a chunk past the fog's end can't be seen. Frustum: outside the
  // camera's view (only past the shadow range, so buildings behind you still cast their shadows).
  // Occlusion: the walls of buildings near the camera make a skyline around it (the highest angle each
  // one covers, conservatively); a chunk whose top stays under that skyline across its whole width is hidden.
  cull(camera, fogFar) {
    const cp = camera.position, st = this.stats;
    st.chunks = this.chunks.size; st.near = st.far = st.fog = st.frustum = st.occluded = st.drawn = 0;
    st.tiles = [...this.tiles.values()].filter((t) => t.state === 'ready').length;
    this._pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this._pv);
    if (!this.lastSky || cp.distanceTo(this.lastSky) > 0.75) { this.skyline(cp); (this.lastSky ??= new THREE.Vector3()).copy(cp); }
    const box = this._box ??= new THREE.Box3();
    if (this.cullOff) { for (const ch of this.chunks.values()) ch.group.visible = true; st.drawn = this.chunks.size; return; }
    for (const ch of this.chunks.values()) {
      const x0 = ch.i * CHUNK, z0 = ch.j * CHUNK, d = rectDist(cp.x, cp.z, x0, z0, CHUNK);
      ch.lod ? st.far++ : st.near++;
      let vis = true;
      if (d > fogFar + 10) { vis = false; st.fog++; }
      else if (d > 90 && !this.frustum.intersectsBox(box.set(box.min.set(x0, -1, z0), box.max.set(x0 + CHUNK, ch.top, z0 + CHUNK)))) { vis = false; st.frustum++; }
      else if (d > OCC_R + 4 && this.hidden(cp, x0, z0, ch.top, d)) { vis = false; st.occluded++; }
      ch.group.visible = vis;
      if (vis) st.drawn++;
    }
  }
  skyline(cp) {
    const H = this.horizon; H.fill(-Math.PI / 2);
    const k = BINS / (Math.PI * 2);
    this.wallGrid.each(cp.x, cp.z, OCC_R, (s) => {
      if (!s.b) return;
      const da = Math.hypot(s.ax - cp.x, s.az - cp.z), db = Math.hypot(s.bx - cp.x, s.bz - cp.z);
      if (da > OCC_R || db > OCC_R || da < 0.5 || db < 0.5) return;
      // the wall covers, at every azimuth between its ends, everything from the ground up to at least
      // the angle of its top seen at its far end
      const e = Math.atan2(s.b.h - cp.y, Math.max(da, db));
      let a0 = Math.atan2(s.az - cp.z, s.ax - cp.x), a1 = Math.atan2(s.bz - cp.z, s.bx - cp.x);
      let span = a1 - a0; if (span > Math.PI) span -= Math.PI * 2; if (span < -Math.PI) span += Math.PI * 2;
      if (span < 0) { a0 = a1; span = -span; }
      // only the bins it covers completely
      const b0 = Math.ceil((a0 + Math.PI) * k), b1 = Math.floor((a0 + span + Math.PI) * k) - 1;
      for (let b = b0; b <= b1; b++) { const i = ((b % BINS) + BINS) % BINS; if (e > H[i]) H[i] = e; }
    });
  }
  hidden(cp, x0, z0, top, d) {
    const H = this.horizon, k = BINS / (Math.PI * 2);
    if (cp.x > x0 && cp.x < x0 + CHUNK && cp.z > z0 && cp.z < z0 + CHUNK) return false;
    // the chunk's angular width, from its four corners
    const c = [[x0, z0], [x0 + CHUNK, z0], [x0 + CHUNK, z0 + CHUNK], [x0, z0 + CHUNK]].map(([x, z]) => Math.atan2(z - cp.z, x - cp.x));
    let lo = c[0], hi = c[0];
    for (let n = 1; n < 4; n++) { let a = c[n]; while (a - c[0] > Math.PI) a -= Math.PI * 2; while (c[0] - a > Math.PI) a += Math.PI * 2; lo = Math.min(lo, a); hi = Math.max(hi, a); }
    const e = Math.atan2(top - cp.y, d);   // the highest the chunk can reach above the camera's eye
    for (let b = Math.floor((lo + Math.PI) * k); b <= Math.ceil((hi + Math.PI) * k); b++) if (H[((b % BINS) + BINS) % BINS] <= e) return false;
    return true;
  }

  buildRoads(g, cd, lod = 0) {
    const asphalt = new RoadMesh(), marks = new Bucket(), kerb = new Bucket(), pave = new TexBucket(1.6);
    for (const { e, k0, k1 } of cd.roads) {
      const y = roadY(e.rank);
      asphalt.ribbon(e.p, k0, k1, e.half, y);
      // footpath + painted kerb on both sides, cut back from the junctions
      if (e.fp && lod === 0) {
        const ta = this.trimAt(e.a), tb = e.len - this.trimAt(e.b);
        for (const side of [1, -1]) ribbonRange(e, k0, k1, ta, tb, (a, b) => {
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) return;
          const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, nx = -uz * side, nz = ux * side;
          const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, ry = Math.atan2(ux, uz);
          const off = e.half + 0.2 + FOOT_W / 2;
          pave.add(new THREE.BoxGeometry(FOOT_W, 0.16, L + 0.02), '#d9d2c4', mx + nx * off, 0.08, my + nz * off, 0, ry, 0);
          // Kerala kerb stones: black and yellow (alternating ~1 m blocks)
          const n = Math.max(1, Math.round(L / 1));
          for (let s = 0; s < n; s++) {
            const t = (s + 0.5) / n - 0.5;
            kerb.add(new THREE.BoxGeometry(0.22, 0.2, L / n - 0.02), s % 2 ? '#1c1c1a' : '#f1c40f', mx + ux * t * L + nx * (e.half + 0.2), 0.1, my + uz * t * L + nz * (e.half + 0.2), 0, ry, 0);
          }
        });
      }
      // markings: a dashed centre line on two-way roads, solid edge lines on main roads
      const ta = this.deg[e.a] >= 3 ? this.nodeHalf[e.a] + 3 : 0, tb = e.len - (this.deg[e.b] >= 3 ? this.nodeHalf[e.b] + 3 : 0);
      if (e.rank >= 2 && lod === 0) ribbonRange(e, k0, k1, ta, tb, (a, b, s0) => {
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.3) return;
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, ry = Math.atan2(ux, uz);
        if (!e.o) for (let s = Math.ceil(s0 / 9) * 9 - s0; s < L; s += 9) {
          const len = Math.min(3, L - s); if (len < 0.4) continue;
          marks.add(new THREE.PlaneGeometry(0.14, len).rotateX(-Math.PI / 2), e.rank >= 4 ? '#f2d43a' : '#efefe8', a[0] + ux * (s + len / 2), y + 0.006, a[1] + uz * (s + len / 2), 0, ry, 0);
        }
        if (e.rank >= 3) for (const side of [1, -1]) marks.add(new THREE.PlaneGeometry(0.12, L).rotateX(-Math.PI / 2), '#e8e8e0', (a[0] + b[0]) / 2 - uz * side * (e.half - 0.35), y + 0.006, (a[1] + b[1]) / 2 + ux * side * (e.half - 0.35), 0, ry, 0);
      });
    }
    // potholes, patched and unpatched
    if (lod === 0) for (const { e, k0, k1 } of cd.roads) for (const h of e.holes) {
      if (h.s < e.cum[k0] || h.s >= e.cum[k1]) continue;
      marks.add(new THREE.CircleGeometry(h.r, 9).rotateX(-Math.PI / 2), '#22201d', h.x, roadY(e.rank) + 0.004, h.z, 0, h.s, 0, 1, 1, 0.75);
      marks.add(new THREE.CircleGeometry(h.r * 1.35, 9).rotateX(-Math.PI / 2), '#6d6a63', h.x, roadY(e.rank) + 0.003, h.z, 0, h.s, 0, 1, 1, 0.8);
    }
    // junction caps fill the corners where roads meet
    for (const n of cd.nodes) {
      const p = this.data.nodes[n];
      if (this.deg[n] < 2) continue;
      asphalt.disc(p[0], p[1], this.nodeHalf[n] * 1.02, roadY(this.nodeRank[n]) + 0.002);
    }
    if (lod > 0) for (const { e, k0, k1 } of cd.roads) if (e.fp) {
      const ta = this.trimAt(e.a), tb = e.len - this.trimAt(e.b);
      for (const side of [1, -1]) ribbonRange(e, k0, k1, ta, tb, (a, b) => {
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) return;
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, nx = -uz * side, nz = ux * side, off = e.half + FOOT_W / 2;
        pave.add(new THREE.BoxGeometry(FOOT_W + 0.4, 0.16, L + 0.02), '#d9d2c4', (a[0] + b[0]) / 2 + nx * off, 0.08, (a[1] + b[1]) / 2 + nz * off, 0, Math.atan2(ux, uz), 0);
      });
    }
    if (!asphalt.empty) { const m = asphalt.mesh(this.mats.road); m.receiveShadow = true; g.add(m); }
    if (!marks.empty) { const m = marks.mesh(this.mats.marks, { cast: false }); g.add(m); }
    if (!kerb.empty) g.add(kerb.mesh(vcMat, { cast: false }));
    if (!pave.empty) g.add(pave.mesh(this.mats.pave, { cast: false }));
  }

  buildBuildings(g, cd, rnd, lod = 0) {
    const walls = new WallMesh(), roofs = new TexBucket(2.4), flat = new Bucket(), signs = new SignMesh(), dark = new Bucket();
    for (const b of cd.buildings) {
      const lv = b.lv, fh = 3.3;
      const h = lv * fh + 0.4;
      const col = WALL_COLORS[(b.id * 7 + lv) % WALL_COLORS.length];
      const area = Math.abs(ringArea(b.ring));
      const tiled = (b.f && b.k === 'house') || (b.ring.length === 4 && lv <= 2 && area < 180);
      walls.extrude(b.ring, 0, tiled ? h : h, col, fh);
      if (tiled) {
        // Kerala house: a Mangalore-tile hip roof over the oriented footprint
        const [p0, p1, p2] = b.ring;
        const w = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        const ry = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
        const rh = Math.min(w, d) * 0.42;
        roofs.add(HIP, ROOF_COLORS[b.id % ROOF_COLORS.length], b.c[0], h + rh / 2, b.c[1], 0, ry, 0, d + 1.0, rh, w + 1.0);
      } else {
        // flat concrete roof: slab, low parapet, and on many a black water tank
        flat.add(new THREE.ShapeGeometry(new THREE.Shape(b.ring.map((p) => new THREE.Vector2(p[0], -p[1])))).rotateX(-Math.PI / 2), lv > 4 ? '#cfcfc8' : '#bdb8ae', 0, h, 0);
        if (rnd() < 0.45 && lod === 0) {
          const s = 0.6 + rnd() * 0.3;
          dark.add(new THREE.CylinderGeometry(0.62 * s, 0.62 * s, 1.3 * s, 10), '#1d1f22', b.c[0] + (rnd() - 0.5) * 2, h + 0.65 * s + 0.2, b.c[1] + (rnd() - 0.5) * 2);
        }
      }
      // shop fronts: on a main road, the wall that faces it gets a painted board and a sunshade over the shutters
      if (lod === 0 && (b.k === 'commercial' || b.k === 'retail' || (lv >= 2 && area > 60))) {
        for (let i = 0; i < b.ring.length; i++) {
          const p = b.ring[i], q = b.ring[(i + 1) % b.ring.length];
          const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (L < 4) continue;
          const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
          let nx = (q[1] - p[1]) / L, nz = -(q[0] - p[0]) / L;   // outward for counter-clockwise rings
          if (pointInRing(mx + nx * 0.3, mz + nz * 0.3, b.ring)) { nx = -nx; nz = -nz; }
          const r = this.nearestRoad(mx + nx * 3, mz + nz * 3, 12);
          if (!r || r.e.rank < 2 || r.d > r.e.half + 9) continue;
          const pick = (b.id + i * 3) % SHOPS.length;
          const sw = Math.min(L - 0.6, 7);
          b.shopFace = i;
          signs.board(mx + nx * 0.12, 3.05, mz + nz * 0.12, nx, nz, sw, 0.9, pick);
          dark.add(new THREE.BoxGeometry(sw * 0.92, 2.4, 0.06), '#5f6366', mx + nx * 0.04, 1.2, mz + nz * 0.04, 0, Math.atan2(nx, nz), 0);   // rolling shutter
          flat.add(new THREE.BoxGeometry(L, 0.1, 0.9), '#c9c4b8', mx + nx * 0.45, 2.55, mz + nz * 0.45, 0, Math.atan2(nx, nz), 0);              // chajja
          break;
        }
      }
    }
    if (!walls.empty) g.add(walls.mesh(this.mats.walls));
    if (!roofs.empty) g.add(roofs.mesh(this.mats.roof));
    if (!flat.empty) g.add(flat.mesh(this.mats.flat));
    if (!dark.empty) g.add(dark.mesh(vcMat));
    if (!signs.empty) g.add(signs.mesh(this.mats.shops));
  }

  // The street print and flags that make it Kerala: film, party and ad posters pasted on walls that face a
  // road, painted party slogans on house walls, big flex on the blank upper walls of taller buildings, and
  // strings of party flags along the bigger roads. All of it sits on walls or high above the footpath, so
  // nothing new stands in the road and nothing needs a collider.
  buildKerala(g, cd, rnd, key) {
    const K = kerala();
    const buckets = { films: new Bucket(), politics: new Bucket(), ads: new Bucket() };
    const layers = Object.fromEntries(Object.entries(buckets).map(([k, b]) => [k, posterLayer(K.sets[k].P, b)]));
    const slogans = new Map();
    const flexFrames = new Bucket();
    for (const b of cd.buildings) {
      let flexDone = false;
      for (let i = 0; i < b.ring.length; i++) {
        if (i === b.shopFace) continue;
        const p = b.ring[i], q = b.ring[(i + 1) % b.ring.length];
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (L < 2.6) continue;
        const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
        let nx = (q[1] - p[1]) / L, nz = -(q[0] - p[0]) / L;
        if (pointInRing(mx + nx * 0.3, mz + nz * 0.3, b.ring)) { nx = -nx; nz = -nz; }
        const r = this.nearestRoad(mx + nx * 3, mz + nz * 3, 14);
        if (!r || r.d > r.e.half + 10) continue;       // only walls you see from the road
        const roll = rnd(), h = b.lv * 3.3 + 0.4;
        if (roll < 0.5) {
          // a row of bills at eye height, the same size as the town's: mostly films, some party, some ads
          const set = rnd() < 0.55 ? 'films' : rnd() < 0.5 ? 'politics' : 'ads';
          const [w, ph] = set === 'films' ? [0.8, 1.12] : [0.84, 1.05];
          const n = Math.max(1, Math.min(5, Math.floor((L - 0.6) / (w * 1.06))));
          layers[set].cluster(mx + nx * 0.02, 1.55, mz + nz * 0.02, nx, nz, n, w, ph, rnd);
        } else if (roll < 0.62 && L > 3.4) {
          // a painted party slogan on the wall
          const sl = Math.floor(rnd() * K.slogans.length), len = Math.min(L - 0.6, 5);
          if (!slogans.has(sl)) slogans.set(sl, new Bucket());
          slogans.get(sl).add(new THREE.PlaneGeometry(len, len * 0.47), '#fff', mx + nx * 0.03, 0.4 + len * 0.24, mz + nz * 0.03, 0, Math.atan2(nx, nz), 0);
        }
        // one big flex on the blank upper wall of a taller building
        if (!flexDone && b.lv >= 3 && L > 4.2 && rnd() < 0.22) {
          flexDone = true;
          const set = rnd() < 0.5 ? 'politics' : 'ads', fw = Math.min(L - 1, 3.4), fh = fw * 1.25, y = h - fh / 2 - 0.8;
          flexFrames.add(new THREE.BoxGeometry(fw + 0.16, fh + 0.16, 0.06), '#1d1d1b', mx + nx * 0.04, y, mz + nz * 0.04, 0, Math.atan2(nx, nz), 0);
          layers[set].add(mx + nx * 0.09, y, mz + nz * 0.09, nx, nz, fw, fh, Math.floor(rnd() * 997), false);
        }
      }
    }
    for (const [k, b] of Object.entries(buckets)) if (!b.empty) { const m = new THREE.Mesh(b.merge(), K.sets[k].mat); m.receiveShadow = true; g.add(m); }
    for (const [sl, b] of slogans) g.add(new THREE.Mesh(b.merge(), K.slogans[sl]));
    if (!flexFrames.empty) g.add(flexFrames.mesh(vcMat, { receive: false }));

    // party flags strung along the bigger roads, just outside the footpath, sagging between the posts
    const flags = new Bucket(), wire = [];
    for (const { e, k0, k1 } of cd.roads) {
      if (e.rank < 2 || rnd() > 0.35) continue;
      const scheme = K.schemes[Math.floor(rnd() * K.schemes.length)];
      const side = rnd() < 0.5 ? 1 : -1, off = e.half + (e.fp ? FOOT_W + 0.4 : 1.2);
      const a = e.p[k0], bb = e.p[k1];
      const L = Math.hypot(bb[0] - a[0], bb[1] - a[1]);
      if (L < 12) continue;
      const ux = (bb[0] - a[0]) / L, uz = (bb[1] - a[1]) / L, nx = -uz * side, nz = ux * side;
      const ry = Math.atan2(-uz, ux);
      let prev = null, c = 0;
      for (let s = 0; s <= L; s += 0.6) {
        const t = s / L;
        const x = a[0] + ux * s + nx * off, z = a[1] + uz * s + nz * off, y = 5.6 - 0.9 * 4 * t * (1 - t);
        if (this.buildingAt(x, z)) { prev = null; continue; }
        flags.add(K.flag, scheme[c++ % scheme.length], x, y, z, 0, ry, 0);
        if (prev) wire.push(...prev, x, y, z);
        prev = [x, y, z];
      }
    }
    if (!flags.empty) g.add(flags.mesh(K.flagMat, { cast: false, receive: false }));
    if (wire.length) { const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)); g.add(new THREE.LineSegments(wg, K.wireMat)); }
    this.buildHoardings(g, cd, rnd, key, K);
  }

  // The town's big roadside hoardings, here too: the QR unipole boards (a Malayalam joke + the UPI QR) beside
  // the main roads, angled at the traffic coming up on the left, and two-sided flex hoardings on steel legs
  // (party and ad prints, the same ones the town uses) beside the smaller roads. At most one of each per chunk,
  // set back on open ground behind the footpath, clear of buildings, water, other roads and each other.
  buildHoardings(g, cd, rnd, key, K) {
    cd.boards = [];
    const open = (pts) => pts.every(([x, z]) => {
      if (this.buildingAt(x, z) || this.inWater(x, z)) return false;
      const r = this.nearestRoad(x, z, 12);
      if (r && r.d < r.e.half + (r.e.fp ? FOOT_W : 0) + 0.6) return false;
      return !this.dynamic.some((o) => Math.abs(o.x - x) < o.r + 2 && Math.abs(o.z - z) < o.r + 2);
    });
    const footprint = (x, z, nx, nz, w, vs) => {
      const tx = nz, tz = -nx, pts = [];
      for (let u = -w / 2 - 0.3; u <= w / 2 + 0.31; u += 1.2) for (const v of vs) pts.push([x + tx * u + nx * v, z + tz * u + nz * v]);
      return pts;
    };
    const kinds = [
      { min: 2, chance: 0.75, w: BOARD.W, vs: [-1.3, -0.4, 0.5, 1.6], back: 4.2, qr: true },
      { min: 1, chance: 0.4, w: 4, vs: [-0.6, 0.6], back: 2.2, qr: false },
    ];
    const kit = billboardKit(vcMat), frames = new Bucket();
    const layers = { politics: posterLayer(K.sets.politics.P, new Bucket()), ads: posterLayer(K.sets.ads.P, new Bucket()), films: posterLayer(K.sets.films.P, new Bucket()) };
    for (const kd of kinds) {
      if (rnd() > kd.chance) continue;
      const roads = cd.roads.filter((r) => r.e.rank >= kd.min && !r.e.br);
      for (let attempt = 0; attempt < 10 && roads.length; attempt++) {
        const { e, k0, k1 } = roads[Math.floor(rnd() * roads.length)];
        const a = e.p[k0], b = e.p[k1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < kd.w + 10) continue;
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, side = rnd() < 0.5 ? 1 : -1;
        const px = uz * side, pz = -ux * side;                       // out from the road
        const S = e.half + (e.fp ? FOOT_W : 0) + kd.back, t = (0.25 + rnd() * 0.5) * L;
        const x = a[0] + ux * t + px * S, z = a[1] + uz * t + pz * S;
        if (cd.boards.some((o) => Math.hypot(o.x - x, o.z - z) < 30)) continue;
        // the QR board faces the drivers who have it on their left, toed in at them; the flex faces the road
        const dx = -pz, dz = px;
        const nx = kd.qr ? -dx * Math.cos(BOARD.ANGLE) - px * Math.sin(BOARD.ANGLE) : -px;
        const nz = kd.qr ? -dz * Math.cos(BOARD.ANGLE) - pz * Math.sin(BOARD.ANGLE) : -pz;
        if (!open(footprint(x, z, nx, nz, kd.w, kd.vs))) continue;
        if (kd.qr) {
          const q = rnd(), bi = q < 0.65 ? BOARD_COUNT + Math.floor(q / 0.65 * AD_BOARDS) : Math.floor((q - 0.65) / 0.35 * BOARD_COUNT);
          g.add(billboardAt(kit, bi, x, z, nx, nz));
          this.dynamic.push({ x: x - nx * 0.8, z: z - nz * 0.8, r: 0.5, tag: 'pole', chunk: key });
        } else {
          const tx = nz, tz = -nx, ry = Math.atan2(nx, nz);
          for (const sg of [-1.3, 1.3]) {
            frames.add(new THREE.BoxGeometry(0.22, 7.6, 0.22), '#6e6e6e', x + tx * sg, 3.8, z + tz * sg);
            this.dynamic.push({ x: x + tx * sg, z: z + tz * sg, r: 0.2, tag: 'pole', chunk: key });
          }
          frames.add(new THREE.BoxGeometry(3.8, 5.1, 0.14), '#2a2a2a', x, 5.05, z, 0, ry, 0);
          frames.add(new THREE.BoxGeometry(3.8, 0.1, 0.5), '#444', x, 7.65, z, 0, ry, 0);
          const roll = rnd(), set = roll < 0.2 ? 'politics' : roll < 0.8 ? 'ads' : 'films';
          const [pw, ph] = set === 'films' ? [3.5, 4.9] : [3.7, 4.6], P = layers[set], i0 = Math.floor(rnd() * P.count), i1 = (i0 + 1 + Math.floor(rnd() * (P.count - 1))) % P.count;
          if (set === 'ads') {
            // the campaign, big and sharp: a different ad on each face
            for (const [s, k] of [[1, i0], [-1, i0 + 1 + (i1 % (AD_COUNT - 1))]]) {
              const m = adPrint(k, 3.7, 4.9); m.position.set(x + nx * 0.09 * s, 5.05, z + nz * 0.09 * s); m.rotation.y = Math.atan2(nx * s, nz * s); g.add(m);
            }
          } else {
            P.add(x + nx * 0.09, 5.05, z + nz * 0.09, nx, nz, pw, ph, i0, false);
            P.add(x - nx * 0.09, 5.05, z - nz * 0.09, -nx, -nz, pw, ph, i1, false);
          }
        }
        cd.boards.push({ x, z, r: kd.w / 2 + 2 });
        break;
      }
    }
    for (const [k, P] of Object.entries(layers)) if (!P.bucket.empty) { const m = new THREE.Mesh(P.bucket.merge(), K.sets[k].mat); m.receiveShadow = true; g.add(m); }
    if (!frames.empty) g.add(frames.mesh(vcMat));
  }

  // Coconut palms, a few shade trees and banana plants in the gaps
  buildTrees(g, i, j, rnd, lod = 0) {
    const kinds = [[palmGeometry(0), []], [palmGeometry(1), []], [palmGeometry(3), []], [shadeTreeGeometry('mango'), []], [bananaGeometry(), []]];
    const x0 = i * CHUNK, z0 = j * CHUNK;
    for (let n = 0; n < 34; n++) {
      const x = x0 + rnd() * CHUNK, z = z0 + rnd() * CHUNK;
      const r = this.nearestRoad(x, z, 12);
      if (r && r.d < r.e.half + (r.e.fp ? FOOT_W + 1.2 : 1.8)) continue;
      if (this.buildingNear(x, z, 2.2) || this.inWater(x, z)) continue;
      if (this.cdata.get(`${i},${j}`)?.boards?.some((o) => Math.hypot(o.x - x, o.z - z) < o.r)) continue;
      const k = rnd(); let kind = k < 0.62 ? (rnd() < 0.5 ? 0 : rnd() < 0.5 ? 1 : 2) : k < 0.8 ? 3 : 4;
      const a = rnd() * 6.28, sc = 0.85 + rnd() * 0.35;
      // far away: every palm shares one shape and the small banana plants are left out (2 draws, not 5)
      if (lod > 0) { if (kind === 4) continue; if (kind < 3) kind = 0; }
      kinds[kind][1].push([x, z, a, sc]);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (const [geo, list] of kinds) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo, vcMat, list.length);
      list.forEach(([x, z, a, sc], k) => im.setMatrixAt(k, m4.compose(p.set(x, 0, z), q.setFromAxisAngle(up, a), s.setScalar(sc))));
      im.castShadow = true; im.userData.shared = true;
      g.add(im);
    }
  }
  buildingNear(x, z, r) {
    for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (this.buildingAt(x + dx, z + dz)) return true;
    return false;
  }

  // ---------- places: pumps, chaya kadas, workshops, auto stands ----------
  buildPlaces(g, cd, key) {
    const b = new Bucket(), roofs = new TexBucket(2.4), paveB = new TexBucket(1.6);
    for (const id of cd.places) {
      const pl = this.places[id];
      const { x, z, nx, nz } = pl, ry = Math.atan2(nx, nz), tx = -nz, tz = nx;   // n = away from the road, t = along it
      const at = (u, v) => [x + tx * u + nx * v, z + tz * u + nz * v];
      const pole = (u, v, h, r = 0.12, col = '#e8e8e8') => { const [px, pz] = at(u, v); b.add(new THREE.CylinderGeometry(r, r, h, 8), col, px, h / 2, pz); this.dynamic.push({ x: px, z: pz, r: r + 0.05, tag: 'pole', chunk: key }); };
      if (pl.kind === 'pump') {
        // forecourt, canopy on four columns, two dispensers, the price board by the road
        const [fx, fz] = at(0, 6); paveB.add(new THREE.BoxGeometry(17, 0.08, 12), '#bdbab2', fx, 0.04, fz, 0, ry, 0);
        for (const u of [-5, 5]) for (const v of [3.5, 8.5]) pole(u, v, 5.2, 0.22, '#f2f2f2');
        const [cx, cz] = at(0, 6);
        b.add(new THREE.BoxGeometry(14, 0.45, 8), '#f4f4f2', cx, 5.45, cz, 0, ry, 0);
        b.add(new THREE.BoxGeometry(14.1, 0.5, 8.1), pl.real ? '#1f4fa0' : '#0f7a3a', cx, 5.05, cz, 0, ry, 0);
        camRoofs.add(cx, cz, 14.1, 8.1, ry, 4.8, 5.7, key);
        for (const u of [-3, 3]) { const [dx, dz] = at(u, 6); b.add(new THREE.BoxGeometry(0.9, 1.7, 0.6), '#e9e9e6', dx, 0.85, dz, 0, ry, 0); b.add(new THREE.BoxGeometry(0.92, 0.35, 0.62), '#d32f2f', dx, 1.55, dz, 0, ry, 0); this.dynamic.push({ x: dx, z: dz, r: 0.6, tag: 'pole', chunk: key }); }
        pole(-8, 0.4, 5, 0.12, '#9a9a9a');
        const [sx, sz] = at(-8, 0.4);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.6), sign(`pump${pl.real}`, 'പെട്രോൾ · ഡീസൽ', 'PETROL · DIESEL', pl.real ? '#1f4fa0' : '#0f7a3a', '#ffffff', 384, 256));
        m.position.set(sx, 5.4, sz); m.rotation.y = ry + Math.PI; g.add(m);
        const m2 = m.clone(); m2.rotation.y = ry; m2.position.set(sx + nx * 0.02, 5.4, sz + nz * 0.02); g.add(m2);
      } else if (pl.kind === 'chaya') {
        // tin-roofed stall: counter, glass jars, the brass samovar, a bench out front
        const [cx, cz] = at(0, 2.6);
        b.add(new THREE.BoxGeometry(3.4, 2.4, 2.4), '#5d8a52', cx, 1.2, cz, 0, ry, 0);
        { const [rx, rz] = at(0, 2.4); camRoofs.add(rx, rz, 3.8, 4.2, ry, 0, 2.75, key); }
        b.add(new THREE.BoxGeometry(3.6, 0.08, 3.6), '#8c9aa1', ...ofs(at(0, 2.2), 2.6), 0.1, ry, 0);
        const [kx, kz] = at(0, 1.2); b.add(new THREE.BoxGeometry(3.2, 1.0, 0.5), '#6b4a2e', kx, 0.5, kz, 0, ry, 0);
        for (let s = -1; s <= 1; s++) { const [jx, jz] = at(s * 0.55, 1.2); b.add(new THREE.CylinderGeometry(0.14, 0.14, 0.32, 8), '#cfe6ea', jx, 1.16, jz); }
        const [sx, sz] = at(1.1, 1.25); b.add(new THREE.CylinderGeometry(0.18, 0.24, 0.6, 10), '#c99a2e', sx, 1.3, sz);
        const [bx, bz] = at(-0.4, -0.1); b.add(new THREE.BoxGeometry(2.2, 0.1, 0.4), '#7a5534', bx, 0.45, bz, 0, ry, 0);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.7), sign('chaya', 'ചായക്കട', 'TEA · SNACKS', '#1b5e20', '#ffffff', 512, 128));
        const [mx, mz] = at(0, 1.18); m.position.set(mx, 2.25, mz); m.rotation.y = ry + Math.PI; g.add(m);
        this.dynamic.push({ x: cx, z: cz, r: 1.6, tag: 'building', chunk: key });
      } else if (pl.kind === 'workshop') {
        const [fx, fz] = at(0, 4); paveB.add(new THREE.BoxGeometry(9, 0.06, 7), '#7d7a74', fx, 0.03, fz, 0, ry, 0);
        for (const u of [-4, 4]) for (const v of [1.5, 6.5]) pole(u, v, 3.6, 0.12, '#4a4a48');
        const [cx, cz] = at(0, 4); b.add(new THREE.BoxGeometry(9.4, 0.08, 6), '#8c9aa1', cx, 3.65, cz, 0.04, ry, 0);
        camRoofs.add(cx, cz, 9.4, 6, ry, 3.55, 3.8, key);
        for (let s = 0; s < 4; s++) { const [tx2, tz2] = at(3.6, 6 - s * 0.05); b.add(new THREE.TorusGeometry(0.3, 0.12, 6, 12).rotateX(Math.PI / 2), '#181818', tx2, 0.12 + s * 0.24, tz2); }
        const m = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.9), sign('works', 'ഓട്ടോ വർക്‌സ്', 'AUTO WORKS · PUNCTURE', '#b71c1c', '#ffeb3b', 512, 128));
        const [mx, mz] = at(0, 1.4); m.position.set(mx, 3.2, mz); m.rotation.y = ry + Math.PI; g.add(m);
      } else if (pl.kind === 'stand') {
        // a shelter with the stand's board, and two autos waiting in the queue
        // a piece that would still stand on a road or in a wall (a stand that found no clear kerb) is left out
        const ok = (u, v) => { const [px, pz] = at(u, v); return this.intoRoad(px, pz) < -0.5 && !this.buildingAt(px, pz); };
        if (ok(-3, 2.4) && ok(3, 2.4)) for (const u of [-3, 3]) pole(u, 2.4, 2.6, 0.08, '#2a2a2a');
        const [cx, cz] = at(0, 2.4);
        if (ok(-3.5, 2.4) && ok(3.5, 2.4)) {
          b.add(new THREE.BoxGeometry(7, 0.08, 1.8), '#1f6f3a', cx, 2.65, cz, 0, ry, 0);
          camRoofs.add(cx, cz, 7, 1.8, ry, 2.55, 3.4, key);   // roof and the board above it
          const m = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.8), sign(`stand${pl.name}`, 'ഓട്ടോ സ്റ്റാൻഡ്', pl.name.slice(0, 26), '#f4c20d', '#111111', 512, 128));
          m.position.set(cx, 3.1, cz); m.rotation.y = ry + Math.PI; g.add(m);
        }
        const am = autoGeometry('#f4c20d', '#151515');
        for (const u of [6, 9.5]) {
          if (!ok(u - 1.4, -0.6) || !ok(u + 1.4, -0.6)) continue;
          const [ax, az] = at(u, -0.6);
          const a = new THREE.Mesh(am, vcMat); a.position.set(ax, 0, az); a.rotation.y = ry + Math.PI / 2; a.castShadow = true; a.userData.shared = true; g.add(a);
          this.dynamic.push({ x: ax, z: az, r: 1.2, tag: 'vehicle', chunk: key });
        }
      }
    }
    if (!b.empty) g.add(b.mesh(vcMat));
    if (!roofs.empty) g.add(roofs.mesh(this.mats.roof));
    if (!paveB.empty) g.add(paveB.mesh(this.mats.flat, { cast: false }));
    function ofs([px, pz], y) { return [px, y, pz]; }
  }

  // ---------- built once: ground, water, parks, the railway ----------
  buildGround() {
    const B = this.bounds, W = B.maxX - B.minX + 3000, H = B.maxZ - B.minZ + 3000;
    const tex = this.mats.grass.map.clone(); tex.repeat.set(W / 7, H / 7); tex.needsUpdate = true;
    // Kerala compounds: grass worn down to red laterite soil in patches
    const mat = new THREE.MeshStandardMaterial({ map: tex, color: '#9a9a62', roughness: 1, envMapIntensity: 0.3 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGXZ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vGXZ;
        float gh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + vec2(1, 1)), f.x), f.y); }`)
        .replace('#include <map_fragment>', `#include <map_fragment>
        float soil = smoothstep(0.42, 0.68, gn(vGXZ / 23.0) * 0.7 + gn(vGXZ / 5.0) * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.3, 0.2) * (0.8 + 0.4 * gn(vGXZ * 0.7)), soil * 0.75);`);
    };
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2), mat);
    ground.position.set((B.minX + B.maxX) / 2, 0, (B.minZ + B.maxZ) / 2);
    ground.receiveShadow = true; ground.renderOrder = -2;
    this.scene.add(ground);
    this.ground = ground;
  }
  buildAreas() {
    // all the water (backwater polygons and canal pieces) merged into one mesh per 512 m cell: a few
    // draw calls instead of hundreds, and the cells out of view are still culled
    const water = new THREE.Group(), flat = new Bucket(), wet = new Map();
    const addWet = (geo) => {
      geo.computeBoundingSphere(); const c = geo.boundingSphere.center;
      const k = `${Math.floor(c.x / 512)},${Math.floor(c.z / 512)}`;
      if (!wet.has(k)) wet.set(k, []); wet.get(k).push(geo);
    };
    const shape = (ring, holes) => {
      const s = new THREE.Shape(ring.map((p) => new THREE.Vector2(p[0], -p[1])));
      for (const h of holes ?? []) s.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], -p[1]))));
      return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
    };
    for (const a of this.data.areas) {
      if (a.k === 'water') { addWet(shape(a.ring, a.holes).translate(0, 0.012, 0)); continue; }
      const col = { park: '#5f9a45', green: '#6fa64e', pitch: '#4f9a3c', rail: '#8a8170', stadium: '#a37a56' }[a.k];
      if (col) flat.add(shape(a.ring), col, 0, a.k === 'rail' ? 0.01 : 0.008, 0);
    }
    // canals and the railway line
    for (const l of this.data.lines) {
      for (let k = 1; k < l.pts.length; k++) {
        const a = l.pts[k - 1], b = l.pts[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue;
        const ry = Math.atan2(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
        if (l.k === 'canal') addWet(new THREE.PlaneGeometry(l.w, L + l.w * 0.5).rotateX(-Math.PI / 2).rotateY(ry).translate(mx, 0.011, mz));
        else {
          flat.add(new THREE.BoxGeometry(3.2, 0.12, L + 0.1), '#7d756a', mx, 0.06, mz, 0, ry, 0);
          for (const s of [-0.72, 0.72]) flat.add(new THREE.BoxGeometry(0.08, 0.1, L + 0.1), '#5b5f63', mx + Math.cos(ry) * s, 0.17, mz - Math.sin(ry) * s, 0, ry, 0);
        }
      }
    }
    for (const list of wet.values()) {
      const m = new THREE.Mesh(mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => { g.deleteAttribute('uv'); return g; })), this.mats.water);
      m.receiveShadow = true; water.add(m);
      list.forEach((g) => g.dispose());
    }
    this.scene.add(water);
    if (!flat.empty) { const m = flat.mesh(this.mats.flat, { cast: false }); m.renderOrder = -2; this.scene.add(m); }
  }

  // ---------- hand-built landmark: Jawaharlal Nehru Stadium, Kaloor (M6) ----------
  buildStadium() {
    const st = this.data.areas.find((a) => a.k === 'stadium');
    if (!st) return;
    const pts = st.ring, n = pts.length;
    const cx = pts.reduce((s, p) => s + p[0], 0) / n, cz = pts.reduce((s, p) => s + p[1], 0) / n;
    // principal axis of the outline → an ellipse that fits it
    let sxx = 0, szz = 0, sxz = 0;
    for (const p of pts) { const dx = p[0] - cx, dz = p[1] - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(ang), uz = Math.sin(ang);
    let A = 0, Bv = 0;
    for (const p of pts) { const dx = p[0] - cx, dz = p[1] - cz; A = Math.max(A, Math.abs(dx * ux + dz * uz)); Bv = Math.max(Bv, Math.abs(-dx * uz + dz * ux)); }
    A *= 0.97; Bv *= 0.97;
    const E = (t, k) => [cx + (Math.cos(t) * A * k) * ux - (Math.sin(t) * Bv * k) * uz, cz + (Math.cos(t) * A * k) * uz + (Math.sin(t) * Bv * k) * ux];
    const b = new Bucket(), seats = new Bucket(), S = 72;
    const TIERS = 9, inner = 0.6, outer = 0.97, H = 24;
    const pos = [], col = [], idx = [];
    const push = (x, y, z, c) => { pos.push(x, y, z); const cc = new THREE.Color(c); col.push(cc.r, cc.g, cc.b); return pos.length / 3 - 1; };
    for (let s = 0; s < S; s++) {
      const t0 = (s / S) * Math.PI * 2, t1 = ((s + 1) / S) * Math.PI * 2;
      // seat colours in blocks: Kerala Blasters yellow with blue bands
      const seat = Math.floor(s / 6) % 3 === 2 ? '#1f4fa0' : '#f2c200';
      for (let k = 0; k < TIERS; k++) {
        const k0 = inner + ((outer - inner) * k) / TIERS, k1 = inner + ((outer - inner) * (k + 1)) / TIERS;
        const y0 = 1.2 + (H * k) / TIERS, y1 = 1.2 + (H * (k + 1)) / TIERS;
        const [a0x, a0z] = E(t0, k0), [b0x, b0z] = E(t1, k0), [a1x, a1z] = E(t0, k1), [b1x, b1z] = E(t1, k1);
        const c = k % 2 ? seat : '#d8d4cc';
        // riser (vertical) then tread (flat) for each step
        let i0 = push(a0x, y0, a0z, '#bdb8ae'), i1 = push(b0x, y0, b0z, '#bdb8ae'), i2 = push(b0x, y1, b0z, '#bdb8ae'), i3 = push(a0x, y1, a0z, '#bdb8ae');
        idx.push(i0, i2, i1, i0, i3, i2);
        i0 = push(a0x, y1, a0z, c); i1 = push(b0x, y1, b0z, c); i2 = push(b1x, y1, b1z, c); i3 = push(a1x, y1, a1z, c);
        idx.push(i0, i2, i1, i0, i3, i2);
      }
      // the outer facade: concrete ribs and the tall outer wall
      const [o0x, o0z] = E(t0, outer), [o1x, o1z] = E(t1, outer);
      const i0 = push(o0x, 0, o0z, '#e4e0d6'), i1 = push(o1x, 0, o1z, '#e4e0d6'), i2 = push(o1x, H + 1.2, o1z, '#cfcac0'), i3 = push(o0x, H + 1.2, o0z, '#cfcac0');
      idx.push(i0, i1, i2, i0, i2, i3);
      if (s % 3 === 0) b.add(new THREE.BoxGeometry(0.8, H + 2, 1.4), '#f0ece4', o0x, (H + 2) / 2, o0z, 0, -t0, 0);
      // the low inner wall around the pitch
      const [p0x, p0z] = E(t0, inner), [p1x, p1z] = E(t1, inner);
      const j0 = push(p0x, 0, p0z, '#2b5aa8'), j1 = push(p1x, 0, p1z, '#2b5aa8'), j2 = push(p1x, 1.2, p1z, '#2b5aa8'), j3 = push(p0x, 1.2, p0z, '#2b5aa8');
      idx.push(j0, j2, j1, j0, j3, j2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    const bowl = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }));
    bowl.castShadow = true; bowl.receiveShadow = true;
    this.scene.add(bowl);
    // pitch with markings
    const pitch = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#3f8f35', roughness: 1 }));
    pitch.scale.set(A * inner, 1, Bv * inner); pitch.rotation.y = -ang; pitch.position.set(cx, 0.03, cz);
    this.scene.add(pitch);
    b.add(new THREE.BoxGeometry(68, 0.02, 105), '#4a9e3f', cx, 0.04, cz, 0, Math.atan2(ux, uz), 0);
    b.add(new THREE.BoxGeometry(68, 0.03, 0.15), '#f4f4f4', cx, 0.05, cz, 0, Math.atan2(ux, uz), 0);
    // floodlight masts
    for (let k = 0; k < 4; k++) {
      const [mx, mz] = E(Math.PI / 4 + (k * Math.PI) / 2, outer + 0.06);
      b.add(new THREE.CylinderGeometry(0.5, 0.9, 46, 8), '#9a9da0', mx, 23, mz);
      b.add(new THREE.BoxGeometry(7, 4, 0.6), '#d9dde0', mx, 46, mz, 0, Math.atan2(cx - mx, cz - mz), 0);
      this.dynamic.push({ x: mx, z: mz, r: 1.2, tag: 'pole', chunk: 'stadium' });
    }
    // gate signs
    const gs = new THREE.Mesh(new THREE.PlaneGeometry(14, 2.6), sign('jln', 'ജവഹർലാൽ നെഹ്‌റു സ്റ്റേഡിയം', 'JLN STADIUM · KALOOR', '#1f4fa0', '#ffd23f', 1024, 192));
    const [gx2, gz2] = E(Math.PI, outer + 0.005); gs.position.set(gx2, 9, gz2);
    gs.lookAt(gx2 * 2 - cx, 9, gz2 * 2 - cz);
    this.scene.add(gs);
    this.scene.add(b.mesh(vcMat));
    // the outer wall is solid
    for (let s = 0; s < S; s++) { const [ax, az] = E((s / S) * Math.PI * 2, outer), [bx, bz] = E(((s + 1) / S) * Math.PI * 2, outer); this.wallGrid.add({ ax, az, bx, bz, tag: 'building' }); }
    this.stadium = { x: cx, z: cz, a: A, b: Bv, ang };
  }

  // the town's ambient sounds (temple bell, church bell, crowd) come from the nearest real ones
  soundSpots() {
    const find = (cat) => this.places.find((p) => p.cat === cat) ?? { x: 0, z: 0 };
    return { temple: find('temple'), church: find('church'), fishmarket: find('bus') ?? find('railway'), busstand: find('railway') };
  }
  // the nearest temple / church / bus stand to the player, refreshed now and then
  refreshSounds(pos) {
    for (const [k, cat] of [['temple', 'temple'], ['church', 'church'], ['busstand', 'bus'], ['fishmarket', 'cinema']]) {
      let best = null, bd = 1e9;
      for (const p of this.places) if (p.cat === cat) { const d = Math.hypot(p.x - pos.x, p.z - pos.z); if (d < bd) { bd = d; best = p; } }
      if (best) this.lmSpots[k] = best;
    }
  }

  setWet(w) { this.mats.setWet(w); }
  setNight(n) { this.mats.setNight(n); billboardKit(vcMat).setNight(n); this.streetLights?.setNight(n); }
}

// Calls fn(a, b, s0) for each sub-segment of edge points [k0, k1] that lies between distances ta and tb
function ribbonRange(e, k0, k1, ta, tb, fn) {
  for (let k = k0; k < k1; k++) {
    const s0 = e.cum[k], s1 = e.cum[k + 1];
    const a0 = Math.max(s0, ta), a1 = Math.min(s1, tb);
    if (a1 - a0 < 0.2) continue;
    const p = e.p[k], q = e.p[k + 1], L = s1 - s0 || 1;
    const lerpP = (s) => [p[0] + ((q[0] - p[0]) * (s - s0)) / L, p[1] + ((q[1] - p[1]) * (s - s0)) / L];
    fn(lerpP(a0), lerpP(a1), a0);
  }
}

// unit hip roof: square base of side 1, apex at +0.5
const HIP = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4);

// Asphalt: mitred ribbons along the road polylines plus round caps at junctions, all with world-space UVs
// so overlapping pieces line up exactly.
class RoadMesh {
  constructor() { this.pos = []; this.idx = []; }
  get empty() { return !this.idx.length; }
  v(x, y, z) { this.pos.push(x, y, z); return this.pos.length / 3 - 1; }
  ribbon(pts, k0, k1, half, y) {
    let prev = null;
    for (let k = k0; k <= k1; k++) {
      const p = pts[k], a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
      // miter, limited so sharp bends don't spike
      let mx = -tz, mz = tx, scale = 1;
      if (k > 0 && k < pts.length - 1) {
        const d1x = p[0] - a[0], d1z = p[1] - a[1], l1 = Math.hypot(d1x, d1z) || 1;
        const n1x = -d1z / l1, n1z = d1x / l1;
        scale = 1 / Math.max(0.55, mx * n1x + mz * n1z);
      }
      const l = this.v(p[0] - mx * half * scale, y, p[1] - mz * half * scale), r = this.v(p[0] + mx * half * scale, y, p[1] + mz * half * scale);
      if (prev) this.idx.push(prev[0], prev[1], l, prev[1], r, l);
      prev = [l, r];
    }
  }
  disc(x, z, r, y) {
    const c = this.v(x, y, z), n = 14, first = this.pos.length / 3;
    for (let k = 0; k < n; k++) this.v(x + Math.cos((k / n) * Math.PI * 2) * r, y, z + Math.sin((k / n) * Math.PI * 2) * r);
    for (let k = 0; k < n; k++) this.idx.push(c, first + ((k + 1) % n), first + k);
  }
  mesh(mat) {
    const g = new THREE.BufferGeometry();
    const P = new Float32Array(this.pos), uv = new Float32Array((P.length / 3) * 2), nor = new Float32Array(P.length);
    for (let i = 0; i < P.length / 3; i++) { uv[i * 2] = P[i * 3] / 8; uv[i * 2 + 1] = P[i * 3 + 2] / 8; nor[i * 3 + 1] = 1; }
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    // a ribbon's winding depends on which way the road was drawn: make every triangle face up
    const I = this.idx;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      const cy = (P[b * 3 + 2] - P[a * 3 + 2]) * (P[c * 3] - P[a * 3]) - (P[b * 3] - P[a * 3]) * (P[c * 3 + 2] - P[a * 3 + 2]);
      if (cy < 0) { I[t + 1] = c; I[t + 2] = b; }
    }
    g.setIndex(I);
    return new THREE.Mesh(g, mat);
  }
}

// Building walls: one quad per outline edge, UVs in window tiles (one per ~3.4 m) and floors
class WallMesh {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; }
  get empty() { return !this.idx.length; }
  extrude(ring, y0, h, color, fh) {
    const c = new THREE.Color(color);
    const ccw = ringArea(ring) > 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 0.05) continue;
      // outward normal (x/z with z pointing south): for a ring with positive shoelace area it's (dz, -dx)
      let nx = (q[1] - p[1]) / L, nz = -(q[0] - p[0]) / L;
      if (!ccw) { nx = -nx; nz = -nz; }
      const tiles = Math.max(1, Math.round(L / 3.4)), floors = Math.max(1, Math.round((h - y0) / fh));
      const base = this.pos.length / 3;
      this.pos.push(p[0], y0, p[1], q[0], y0, q[1], q[0], h, q[1], p[0], h, p[1]);
      for (let k = 0; k < 4; k++) { this.nor.push(nx, 0, nz); this.col.push(c.r, c.g, c.b); }
      this.uv.push(0, 0, tiles, 0, tiles, floors, 0, floors);
      // face outward: check the winding against the normal
      const ex = q[0] - p[0], ez = q[1] - p[1];
      const gx = -ez, gz = ex;   // geometric normal of (p0, q0, q1)
      if (gx * nx + gz * nz > 0) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  mesh(mat) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true;
    return m;
  }
}

// Shop boards from the 4×4 atlas
class SignMesh {
  constructor() { this.pos = []; this.uv = []; this.nor = []; this.idx = []; }
  get empty() { return !this.idx.length; }
  board(x, y, z, nx, nz, w, h, k) {
    const tx = nz, tz = -nx;   // along the wall, reading left to right from outside
    const u0 = (k % 4) / 4, v1 = 1 - Math.floor(k / 4) / 4, u1 = u0 + 0.25, v0 = v1 - 0.25;
    const base = this.pos.length / 3;
    this.pos.push(x - tx * w / 2, y - h / 2, z - tz * w / 2, x + tx * w / 2, y - h / 2, z + tz * w / 2, x + tx * w / 2, y + h / 2, z + tz * w / 2, x - tx * w / 2, y + h / 2, z - tz * w / 2);
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    for (let i = 0; i < 4; i++) this.nor.push(nx, 0, nz);
    const gx = -(tz * w), gz = tx * w;   // geometric normal of the first triangle (in x/z)
    if (gx * nx + gz * nz > 0) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  mesh(mat) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return new THREE.Mesh(g, mat);
  }
}
