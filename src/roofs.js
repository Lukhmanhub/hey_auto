// Low roofs the chase camera must not sit in: bus shelters, chaya kadas, auto-stand shelters, pump canopies.
// The camera rides about 2.6 m up, the same height as these roofs, and the camera only dodges walls; when it
// swung round (reversing, a tight turn) it could end up between a stall and its roof, and the roof or the
// stall filled the whole screen with one flat colour (the "blue screen" by the blue bus shelters).
// Each roof is a rectangle (centre, size along/across, heading) with the band of height it fills.
const CELL = 16;
export class Roofs {
  constructor() { this.grid = new Map(); }
  // w along the heading's tangent, d along its normal; ry = atan2(nx, nz) as the builders use
  add(x, z, w, d, ry, bottom, top, tag = '') {
    const r = { x, z, hw: w / 2, hd: d / 2, c: Math.cos(ry), s: Math.sin(ry), bottom, top, tag };
    const R = Math.hypot(w, d) / 2;
    for (let i = Math.floor((x - R) / CELL); i <= Math.floor((x + R) / CELL); i++) for (let j = Math.floor((z - R) / CELL); j <= Math.floor((z + R) / CELL); j++) {
      const k = `${i},${j}`; let l = this.grid.get(k); if (!l) this.grid.set(k, (l = [])); l.push(r);
    }
    return r;
  }
  removeTag(tag) { for (const [k, l] of this.grid) { const f = l.filter((r) => r.tag !== tag); if (f.length) this.grid.set(k, f); else this.grid.delete(k); } }
  // the height the camera has to rise to at (x, z) when it is at y, or 0 if nothing is in the way.
  // pad: how far outside the rectangle still counts (the near plane and the view cone poke past the point)
  clearY(x, z, y, pad = 0.9) {
    const l = this.grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (!l) return 0;
    let need = 0;
    for (const r of l) {
      const dx = x - r.x, dz = z - r.z;
      // local axes: t = (cos ry, -sin ry) along, n = (sin ry, cos ry) across
      const u = dx * r.c - dz * r.s, v = dx * r.s + dz * r.c;
      if (Math.abs(u) > r.hw + pad || Math.abs(v) > r.hd + pad) continue;
      if (y < r.bottom - 0.35 || y > r.top + 0.9) continue;   // well under the roof, or clear above it
      need = Math.max(need, r.top + 0.95);
    }
    return need;
  }
}
// one per page: Standard and Open World are separate pages
export const roofs = new Roofs();
