// Stuck on the road (no petrol, a dead engine or a burst tyre): call for help, pick the pump or the workshop,
// and another driver comes with a rope and pulls you there. You pay nothing (A9).
// Phase 1 is single player, so the helper is always an AI driver (A10); Phase 2 asks real drivers first.
import * as THREE from 'three';
import { autoGeometry, vcMat } from '../models.js';

const HELPERS = ['Rajan', 'Shaji', 'Babu', 'Suresh', 'Anwar', 'Joby', 'Sasi', 'Kunjumon', 'Ummer', 'Thomas'];
const ROPE = 5.5;

export class Help {
  constructor(scene, city, graph, player) {
    Object.assign(this, { scene, city, graph, player });
    this.state = 'none';     // none → coming → towing → done
    this.events = [];
    const rope = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.rope = new THREE.Line(rope, new THREE.LineBasicMaterial({ color: '#d9c07a' }));
    this.rope.visible = false; this.rope.frustumCulled = false;
    scene.add(this.rope);
  }
  get active() { return this.state === 'coming' || this.state === 'towing'; }
  // the nearest pump or workshop by road
  nearest(kind) {
    const p = this.player.pos;
    const cands = this.city.places.filter((q) => q.kind === kind).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z)).slice(0, 4);
    let best = null;
    for (const q of cands) { const r = this.graph.route(p.x, p.z, q.x, q.z); if (r && (!best || r.len < best.route.len)) best = { place: q, route: r }; }
    return best;
  }
  call(kind) {
    const target = this.nearest(kind);
    if (!target) return false;
    // the helper starts a few hundred metres away and drives to you along the roads
    const p = this.player.pos;
    let start = null;
    for (let k = 0; k < 20 && !start; k++) {
      const a = Math.random() * Math.PI * 2, n = this.city.nearestRoad(p.x + Math.cos(a) * 150, p.z + Math.sin(a) * 150, 60, (e) => e.r);
      if (n) start = { x: n.qx, z: n.qz };
    }
    let path = start && this.graph.route(start.x, start.z, p.x, p.z);
    // a road that winds far round (one-ways, the river) would keep you waiting: try another start
    for (let k = 0; k < 6 && path && path.len > 420; k++) {
      const a = Math.random() * Math.PI * 2, n = this.city.nearestRoad(p.x + Math.cos(a) * 140, p.z + Math.sin(a) * 140, 60, (e) => e.r);
      const r = n && this.graph.route(n.qx, n.qz, p.x, p.z);
      if (r && r.len < path.len) path = r;
    }
    if (!path) return false;
    this.kind = kind; this.target = target;
    this.name = HELPERS[Math.floor(Math.random() * HELPERS.length)];
    this.mesh = new THREE.Mesh(autoGeometry('#f4c20d', '#2e7d32'), vcMat);
    this.mesh.castShadow = true;
    this.scene.add(this.mesh);
    this.path = this.prep(path.pts);
    this.s = 0; this.speed = 0;
    this.state = 'coming';
    this.trail = [];
    this.events.push({ type: 'coming', name: this.name, place: target.place, dist: path.len });
    return true;
  }
  prep(pts) {
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    return { pts, cum, len: cum.at(-1) };
  }
  // a point on the centre line, s metres along
  mid(path, s) {
    const { pts, cum } = path;
    s = Math.max(0, Math.min(cum.at(-1), s));
    let k = 1; while (k < pts.length - 1 && cum[k] < s) k++;
    const a = pts[k - 1], b = pts[k], L = cum[k] - cum[k - 1] || 1, t = Math.max(0, Math.min(1, (s - cum[k - 1]) / L));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  // where the helper drives: left of the centre line. The direction is taken across a few metres of road
  // rather than from the current segment, so at a corner the 1.3 m keep-left offset turns smoothly
  // instead of jumping sideways (that jump, passed down the rope, was the jerk while towing)
  at(path, s) {
    const c = this.mid(path, s), f = this.mid(path, s + 3), r = this.mid(path, s - 3);
    let tx = f[0] - r[0], tz = f[1] - r[1];
    const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    return { x: c[0] + tz * 1.3, z: c[1] - tx * 1.3, h: Math.atan2(tx, tz) };
  }
  // how far the helper is from you, for the help card
  get distance() { return this.path ? Math.max(0, this.path.len - this.s) : 0; }

  update(dt) {
    if (!this.active) return;
    const pl = this.player;
    if (this.state === 'coming') {
      const left = this.path.len - this.s - 7;
      this.speed = Math.min(12, Math.max(0, left) * 0.6 + 1);
      this.s = Math.min(this.path.len - 7, this.s + this.speed * dt);
      const p = this.at(this.path, this.s);
      this.place(p, dt);
      if (left <= 0.3) {
        // tie the rope: the helper pulls up in front of you, then sets off for the pump / workshop
        // (while the rope is tied it swings round to face the way you'll go)
        const r = this.graph.route(pl.pos.x, pl.pos.z, this.target.place.x, this.target.place.z);
        if (!r) { this.finish(false); return; }
        this.path = this.prep(r.pts); this.s = Math.min(this.path.len, ROPE + 0.5); this.speed = 0;
        const p0 = this.at(this.path, this.s);
        this.mesh.position.set(p0.x, 0, p0.z); this.mesh.rotation.y = p0.h;
        this.state = 'towing'; this.tieT = 1.5;
        this.trail = [[pl.pos.x, pl.pos.z], [p0.x, p0.z]];
        this.events.push({ type: 'towing', name: this.name, place: this.target.place });
      }
    } else if (this.state === 'towing') {
      if ((this.tieT -= dt) > 0) return;
      const left = this.path.len - this.s;
      this.speed = Math.min(6.5, this.speed + 2 * dt, Math.max(0.5, left * 0.5));
      this.s = Math.min(this.path.len, this.s + this.speed * dt);
      const p = this.at(this.path, this.s);
      this.place(p, dt);
      // the towed auto follows the helper's track at rope length
      const h = this.mesh.position;
      const last = this.trail.at(-1);
      if (!last || Math.hypot(h.x - last[0], h.z - last[1]) > 0.25) this.trail.push([h.x, h.z]);
      let need = ROPE, k = this.trail.length - 1, q = [h.x, h.z];
      while (k > 0) {
        const a = this.trail[k - 1], L = Math.hypot(q[0] - a[0], q[1] - a[1]);
        if (L >= need) { q = [q[0] + (a[0] - q[0]) * (need / L), q[1] + (a[1] - q[1]) * (need / L)]; need = 0; break; }
        need -= L; q = a; k--;
      }
      if (this.trail.length > 800) this.trail.splice(0, this.trail.length - 800);
      const prevX = pl.pos.x, prevZ = pl.pos.z;
      // ease onto the rope point instead of snapping to it (the first tug and any kink in the trail stay soft)
      if (need === 0) { const k = Math.min(1, dt * 10); pl.pos.x += (q[0] - pl.pos.x) * k; pl.pos.z += (q[1] - pl.pos.z) * k; }
      const mv = Math.hypot(pl.pos.x - prevX, pl.pos.z - prevZ);
      // the towed auto turns towards the rope gradually, and its speed (which the camera and the engine
      // sound follow) is smoothed, so the ride on the rope is steady
      if (mv > 0.005) { let d = Math.atan2(h.x - pl.pos.x, h.z - pl.pos.z) - pl.heading; d = Math.atan2(Math.sin(d), Math.cos(d)); pl.heading += d * Math.min(1, dt * 4); }
      pl.speed += (mv / Math.max(dt, 1e-3) - pl.speed) * Math.min(1, dt * 5);
      pl.odo += mv;
      this.rope.geometry.attributes.position.setXYZ(0, h.x - Math.sin(this.mesh.rotation.y) * 1.3, 0.55, h.z - Math.cos(this.mesh.rotation.y) * 1.3);
      this.rope.geometry.attributes.position.setXYZ(1, pl.pos.x + Math.sin(pl.heading) * 1.3, 0.55, pl.pos.z + Math.cos(pl.heading) * 1.3);
      this.rope.geometry.attributes.position.needsUpdate = true;
      this.rope.visible = true;
      if (left < 0.5) this.finish(true);
    }
  }
  place(p, dt) {
    const m = this.mesh;
    m.position.set(p.x, 0, p.z);
    let d = p.h - m.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    m.rotation.y += d * Math.min(1, dt * 5);
  }
  finish(ok) {
    this.rope.visible = false;
    this.player.speed = 0;
    this.events.push({ type: ok ? 'arrived' : 'failed', name: this.name, place: this.target?.place, pay: ok ? 50 + Math.round(this.path.len / 1000 * 15) : 0 });
    // the helper waves and drives off a little later
    const m = this.mesh;
    setTimeout(() => { this.scene.remove(m); }, 6000);
    this.mesh = null; this.path = null;
    this.state = 'none';
  }
  cancel() { if (this.mesh) this.scene.remove(this.mesh); this.mesh = null; this.rope.visible = false; this.state = 'none'; }
}
