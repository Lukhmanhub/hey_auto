// The routable road network of Open World: one-way aware A* for the GPS, and the moves AI vehicles can make.
// Only the largest strongly connected part of the map is routable (the map builder marks it), so a route
// always exists and can never lead into a one-way trap.

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) {
    const a = this.a; a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top[1];
  }
}

export class Graph {
  constructor(city) {
    this.city = city;
    const { nodes, edges } = city.data;
    this.nodes = nodes;
    this.out = nodes.map(() => []);
    for (const e of edges) {
      if (!e.r) continue;
      this.out[e.a].push({ e, dir: 1, to: e.b });
      if (!e.o) this.out[e.b].push({ e, dir: -1, to: e.a });
    }
    this.routable = edges.filter((e) => e.r);
  }
  // point on an edge, `s` metres from the start of travel (dir 1: from a, dir -1: from b), with its tangent
  at(e, s, dir, out = {}) {
    const d = dir > 0 ? s : e.len - s;
    const c = e.cum;
    let k = 1;
    // binary search the segment
    let lo = 1, hi = c.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] < d) lo = m + 1; else hi = m; }
    k = Math.max(1, lo);
    const p = e.p[k - 1], q = e.p[k], L = c[k] - c[k - 1] || 1, t = Math.max(0, Math.min(1, (d - c[k - 1]) / L));
    out.x = p[0] + (q[0] - p[0]) * t; out.z = p[1] + (q[1] - p[1]) * t;
    let tx = (q[0] - p[0]) / L, tz = (q[1] - p[1]) / L;
    if (dir < 0) { tx = -tx; tz = -tz; }
    out.tx = tx; out.tz = tz;
    return out;
  }
  // nearest routable road position
  snap(x, z, r = 120) {
    for (const rr of [30, 70, r]) {
      const n = this.city.nearestRoad(x, z, rr, (e) => e.r);
      if (n) return n;
    }
    return null;
  }
  // A* from one world position to another, along the roads. Returns { pts, len } or null.
  route(fx, fz, tx, tz) {
    const A = this.snap(fx, fz), B = this.snap(tx, tz);
    if (!A || !B) return null;
    const N = this.nodes, goal = B.e;
    // a single edge: drive along it if the direction is allowed
    if (A.e === B.e && (B.along >= A.along || !A.e.o)) return this.build([{ e: A.e, from: A.along, to: B.along }], fx, fz, tx, tz);
    const dist = new Map(), prev = new Map(), heap = new Heap();
    const h = (n) => Math.hypot(N[n][0] - B.qx, N[n][1] - B.qz);
    const seed = (n, cost, step) => { if (!(dist.get(n) <= cost)) { dist.set(n, cost); prev.set(n, step); heap.push(cost + h(n), n); } };
    seed(A.e.b, A.e.len - A.along, { e: A.e, from: A.along, to: A.e.len, start: true });
    if (!A.e.o) seed(A.e.a, A.along, { e: A.e, from: A.along, to: 0, start: true });
    // arriving at the goal edge from either end
    const ends = new Map([[goal.a, B.along]]);
    if (!goal.o) ends.set(goal.b, goal.len - B.along);
    let best = null, bestCost = Infinity;
    const done = new Set();
    while (heap.size) {
      const n = heap.pop();
      if (done.has(n)) continue;
      done.add(n);
      const dn = dist.get(n);
      if (dn + h(n) >= bestCost) break;
      if (ends.has(n)) { const c = dn + ends.get(n); if (c < bestCost) { bestCost = c; best = n; } }
      for (const m of this.out[n]) {
        // gently prefer bigger roads, like a driver does
        const w = m.e.len * (1 + (5 - m.e.rank) * 0.04);
        const c = dn + w;
        if (c < (dist.get(m.to) ?? Infinity)) { dist.set(m.to, c); prev.set(m.to, { e: m.e, from: m.dir > 0 ? 0 : m.e.len, to: m.dir > 0 ? m.e.len : 0, node: n }); heap.push(c + h(m.to), m.to); }
      }
    }
    if (best === null) return null;
    const steps = [{ e: goal, from: best === goal.a ? 0 : goal.len, to: B.along }];
    for (let n = best; ;) {
      const p = prev.get(n);
      steps.unshift(p);
      if (p.start) break;
      n = p.node;
    }
    return this.build(steps, fx, fz, tx, tz);
  }
  build(steps, fx, fz, tx, tz) {
    const pts = [[fx, fz]];
    let len = 0;
    for (const s of steps) {
      const e = s.e, fwd = s.to >= s.from;
      // the edge's points between the two distances, in travel order
      const inner = [];
      for (let k = 0; k < e.p.length; k++) {
        const d = e.cum[k];
        if (fwd ? d > s.from && d < s.to : d < s.from && d > s.to) inner.push(e.p[k]);
      }
      if (!fwd) inner.reverse();
      const a = this.at(e, s.from, 1), b = this.at(e, s.to, 1);
      pts.push([a.x, a.z], ...inner, [b.x, b.z]);
      len += Math.abs(s.to - s.from);
    }
    pts.push([tx, tz]);
    return { pts, len, steps };
  }
  // where a vehicle at the end of an edge can go next (no U-turn unless it's a dead end)
  next(node, fromEdge, rnd, filter) {
    let opts = this.out[node].filter((m) => m.e !== fromEdge && (!filter || filter(m.e)));
    if (!opts.length) opts = this.out[node].filter((m) => !filter || filter(m.e));
    if (!opts.length) return null;
    // traffic keeps to the bigger roads more often than not
    let sum = 0; const w = opts.map((m) => (sum += 1 + m.e.rank * 1.4));
    const r = rnd() * sum;
    return opts[w.findIndex((v) => v >= r)];
  }
}
