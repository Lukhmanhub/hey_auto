// Phase 1 of the open-world map build: bake OpenStreetMap data into a typed Area JSON.
//
//   node scripts/bake-map.mjs <overpass.json> [outDir]       (default outDir: public/maps/kaloor-kadavanthra)
//
// The Overpass query is in scripts/bake-map.overpass (run it once, cache the JSON, then bake offline).
// Output: area.json (the Area interface below) and area.svg (a top-down render for review).
//
// Rules this follows:
//   - x = east, z = south, 1 unit = 1 metre, origin at the middle of the bbox
//   - SQUEEZE moves positions closer together (real → game metres) but never scales an object: roads keep
//     their real widths, buildings and landmarks their real footprints. That keeps the city dense and
//     recognisable.
//   - deterministic: mulberry32 keyed on OSM ids, never Math.random
//
// interface Area {
//   meta: { name, bbox, squeeze, seed, counts }
//   bounds: { minX, maxX, minZ, maxZ }
//   roads: { nodes: { id, x, z, signal, busy }[],
//            edges: { a, b, rank (0 arterial … 3 residential), name, width, lanes, median, oneway, struct?, pts }[] }
//   blocks: { pts, side: { road, rank, name }[], foot: number[] }[]      (side i runs from pts[i] to pts[i+1])
//   walks: { nodes: { id, x, z }[], edges: [a, b][] }
//   water: { poly, waterY }[]   parks: pts[][]   footprints: pts[][]   rail: pts[][]
//   districts: { kind: 'packed' | 'leafy' | 'commercial', x, z, r }[]
//   shops: [x, z, kind][]   busStops: [x, z][]
//   landmarks: { kind, x, z, ry, w, d }[]          (fictional names are given in Phase 3)
//   elevated: { kind: 'metro' | 'flyover', w, pts, hs, piers: [x, z, ry][] }[]
//   pois: { kind, x, z, name }[]                   (fuel, repair, food: kept for the game's services)
// }
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Clipper, Paths64, FillRule } from 'clipper2-js';

// ---------------- CONFIG ----------------
const CONFIG = {
  name: 'Kaloor to Kadavanthra, Kochi',
  bbox: { s: 9.965, w: 76.282, n: 9.991, e: 76.306 },
  squeeze: 0.6,
  chunk: 120,
  seed: 1,
};
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.argv[2];
const OUT = resolve(root, process.argv[3] ?? 'public/maps/kaloor-kadavanthra');
if (!SRC) { console.error('usage: node scripts/bake-map.mjs <overpass.json> [outDir]'); process.exit(1); }
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

// ---------------- helpers ----------------
const S = CONFIG.squeeze;
const { bbox } = CONFIG;
const LAT0 = (bbox.s + bbox.n) / 2, LON0 = (bbox.w + bbox.e) / 2;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KZ = 110574;
const projReal = (lat, lon) => [(lon - LON0) * KX, -(lat - LAT0) * KZ];
const r2 = (v) => Math.round(v * 100) / 100;
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rng = (id) => mulberry32((Number(id) * 2654435761 + CONFIG.seed * 97) >>> 0);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const plen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };
function segDist(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
  const q = [a[0] + dx * t, a[1] + dz * t];
  return { d: dist(p, q), t, q };
}
function dp(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [i, j] = st.pop();
    let best = -1, bd = tol;
    for (let k = i + 1; k < j; k++) { const d = segDist(pts[k], pts[i], pts[j]).d; if (d > bd) { bd = d; best = k; } }
    if (best >= 0) { keep[best] = 1; st.push([i, best], [best, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}
const area = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
const centroid = (pts) => { let x = 0, z = 0, A = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length], c = p[0] * q[1] - q[0] * p[1]; A += c; x += (p[0] + q[0]) * c; z += (p[1] + q[1]) * c; } if (Math.abs(A) < 1e-9) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]; return [x / (3 * A), z / (3 * A)]; };
function pointIn(p, ring) { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
// Clipper works in integers: centimetres
const K = 100;
const toPath = (pts) => Clipper.makePath(pts.flatMap((p) => [Math.round(p[0] * K), Math.round(p[1] * K)]));
const fromPath = (path) => path.map((p) => [p.x / K, p.y / K]);
const paths = (list) => { const P = new Paths64(); for (const p of list) P.push(p); return P; };
// clipper2-js's ClipperOffset is unreliable (a square inset comes out lopsided), so buffers, corner fillets
// and insets are built here and Clipper is only used for the boolean operations, which are sound
function disc(c, r, n = 16) { const pts = []; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]); } return toPath(pts); }
// a line with width: a quad per segment and a round disc at every vertex (round joins and round ends)
function ribbon(pts, h, caps = true) {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = dist(a, b); if (L < 1e-3) continue;
    const nx = -(b[1] - a[1]) / L * h, nz = (b[0] - a[0]) / L * h;
    out.push(toPath([[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]));
  }
  pts.forEach((p, i) => { if (caps || (i > 0 && i < pts.length - 1)) out.push(disc(p, h, h > 4 ? 20 : 14)); });
  return out;
}
// round the convex corners of a counter-clockwise ring with radius r (4 to 5 points a corner); the result
// stays inside the original
function fillet(pts, r) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const A = pts[(i - 1 + n) % n], B = pts[i], C = pts[(i + 1) % n];
    const u = [A[0] - B[0], A[1] - B[1]], v = [C[0] - B[0], C[1] - B[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
    if (lu < 1e-6 || lv < 1e-6) continue;
    const cross = (B[0] - A[0]) * (C[1] - B[1]) - (B[1] - A[1]) * (C[0] - B[0]);
    const th = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv))));
    if (cross <= 0 || th > Math.PI * 0.94 || th < 0.05) { out.push(B); continue; }    // reflex or almost straight: keep
    let t = r / Math.tan(th / 2);
    t = Math.min(t, lu * 0.45, lv * 0.45);
    const rr = t * Math.tan(th / 2);
    const P1 = [B[0] + (u[0] / lu) * t, B[1] + (u[1] / lu) * t], P2 = [B[0] + (v[0] / lv) * t, B[1] + (v[1] / lv) * t];
    const bis = [u[0] / lu + v[0] / lv, u[1] / lu + v[1] / lv], lb = Math.hypot(...bis);
    const O = [B[0] + (bis[0] / lb) * (rr / Math.sin(th / 2)), B[1] + (bis[1] / lb) * (rr / Math.sin(th / 2))];
    let a1 = Math.atan2(P1[1] - O[1], P1[0] - O[0]), a2 = Math.atan2(P2[1] - O[1], P2[0] - O[0]);
    let da = a2 - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const steps = 4;
    for (let k = 0; k <= steps; k++) { const a = a1 + (da * k) / steps; out.push([O[0] + Math.cos(a) * rr, O[1] + Math.sin(a) * rr]); }
  }
  return out;
}
// move every edge of a counter-clockwise ring inwards by d (mitred, clamped at sharp corners)
function inset(pts, d) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const A = pts[(i - 1 + n) % n], B = pts[i], C = pts[(i + 1) % n];
    const e1 = [B[0] - A[0], B[1] - A[1]], e2 = [C[0] - B[0], C[1] - B[1]], l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
    // inward normal of a ccw ring in x/z (z down) is (−ez, ex) … pick the side that points inside
    const n1 = [-e1[1] / l1, e1[0] / l1], n2 = [-e2[1] / l2, e2[0] / l2];
    const m = [n1[0] + n2[0], n1[1] + n2[1]], lm = Math.hypot(...m) || 1, cos = (n1[0] * m[0] + n1[1] * m[1]) / lm;
    const k = Math.min(3, d / Math.max(0.3, cos));
    out.push([B[0] + (m[0] / lm) * k, B[1] + (m[1] / lm) * k]);
  }
  return out;
}
// every input outline wound the same way, so overlapping pieces add up instead of cancelling
const norm = (P) => { const out = new Paths64(); for (const p of P) out.push(Clipper.area(p) < 0 ? p.slice().reverse() : p); return out; };
const union = (a, b = new Paths64()) => Clipper.Union(a, b, FillRule.NonZero);
const pathsArea = (P) => P.reduce((s, p) => s + Clipper.area(p), 0) / (K * K);
class Grid {
  constructor(cell) { this.cell = cell; this.m = new Map(); }
  key(i, j) { return i * 100003 + j; }
  addBox(item, x0, z0, x1, z1) { const c = this.cell; for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) { const k = this.key(i, j); let l = this.m.get(k); if (!l) this.m.set(k, (l = [])); l.push(item); } }
  addSeg(item, a, b, pad = 0) { this.addBox(item, Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad); }
  near(x, z, r) { const c = this.cell, out = new Set(); for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) for (const it of this.m.get(this.key(i, j)) ?? []) out.add(it); return out; }
}

// ---------------- read ----------------
const raw = JSON.parse(readFileSync(SRC, 'utf8')).elements;
const osmNode = new Map();
for (const e of raw) if (e.type === 'node') osmNode.set(e.id, e);
const ways = raw.filter((e) => e.type === 'way');
const realOf = (id) => { const n = osmNode.get(id); return projReal(n.lat, n.lon); };
const posOf = (id) => { const p = realOf(id); return [p[0] * S, p[1] * S]; };
const half = { x: ((bbox.e - bbox.w) / 2) * KX * S, z: ((bbox.n - bbox.s) / 2) * KZ * S };
const bounds = { minX: r2(-half.x), maxX: r2(half.x), minZ: r2(-half.z), maxZ: r2(half.z) };
const inBounds = (p, pad = 0) => p[0] >= bounds.minX - pad && p[0] <= bounds.maxX + pad && p[1] >= bounds.minZ - pad && p[1] <= bounds.maxZ + pad;
log(`read ${raw.length} elements, map ${Math.round(half.x * 2)} x ${Math.round(half.z * 2)} m after the squeeze`);

// ---------------- 1. road segments (one per pair of consecutive OSM nodes) ----------------
const CLASS = { motorway: 0, trunk: 0, primary: 0, secondary: 1, tertiary: 2, unclassified: 3, residential: 3, living_street: 3 };
const nodes = new Map();          // id → { id, x, z, segs: Set }
const segs = new Set();
let nextId = -1;
const gnode = (id, p) => { let n = nodes.get(id); if (!n) nodes.set(id, (n = { id, x: p[0], z: p[1], segs: new Set() })); return n; };
const addSeg = (a, b, at) => { if (a === b) return null; const s = { a, b, ...at }; segs.add(s); a.segs.add(s); b.segs.add(s); return s; };
const delSeg = (s) => { segs.delete(s); s.a.segs.delete(s); s.b.segs.delete(s); };
const other = (s, n) => (s.a === n ? s.b : s.a);
for (const w of ways) {
  const t = w.tags ?? {};
  const hw = t.highway; if (!hw) continue;
  const link = hw.endsWith('_link'), base = link ? hw.slice(0, -5) : hw;
  if (!(base in CLASS)) continue;
  if (['private', 'no'].includes(t.access) || ['private', 'no'].includes(t.motor_vehicle) || t.area === 'yes') continue;
  const ow = t.oneway === 'yes' || t.oneway === '1' ? 1 : t.oneway === '-1' ? -1 : t.junction === 'roundabout' ? 1 : 0;
  const ids = ow === -1 ? [...w.nodes].reverse() : w.nodes;
  const at = {
    rank: link ? Math.min(3, CLASS[base] + 1) : CLASS[base], hw, link, name: t.name ?? '', lanes: +t.lanes || 0, oneway: ow !== 0,
    flyover: t.bridge === 'yes' && /overbridge|flyover/i.test(t.name ?? ''), way: w.id, median: false,
  };
  for (let i = 1; i < ids.length; i++) addSeg(gnode(ids[i - 1], posOf(ids[i - 1])), gnode(ids[i], posOf(ids[i])), at);
}
log(`segments ${segs.size}, nodes ${nodes.size}`);

// ---------------- 2. collapse dual carriageways into one edge with a median ----------------
{
  const DMAX = 26;   // game metres between the two carriageways' centre lines
  const dir = (s) => { const L = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z) || 1; return [(s.b.x - s.a.x) / L, (s.b.z - s.a.z) / L]; };
  const cand = [...segs].filter((s) => s.oneway && s.rank <= 1 && s.name);
  const grid = new Grid(40);
  for (const s of cand) grid.addSeg(s, [s.a.x, s.a.z], [s.b.x, s.b.z], DMAX);
  const partner = new Map();
  for (const s of cand) {
    const m = [(s.a.x + s.b.x) / 2, (s.a.z + s.b.z) / 2], d = dir(s);
    let best = null, bd = DMAX;
    for (const o of grid.near(m[0], m[1], DMAX)) {
      if (o === s || o.name !== s.name || o.a === s.a || o.a === s.b || o.b === s.a || o.b === s.b) continue;
      const od = dir(o); if (od[0] * d[0] + od[1] * d[1] > -0.7) continue;
      const r = segDist(m, [o.a.x, o.a.z], [o.b.x, o.b.z]);
      if (r.d < bd) { bd = r.d; best = o; }
    }
    if (best) partner.set(s, best);
  }
  // two-colour the carriageways: continuing in the same direction keeps the colour, a partner flips it
  const color = new Map();
  for (const s0 of partner.keys()) {
    if (color.has(s0)) continue;
    color.set(s0, 0);
    const q = [s0];
    while (q.length) {
      const s = q.pop(), c = color.get(s);
      const nb = [];
      for (const o of s.b.segs) if (o !== s && o.a === s.b && partner.has(o) && o.name === s.name) nb.push([o, c]);
      for (const o of s.a.segs) if (o !== s && o.b === s.a && partner.has(o) && o.name === s.name) nb.push([o, c]);
      const p = partner.get(s); if (p && partner.has(p)) nb.push([p, 1 - c]);
      for (const [o, cc] of nb) if (!color.has(o)) { color.set(o, cc); q.push(o); }
    }
  }
  const groups = new Map();
  for (const [s, c] of color) { const g = groups.get(s.name) ?? { 0: [], 1: [] }; g[c].push(s); groups.set(s.name, g); }
  let collapsed = 0;
  for (const [name, g] of groups) {
    const L = (l) => l.reduce((t, s) => t + Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z), 0);
    const [A, B] = L(g[0]) >= L(g[1]) ? [g[0], g[1]] : [g[1], g[0]];
    if (!A.length || !B.length) continue;
    const Aset = new Set(A), Bset = new Set(B);
    const nearestOn = (p, list) => { let best = null; for (const s of list) { if (!segs.has(s)) continue; const r = segDist(p, [s.a.x, s.a.z], [s.b.x, s.b.z]); if (!best || r.d < best.d) best = { ...r, s }; } return best; };
    // a. the kept carriageway moves to the middle of the road
    const aNodes = new Set(A.flatMap((s) => [s.a, s.b]));
    const moves = [];
    for (const n of aNodes) { const r = nearestOn([n.x, n.z], B); if (r && r.d < DMAX) moves.push([n, (n.x + r.q[0]) / 2, (n.z + r.q[1]) / 2]); }
    for (const [n, x, z] of moves) { n.x = x; n.z = z; }
    // b. every node of the other carriageway joins the kept one (splitting it where needed)
    const bNodes = new Set(B.flatMap((s) => [s.b, s.a]));
    for (const n of bNodes) {
      if (!nodes.has(n.id)) continue;
      const r = nearestOn([n.x, n.z], [...Aset]);
      if (!r || r.d > DMAX) continue;
      const s = r.s, len = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
      let target;
      if (r.t * len < 3) target = s.a; else if ((1 - r.t) * len < 3) target = s.b;
      else {
        target = gnode(nextId--, r.q);
        const at = { ...s }; delete at.a; delete at.b;
        delSeg(s); Aset.delete(s);
        Aset.add(addSeg(s.a, target, at)); Aset.add(addSeg(target, s.b, at));
      }
      if (target === n) continue;
      for (const o of [...n.segs]) { delSeg(o); const a = o.a === n ? target : o.a, b = o.b === n ? target : o.b; const at = { ...o }; delete at.a; delete at.b; const ns = addSeg(a, b, at); if (ns && Bset.has(o)) Bset.add(ns); if (ns && Aset.has(o)) Aset.add(ns); }
      nodes.delete(n.id);
    }
    // c. the other carriageway's pieces now run on top of the kept one: drop them
    for (const s of [...Bset]) if (segs.has(s) && aNodesOf(s, Aset)) { delSeg(s); collapsed++; }
    const lanes = Math.max(...A.map((s) => s.lanes), 0) + Math.max(...B.map((s) => s.lanes), 0);
    for (const s of Aset) if (segs.has(s)) { s.oneway = false; s.median = true; s.lanes = lanes || 4; }
  }
  function aNodesOf(s, Aset) { const on = (n) => [...n.segs].some((o) => Aset.has(o)); return on(s.a) && on(s.b); }
  log(`dual carriageways collapsed: ${groups.size} roads, ${collapsed} duplicate pieces removed`);
}

// ---------------- 3. merge junction nodes closer than 8 m ----------------
const isJunction = (n) => n.segs.size !== 2;
function mergeNodes(R) {
  const js = [...nodes.values()].filter(isJunction);
  const grid = new Grid(R);
  for (const n of js) grid.addBox(n, n.x, n.z, n.x, n.z);
  const parent = new Map(js.map((n) => [n, n]));
  const find = (n) => { while (parent.get(n) !== n) n = parent.get(n); return n; };
  for (const n of js) for (const m of grid.near(n.x, n.z, R)) if (m !== n && Math.hypot(m.x - n.x, m.z - n.z) < R) parent.set(find(n), find(m));
  const clusters = new Map();
  for (const n of js) { const r = find(n); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(n); }
  let merged = 0;
  for (const list of clusters.values()) {
    if (list.length < 2) continue;
    // also swallow degree-2 nodes on short links between cluster members
    const keep = list[0];
    keep.x = list.reduce((s, n) => s + n.x, 0) / list.length; keep.z = list.reduce((s, n) => s + n.z, 0) / list.length;
    for (const n of list.slice(1)) {
      for (const o of [...n.segs]) { delSeg(o); const a = o.a === n ? keep : o.a, b = o.b === n ? keep : o.b; const at = { ...o }; delete at.a; delete at.b; addSeg(a, b, at); }
      nodes.delete(n.id); merged++;
    }
  }
  return merged;
}
// degree-2 chains between two merged junctions that are shorter than R collapse too
function dedupe() {
  const seen = new Map();
  for (const s of [...segs]) {
    if (s.a === s.b) { delSeg(s); continue; }
    const k = s.a.id < s.b.id ? `${s.a.id}|${s.b.id}` : `${s.b.id}|${s.a.id}`;
    const o = seen.get(k);
    if (!o) { seen.set(k, s); continue; }
    // two pieces between the same nodes: keep the bigger road; opposite one-ways make a two-way
    if (o.oneway && s.oneway && o.a !== s.a) { o.oneway = false; }
    if (s.rank < o.rank) { o.rank = s.rank; o.name = o.name || s.name; }
    o.median ||= s.median; o.lanes = Math.max(o.lanes, s.lanes);
    delSeg(s);
  }
}
for (const n of nodes.values()) if (!n.segs.size) nodes.delete(n.id);
log(`merged ${mergeNodes(8)} junction nodes`);
dedupe();

// ---------------- 4. edges: chains of segments between junctions ----------------
const sameRoad = (s, o) => s.rank === o.rank && s.name === o.name && s.oneway === o.oneway && s.median === o.median && s.flyover === o.flyover && (!s.oneway || s.b === o.a || s.a === o.b);
function buildEdges() {
  const used = new Set(), list = [];
  const isEnd = (n) => { if (n.segs.size !== 2) return true; const [s, o] = [...n.segs]; return !sameRoad(s, o); };
  for (const s0 of segs) {
    if (used.has(s0)) continue;
    // walk back to the start of the chain
    let s = s0, n = s0.a, guard = 0;
    while (!isEnd(n) && guard++ < 1e5) { const o = [...n.segs].find((x) => x !== s); if (used.has(o) || o === s0) break; n = other(o, n); s = o; }
    // forward from n along s
    const chain = [], ptsN = [n];
    let cur = n, cs = s;
    while (cs && !used.has(cs)) {
      used.add(cs); chain.push(cs);
      cur = other(cs, cur); ptsN.push(cur);
      if (isEnd(cur)) break;
      cs = [...cur.segs].find((x) => x !== cs);
    }
    const f = chain[0];
    // one-way chains point the way traffic goes
    let nodesSeq = ptsN;
    if (f.oneway && chain[0].a !== ptsN[0]) nodesSeq = [...ptsN].reverse();
    list.push({ segs: chain, nodes: nodesSeq, a: nodesSeq[0], b: nodesSeq.at(-1), rank: f.rank, name: f.name, oneway: f.oneway, median: f.median, lanes: Math.max(...chain.map((c) => c.lanes)), flyover: f.flyover, link: f.link });
  }
  for (const e of list) { e.pts = e.nodes.map((n) => [n.x, n.z]); e.len = plen(e.pts); }
  return list;
}
let edges = buildEdges();
const degree = () => { const d = new Map(); for (const e of edges) for (const n of [e.a, e.b]) d.set(n, (d.get(n) ?? 0) + 1); return d; };
const dropEdge = (e) => { for (const s of e.segs) if (segs.has(s)) delSeg(s); };
const cleanNodes = () => { for (const n of [...nodes.values()]) if (!n.segs.size) nodes.delete(n.id); };

// ---------------- 5. remove dead-end stubs under 25 m ----------------
{
  let total = 0;
  for (let pass = 0; pass < 6; pass++) {
    const deg = degree();
    const stubs = edges.filter((e) => e.len < 25 && (deg.get(e.a) === 1 || deg.get(e.b) === 1) && e.rank >= 2);
    if (!stubs.length) break;
    stubs.forEach(dropEdge); total += stubs.length;
    cleanNodes(); edges = buildEdges();
  }
  log(`removed ${total} dead-end stubs`);
}

// ---------------- 6. width by rank ----------------
const WIDTH = (e) => {
  if (e.rank === 0) return e.median ? Math.min(30, Math.max(20, (e.lanes || 4) * 3.5 + 2)) : 17;
  if (e.rank === 1) return e.median ? 18 : 11;
  if (e.rank === 2) return e.link ? 7.5 : 10;
  return 7.5;
};
const LANES = (e) => (e.rank <= 1 ? (e.median || e.rank === 0 ? 4 : 2) : e.oneway ? 1 : 2);

// ---------------- 7. lanes too close after the squeeze: drop the lower-ranked one ----------------
{
  const GAP = 28;
  const grid = new Grid(40);
  for (const e of edges) for (let i = 1; i < e.pts.length; i++) grid.addSeg(e, e.pts[i - 1], e.pts[i], GAP);
  const dropped = new Set();
  const order = [...edges].filter((e) => e.rank >= 2).sort((a, b) => a.len - b.len);
  for (const e of order) {
    if (dropped.has(e) || e.len < 30) continue;
    // samples along the middle of the edge
    const samples = [];
    for (let s = e.len * 0.2; s <= e.len * 0.8; s += 6) samples.push(pointAt(e.pts, s));
    if (samples.length < 3) continue;
    const hits = new Map();
    for (const { p, t } of samples) {
      for (const o of grid.near(p[0], p[1], GAP)) {
        if (o === e || dropped.has(o) || o.a === e.a || o.a === e.b || o.b === e.a || o.b === e.b) continue;
        for (let i = 1; i < o.pts.length; i++) {
          const r = segDist(p, o.pts[i - 1], o.pts[i]);
          if (r.d >= GAP) continue;
          const L = dist(o.pts[i - 1], o.pts[i]) || 1, ot = [(o.pts[i][0] - o.pts[i - 1][0]) / L, (o.pts[i][1] - o.pts[i - 1][1]) / L];
          if (Math.abs(ot[0] * t[0] + ot[1] * t[1]) < 0.85) continue;
          hits.set(o, (hits.get(o) ?? 0) + 1); break;
        }
      }
    }
    for (const [o, n] of hits) {
      if (n < samples.length * 0.6) continue;
      // the lower-ranked one goes (a named main road never does); same rank: the shorter
      const lose = o.rank > e.rank ? o : o.rank < e.rank ? e : o.len < e.len ? o : e;
      if (lose.rank <= 1) continue;
      dropped.add(lose);
      if (lose === e) break;
    }
  }
  dropped.forEach(dropEdge); cleanNodes(); edges = buildEdges();
  log(`dropped ${dropped.size} lanes squeezed too close to a bigger road`);
}
function pointAt(pts, s) {
  for (let i = 1; i < pts.length; i++) {
    const L = dist(pts[i - 1], pts[i]);
    if (s <= L || i === pts.length - 1) { const t = Math.min(1, s / (L || 1)); return { p: [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t], t: [(pts[i][0] - pts[i - 1][0]) / (L || 1), (pts[i][1] - pts[i - 1][1]) / (L || 1)] }; }
    s -= L;
  }
  return { p: pts.at(-1), t: [1, 0] };
}

// ---------------- 8. one connected network (strongly connected, so no one-way traps) ----------------
{
  // clip to the map rectangle first: edges that leave it are cut at the border
  edges = edges.filter((e) => e.pts.some((p) => inBounds(p)));
  const idx = new Map(); let k = 0;
  for (const e of edges) for (const n of [e.a, e.b]) if (!idx.has(n)) idx.set(n, k++);
  const out = Array.from({ length: k }, () => []), inn = Array.from({ length: k }, () => []);
  for (const e of edges) { const a = idx.get(e.a), b = idx.get(e.b); out[a].push(b); inn[b].push(a); if (!e.oneway) { out[b].push(a); inn[a].push(b); } }
  // Kosaraju, iterative
  const seen = new Uint8Array(k), order = [];
  for (let s = 0; s < k; s++) {
    if (seen[s]) continue;
    const st = [[s, 0]]; seen[s] = 1;
    while (st.length) { const top = st[st.length - 1]; if (top[1] < out[top[0]].length) { const v = out[top[0]][top[1]++]; if (!seen[v]) { seen[v] = 1; st.push([v, 0]); } } else { order.push(top[0]); st.pop(); } }
  }
  const comp = new Int32Array(k).fill(-1); let nc = 0;
  for (let i = order.length - 1; i >= 0; i--) {
    const s = order[i]; if (comp[s] >= 0) continue;
    const st = [s]; comp[s] = nc;
    while (st.length) { const v = st.pop(); for (const u of inn[v]) if (comp[u] < 0) { comp[u] = nc; st.push(u); } }
    nc++;
  }
  const size = new Map(); for (let i = 0; i < k; i++) size.set(comp[i], (size.get(comp[i]) ?? 0) + 1);
  const big = [...size].sort((a, b) => b[1] - a[1])[0][0];
  const before = edges.length;
  const lost = edges.filter((e) => comp[idx.get(e.a)] !== big || comp[idx.get(e.b)] !== big);
  lost.forEach(dropEdge); cleanNodes(); edges = buildEdges();
  log(`kept the largest strongly connected network: ${edges.length} of ${before} edges`);
}

// ---------------- 9. simplify and finish the graph ----------------
for (const e of edges) { e.pts = dp(e.pts, 1.5); e.len = plen(e.pts); e.width = WIDTH(e); e.lanesN = LANES(e); }
const outNodes = [], nodeIndex = new Map();
for (const e of edges) for (const n of [e.a, e.b]) if (!nodeIndex.has(n)) { nodeIndex.set(n, outNodes.length); outNodes.push({ id: outNodes.length, x: r2(n.x), z: r2(n.z), signal: false, busy: false, _n: n }); }
const deg = degree();
const incident = new Map();
for (const e of edges) for (const n of [e.a, e.b]) { if (!incident.has(n)) incident.set(n, []); incident.get(n).push(e); }

// signals: the ones mapped in OSM, then the busy junctions until there are about 100, never two too close
{
  const mapped = raw.filter((e) => e.type === 'node' && e.tags?.highway === 'traffic_signals').map((e) => posOf(e.id));
  const sig = [];
  const close = (n, r) => sig.some((m) => Math.hypot(m.x - n.x, m.z - n.z) < r);
  for (const p of mapped) {
    let best = null, bd = 18;
    for (const o of outNodes) { if (deg.get(o._n) < 3) continue; const d = Math.hypot(o.x - p[0], o.z - p[1]); if (d < bd) { bd = d; best = o; } }
    if (best && !best.signal) { best.signal = true; sig.push(best); }
  }
  const score = (o) => incident.get(o._n).reduce((s, e) => s + (4 - e.rank) ** 2, 0);
  const cands = outNodes.filter((o) => deg.get(o._n) >= 3 && incident.get(o._n).filter((e) => e.rank <= 2).length >= 2).sort((a, b) => score(b) - score(a));
  for (const gap of [95, 75, 60]) for (const o of cands) { if (sig.length >= 100) break; if (!o.signal && !close(o, gap)) { o.signal = true; sig.push(o); } }
  for (const o of outNodes) o.busy = deg.get(o._n) >= 3 && incident.get(o._n).some((e) => e.rank <= 1);
  log(`signals: ${mapped.length} mapped in OSM, ${sig.length} in all`);
}
const outEdges = edges.map((e) => ({
  a: nodeIndex.get(e.a), b: nodeIndex.get(e.b), rank: e.rank, name: e.name, width: e.width, lanes: e.lanesN, median: e.median, oneway: e.oneway,
  ...(e.flyover ? { struct: 'flyover' } : {}), len: r2(e.len), pts: e.pts.map((p) => [r2(p[0]), r2(p[1])]),
}));
const roadKm = edges.reduce((s, e) => s + e.len, 0) / 1000;

// ---------------- 10. water, rail, parks ----------------
const closedPts = (w) => w.nodes.length > 3 && w.nodes[0] === w.nodes.at(-1) ? w.nodes.slice(0, -1).map(posOf) : null;
const waterPolys = [];
for (const w of ways) if (w.tags?.natural === 'water') { const p = closedPts(w); if (p && Math.abs(area(p)) > 30) waterPolys.push(toPath(p)); }
const WW = { canal: 10, river: 16, stream: 4, drain: 3, ditch: 2 };
const canalLines = [];
for (const w of ways) if (w.tags?.waterway in WW && w.tags.tunnel !== 'culvert') canalLines.push({ pts: w.nodes.map(posOf), w: WW[w.tags.waterway] });
let waterU = union(norm(paths(waterPolys)));
for (const c of canalLines) waterU = union(waterU, norm(paths(ribbon(c.pts, c.w / 2))));
const water = waterU.filter((p) => Clipper.area(p) > 0).map((p) => ({ poly: fromPath(p).map((q) => [r2(q[0]), r2(q[1])]), waterY: -0.55 }));
const rail = [];
for (const w of ways) if (w.tags?.railway === 'rail' && !w.tags.service) rail.push(w.nodes.map(posOf).map((q) => [r2(q[0]), r2(q[1])]));
const parks = [];
for (const w of ways) if (/^(park|garden|playground|pitch)$/.test(w.tags?.leisure ?? '')) { const p = closedPts(w); if (p && Math.abs(area(p)) > 80) parks.push(p.map((q) => [r2(q[0]), r2(q[1])])); }

// ---------------- 11. blocks: the map rectangle minus the roads (and rail and water) ----------------
const roadPaths = new Paths64();
for (const e of edges) for (const p of ribbon(e.pts, e.width / 2)) roadPaths.push(p);
const roadsU = union(norm(roadPaths));
let solid = union(roadsU, waterU);
const railPaths = new Paths64();
for (const r of rail) for (const p of ribbon(r, 6, false)) railPaths.push(p);
// the rail corridor only where it's at ground level (not under an overbridge: the bridge edge stays on top)
solid = union(solid, norm(railPaths));
const rect = paths([toPath([[bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ], [bounds.maxX, bounds.maxZ], [bounds.minX, bounds.maxZ]])]);
const rawBlocks = Clipper.Difference(rect, solid, FillRule.NonZero);
log(`blocks: ${rawBlocks.length} raw polygons`);
const roadGrid = new Grid(40);
edges.forEach((e, i) => { for (let k = 1; k < e.pts.length; k++) roadGrid.addSeg(i, e.pts[k - 1], e.pts[k], e.width / 2 + 6); });
const nearestRoad = (p) => { let best = null; for (const i of roadGrid.near(p[0], p[1], 2)) { const e = edges[i]; for (let k = 1; k < e.pts.length; k++) { const r = segDist(p, e.pts[k - 1], e.pts[k]); const d = r.d - e.width / 2; if (!best || d < best.d) best = { i, d }; } } return best; };
const blocks = [];
for (const bp of rawBlocks) {
  if (Clipper.area(bp) <= 0) continue;   // holes
  const bid = blocks.length + 1, r = rng(bid * 7919);
  const rad = 3 + r() * 3;
  {
    let pts = dp([...fromPath(bp), fromPath(bp)[0]], 0.2).slice(0, -1);
    if (pts.length < 3) continue;
    if (area(pts) < 0) pts.reverse();
    pts = fillet(pts, rad);   // round the convex corners (4 to 5 points a corner)
    const A = Math.abs(area(pts));
    if (A < 60) continue;
    const per = plen([...pts, pts[0]]);
    if (A / per < 1.6) continue;   // a sliver between two roads
    pts = dp([...pts, pts[0]], 0.25).slice(0, -1);
    if (area(pts) < 0) pts.reverse();   // counter-clockwise in x/z
    const side = [], foot = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const n = nearestRoad(m);
      if (n && n.d < 3) {
        const e = edges[n.i];
        side.push({ road: n.i, rank: e.rank, name: e.name });
        foot.push(r2(e.rank <= 1 ? 3.6 : 1.5 + rng(bid * 131 + n.i)() * 0.5));
      } else { side.push({ road: -1, rank: -1, name: '' }); foot.push(0); }
    }
    blocks.push({ pts: pts.map((q) => [r2(q[0]), r2(q[1])]), side, foot, area: r2(A) });
  }
}
log(`blocks: ${blocks.length} after rounding and dropping slivers`);
if (process.env.DBG) {
  const pt = JSON.parse(process.env.DBG);
  const P64 = Clipper.makePath([Math.round(pt[0] * K), Math.round(pt[1] * K)]);
  const inside = (P) => P.filter((p) => pin(pt, fromPath(p))).map((p) => Clipper.area(p) / K / K);
  console.log('in roadsU paths', inside(roadsU), 'in solid', inside(solid), 'in rawBlocks', inside(rawBlocks));
  console.log('in final blocks', blocks.filter((b) => pin(pt, b.pts)).length);
}
function pin(p, r) { return pointIn(p, r); }
// check: no block overlaps a road
// check: sample every block on a 3 m grid; nothing may sit on a road
let overlap = 0;
for (const b of blocks) {
  const xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]);
  for (let x = Math.min(...xs) + 1.5; x < Math.max(...xs); x += 3) for (let z = Math.min(...zs) + 1.5; z < Math.max(...zs); z += 3) {
    if (!pointIn([x, z], b.pts)) continue;
    const n = nearestRoad([x, z]); if (n && n.d < -0.3) overlap += 9;
  }
}
const blockArea = blocks.reduce((t, b) => t + b.area, 0);

// ---------------- 12. footpath graph: a loop round every block, linked at crossings ----------------
const walkNodes = [], walkEdges = [];
const loopsByBlock = [];
blocks.forEach((b, bi) => {
  const ins = inset(b.pts, 1.0);
  const loop = dp([...ins, ins[0]], 1.2).slice(0, -1);
  const ids = [];
  // keep points every ~20 m along long sides so crossings have somewhere to land
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length], L = dist(p, q), n = Math.max(1, Math.round(L / 20));
    for (let k = 0; k < n; k++) { ids.push(walkNodes.length); walkNodes.push({ id: walkNodes.length, x: r2(p[0] + ((q[0] - p[0]) * k) / n), z: r2(p[1] + ((q[1] - p[1]) * k) / n), b: bi }); }
  }
  for (let i = 0; i < ids.length; i++) walkEdges.push([ids[i], ids[(i + 1) % ids.length]]);
  loopsByBlock.push(ids);
});
{
  const g = new Grid(30);
  for (const w of walkNodes) g.addBox(w, w.x, w.z, w.x, w.z);
  let links = 0;
  for (const o of outNodes) {
    if (deg.get(o._n) < 3) continue;
    const maxW = Math.max(...incident.get(o._n).map((e) => e.width));
    const near = [...g.near(o.x, o.z, maxW / 2 + 10)].filter((w) => Math.hypot(w.x - o.x, w.z - o.z) < maxW / 2 + 10);
    // the corner of each block round the junction, then a crossing to every other corner across one road
    const corner = new Map();
    for (const w of near) { const c = corner.get(w.b); if (!c || Math.hypot(w.x - o.x, w.z - o.z) < Math.hypot(c.x - o.x, c.z - o.z)) corner.set(w.b, w); }
    const cs = [...corner.values()];
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) if (Math.hypot(cs[i].x - cs[j].x, cs[i].z - cs[j].z) < maxW + 8) { walkEdges.push([cs[i].id, cs[j].id]); links++; }
  }
  log(`footpaths: ${walkNodes.length} nodes, ${walkEdges.length} edges (${links} crossings)`);
}

// ---------------- 13. buildings: real footprints at real size, moved with the squeeze ----------------
const bGrid = new Grid(40);
const footprints = [];
{
  const cand = [];
  for (const w of ways) {
    if (!w.tags?.building) continue;
    const ids = w.nodes; if (ids.length < 4 || ids[0] !== ids.at(-1)) continue;
    const real = ids.slice(0, -1).map(realOf);
    const c = centroid(real), cs = [c[0] * S, c[1] * S];
    const pts = real.map((p) => [cs[0] + p[0] - c[0], cs[1] + p[1] - c[1]]);
    const A = Math.abs(area(pts));
    if (A < 12 || !inBounds(cs)) continue;
    cand.push({ pts, A, id: w.id });
  }
  cand.sort((a, b) => b.A - a.A);
  // nothing on a road or in the water; and since positions squeezed but sizes didn't, neighbours can
  // collide: the bigger building wins
  const waterRings = water.map((w) => w.poly);
  const blocked = (p) => { const n = nearestRoad(p); return (n && n.d < 0) || waterRings.some((r) => pointIn(p, r)); };
  for (const f of cand) {
    const P = paths([toPath(f.pts)]);
    // sample the footprint on a 1.5 m grid: how much of it sits on a road or in the water
    const xs0 = f.pts.map((p) => p[0]), zs0 = f.pts.map((p) => p[1]);
    let n = 0, bad = 0;
    for (let x = Math.min(...xs0) + 0.75; x < Math.max(...xs0); x += 1.5) for (let z = Math.min(...zs0) + 0.75; z < Math.max(...zs0); z += 1.5) {
      if (!pointIn([x, z], f.pts)) continue;
      n++; if (blocked([x, z])) bad++;
    }
    if (!n || bad > n * 0.15) continue;
    let clash = false;
    const c = centroid(f.pts), R = Math.sqrt(f.A) + 30;
    for (const o of bGrid.near(c[0], c[1], R)) { const a = pathsArea(Clipper.Intersect(P, paths([o.path]), FillRule.NonZero)); if (a > Math.min(f.A, o.A) * 0.2) { clash = true; break; } }
    if (clash) continue;
    const kept = { path: toPath(f.pts), A: f.A };
    const xs = f.pts.map((p) => p[0]), zs = f.pts.map((p) => p[1]);
    bGrid.addBox(kept, Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
    footprints.push(f.pts.map((q) => [r2(q[0]), r2(q[1])]));
  }
  log(`footprints: ${footprints.length} kept of ${cand.length}`);
}

// ---------------- 14. shops, bus stops, places the game needs ----------------
const SHOP_AMENITY = /^(restaurant|cafe|fast_food|bank|pharmacy|clinic|bar|ice_cream|juice_bar|food_court|dentist|doctors|internet_cafe|bureau_de_change|atm)$/;
const shops = [], busStops = [], pois = [];
for (const e of raw) {
  if (e.type !== 'node' || !e.tags) continue;
  const p = posOf(e.id); if (!inBounds(p)) continue;
  const t = e.tags;
  if (t.shop) shops.push([r2(p[0]), r2(p[1]), t.shop]);
  else if (SHOP_AMENITY.test(t.amenity ?? '')) shops.push([r2(p[0]), r2(p[1]), t.amenity]);
  if (t.highway === 'bus_stop') busStops.push([r2(p[0]), r2(p[1])]);
  const kind = t.amenity === 'fuel' ? 'fuel' : t.shop === 'car_repair' || t.shop === 'motorcycle' || t.shop === 'tyres' || t.amenity === 'car_wash' ? 'repair' : /^(cafe|restaurant|fast_food|food_court)$/.test(t.amenity ?? '') || t.shop === 'bakery' ? 'food' : t.amenity === 'taxi' ? 'taxi' : null;
  if (kind) pois.push({ kind, x: r2(p[0]), z: r2(p[1]), name: t.name ?? '' });
}
for (const w of ways) if (w.tags?.amenity === 'fuel' || w.tags?.shop === 'car_repair') { const p = closedPts(w); if (p) { const c = centroid(p); pois.push({ kind: w.tags.amenity === 'fuel' ? 'fuel' : 'repair', x: r2(c[0]), z: r2(c[1]), name: w.tags.name ?? '' }); } }

// ---------------- 15. landmarks: the big recognisable places, at real size (names come later) ----------------
function minRect(pts) {
  let best = null;
  for (let a = 0; a < 90; a += 2) {
    const r = (a * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c; x0 = Math.min(x0, u); x1 = Math.max(x1, u); z0 = Math.min(z0, v); z1 = Math.max(z1, v); }
    const A = (x1 - x0) * (z1 - z0);
    if (!best || A < best.A) best = { A, w: x1 - x0, d: z1 - z0, ry: -r };
  }
  return best;
}
const landmarks = [];
{
  const kindOf = (t) => t.leisure === 'stadium' ? 'stadium' : t.railway === 'station' || t.public_transport === 'station' ? (t.station === 'subway' || /metro/i.test(t.network ?? t.name ?? '') ? 'metro' : 'station')
    : t.amenity === 'place_of_worship' ? (t.religion === 'christian' ? 'church' : t.religion === 'muslim' ? 'mosque' : 'temple')
    : t.amenity === 'hospital' ? 'hospital' : t.amenity === 'cinema' ? 'cinema' : t.shop === 'mall' ? 'mall' : t.amenity === 'college' ? 'college' : t.amenity === 'marketplace' ? 'market' : t.amenity === 'bus_station' ? 'bus' : null;
  const bldgs = ways.filter((w) => w.tags?.building && w.nodes[0] === w.nodes.at(-1)).map((w) => ({ w, real: w.nodes.slice(0, -1).map(realOf) }));
  const cand = [];
  for (const e of raw) {
    const t = e.tags; if (!t) continue;
    const kind = kindOf(t); if (!kind) continue;
    let real;
    if (e.type === 'way' && e.nodes[0] === e.nodes.at(-1)) real = e.nodes.slice(0, -1).map(realOf);
    else if (e.type === 'node') { const p = realOf(e.id); real = bldgs.find((b) => pointIn(p, b.real))?.real; if (!real) continue; }
    else continue;
    const c = centroid(real), cs = [c[0] * S, c[1] * S];
    if (!inBounds(cs)) continue;
    const rect = minRect(real.map((p) => [p[0] - c[0], p[1] - c[1]]));
    if (rect.A < 250) continue;
    cand.push({ kind, x: r2(cs[0]), z: r2(cs[1]), ry: r2(rect.ry), w: r2(Math.min(rect.w, 180)), d: r2(Math.min(rect.d, 180)), A: rect.A });
  }
  // one of each big thing first, then by size, never two on top of each other
  cand.sort((a, b) => b.A - a.A);
  const kinds = new Set();
  for (const pass of [0, 1]) for (const c of cand) {
    if (landmarks.length >= 15 || landmarks.includes(c)) continue;
    if (pass === 0 && kinds.has(c.kind)) continue;
    if (landmarks.some((l) => Math.hypot(l.x - c.x, l.z - c.z) < 60)) continue;
    kinds.add(c.kind); landmarks.push(c);
  }
  landmarks.forEach((l) => delete l.A);
  log(`landmarks: ${landmarks.length} (${landmarks.map((l) => l.kind).join(', ')})`);
}

// ---------------- 16. elevated: the metro viaduct and the rail overbridges ----------------
function chainWays(list) {
  // join ways that share end nodes into long polylines
  const lines = list.map((w) => [...w.nodes]);
  let joined = true;
  while (joined) {
    joined = false;
    outer: for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines.length; j++) {
      if (i === j) continue;
      const a = lines[i], b = lines[j];
      if (a.at(-1) === b[0]) { lines[i] = [...a, ...b.slice(1)]; lines.splice(j, 1); joined = true; break outer; }
      if (a.at(-1) === b.at(-1)) { lines[i] = [...a, ...[...b].reverse().slice(1)]; lines.splice(j, 1); joined = true; break outer; }
    }
  }
  return lines.map((l) => l.map(posOf));
}
function piersAlong(pts, every, hs) {
  const out = []; let acc = every / 2;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = dist(a, b), ry = Math.atan2(b[0] - a[0], b[1] - a[1]);
    while (acc <= L) { const t = acc / L, h = hs[i - 1] + (hs[i] - hs[i - 1]) * t; if (h > 2.5) out.push([r2(a[0] + (b[0] - a[0]) * t), r2(a[1] + (b[1] - a[1]) * t), r2(ry)]); acc += every; }
    acc -= L;
  }
  return out;
}
const elevated = [];
for (const pts of chainWays(ways.filter((w) => w.tags?.railway === 'subway' || (w.tags?.railway === 'light_rail' && /metro/i.test(w.tags.name ?? ''))))) {
  const p = dp(pts, 1).filter((q) => inBounds(q, 40));
  if (p.length < 2) continue;
  if (elevated.some((o) => o.kind === 'metro' && p.filter((q, i) => i % 3 === 0).every((q) => o.pts.some((r, k) => k && segDist(q, o.pts[k - 1], r).d < 15)))) continue;   // the other track, same viaduct
  const hs = p.map(() => 17);
  elevated.push({ kind: 'metro', w: 9, pts: p.map((q) => [r2(q[0]), r2(q[1])]), hs, piers: piersAlong(p, 29, hs) });
}
for (const pts of chainWays(ways.filter((w) => w.tags?.highway && w.tags.bridge === 'yes' && /overbridge|flyover/i.test(w.tags.name ?? '')))) {
  const p = dp(pts, 1);
  if (p.length < 2) continue;
  const L = plen(p), ramp = Math.min(L * 0.4, 90);
  let s = 0;
  const hs = p.map((q, i) => { if (i) s += dist(p[i - 1], q); const sm = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); }; return r2(7 * sm(s / ramp) * sm((L - s) / ramp)); });
  elevated.push({ kind: 'flyover', w: 11, pts: p.map((q) => [r2(q[0]), r2(q[1])]), hs, piers: piersAlong(p, 29, hs) });
}
log(`elevated: ${elevated.map((e) => `${e.kind} ${Math.round(plen(e.pts))} m, ${e.piers.length} piers`).join('; ')}`);

// ---------------- 17. districts: packed, leafy, commercial ----------------
const districts = [];
{
  const C = 160;
  const nx = Math.ceil((bounds.maxX - bounds.minX) / C), nz = Math.ceil((bounds.maxZ - bounds.minZ) / C);
  const cell = (x, z) => Math.floor((x - bounds.minX) / C) + Math.floor((z - bounds.minZ) / C) * nx;
  const bld = new Float32Array(nx * nz), shp = new Float32Array(nx * nz), park = new Float32Array(nx * nz);
  for (const f of footprints) { const c = centroid(f); const k = cell(c[0], c[1]); if (k >= 0 && k < bld.length) bld[k] += Math.abs(area(f)); }
  for (const s of shops) { const k = cell(s[0], s[1]); if (k >= 0 && k < shp.length) shp[k]++; }
  for (const p of parks) { const c = centroid(p); const k = cell(c[0], c[1]); if (k >= 0 && k < park.length) park[k] += Math.abs(area(p)); }
  const sorted = [...bld].sort((a, b) => a - b), pct = (q) => sorted[Math.floor(q * (sorted.length - 1))];
  const hi = pct(0.65), lo = pct(0.3);
  const kind = new Array(nx * nz).fill(null);
  for (let k = 0; k < kind.length; k++) kind[k] = shp[k] >= 9 ? 'commercial' : park[k] > C * C * 0.15 || bld[k] <= lo ? 'leafy' : bld[k] >= hi ? 'packed' : null;
  const seen = new Uint8Array(kind.length);
  for (let k = 0; k < kind.length; k++) {
    if (!kind[k] || seen[k]) continue;
    const st = [k], cells = []; seen[k] = 1;
    while (st.length) { const c = st.pop(); cells.push(c); const i = c % nx, j = Math.floor(c / nx); for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; const q = ii + jj * nx; if (!seen[q] && kind[q] === kind[k]) { seen[q] = 1; st.push(q); } } }
    if (cells.length < 2) continue;
    const x = cells.reduce((s, c) => s + bounds.minX + ((c % nx) + 0.5) * C, 0) / cells.length, z = cells.reduce((s, c) => s + bounds.minZ + (Math.floor(c / nx) + 0.5) * C, 0) / cells.length;
    districts.push({ kind: kind[k], x: r2(x), z: r2(z), r: r2(Math.sqrt((cells.length * C * C) / Math.PI) * 1.05) });
  }
  log(`districts: ${JSON.stringify(districts.map((d) => d.kind).reduce((c, k) => ((c[k] = (c[k] ?? 0) + 1), c), {}))}`);
}

// ---------------- write ----------------
const counts = {
  nodes: outNodes.length, edges: outEdges.length, roadKm: r2(roadKm), blocks: blocks.length, signals: outNodes.filter((n) => n.signal).length,
  walkNodes: walkNodes.length, walkEdges: walkEdges.length, footprints: footprints.length, shops: shops.length, landmarks: landmarks.length,
  water: water.length, parks: parks.length, districts: districts.length, blockRoadOverlapM2: r2(overlap), blockAreaKm2: r2(blockArea / 1e6),
};
const areaOut = {
  meta: { name: CONFIG.name, bbox, squeeze: S, chunk: CONFIG.chunk, seed: CONFIG.seed, attribution: '© OpenStreetMap contributors (ODbL)', counts },
  bounds,
  roads: { nodes: outNodes.map(({ _n, ...o }) => o), edges: outEdges },
  blocks: blocks.map(({ area: _a, ...b }) => b),
  walks: { nodes: walkNodes.map(({ b: _b, ...w }) => w), edges: walkEdges },
  water, parks, footprints, rail, districts, shops, busStops, landmarks, elevated, pois,
};
mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, 'area.json'), JSON.stringify(areaOut));
writeFileSync(resolve(OUT, 'area.svg'), svg(areaOut));
log('counts', JSON.stringify(counts));
log(`wrote ${resolve(OUT, 'area.json')} (${(JSON.stringify(areaOut).length / 1e6).toFixed(2)} MB) and area.svg`);

function svg(A) {
  const k = 0.6, W = (A.bounds.maxX - A.bounds.minX) * k, H = (A.bounds.maxZ - A.bounds.minZ) * k;
  const X = (x) => ((x - A.bounds.minX) * k).toFixed(1), Z = (z) => ((z - A.bounds.minZ) * k).toFixed(1);
  const poly = (pts) => pts.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ');
  const DC = { packed: '#e9b9a1', leafy: '#b9d8a4', commercial: '#f2d27a' };
  const ROAD = ['#f7c948', '#f2e3b3', '#ffffff', '#d7d2c4'];
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W.toFixed(0)} ${(H + 60).toFixed(0)}" width="${W.toFixed(0)}" height="${(H + 60).toFixed(0)}" font-family="sans-serif">`,
    `<rect width="100%" height="100%" fill="#2f3833"/>`];
  for (const d of A.districts) o.push(`<circle cx="${X(d.x)}" cy="${Z(d.z)}" r="${(d.r * k).toFixed(1)}" fill="${DC[d.kind]}" opacity="0.18"/>`);
  for (const b of A.blocks) o.push(`<polygon points="${poly(b.pts)}" fill="#c9bfa6" stroke="#9c927a" stroke-width="0.5"/>`);
  for (const p of A.parks) o.push(`<polygon points="${poly(p)}" fill="#6f9a52" opacity="0.85"/>`);
  for (const f of A.footprints) o.push(`<polygon points="${poly(f)}" fill="#8a7f6a"/>`);
  for (const w of A.water) o.push(`<polygon points="${poly(w.poly)}" fill="#3f7fa0"/>`);
  for (const r of A.rail) o.push(`<polyline points="${poly(r)}" fill="none" stroke="#6b6b6b" stroke-width="2.2" stroke-dasharray="4 3"/>`);
  for (const rank of [3, 2, 1, 0]) for (const e of A.roads.edges) if (e.rank === rank) o.push(`<polyline points="${poly(e.pts)}" fill="none" stroke="${e.struct ? '#ff8a3d' : ROAD[rank]}" stroke-width="${(e.width * k).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.95"/>`);
  for (const e of A.roads.edges) if (e.median) o.push(`<polyline points="${poly(e.pts)}" fill="none" stroke="#5c8a3a" stroke-width="1"/>`);
  for (const e of A.elevated) o.push(`<polyline points="${poly(e.pts)}" fill="none" stroke="${e.kind === 'metro' ? '#13a3a8' : '#ff8a3d'}" stroke-width="${e.kind === 'metro' ? 3 : 2}" stroke-dasharray="${e.kind === 'metro' ? '8 4' : ''}"/>`);
  for (const n of A.roads.nodes) if (n.signal) o.push(`<circle cx="${X(n.x)}" cy="${Z(n.z)}" r="3" fill="#e53935" stroke="#111" stroke-width="0.8"/>`);
  for (const l of A.landmarks) o.push(`<g transform="translate(${X(l.x)} ${Z(l.z)}) rotate(${((l.ry * 180) / Math.PI).toFixed(1)})"><rect x="${(-l.w * k / 2).toFixed(1)}" y="${(-l.d * k / 2).toFixed(1)}" width="${(l.w * k).toFixed(1)}" height="${(l.d * k).toFixed(1)}" fill="#c062d0" opacity="0.8"/></g><text x="${X(l.x)}" y="${Z(l.z)}" font-size="9" fill="#fff" text-anchor="middle">${l.kind}</text>`);
  // names on the bigger roads, once each
  const named = new Set();
  for (const e of A.roads.edges) if (e.rank <= 1 && e.name && !named.has(e.name) && e.len > 120) { named.add(e.name); const m = e.pts[Math.floor(e.pts.length / 2)]; o.push(`<text x="${X(m[0])}" y="${Z(m[1])}" font-size="10" font-weight="700" fill="#111" stroke="#fff" stroke-width="2.5" paint-order="stroke" text-anchor="middle">${e.name.replace(/&/g, '&amp;')}</text>`); }
  const c = A.meta.counts;
  o.push(`<text x="10" y="${(H + 22).toFixed(0)}" font-size="13" fill="#eee">${A.meta.name} · squeeze ${A.meta.squeeze} · ${c.nodes} nodes · ${c.edges} edges · ${c.roadKm} km · ${c.blocks} blocks · ${c.signals} signals · ${c.footprints} buildings · ${c.shops} shops</text>`);
  o.push(`<text x="10" y="${(H + 44).toFixed(0)}" font-size="11" fill="#aaa">Roads: arterial yellow, main cream, collector white, residential grey · orange: flyover · dashed teal: metro · red dots: signals · purple: landmarks · © OpenStreetMap contributors</text>`);
  o.push('</svg>');
  return o.join('\n');
}
