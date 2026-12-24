// The full city map (M): the whole of Kaloor to MG Road, with every pump, workshop, chaya kada and
// auto stand, the places passengers ask for, you, your passenger and the route. Drag to move, scroll or
// pinch to zoom, click a place to see it and set a route to it. The game waits while it's open.

import { DISTRICTS } from './districts.js';

// icons: the same simple line drawings as the shop panels, drawn with Path2D (24 × 24 boxes)
const ICON = {
  pump: ['M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16', 'M3 21h12M6 8h6', 'M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3'],
  workshop: ['M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z'],
  chaya: ['M5 10h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z', 'M16 11h1.5a2.5 2.5 0 0 1 0 5H16', 'M8 3c0 1.5 1 1.5 1 3M12 3c0 1.5 1 1.5 1 3'],
  stand: ['M5 17V9a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v8', 'M3 17h18', 'M7 17a2 2 0 1 0 4 0M13 17a2 2 0 1 0 4 0', 'M5 11h14'],
  hospital: ['M12 6v12M6 12h12'],
  worship: ['M12 3v4M10 5h4', 'M6 21V11l6-4 6 4v10', 'M10 21v-5h4v5'],
  station: ['M7 4h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2z', 'M5 11h14', 'M8 21l2-3M16 21l-2-3'],
  cinema: ['M4 6h16v12H4z', 'M8 6v12M16 6v12M4 10h4M16 10h4M4 14h4M16 14h4'],
  park: ['M12 21v-6', 'M12 3l5 8H7z', 'M12 8l6 8H6z'],
  home: ['M4 11l8-7 8 7', 'M6 10v10h12V10', 'M10 20v-5h4v5'],
  renew: ['M3 12a9 9 0 0 1 15.5-6.2L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-15.5 6.2L3 16', 'M3 21v-5h5'],
  cam: ['M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z', 'M15 13a3 3 0 1 1-6 0a3 3 0 1 1 6 0'],
};
const paths = Object.fromEntries(Object.entries(ICON).map(([k, list]) => [k, list.map((d) => new Path2D(d))]));

// the legend: what each kind looks like, and whether it starts switched on
export const LAYERS = [
  { id: 'pump', name: 'Petrol pumps', color: '#4fa3d9', on: true },
  { id: 'workshop', name: 'Workshops', color: '#c77dff', on: true },
  { id: 'chaya', name: 'Chaya kadas', color: '#2fd36c', on: true },
  { id: 'stand', name: 'Auto stands', color: '#f7c600', on: true },
  { id: 'dest', name: 'Hospitals, stations, temples…', color: '#e8e2d0', on: true },
  { id: 'law', name: 'AI cameras & signals', color: '#ff8a3d', on: true },
  { id: 'renew', name: 'Auto renewal (free repair)', color: '#19e3b1', on: true },
];
const DEST_ICON = { hospital: 'hospital', church: 'worship', temple: 'worship', mosque: 'worship', railway: 'station', metro: 'station', bus: 'station', cinema: 'cinema', park: 'park', stadium: 'park' };
const DEST_COLOR = { hospital: '#ff6b5e' };
// route colours, the same on both maps and the beams in the world: blue to the passenger, green to the drop,
// purple for a route you set yourself (players asked for something other than yellow, which the main roads are)
export const ROUTE_COL = { pickup: '#2ea8ff', drop: '#2fd36c', mine: '#c45cff' };
export const KIND_NAME = { pump: 'Petrol pump', workshop: 'Workshop', chaya: 'Chaya kada', stand: 'Auto stand', hospital: 'Hospital', church: 'Church', temple: 'Temple', mosque: 'Mosque', railway: 'Railway station', metro: 'Metro station', bus: 'Bus station', cinema: 'Cinema', park: 'Park', stadium: 'Stadium' };

export class FullMap {
  // ctx: { city, graph, player, rides, help, home(), route() → the current waypoint route, onPick(place) }
  constructor(canvas, ctx) {
    this.c = canvas; this.g = canvas.getContext('2d'); this.ctx = ctx;
    this.on = Object.fromEntries(LAYERS.map((l) => [l.id, l.on]));
    this.cx = 0; this.cz = 0; this.scale = 0.25;   // pixels per metre (CSS px)
    this.sel = null; this.hover = null;
    this.focus = null;   // a legend category the player clicked: its places stand out, everything else dims
    this.open = false; this.dirty = true;
    this.pointers = new Map();
    this.bindInput();
  }
  show(center) {
    this.open = true; this.fit();
    const p = center ?? this.ctx.player.pos;
    this.cx = p.x; this.cz = p.z;
    this.scale = Math.max(this.minScale(), 0.32);
    this.clamp(); this.dirty = true;
  }
  hide() { this.open = false; this.sel = null; this.hover = null; }
  fit() {
    const r = this.c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = r.width; this.h = r.height; this.dpr = dpr;
    if (this.c.width !== Math.round(r.width * dpr) || this.c.height !== Math.round(r.height * dpr)) { this.c.width = Math.round(r.width * dpr); this.c.height = Math.round(r.height * dpr); }
    this.dirty = true;
  }
  // the whole city just fits when zoomed all the way out
  minScale() { const B = this.ctx.city.bounds; return Math.min(this.w / (B.maxX - B.minX + 200), this.h / (B.maxZ - B.minZ + 200)); }
  clamp() {
    const B = this.ctx.city.bounds;
    this.scale = Math.min(3, Math.max(this.minScale(), this.scale));
    // the middle of the view can go anywhere inside the city, so any place can be centred
    this.cx = Math.min(B.maxX, Math.max(B.minX, this.cx)); this.cz = Math.min(B.maxZ, Math.max(B.minZ, this.cz));
  }
  toScreen(x, z) { return [(x - this.cx) * this.scale + this.w / 2, (z - this.cz) * this.scale + this.h / 2]; }
  toWorld(sx, sy) { return [(sx - this.w / 2) / this.scale + this.cx, (sy - this.h / 2) / this.scale + this.cz]; }
  zoomAt(sx, sy, k) {
    const [wx, wz] = this.toWorld(sx, sy);
    this.scale *= k; this.clamp();
    const [nx, nz] = this.toWorld(sx, sy);
    this.cx += wx - nx; this.cz += wz - nz; this.clamp(); this.dirty = true;
  }
  centerOn(x, z) { this.cx = x; this.cz = z; this.clamp(); this.dirty = true; }

  bindInput() {
    const c = this.c;
    const pos = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = pos(e); this.zoomAt(x, y, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, pos(e));
      this.moved = 0;
    });
    c.addEventListener('pointermove', (e) => {
      const p = pos(e);
      if (!this.pointers.has(e.pointerId)) { const h = this.pick(...p); if (h !== this.hover) { this.hover = h; this.dirty = true; c.style.cursor = h ? 'pointer' : 'grab'; } return; }
      const prev = this.pointers.get(e.pointerId);
      if (this.pointers.size === 2) {
        // pinch: zoom by the change in finger spread, about their middle
        const [a, b] = [...this.pointers.values()], other = a === prev ? b : a;
        const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]), d1 = Math.hypot(p[0] - other[0], p[1] - other[1]);
        if (d0 > 10) this.zoomAt((p[0] + other[0]) / 2, (p[1] + other[1]) / 2, d1 / d0);
      } else {
        this.cx -= (p[0] - prev[0]) / this.scale; this.cz -= (p[1] - prev[1]) / this.scale; this.clamp();
        c.style.cursor = 'grabbing';
      }
      this.moved += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      this.pointers.set(e.pointerId, p); this.dirty = true;
    });
    const up = (e) => {
      const p = pos(e), wasTap = this.pointers.size === 1 && this.moved < 6;
      this.pointers.delete(e.pointerId);
      c.style.cursor = 'grab';
      if (!wasTap) return;
      this.sel = this.pick(...p, e.pointerType === 'touch' ? 22 : 14);
      this.dirty = true;
      this.ctx.onSelect?.(this.sel);
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', (e) => this.pointers.delete(e.pointerId));
  }
  visiblePlaces() {
    return this.ctx.city.places.filter((p) => this.on[p.kind === 'dest' ? 'dest' : p.kind] && LAYERS.some((l) => l.id === (p.kind === 'dest' ? 'dest' : p.kind)));
  }
  // the place under a point, nearest first; the small chaya kadas only once zoomed in a little
  pick(sx, sy, r = 14) {
    let best = null, bd = r;
    // other drivers first: they're what you most often want to find
    for (const o of this.ctx.others?.() ?? []) {
      const [x, y] = this.toScreen(o.x, o.z), d = Math.hypot(x - sx, y - sy);
      if (d < bd + 6) { bd = d - 6; best = { kind: 'driver', id: o.id, name: o.name, color: o.color, x: o.x, z: o.z }; }
    }
    if (best) return best;
    for (const p of this.visiblePlaces()) {
      if (!this.shown(p)) continue;
      const [x, y] = this.toScreen(p.x, p.z), d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  // zoomed out: the essentials only (pumps, workshops, stands, hospitals); chaya kadas and the other places
  // join as you zoom in, and chaya kadas always show when you're tired
  shown(p) {
    if (this.sel === p) return true;
    if (this.focus === 'drivers') return p.kind === 'stand' || p.kind === 'pump';   // finding friends: a quiet map
    if (this.focus && this.focus === (p.kind === 'dest' ? 'dest' : p.kind)) return true;   // the highlighted category: every one, at any zoom
    if (p.kind === 'chaya') return this.scale > 0.55 || this.ctx.tired?.();
    if (p.kind === 'dest') return p.cat === 'hospital' || this.scale > 0.55;
    return true;
  }

  draw() {
    if (!this.open) return;
    const g = this.g, { city } = this.ctx, s = this.scale, d = this.dpr;
    g.setTransform(d, 0, 0, d, 0, 0);
    // a city-map look: slate land, deep blue water with a lighter shore, white-grey roads ranked by size and
    // the neighbourhoods in big spaced capitals; yellow is left for nothing, so the routes stand out
    g.fillStyle = '#1a2129'; g.fillRect(0, 0, this.w, this.h);
    // world layers in metres
    g.save();
    g.translate(this.w / 2, this.h / 2); g.scale(s, s); g.translate(-this.cx, -this.cz);
    const B = city.bounds;
    g.fillStyle = '#2f3a45'; g.fillRect(B.minX, B.minZ, B.maxX - B.minX, B.maxZ - B.minZ);
    const poly = (ring) => { g.beginPath(); ring.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); };
    for (const a of city.data.areas) {
      const col = { park: '#3a5a3c', green: '#3a5a3c', pitch: '#44703f', stadium: '#4d4a44', rail: '#363f49' }[a.k];
      if (!col) continue;
      g.fillStyle = col; poly(a.ring); g.fill();
    }
    g.fillStyle = '#1d4466'; g.strokeStyle = '#2f6a96'; g.lineWidth = 2.5 / s; g.lineJoin = 'round';
    for (const w of city.water) { g.beginPath(); for (const ring of [w.ring, ...(w.holes ?? [])]) { ring.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); } g.fill('evenodd'); g.stroke(); }
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const l of city.data.lines) {
      g.strokeStyle = l.k === 'canal' ? '#1d4466' : '#7c8591'; g.lineWidth = l.k === 'canal' ? Math.max(l.w, 2 / s) : 2.5 / s;
      g.setLineDash(l.k === 'canal' ? [] : [8 / s, 6 / s]);
      g.beginPath(); l.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
    }
    g.setLineDash([]);
    // buildings that have streamed in, faintly, once zoomed in
    if (s > 0.6) {
      g.fillStyle = '#3d4a57';
      for (const t of city.tiles.values()) if (t.list) for (const b of t.list) { poly(b.ring); g.fill(); }
    }
    // roads: small ones first, wider and brighter by rank, a dark casing under the main ones
    const edges = city.data.edges;
    const byRank = [[], [], [], [], [], []];
    for (const e of edges) byRank[Math.min(5, e.rank ?? 0)].push(e);
    const ROAD = ['#6d7884', '#7f8a96', '#a2abb5', '#c7cdd3', '#e3e6e9', '#f6f4ec'];
    for (let r = 0; r <= 5; r++) {
      const minPx = [1, 1.3, 1.8, 2.4, 3.2, 4][r];
      for (const pass of r >= 3 ? [0, 1] : [1]) {
        g.strokeStyle = pass ? ROAD[r] : '#161c23';
        g.beginPath();
        for (const e of byRank[r]) { const P = e.pts; g.moveTo(P[0][0], P[0][1]); for (let k = 1; k < P.length; k++) g.lineTo(P[k][0], P[k][1]); }
        g.lineWidth = Math.max(byRank[r][0]?.half * 2 || 4, minPx / s) + (pass ? 0 : 2 / s);
        g.stroke();
      }
    }
    // the GPS: your passenger's route (green when riding, yellow to the pickup) and your own waypoint (white)
    const gpsLine = (route, color, dash) => {
      if (!route?.pts?.length) return;
      g.strokeStyle = '#000'; g.globalAlpha = 0.45; g.lineWidth = 9 / s; g.setLineDash([]);
      g.beginPath(); route.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
      g.globalAlpha = 1; g.strokeStyle = color; g.lineWidth = 5 / s; g.setLineDash(dash ? [10 / s, 7 / s] : []);
      g.stroke(); g.setLineDash([]);
    };
    const { rides } = this.ctx;
    gpsLine(this.ctx.route(), ROUTE_COL.mine);
    if (rides.ride?.gps && rides.state !== 'offer') gpsLine(rides.ride.gps, rides.riding ? ROUTE_COL.drop : ROUTE_COL.pickup);
    g.restore();

    // road names on the main roads, once there's room
    if (s > 0.35) this.labels(g);
    // the law: traffic signals (small) and AI cameras, under the places
    const law = this.ctx.law;
    if (law && this.on.law) {
      if (s > 0.4) for (const q of law.signals) {
        const [x, y] = this.toScreen(q.x, q.z);
        if (x < -10 || y < -10 || x > this.w + 10 || y > this.h + 10) continue;
        g.fillStyle = '#111511'; g.beginPath(); g.roundRect(x - 4, y - 8, 8, 16, 3); g.fill();
        ['#ff4a3a', '#ffc23a', '#3ee07a'].forEach((c, k) => { g.fillStyle = c; g.beginPath(); g.arc(x, y - 4.5 + k * 4.5, 1.7, 0, 7); g.fill(); });
      }
      const lawHot = this.focus === 'law', rc = Math.min(11, Math.max(6, 4 + s * 7)) * (lawHot ? 1.25 : 1);
      g.globalAlpha = this.focus && !lawHot ? 0.22 : 1;
      for (const q of law.cameras) {
        const [x, y] = this.toScreen(q.x, q.z);
        if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
        if (lawHot) this.halo(g, x, y, rc, '#ff8a3d');
        this.marker(g, x, y, rc, '#ff8a3d', 'cam', false);
      }
      g.globalAlpha = 1;
    }
    // auto renewal rings: drive through one for a free repair
    if (this.on.renew) {
      const hotR = this.focus === 'renew', rr = Math.min(14, Math.max(8, 6 + s * 9)) * (hotR ? 1.2 : 1);
      g.globalAlpha = this.focus && !hotR ? 0.22 : 1;
      for (const q of this.ctx.renewals?.() ?? []) {
        const [x, y] = this.toScreen(q.x, q.z);
        if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
        if (hotR) { this.halo(g, x, y, rr, '#19e3b1'); if (s > 0.3) this.tag(g, x, y - rr - 14, 'Auto renewal', '#19e3b1'); }
        this.marker(g, x, y, rr, '#19e3b1', 'renew', false);
      }
      g.globalAlpha = 1;
    }
    // places
    const home = this.ctx.home();
    const list = this.visiblePlaces().filter((p) => this.shown(p));
    // smaller markers first, so pumps and workshops sit on top
    const order = { dest: 0, chaya: 1, stand: 2, workshop: 3, pump: 4 };
    const cat = (p) => (p.kind === 'dest' ? 'dest' : p.kind), hot = (p) => this.focus && cat(p) === this.focus;
    list.sort((a, b) => (hot(a) - hot(b)) || order[a.kind] - order[b.kind]);   // the highlighted ones on top
    const R = Math.min(15, Math.max(8, 6 + s * 9));
    const labels = [];
    for (const p of list) {
      g.globalAlpha = this.focus && !hot(p) && p !== this.sel ? (this.focus === 'drivers' ? 0.35 : 0.22) : 1;
      const [x, y] = this.toScreen(p.x, p.z);
      if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
      const isHome = home && p.kind === 'stand' && Math.hypot(p.x - home.x, p.z - home.z) < 2;
      const icon = isHome ? 'home' : p.kind === 'dest' ? DEST_ICON[p.cat] ?? 'park' : p.kind;
      const col = p.kind === 'dest' ? DEST_COLOR[p.cat] ?? '#e8e2d0' : LAYERS.find((l) => l.id === p.kind).color;
      const r = (p === this.sel || p === this.hover ? R * 1.25 : R) * (p.kind === 'dest' && s < 0.3 && !hot(p) ? 0.8 : 1) * (isHome ? 1.2 : 1) * (hot(p) ? 1.2 : 1);
      if (hot(p)) { this.halo(g, x, y, r, col); if (s > 0.4 && p.name && x > 0 && y > 0 && x < this.w && y < this.h) labels.push([x, y - r - 12, p.name, col]); }
      this.marker(g, x, y, r, col, icon, p === this.sel);
    }
    g.globalAlpha = 1;
    // names of the highlighted places, once zoomed in enough to read them (a few dozen at most)
    for (const [x, y, name, col] of labels.slice(0, 40)) this.tag(g, x, y, name.length > 28 ? `${name.slice(0, 27)}…` : name, col);
    // the neighbourhood names over the place icons (thin letters: the icons still show through)
    this.districts(g);
    // the passenger, the drop, the helper and you on top
    const pin = (x, z, col, label) => {
      const [u, v] = this.toScreen(x, z);
      g.fillStyle = col; g.strokeStyle = '#111'; g.lineWidth = 3;
      g.beginPath(); g.arc(u, v - 18, 10, Math.PI * 0.85, Math.PI * 2.15); g.lineTo(u, v); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#111'; g.beginPath(); g.arc(u, v - 18, 4, 0, 7); g.fill();
      if (label) this.tag(g, u, v - 34, label, col);
    };
    if (rides.ride && (rides.state === 'pickup' || rides.state === 'offer')) pin(rides.ride.spot.x, rides.ride.spot.z, ROUTE_COL.pickup, `Pick up ${rides.ride.name}`);
    if (rides.ride && rides.state !== 'idle') pin(rides.ride.dest.x, rides.ride.dest.z, ROUTE_COL.drop, rides.riding ? `Drop · ${rides.ride.dest.name}` : null);
    const wp = this.ctx.waypoint?.();
    if (wp) pin(wp.x, wp.z, ROUTE_COL.mine, wp.name || 'Your route');
    if (this.ctx.help.mesh) { const hp = this.ctx.help.mesh.position; pin(hp.x, hp.z, '#ffffff', this.ctx.help.name); }
    // the other players in the city: a big disc in their colour with their heading, a soft pulse and their
    // name, so they're the first thing you see; off the edge of the view, a marker on the edge points to them
    const now = performance.now() / 1000;
    for (const o of this.ctx.others?.() ?? []) {
      let [u, v] = this.toScreen(o.x, o.z);
      const off = u < 0 || v < 0 || u > this.w || v > this.h;
      const sel = this.sel?.kind === 'driver' && this.sel.id === o.id;
      if (off) {
        const cx = this.w / 2, cy = this.h / 2, dx = u - cx, dy = v - cy, k = Math.min((cx - 34) / Math.abs(dx || 1), (cy - 34) / Math.abs(dy || 1));
        u = cx + dx * k; v = cy + dy * k;
        g.save(); g.translate(u, v); g.rotate(Math.atan2(dy, dx));
        g.fillStyle = o.color; g.strokeStyle = '#111'; g.lineWidth = 2.5;
        g.beginPath(); g.moveTo(16, 0); g.lineTo(2, -9); g.lineTo(2, 9); g.closePath(); g.fill(); g.stroke();
        g.restore();
        g.fillStyle = o.color; g.strokeStyle = '#111'; g.lineWidth = 3; g.beginPath(); g.arc(u, v, 9, 0, 7); g.fill(); g.stroke();
        this.tag(g, u, v - 22, o.name, o.color);
        continue;
      }
      const pulse = (now * 0.8 + (o.id?.charCodeAt?.(0) ?? 0) * 0.13) % 1;
      g.save(); g.globalAlpha = (1 - pulse) * 0.5; g.strokeStyle = o.color; g.lineWidth = 3; g.beginPath(); g.arc(u, v, 14 + pulse * 22, 0, 7); g.stroke(); g.restore();
      if (sel) { g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(u, v, 19, 0, 7); g.stroke(); }
      g.fillStyle = '#111'; g.beginPath(); g.arc(u, v, 14, 0, 7); g.fill();
      g.fillStyle = o.color; g.beginPath(); g.arc(u, v, 12, 0, 7); g.fill();
      g.save(); g.translate(u, v); g.rotate(-o.h + Math.PI);
      g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 6); g.lineTo(0, 3); g.lineTo(-6, 6); g.closePath(); g.fill(); g.stroke();
      g.restore();
      this.tag(g, u, v - 28, o.name, o.color);
    }
    if (this.ctx.others?.().length) this.dirty = true;   // they move: keep redrawing while the map is open
    const pl = this.ctx.player, [px, py] = this.toScreen(pl.pos.x, pl.pos.z);
    g.save(); g.translate(px, py); g.rotate(-pl.heading + Math.PI);
    g.fillStyle = 'rgba(247,198,0,0.25)'; g.beginPath(); g.arc(0, 0, 22, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -14); g.lineTo(10, 11); g.lineTo(0, 6); g.lineTo(-10, 11); g.closePath(); g.fill(); g.stroke();
    g.restore();
    // the scale bar
    const m = [50, 100, 200, 500, 1000].find((v) => v * s > 70) ?? 1000;
    g.fillStyle = '#e8e2d0'; g.font = '700 12px "Baloo Chettan 2", sans-serif'; g.textAlign = 'right';
    g.fillRect(this.w - 24 - m * s, this.h - 30, m * s, 3);
    g.fillText(m >= 1000 ? `${m / 1000} km` : `${m} m`, this.w - 24, this.h - 38);
    this.dirty = false;
  }
  // a soft ring in the category's colour around a highlighted place
  halo(g, x, y, r, col) {
    g.save(); g.globalAlpha = 0.35; g.fillStyle = col; g.beginPath(); g.arc(x, y, r + 8, 0, 7); g.fill();
    g.globalAlpha = 1; g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r + 8, 0, 7); g.stroke(); g.restore();
  }
  marker(g, x, y, r, col, icon, sel) {
    g.fillStyle = '#111511'; g.beginPath(); g.arc(x, y, r + 2.5, 0, 7); g.fill();
    g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    if (sel) { g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, r + 5, 0, 7); g.stroke(); }
    g.save(); g.translate(x, y); const k = (r * 1.25) / 24; g.scale(k, k); g.translate(-12, -12);
    g.strokeStyle = '#111511'; g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const p of paths[icon] ?? []) g.stroke(p);
    g.restore();
  }
  tag(g, x, y, text, col) {
    g.font = '800 12px "Baloo Chettan 2", sans-serif';
    const w = g.measureText(text).width + 16;
    g.fillStyle = 'rgba(17,21,17,0.9)'; g.beginPath(); g.roundRect(x - w / 2, y - 12, w, 22, 11); g.fill();
    g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y + 1);
  }
  // KALOOR, ERNAKULAM NORTH…: big letter-spaced capitals with the Malayalam name under, like a city map;
  // the small neighbourhoods only once zoomed in, and all of them fade as you zoom right in on the streets
  districts(g) {
    const s = this.scale, fade = Math.max(0, Math.min(1, (1.6 - s) / 0.8));
    if (!fade) return;
    g.save(); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    for (const d of DISTRICTS) {
      if (d.rank === 0 && s < 0.45) continue;
      const [x, y] = this.toScreen(d.x, d.z);
      if (x < -200 || y < -40 || x > this.w + 200 || y > this.h + 40) continue;
      const size = d.rank === 2 ? Math.round(Math.min(22, 13 + s * 10)) : d.rank === 1 ? 14 : 12;
      g.font = `800 ${size}px "Baloo Chettan 2", sans-serif`;
      g.letterSpacing = `${Math.round(size * 0.28)}px`;
      g.globalAlpha = fade * (d.rank === 2 ? 0.92 : 0.8);
      g.lineWidth = 4; g.strokeStyle = 'rgba(16,21,27,0.85)'; g.fillStyle = d.rank === 2 ? '#eef2f6' : '#cfd7df';
      const t = d.name.toUpperCase();
      g.strokeText(t, x, y); g.fillText(t, x, y);
      if (d.ml && d.rank > 0) {
        g.letterSpacing = '0px'; g.font = `700 ${Math.round(size * 0.62)}px "Anek Malayalam", "Baloo Chettan 2", sans-serif`;
        g.lineWidth = 3; g.fillStyle = '#b9c3cd';
        g.strokeText(d.ml, x, y + size * 0.95); g.fillText(d.ml, x, y + size * 0.95);
      }
    }
    g.restore();
  }
  labels(g) {
    const done = [], { city } = this.ctx;
    g.font = `700 ${this.scale > 0.8 ? 13 : 11}px "Baloo Chettan 2", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 3; g.strokeStyle = 'rgba(22,28,35,0.95)'; g.fillStyle = '#f2f4f6';
    for (const e of city.data.edges) {
      if (!e.n || (e.rank ?? 0) < (this.scale > 0.8 ? 1 : 3) || e.len * this.scale < 120) continue;
      const P = e.p ?? e.pts, mid = Math.floor(P.length / 2), a = P[Math.max(0, mid - 1)], b = P[Math.min(P.length - 1, mid + 1)];
      const [x, y] = this.toScreen((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      if (x < 0 || y < 0 || x > this.w || y > this.h) continue;
      if (done.some((d) => (d.n === e.n && Math.hypot(d.x - x, d.y - y) < 260) || Math.hypot(d.x - x, d.y - y) < 60)) continue;
      done.push({ n: e.n, x, y });
      let ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
      g.save(); g.translate(x, y); g.rotate(ang); g.strokeText(e.n, 0, 0); g.fillText(e.n, 0, 0); g.restore();
    }
  }
}
