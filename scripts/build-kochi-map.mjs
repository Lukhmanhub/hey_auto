// Builds the Open World map from an OpenStreetMap extract (Overpass JSON, `out body geom`).
//
//   node scripts/build-kochi-map.mjs <raw.json> [more.json …]   →   public/maps/kochi/kochi.json
//   (the first file: roads, buildings, places; the others: multipolygons such as the backwater)
//
// The map data stays separate from the game's art and code: it is © OpenStreetMap contributors under the
// ODbL (see public/maps/kochi/LICENSE.txt). This script is the "cleaning" step the PRD asks for (M3):
//   - only drivable roads, split into edges at every junction, with a width per road class
//   - one-ways kept, and only the largest strongly connected part of the network is used for routing,
//     so no route can lead into a one-way trap
//   - buildings that would sit on a carriageway are dropped, tiny sheds are skipped
//   - pumps, workshops and chaya shops are filled in wherever the real ones are too far apart (M5)
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcs = process.argv.slice(2);
if (!srcs.length) { console.error('usage: node scripts/build-kochi-map.mjs <overpass.json> [more.json …]'); process.exit(1); }
const raw = JSON.parse(readFileSync(srcs[0], 'utf8'));
const extra = srcs.slice(1).flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).elements);

// ---------- projection: metres around the middle of the area; x = east, z = south ----------
const BBOX = { s: 9.962, w: 76.274, n: 10.003, e: 76.306 };
const LAT0 = (BBOX.s + BBOX.n) / 2, LON0 = (BBOX.w + BBOX.e) / 2;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KZ = 110574;
const P = (lat, lon) => [(lon - LON0) * KX, -(lat - LAT0) * KZ];
const r1 = (v) => Math.round(v * 10) / 10;

// ---------- roads ----------
const DRIVE = { primary: 6.6, primary_link: 3.4, secondary: 5, secondary_link: 3.2, tertiary: 3.9, tertiary_link: 3, unclassified: 3, residential: 2.6, living_street: 2.2, service: 2.2 };
const RANK = { primary: 5, primary_link: 4, secondary: 4, secondary_link: 3, tertiary: 3, tertiary_link: 2, unclassified: 2, residential: 1, living_street: 0, service: 0 };
const ways = raw.elements.filter((e) => e.type === 'way');
const coord = new Map();   // osm node id → [x, z]
const use = new Map();     // node id → number of drivable ways touching it (junctions = 2+, or ends)
const roads = [];
for (const w of ways) {
  const t = w.tags ?? {};
  const hw = t.highway;
  if (!(hw in DRIVE)) continue;
  if (['private', 'no'].includes(t.access) || ['private', 'no'].includes(t.motor_vehicle)) continue;
  if (hw === 'service' && ['parking_aisle', 'drive-through', 'emergency_access'].includes(t.service)) continue;
  if (t.area === 'yes') continue;
  w.nodes.forEach((id, i) => coord.set(id, P(w.geometry[i].lat, w.geometry[i].lon)));
  let half = DRIVE[hw];
  const lanes = +t.lanes;
  if (lanes >= 1) half = Math.max(2.5, Math.min(9, (lanes * 3.3) / 2 + 0.4));
  const ow = t.oneway === 'yes' || t.oneway === '1' ? 1 : t.oneway === '-1' ? -1 : t.junction === 'roundabout' ? 1 : 0;
  roads.push({ nodes: ow === -1 ? [...w.nodes].reverse() : w.nodes, hw, half, oneway: ow !== 0, name: t.name ?? '', ml: t['name:ml'] ?? '', bridge: t.bridge === 'yes' });
  w.nodes.forEach((id, i) => use.set(id, (use.get(id) ?? 0) + (i === 0 || i === w.nodes.length - 1 ? 1 : 2)));
}
// split ways into edges at junctions
const nodeIdx = new Map(), nodes = [];
const nid = (id) => { if (!nodeIdx.has(id)) { nodeIdx.set(id, nodes.length); nodes.push(coord.get(id)); } return nodeIdx.get(id); };
let edges = [];
for (const r of roads) {
  let start = 0;
  for (let i = 1; i < r.nodes.length; i++) {
    const id = r.nodes[i];
    if (i === r.nodes.length - 1 || use.get(id) > 2) {
      const ids = r.nodes.slice(start, i + 1);
      if (ids.length >= 2 && ids[0] !== ids.at(-1)) {
        const pts = ids.map((k) => coord.get(k));
        let len = 0; for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
        if (len > 0.5) edges.push({ a: nid(ids[0]), b: nid(ids.at(-1)), pts, len, hw: r.hw, half: r.half, oneway: r.oneway, name: r.name, ml: r.ml, bridge: r.bridge });
      }
      start = i;
    }
  }
}
// largest strongly connected component (Tarjan, iterative) over the directed graph
const out = nodes.map(() => []);
for (const e of edges) { out[e.a].push(e.b); if (!e.oneway) out[e.b].push(e.a); }
const index = new Int32Array(nodes.length).fill(-1), low = new Int32Array(nodes.length), onStack = new Uint8Array(nodes.length), comp = new Int32Array(nodes.length).fill(-1);
let counter = 0, ncomp = 0; const stack = [];
for (let s = 0; s < nodes.length; s++) {
  if (index[s] !== -1) continue;
  const work = [[s, 0]];
  index[s] = low[s] = counter++; stack.push(s); onStack[s] = 1;
  while (work.length) {
    const top = work.at(-1), [v, i] = top;
    if (i < out[v].length) {
      top[1]++;
      const w = out[v][i];
      if (index[w] === -1) { index[w] = low[w] = counter++; stack.push(w); onStack[w] = 1; work.push([w, 0]); }
      else if (onStack[w]) low[v] = Math.min(low[v], index[w]);
    } else {
      work.pop();
      if (work.length) { const u = work.at(-1)[0]; low[u] = Math.min(low[u], low[v]); }
      if (low[v] === index[v]) { let w; do { w = stack.pop(); onStack[w] = 0; comp[w] = ncomp; } while (w !== v); ncomp++; }
    }
  }
}
const size = new Map(); for (const c of comp) size.set(c, (size.get(c) ?? 0) + 1);
const main = [...size.entries()].sort((a, b) => b[1] - a[1])[0][0];
for (const e of edges) e.route = comp[e.a] === main && comp[e.b] === main ? 1 : 0;
const routed = edges.filter((e) => e.route).length;

// ---------- spatial index of carriageways (for building clean-up and POI placement) ----------
const CELL = 40, grid = new Map();
const segs = [];
for (const [ei, e] of edges.entries()) for (let k = 1; k < e.pts.length; k++) {
  const s = { a: e.pts[k - 1], b: e.pts[k], half: e.half, e: ei };
  segs.push(s);
  const x0 = Math.min(s.a[0], s.b[0]) - 12, x1 = Math.max(s.a[0], s.b[0]) + 12, z0 = Math.min(s.a[1], s.b[1]) - 12, z1 = Math.max(s.a[1], s.b[1]) + 12;
  for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
    const k = `${i},${j}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s);
  }
}
function segDist(p, s) {
  const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dz) / L));
  const qx = s.a[0] + dx * t, qz = s.a[1] + dz * t;
  return { d: Math.hypot(p[0] - qx, p[1] - qz), t, q: [qx, qz] };
}
function nearestSeg(p, filter) {
  let best = null;
  for (const s of grid.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []) {
    if (filter && !filter(s)) continue;
    const r = segDist(p, s);
    if (!best || r.d - s.half < best.d - best.s.half) best = { ...r, s };
  }
  return best;
}
const roadClearance = (p) => { const n = nearestSeg(p); return n ? n.d - n.s.half : 99; };

// ---------- buildings ----------
const area = (ring) => { let a = 0; for (let i = 0; i < ring.length; i++) { const [x1, z1] = ring[i], [x2, z2] = ring[(i + 1) % ring.length]; a += x1 * z2 - x2 * z1; } return a / 2; };
function simplify(ring, tol = 0.6) {
  // drop near-collinear / near-duplicate points
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], prev = out.at(-1) ?? ring.at(-1), next = ring[(i + 1) % ring.length];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < tol) continue;
    const cr = Math.abs((p[0] - prev[0]) * (next[1] - prev[1]) - (p[1] - prev[1]) * (next[0] - prev[0])) / (Math.hypot(next[0] - prev[0], next[1] - prev[1]) || 1);
    if (cr < tol * 0.25) continue;
    out.push(p);
  }
  return out;
}
const buildings = [];
let dropped = 0;
let rs = 12345; const rnd = () => ((rs = (rs * 16807) % 2147483647) / 2147483647);
for (const w of ways) {
  const t = w.tags ?? {};
  if (!t.building || !w.geometry || w.geometry.length < 4) continue;
  let ring = w.geometry.map((g) => P(g.lat, g.lon));
  if (ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop();
  ring = simplify(ring);
  if (ring.length < 3) continue;
  let a = area(ring);
  if (a < 0) { ring.reverse(); a = -a; }   // counter-clockwise in x/z
  if (a < 14) continue;
  // on a carriageway? (OSM outlines are fine, our road widths are estimates)
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  let bad = roadClearance([cx, cz]) < 1;
  let deep = 0; for (const p of ring) if (roadClearance(p) < -0.8) deep++;
  if (deep >= 2) bad = true;
  if (bad) { dropped++; continue; }
  let levels = +t['building:levels'] || 0;
  const h = +String(t.height ?? '').replace(/[^\d.]/g, '') || 0;
  if (!levels && h) levels = Math.max(1, Math.round(h / 3.2));
  if (!levels) {
    // no tag: size and the road out front decide. Big footprints on main roads are commercial blocks.
    const n = nearestSeg([cx, cz]);
    const main = n && RANK[edges[n.s.e].hw] >= 4 && n.d < 40;
    levels = a > 900 ? 3 + Math.floor(rnd() * 4) : a > 300 ? 2 + Math.floor(rnd() * (main ? 4 : 2)) : 1 + Math.floor(rnd() * (main ? 3 : 2));
  }
  levels = Math.min(levels, 28);
  const kind = ['commercial', 'retail', 'office', 'hotel', 'apartments', 'hospital', 'church', 'mosque', 'temple', 'school', 'college', 'university', 'industrial', 'warehouse', 'roof', 'shed', 'garage'].includes(t.building) ? t.building : 'house';
  buildings.push({ ring: ring.map(([x, z]) => [r1(x), r1(z)]), lv: levels, k: kind, n: t.name ?? '' });
}

// ---------- areas: water, green, railway ----------
const polys = [];
for (const w of ways) {
  const t = w.tags ?? {};
  if (!w.geometry || w.geometry.length < 4) continue;
  const closed = w.nodes[0] === w.nodes.at(-1);
  let kind = null;
  if (t.natural === 'water' || t.landuse === 'basin' || t.landuse === 'reservoir') kind = 'water';
  else if (['park', 'garden', 'playground', 'pitch', 'stadium', 'sports_centre'].includes(t.leisure)) kind = t.leisure === 'stadium' ? 'stadium' : t.leisure === 'pitch' ? 'pitch' : 'park';
  else if (['grass', 'meadow', 'forest', 'orchard', 'village_green', 'recreation_ground', 'cemetery'].includes(t.landuse)) kind = 'green';
  else if (t.landuse === 'railway') kind = 'rail';
  if (!kind || !closed) continue;
  const ring = simplify(w.geometry.map((g) => P(g.lat, g.lon)).slice(0, -1), 0.8);
  if (ring.length < 3) continue;
  if (area(ring) < 0) ring.reverse();
  polys.push({ k: kind, ring: ring.map(([x, z]) => [r1(x), r1(z)]), n: t.name ?? '' });
}
const lines = [];
for (const w of ways) {
  const t = w.tags ?? {};
  if (!w.geometry) continue;
  if (t.railway === 'rail' && !t.service) lines.push({ k: 'rail', pts: w.geometry.map((g) => P(g.lat, g.lon)).map(([x, z]) => [r1(x), r1(z)]) });
  if (['canal', 'river', 'stream', 'drain'].includes(t.waterway)) lines.push({ k: 'canal', w: t.waterway === 'river' ? 12 : t.waterway === 'canal' ? 6 : 2.5, pts: w.geometry.map((g) => P(g.lat, g.lon)).map(([x, z]) => [r1(x), r1(z)]) });
}

// ---------- multipolygons (the backwater, lakes): join member ways into rings, clip to the map ----------
function joinRings(members) {
  const parts = members.map((m) => m.geometry.map((g) => P(g.lat, g.lon)));
  const rings = [];
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
  while (parts.length) {
    let ring = parts.shift();
    for (let guard = 0; guard < 5000 && !same(ring[0], ring.at(-1)); guard++) {
      const i = parts.findIndex((q) => same(q[0], ring.at(-1)) || same(q.at(-1), ring.at(-1)));
      if (i < 0) break;
      const q = parts.splice(i, 1)[0];
      ring = ring.concat(same(q[0], ring.at(-1)) ? q.slice(1) : q.reverse().slice(1));
    }
    rings.push(ring);
  }
  return rings;
}
const PAD = 600;
const CLIP = { x0: -((BBOX.e - BBOX.w) / 2) * KX - PAD, x1: ((BBOX.e - BBOX.w) / 2) * KX + PAD, z0: -((BBOX.n - BBOX.s) / 2) * KZ - PAD, z1: ((BBOX.n - BBOX.s) / 2) * KZ + PAD };
function clipRect(ring) {
  const edgesC = [[(p) => p[0] >= CLIP.x0, (a, b) => [CLIP.x0, a[1] + ((b[1] - a[1]) * (CLIP.x0 - a[0])) / (b[0] - a[0])]], [(p) => p[0] <= CLIP.x1, (a, b) => [CLIP.x1, a[1] + ((b[1] - a[1]) * (CLIP.x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= CLIP.z0, (a, b) => [a[0] + ((b[0] - a[0]) * (CLIP.z0 - a[1])) / (b[1] - a[1]), CLIP.z0]], [(p) => p[1] <= CLIP.z1, (a, b) => [a[0] + ((b[0] - a[0]) * (CLIP.z1 - a[1])) / (b[1] - a[1]), CLIP.z1]]];
  let out = ring;
  for (const [inside, cut] of edgesC) {
    const inp = out; out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[(i + inp.length - 1) % inp.length], b = inp[i];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); } else if (inside(a)) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return out;
}
const water = [];
for (const r of extra.filter((e) => e.type === 'relation' && e.tags?.natural === 'water')) {
  const outer = joinRings((r.members ?? []).filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry));
  const inner = joinRings((r.members ?? []).filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry));
  for (const ring of outer) {
    let c = simplify(clipRect(ring), 2);
    if (c.length < 3) continue;
    if (area(c) < 0) c.reverse();
    if (area(c) < 400) continue;
    const holes = inner.map((h) => simplify(clipRect(h), 2)).filter((h) => h.length >= 3 && Math.abs(area(h)) > 400).map((h) => (area(h) > 0 ? h.reverse() : h));
    water.push({ k: 'water', n: r.tags.name ?? '', ring: c.map(([x, z]) => [r1(x), r1(z)]), holes: holes.map((h) => h.map(([x, z]) => [r1(x), r1(z)])) });
  }
}
polys.push(...water);
// buildings drawn as relations (the stadium's stands, a few temples)
for (const r of extra.filter((e) => e.type === 'relation' && e.tags?.building)) {
  for (const ring0 of joinRings((r.members ?? []).filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry))) {
    let ring = simplify(ring0.slice(0, same0(ring0) ? -1 : undefined));
    if (ring.length < 3) continue;
    if (area(ring) < 0) ring.reverse();
    buildings.push({ ring: ring.map(([x, z]) => [r1(x), r1(z)]), lv: +r.tags['building:levels'] || 2, k: 'house', n: r.tags.name ?? '' });
  }
}
function same0(r) { return Math.abs(r[0][0] - r.at(-1)[0]) < 0.01 && Math.abs(r[0][1] - r.at(-1)[1]) < 0.01; }
const inWater = (p) => water.some((w) => pointIn(p, w.ring) && !(w.holes ?? []).some((h) => pointIn(p, h)));
function pointIn(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

// ---------- filler: OSM is missing many buildings, so empty road frontage gets a plausible Kerala house ----------
// Marked f:1 so the game can tell them apart from real outlines (they never block a real place).
const BCELL = 30, bgrid = new Map();
const bkey = (x, z) => `${Math.floor(x / BCELL)},${Math.floor(z / BCELL)}`;
const indexB = (b) => { const [cx, cz] = b.ring.reduce((s, p) => [s[0] + p[0] / b.ring.length, s[1] + p[1] / b.ring.length], [0, 0]); b.c = [cx, cz]; b.R = Math.max(...b.ring.map((p) => Math.hypot(p[0] - cx, p[1] - cz))); const k = bkey(cx, cz); if (!bgrid.has(k)) bgrid.set(k, []); bgrid.get(k).push(b); };
buildings.forEach(indexB);
function crowded(x, z, r) {
  const i0 = Math.floor(x / BCELL), j0 = Math.floor(z / BCELL);
  for (let i = i0 - 2; i <= i0 + 2; i++) for (let j = j0 - 2; j <= j0 + 2; j++) for (const b of bgrid.get(`${i},${j}`) ?? []) if (Math.hypot(b.c[0] - x, b.c[1] - z) < b.R + r) return true;
  return false;
}
let fillers = 0;
function addFillers() {
const AREA_BLOCK = polys.filter((p) => ['park', 'stadium', 'pitch', 'rail', 'green'].includes(p.k));
for (const e of edges) {
  if (e.bridge) continue;
  const rank = RANK[e.hw];
  for (let k = 1; k < e.pts.length; k++) {
    const a = e.pts[k - 1], b = e.pts[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 10) continue;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    const step = rank >= 4 ? 13 : 11;
    for (let s = 6; s < L - 6; s += step) for (const side of [1, -1]) {
      if (rnd() < 0.18) continue;   // the odd empty plot, a gate, a coconut grove
      const w = rank >= 4 ? 10 + rnd() * 3 : 7 + rnd() * 2.5, d = rank >= 4 ? 11 + rnd() * 6 : 7.5 + rnd() * 3;
      const set = e.half + (rank >= 4 ? 4.2 : 3.2) + d / 2;
      const nx = -uz * side, nz = ux * side;
      const cx = a[0] + ux * s + nx * set, cz = a[1] + uz * s + nz * set;
      if (crowded(cx, cz, Math.max(w, d) * 0.62)) continue;
      // every corner clear of every carriageway (with a footpath) and out of the water and parks
      const corners = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => [cx + ux * u + nx * v, cz + uz * u + nz * v]);
      if ([...corners, [cx, cz]].some((p) => roadClearance(p) < 2.2 || inWater(p) || AREA_BLOCK.some((ar) => pointIn(p, ar.ring)))) continue;
      if (places.some((pl) => FOOT[pl.kind][0] && Math.hypot(pl.x - cx, pl.z - cz) < 16)) continue;
      const ring = area(corners) < 0 ? corners.reverse() : corners;
      const fb = { ring: ring.map(([x, z]) => [r1(x), r1(z)]), lv: rank >= 4 ? 2 + Math.floor(rnd() * 3) : rnd() < 0.55 ? 1 : 2, k: rank >= 4 ? 'commercial' : 'house', f: 1 };
      buildings.push(fb); indexB(fb); fillers++;
    }
  }
}
}

// ---------- places: stands, pumps, workshops, chaya shops, landmarks ----------
// Every place sits on the kerb of a routable road: `at` is the kerb point, `n` the normal pointing off the road.
function kerbSpot(p, minRank = 0) {
  const n = nearestSeg(p, (s) => edges[s.e].route && RANK[edges[s.e].hw] >= minRank);
  if (!n || n.d > 80) return null;
  const e = edges[n.s.e];
  const dx = n.s.b[0] - n.s.a[0], dz = n.s.b[1] - n.s.a[1], L = Math.hypot(dx, dz) || 1;
  // pick the side the real place is on
  let nx = -dz / L, nz = dx / L;
  if ((p[0] - n.q[0]) * nx + (p[1] - n.q[1]) * nz < 0) { nx = -nx; nz = -nz; }
  const off = e.half + 1.6;
  return { x: r1(n.q[0] + nx * off), z: r1(n.q[1] + nz * off), nx: +nx.toFixed(3), nz: +nz.toFixed(3), road: e.name, edge: n.s.e };
}
const places = [];
const add = (kind, p, name, extra = {}, minRank = 0) => {
  const k = kerbSpot(p, minRank);
  if (!k) return null;
  const pl = { kind, name, ...k, ...extra };
  places.push(pl); return pl;
};
const near = (kind, x, z, d) => places.some((q) => q.kind === kind && Math.hypot(q.x - x, q.z - z) < d);
for (const e of raw.elements) {
  const t = e.tags ?? {};
  const lat = e.lat ?? (e.bounds ? (e.bounds.minlat + e.bounds.maxlat) / 2 : null), lon = e.lon ?? (e.bounds ? (e.bounds.minlon + e.bounds.maxlon) / 2 : null);
  if (lat == null) continue;
  const p = P(lat, lon);
  const name = t.name ?? '';
  if (t.amenity === 'taxi') { if (!near('stand', ...k2(p), 120)) add('stand', p, name || 'Auto stand'); }
  else if (t.amenity === 'fuel') add('pump', p, name || 'Petrol pump', { real: 1 });
  else if (['car_repair', 'motorcycle', 'motorcycle_repair', 'tyres'].includes(t.shop) || t.amenity === 'motorcycle_repair') { if (!near('workshop', ...k2(p), 150)) add('workshop', p, name || 'Workshop', { real: 1 }); }
  else if (['cafe', 'restaurant', 'fast_food'].includes(t.amenity) || t.shop === 'bakery') { if (!near('chaya', ...k2(p), 160)) add('chaya', p, name || 'Chaya kada', { real: 1 }); }
  else if (t.amenity === 'hospital' && name) add('dest', p, name, { cat: 'hospital' });
  else if (t.amenity === 'place_of_worship' && name) add('dest', p, name, { cat: t.religion === 'christian' ? 'church' : t.religion === 'muslim' ? 'mosque' : 'temple' });
  else if (t.amenity === 'cinema' && name) add('dest', p, name, { cat: 'cinema' });
  else if ((t.railway === 'station' || t.public_transport === 'station') && name) add('dest', p, name, { cat: /metro/i.test(name) || t.station === 'subway' || t.subway === 'yes' ? 'metro' : 'railway' });
  else if (t.amenity === 'bus_station' && name) add('dest', p, name, { cat: 'bus' });
}
function k2(p) { const k = kerbSpot(p); return k ? [k.x, k.z] : [1e9, 1e9]; }
// the stadium (hand-built landmark) and named parks / schools as destinations
for (const pl of polys) if (pl.k === 'stadium' || (pl.k === 'park' && pl.n)) {
  const c = pl.ring.reduce((s, p) => [s[0] + p[0] / pl.ring.length, s[1] + p[1] / pl.ring.length], [0, 0]);
  add('dest', c, pl.n || 'Stadium', { cat: pl.k === 'stadium' ? 'stadium' : 'park' });
}
// fill in: every point on the routable network within reach (~700 m straight line ≈ 2 min of town driving)
const routeNodes = nodes.map((p, i) => ({ p, i })).filter(({ i }) => comp[i] === main);
function fill(kind, reach, minRank, label) {
  let added = 0;
  for (let pass = 0; pass < 400; pass++) {
    let worst = null, wd = 0;
    for (const { p } of routeNodes) {
      let d = 1e9;
      for (const q of places) if (q.kind === kind) d = Math.min(d, Math.hypot(q.x - p[0], q.z - p[1]));
      if (d > wd) { wd = d; worst = p; }
    }
    if (wd <= reach) break;
    if (!add(kind, worst, label(added), { real: 0 }, minRank) && !add(kind, worst, label(added), { real: 0 })) break;
    added++;
  }
  return added;
}
// made-up names for the pumps added to fill gaps (real pumps keep their OSM names)
const PUMPS = ['Periyar Fuels', 'Malabar Petrol Pump', 'City Fuel Station', 'Kayal Fuels', 'Ernakulam Service Station'];
const SHOPS = ['Ummer’s Chaya Kada', 'Sree Krishna Tea Stall', 'Chettan’s Chaya', 'Thattukada', 'Babu’s Tea Shop', 'Kunjumon Chaya', 'Nanma Tea Stall'];
const WORKS = ['Jose Auto Works', 'Sree Durga Auto Garage', 'Rahim Motors', 'Thomas Two & Three Wheeler Works', 'Kerala Auto Clinic'];
const addedP = fill('pump', 850, 3, (k) => PUMPS[k % PUMPS.length]);
const addedC = fill('chaya', 450, 0, (k) => SHOPS[k % SHOPS.length]);
const addedW = fill('workshop', 900, 2, (k) => WORKS[k % WORKS.length]);
// a stand needs a name you can say out loud
// most stands in OSM are just 'auto stand' / 'Auto rickshaw': name them after their road, like drivers do
const GENERIC = /^(auto( ?rickshaw)?( stand| parking)?|taxi( stand)?|stand|auto rickshaw stand)$/i;
const shortRoad = (r) => (/^Mahatma Gandhi Road$/.test(r) ? 'MG Road' : r.replace(/ Road$/, '').replace(/ Avenue$/, ''));
for (const s of places) if (s.kind === 'stand' && (!s.name || GENERIC.test(s.name.trim()))) s.name = s.road ? `${shortRoad(s.road)} stand` : 'Auto stand';
// the same name twice: add a landmark-free number
const seenStand = new Map();
for (const s of places) if (s.kind === 'stand') { const n = (seenStand.get(s.name) ?? 0) + 1; seenStand.set(s.name, n); if (n > 1) s.name = `${s.name} ${n}`; }

// keep the forecourts clear: drop buildings standing on a pump / workshop / chaya spot
const FOOT = { pump: [16, 12], workshop: [9, 7], chaya: [5, 4], stand: [0, 0], dest: [0, 0] };
function blocks(b, pl) {
  const [w, d] = FOOT[pl.kind]; if (!w) return false;
  const cx = pl.x + pl.nx * (d / 2 + 0.5), cz = pl.z + pl.nz * (d / 2 + 0.5), R = Math.hypot(w, d) / 2 + 1;
  return b.ring.some((p) => Math.hypot(p[0] - cx, p[1] - cz) < R) || Math.hypot(b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length - cx, b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length - cz) < R;
}
addFillers();
const kept = buildings.filter((b) => !places.some((pl) => blocks(b, pl))).map(({ c, R, ...b }) => b);

// ---------- write ----------
const bounds = { minX: r1(-((BBOX.e - BBOX.w) / 2) * KX), maxX: r1(((BBOX.e - BBOX.w) / 2) * KX), minZ: r1(-((BBOX.n - BBOX.s) / 2) * KZ), maxZ: r1(((BBOX.n - BBOX.s) / 2) * KZ) };
const outJson = {
  v: 1,
  attribution: '© OpenStreetMap contributors', licence: 'ODbL 1.0', source: 'https://www.openstreetmap.org/copyright',
  osmTimestamp: raw.osm3s?.timestamp_osm_base, origin: { lat: LAT0, lon: LON0 }, bounds,
  nodes: nodes.map(([x, z]) => [r1(x), r1(z)]),
  edges: edges.map((e) => ({ a: e.a, b: e.b, pts: e.pts.map(([x, z]) => [r1(x), r1(z)]), half: e.half, c: e.hw, o: e.oneway ? 1 : 0, r: e.route, n: e.name, ml: e.ml || undefined, br: e.bridge ? 1 : undefined })),
  areas: polys, lines, places,
};
// Level streaming: the core (roads, places, water: needed everywhere for GPS, the map and traffic) loads
// first; buildings, 70% of the data, are cut into TILE × TILE m tiles that the game fetches as you approach.
const TILE = 256;
const tiles = new Map();
kept.forEach((b, id) => {
  let cx = 0, cz = 0; for (const p of b.ring) { cx += p[0] / b.ring.length; cz += p[1] / b.ring.length; }
  const k = `${Math.floor(cx / TILE)}_${Math.floor(cz / TILE)}`;
  if (!tiles.has(k)) tiles.set(k, []);
  tiles.get(k).push({ id, ...b });
});
outJson.tiles = { size: TILE, keys: [...tiles.keys()].sort(), buildings: kept.length };
const dir = resolve(root, 'public/maps/kochi');
mkdirSync(dir, { recursive: true });
if (existsSync(resolve(dir, 'kochi.json'))) rmSync(resolve(dir, 'kochi.json'));
rmSync(resolve(dir, 'tiles'), { recursive: true, force: true });
mkdirSync(resolve(dir, 'tiles'), { recursive: true });
writeFileSync(resolve(dir, 'core.json'), JSON.stringify(outJson));
for (const [k, list] of tiles) writeFileSync(resolve(dir, 'tiles', `${k}.json`), JSON.stringify(list));
console.log(`core.json ${(JSON.stringify(outJson).length / 1024).toFixed(0)} KB · ${tiles.size} building tiles of ${TILE} m`);
console.log(`nodes ${nodes.length} · edges ${edges.length} (${routed} routable, ${ncomp} components) · buildings ${kept.length} (dropped ${dropped} on roads, ${buildings.length - kept.length} on forecourts) · areas ${polys.length} · lines ${lines.length}`);
console.log(`places: ${['stand', 'pump', 'workshop', 'chaya', 'dest'].map((k) => `${k} ${places.filter((p) => p.kind === k).length}`).join(' · ')} · added pumps ${addedP}, chaya ${addedC}, workshops ${addedW}`);
console.log(`filler houses ${fillers} · water polygons ${water.length}`);
console.log(`bounds ${JSON.stringify(bounds)}`);
