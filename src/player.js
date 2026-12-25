import * as THREE from 'three';
import { makePlayerAuto } from './models.js';
import { clamp, lerp } from './config.js';

const WHEELBASE = 1.92;
// top speeds, m/s: 21 on the road is about 76 km/h (players found the old 59 km/h too slow for the city)
export const TOP = { road: 21, footpath: 10, alley: 12, yard: 9, paddy: 8, grass: 12 };

// ---- how the auto drives ----
// The auto has a speed along its nose and a speed sideways (the slide). Tyres can only push so hard
// (GRIP, in m/s²; less in the rain, on worn tyres and off the tarmac): steering turns the nose, and the
// tyres then have to pull the auto's motion round to follow it. Ask for more than they have, by turning
// too fast for the speed or by locking the back wheel with the handbrake, and the auto slides.
//   ↑ / W   throttle
//   ↓ / S   foot brake, firmer the longer you hold it; once stopped (and after a short pause) it reverses
//   Space   handbrake: locks the back wheel. At speed with some steering the tail steps out (a drift)
const STEP = 1 / 120;          // the physics runs in steps this small whatever the frame rate, so it feels the same at 30 and 144 fps
const GRIP = 10.5;             // sideways tyre grip on dry tarmac, m/s² (a little more than 1 g: game tyres)
const OVERSTEER = 1.05;        // how much more turn than the tyres can hold the steering may ask for (the rest is a gentle slide)
const ZONE_GRIP = { road: 1, footpath: 0.95, alley: 0.9, yard: 0.85, grass: 0.7, paddy: 0.55 };
const ENGINE = 7.6, BRAKE_SOFT = 5, BRAKE_FULL = 10, BRAKE_RAMP = 0.45, HAND = 5.5, REVERSE = 3.4, REVERSE_TOP = 4.5;
const REVERSE_WAIT = 0.22;     // seconds at a standstill with ↓ held before reverse engages (braking to a stop doesn't shoot you backwards)
const HB_REAR = 0.4;           // share of sideways grip left with the back wheel locked
const HB_YAW = 1.45;
const ALIGN = 3.2, HB_ALIGN = 1.5; // how strongly a slide straightens itself, per radian of drift angle (1/s)           // the tail swinging out turns the nose this much faster

export class Player {
  constructor(scene, x, z, heading, look) {
    this.m = makePlayerAuto(look);   // look: Open World's own auto (colour, quote, plate, lights); none = the classic one
    scene.add(this.m.root);
    this.pos = new THREE.Vector3(x, 0, z);
    this.heading = heading;
    this.speed = 0;      // m/s along heading (negative = reverse)
    this.slip = 0;       // m/s sideways (positive = towards the auto's left): the slide
    this.steer = 0;
    this.yawRate = 0;
    this.roll = 0;
    this.pitch = 0;
    this.y = 0;
    this.accel = 0;
    this.crashCd = 0;
    this.throttle = 0;
    this.odo = 0;
    this.slide = 0;      // 0…1, how hard the tyres are sliding (sound, smoke)
    this.handbrake = false;
    this.brakeT = 0;     // how long the foot brake has been held
    this.stillT = 0;     // how long ↓ has been held at a standstill
    this._f = new THREE.Vector3();
    this._c = new THREE.Vector3();
  }

  forward() { return this._f.set(Math.sin(this.heading), 0, Math.cos(this.heading)); }
  // tyre smoke (spray on a wet road) from the back wheels while the auto slides
  skidFx(dt, vfx, wet) {
    if (this.slide < 0.15 || this.zone === 'paddy') return;
    vfx.emit('skid', 10 + this.slide * 40, dt, () => {
      const sh = Math.sin(this.heading), ch = Math.cos(this.heading), side = Math.random() < 0.5 ? 0.55 : -0.55;
      const o = this._c.set(this.pos.x - sh * 0.95 + ch * side, 0.12, this.pos.z - ch * 0.95 - sh * side);
      const v = this._f.set((Math.random() - 0.5) * 0.8, 0.5 + Math.random() * 0.4, (Math.random() - 0.5) * 0.8);
      vfx.puff(o, v, wet ? 0.7 : 1.5, [0.45, wet ? 0.15 : 0.5], wet ? [0.82, 0.86, 0.88, 0.3] : [0.86, 0.86, 0.84, 0.1 + this.slide * 0.16]);
    });
  }
  get kmh() { return Math.abs(this.speed) * 3.6; }

  // one small step of the driving model
  _drive(h, input, top, grip, want) {
    let v = this.speed, s = this.slip;
    const fwd = v > 0.3, hb = !!input.brake;

    // ---- along the nose: engine, brakes, drag
    let a = 0;
    if (input.up) a += v < -0.3 ? BRAKE_FULL : ENGINE * (1 - Math.max(0, v) / top);
    if (input.down) {
      if (fwd) { this.brakeT += h; a -= lerp(BRAKE_SOFT, BRAKE_FULL, clamp(this.brakeT / BRAKE_RAMP, 0, 1)) * grip; }
      else if (this.stillT >= REVERSE_WAIT || v < -0.3) a -= REVERSE * (1 + v / REVERSE_TOP);
      else { this.stillT += h; a -= v * 12; }   // hold it still for a moment
    } else { this.brakeT = 0; this.stillT = 0; }
    if (fwd && !input.down) this.stillT = 0;
    a -= v * 0.04 + Math.sign(v) * 0.2;                          // air and rolling drag
    if (hb) a -= Math.sign(v) * Math.min((Math.abs(v) > 3.5 && want ? HAND * 0.45 : HAND) * grip, Math.abs(v) / h);   // mid-drift the locked wheel is sliding sideways: it slows you less
    if (v > top) a -= (v - top) * 2.5;
    if (this.zone === 'paddy') a -= v * 0.4;
    v += a * h;
    if (hb && Math.abs(v) < 0.15) v = 0;                         // parked on the handbrake
    this.accel = a;

    // ---- steering: the wheel turns less at speed (no more than the tyres can use, plus a little)
    const hold = GRIP * grip;
    const maxSteer = Math.min(0.6, Math.atan((WHEELBASE * hold * OVERSTEER) / Math.max(v * v, 1)));
    const rate = want ? 2.4 : 4;
    this.steer += clamp(want * maxSteer - this.steer, -rate * h, rate * h);
    this.steer = clamp(this.steer, -0.6, 0.6);

    // ---- turning the nose. The front wheel sets it; with the back wheel locked the tail swings out too
    const drifting = hb && Math.abs(v) > 3.5;
    let yaw = (v * Math.tan(this.steer)) / WHEELBASE;
    const yawMax = ((hold * OVERSTEER) / Math.max(Math.abs(v), 2.5)) * (drifting ? HB_YAW : 1);
    if (drifting) yaw *= HB_YAW;
    yaw = clamp(yaw, -yawMax, yawMax);
    // a sliding auto wants to point the way it is going: the further the nose is from the direction of travel,
    // the harder it is pulled back (weakly with the back wheel locked, so a drift holds an angle instead of spinning)
    const total = Math.hypot(v, s);
    if (total > 2 && Math.abs(s) > 0.05) yaw -= Math.atan2(-s, Math.abs(v)) * Math.sign(v || 1) * (drifting ? HB_ALIGN : ALIGN) * Math.min(1, total / 6);
    // a slide carries the turn on for a moment after the wheel straightens (the tail is still coming round)
    this.yawRate += (yaw - this.yawRate) * Math.min(1, h * (Math.abs(s) > 1.5 ? 5 : 11));
    const d = this.yawRate * h;
    this.heading += d;
    // the auto keeps moving the way it was: seen from the turned nose, some of that is now sideways
    const cs = Math.cos(d), sn = Math.sin(d);
    [v, s] = [v * cs + s * sn, s * cs - v * sn];

    // ---- tyres pull the sideways motion back in, as hard as they can hold
    const side = hold * (drifting ? HB_REAR : input.down && fwd ? 0.88 : 1);
    s += clamp(-s, -side * h, side * h);
    // sliding tyres scrub speed off
    if (Math.abs(s) > 0.5) v -= Math.sign(v) * Math.min(Math.abs(v), Math.abs(s) * (drifting ? 0.2 : 0.5) * h);

    this.speed = v; this.slip = s;
    this.handbrake = hb;
  }

  update(dt, input, world, t) {
    const zone = world.zoneAt(this.pos.x, this.pos.z);
    this.zone = zone;
    const top = TOP[zone] ?? TOP.road;
    const grip = (this.grip ?? 1) * (ZONE_GRIP[zone] ?? 1);   // wet roads, worn brakes and tyres; loose ground
    this.throttle = input.up ? 1 : 0;
    const want = clamp(input.steer ?? (input.left ? 1 : 0) - (input.right ? 1 : 0), -1, 1);   // analog stick or keys

    // drive in small fixed steps, colliding as we go
    let bump = null;
    const n = Math.max(1, Math.ceil(dt / STEP - 1e-6)), h = dt / n;
    const colliders = world.colliders, c = this._c;
    for (let i = 0; i < n; i++) {
      this._drive(h, input, top, grip, want);
      const sh = Math.sin(this.heading), ch = Math.cos(this.heading);   // nose = (sh, ch), left = (ch, -sh)
      let vx = sh * this.speed + ch * this.slip, vz = ch * this.speed - sh * this.slip;
      this.odo += Math.hypot(vx, vz) * h;
      this.pos.x += vx * h; this.pos.z += vz * h;

      // two circles (nose + tail) against static colliders; every other step is plenty at 120 Hz
      if (i % 2 && i !== n - 1) continue;
      let hitAny = false;
      for (const off of [0.62, -0.62]) {
        c.set(this.pos.x + sh * off, 0, this.pos.z + ch * off);
        const ox = c.x, oz = c.z;
        const hit = colliders.resolve(c, 0.82);
        if (!hit) continue;
        this.pos.x += c.x - ox; this.pos.z += c.z - oz;
        const into = vx * hit.nx + vz * hit.nz;                 // speed into the wall (negative = hitting it)
        if (into < 0) {
          const impact = -into;
          // the wall takes all the speed going into it and some of the speed along it; hard hits also knock the nose's speed down
          const keep = 1 - 0.3 * Math.min(1, impact / 6);
          vx = (vx - into * hit.nx) * keep; vz = (vz - into * hit.nz) * keep;
          hitAny = true;
          if (impact > 3.5 && (!bump || impact > bump.impact)) bump = { impact, tag: hit.tag };
        }
      }
      if (hitAny) { this.speed = vx * sh + vz * ch; this.slip = (vx * ch - vz * sh) * 0.5; }
    }
    if (!input.up && !input.down && Math.abs(this.speed) < 0.25) this.speed = 0;
    if (Math.abs(this.slip) < 0.02) this.slip = 0;
    this.crashCd -= dt;
    const slideNow = clamp((Math.abs(this.slip) - 0.6) / 4, 0, 1) * clamp((Math.abs(this.speed) + Math.abs(this.slip)) / 4, 0, 1);
    this.slide += (slideNow - this.slide) * Math.min(1, dt * 10);

    // ride feel: kerb height, roll in corners, pitch on accel, bumps on rough ground
    const rough = zone === 'paddy' ? 0.05 : zone === 'alley' || zone === 'yard' || zone === 'grass' ? 0.025 : 0.006;
    const sp = Math.min(1, Math.abs(this.speed) / 8);
    this.y = lerp(this.y, zone === 'footpath' ? 0.16 : 0, Math.min(1, dt * 14));
    // a three-wheeler leans out of the corner with the sideways pull (about 1 g at the limit), and with the slide
    const lean = clamp(this.yawRate * this.speed * 0.011 - this.slip * 0.012, -0.16, 0.16);
    this.roll = lerp(this.roll, lean, Math.min(1, dt * 5));
    this.pitch = lerp(this.pitch, clamp(-this.accel * 0.006, -0.06, 0.05), Math.min(1, dt * 5));

    const m = this.m;
    m.root.position.set(this.pos.x, this.y, this.pos.z);
    m.root.rotation.y = this.heading;
    m.body.rotation.z = this.roll + Math.sin(t * 31) * 0.004 * (0.4 + this.throttle);
    m.body.rotation.x = this.pitch + Math.sin(t * 13.7) * rough * sp;
    m.body.position.y = Math.abs(Math.sin(t * 9.1)) * rough * sp + Math.sin(t * 40) * 0.006;
    m.frontPivot.rotation.y = this.steer;
    // a locked back wheel doesn't turn; the front one always does
    const spin = (this.speed * dt) / 0.27;
    m.wheels.forEach((w, i) => { if (!(this.handbrake && i > 0)) w.rotation.x += spin; });
    return bump;
  }
}
