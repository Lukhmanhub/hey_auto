// Your auto and you: energy, petrol and damage (A2–A7), and what the chaya kada, the pump and the workshop do.
// All figures are starting values to tune in playtests.
import { TOP } from '../player.js';
import { clamp } from '../config.js';

export const TUNE = {
  energyMin: 30,          // a full energy bar lasts about 30 minutes of driving (A2)
  tankMin: 25,            // a full tank lasts about 25 minutes of driving (A6)
  lowEnergy: 20,          // below this the screen dims now and then (A3)
  dimEvery: 60, dimFor: 3,
  crawl: 20 / 3.6,        // at 0% energy the auto still moves, at 20 km/h at most (A4)
  petrolWarn: 15,
  chaya: { price: 15, gain: 40, secs: 10 },   // A5
  litre: 1.6,             // ₹ per % of the tank: a full tank is ₹160 (₹250 ate two thirds of a driver's fares)
  credit: -150,           // the chaya chettan and the pump will write it in the book down to this
  repair: { body: 240, brakes: 140, engine: 320, wiper: 60, tyres: 160 },   // ₹ for fixing a part that's fully gone
  // the safety net: whatever happens, a broke driver with a broken auto can always get moving again
  floor: -600,            // fines and emergency help never take the book below this (the rest is let go)
  patchTo: 0.45,          // "get me going" brings a broken part back to this much wear: drivable, not new
  rescue: 10,             // % of petrol the pump gives on the book when you're empty and broke
  // potholes are a nudge to slow down, not a trap
  holeSafe: 25 / 3.6,     // below this speed a pothole is only a bump
  holeMax: 0.6,           // potholes alone never take the tyres past this ("bad", never "gone")
  restAfter: 4, restRate: 0.3,   // parked this many seconds, energy comes back at this % a second
};
// which parts to fix first when money is short: the ones that stop the auto
const PRIORITY = ['body', 'engine', 'tyres', 'brakes', 'wiper'];
export const PARTS = {
  // the auto's health bar: every hit takes some, and at nothing the auto has broken down
  body: { name: 'Body', ml: 'ബോഡി', what: 'Every hit takes health; at zero the auto breaks down', icon: 'engine' },
  brakes: { name: 'Brakes', ml: 'ബ്രേക്ക്', what: 'Stops take longer', icon: 'brake' },
  engine: { name: 'Engine', ml: 'എഞ്ചിൻ', what: 'Slower, coughs and smokes', icon: 'engine' },
  wiper: { name: 'Wiper', ml: 'വൈപ്പർ', what: 'Rain blurs the windscreen', icon: 'wiper' },
  tyres: { name: 'Tyres', ml: 'ടയർ', what: 'Pulls to one side', icon: 'tyre' },
};

export class Care {
  constructor(save, city) {
    this.save = save; this.city = city;
    this.d = save.data;
    this.dimT = 10;           // first dim comes a little after energy drops below 20%
    this.dimming = 0;
    this.sipping = null;      // { left, rate } while a chaya is being had
    this.filling = null;      // { left, rate, to }
    this.fixing = null;       // { left, parts }
    this.warned = {};
    this.events = [];
    this.holeCd = 0;
    this.cough = 0;
    this.pullDir = Math.random() < 0.5 ? 1 : -1;
    this.d.damage.body ??= 0;   // older saves have no health yet
  }
  get energy() { return this.d.energy; }
  get petrol() { return this.d.petrol; }
  get damage() { return this.d.damage; }
  get stuck() { return this.d.petrol <= 0 || this.d.damage.engine >= 1 || this.d.damage.tyres >= 1 || this.d.damage.body >= 1; }
  // health, 100 (new) to 0 (broken down): what the bar under energy shows
  get health() { return Math.max(0, 100 * (1 - (this.d.damage.body ?? 0))); }
  get broken() { return (this.d.damage.body ?? 0) >= 1; }
  // the small warning chips: every hurt part but the body, which has its own bar
  get damaged() { return Object.entries(this.d.damage).filter(([k, v]) => k !== 'body' && v >= 0.15); }
  repairCost(parts = Object.keys(PARTS)) { return parts.reduce((s, k) => s + Math.round(this.d.damage[k] * TUNE.repair[k] / 5) * 5, 0); }
  // how a part is doing, in words a driver uses
  static state(v) { return v >= 1 ? 'gone' : v >= 0.6 ? `bad (${Math.round(v * 100)}% worn)` : `${Math.round(v * 100)}% worn`; }

  // turns the player's controls into what the auto actually does, given its state
  input(raw, t) {
    const inp = { ...raw };
    const dmg = this.d.damage;
    if (this.d.petrol <= 0 || dmg.engine >= 1) inp.up = false;
    // a sick engine coughs: the throttle drops out for a moment now and then
    if (dmg.engine > 0.4 && inp.up) {
      if (this.cough > 0) { inp.up = false; this.cough -= 1 / 60; }
      else if (Math.random() < dmg.engine * 0.012) this.cough = 0.15 + Math.random() * 0.25;
    }
    // worn or punctured tyres pull to one side when you're not steering
    if (dmg.tyres > 0.35) {
      const steer = inp.steer ?? (inp.left ? 1 : 0) - (inp.right ? 1 : 0), k = dmg.tyres - 0.25;
      inp.steer = clamp(steer + this.pullDir * k * 0.16 * (steer ? 0.3 : 1) + Math.sin(t * 9) * k * 0.03, -1, 1);
    }
    return inp;
  }
  // grip feeds the brakes (and a little of the steering) in Player
  grip(rain) { return (rain ? 0.75 : 1) * (1 - this.d.damage.brakes * 0.55) * (1 - this.d.damage.tyres * 0.15); }
  topSpeed() {
    let top = TOP.road * (1 - this.d.damage.engine * 0.4);
    if (this.d.energy <= 0) top = Math.min(top, TUNE.crawl);
    return top;
  }

  update(dt, player, money) {
    const dmg0 = () => this.d.damage;
    const d = this.d, sp = Math.abs(player.speed), moving = sp > 0.4;
    // energy drains while driving, not while parked (A2)
    if (moving) d.energy = Math.max(0, d.energy - (100 / (TUNE.energyMin * 60)) * dt);
    // parked a while: the driver rests in the seat and energy comes back slowly, so being tired and broke is
    // never a dead end (a chaya is still much quicker)
    this.parked = moving || player.throttle ? 0 : (this.parked ?? 0) + dt;
    const resting = this.parked > TUNE.restAfter && d.energy < 100 && !this.sipping;
    if (resting) d.energy = Math.min(100, d.energy + TUNE.restRate * dt);
    this.warnOnce('rest', resting && d.energy < 60, { type: 'resting' });
    // petrol: more with the throttle open, a trickle at idle
    const use = moving ? 0.55 + 0.45 * player.throttle + 0.25 * Math.min(1, sp / TOP.road) : player.throttle ? 0.2 : 0.03;
    if (!(d.petrol <= 0)) d.petrol = Math.max(0, d.petrol - (100 / (TUNE.tankMin * 60)) * use * dt * 0.9);
    // speed cap (energy 0, engine damage)
    const top = this.topSpeed();
    if (player.speed > top) player.speed = Math.max(top, player.speed - 6 * dt);
    // the timed services fill as you watch
    if (this.sipping) { const k = Math.min(this.sipping.left, dt); d.energy = Math.min(100, d.energy + this.sipping.rate * k); this.sipping.left -= dt; if (this.sipping.left <= 0) { this.sipping = null; this.events.push({ type: 'chaya-done' }); } }
    if (this.filling) { const k = Math.min(this.filling.left, dt); d.petrol = Math.min(this.filling.to, d.petrol + this.filling.rate * k); this.filling.left -= dt; if (this.filling.left <= 0) { d.petrol = this.filling.to; this.filling = null; this.events.push({ type: 'fill-done' }); } }
    if (this.fixing) { this.fixing.left -= dt; if (this.fixing.left <= 0) { const f = this.fixing; for (const k of f.parts) d.damage[k] = Math.min(d.damage[k], f.to); this.fixing = null; this.events.push({ type: 'fix-done', patch: f.to > 0, rest: Object.keys(PARTS).filter((k) => d.damage[k] > 0.02) }); } }
    // low energy: dim now and then (A3); low petrol: one warning (A6)
    if (d.energy < TUNE.lowEnergy) {
      this.dimT -= dt;
      if (this.dimT <= 0) { this.dimT = TUNE.dimEvery; this.dimming = TUNE.dimFor; this.events.push({ type: 'dim' }); }
    } else this.dimT = 8;
    if (this.dimming > 0) this.dimming -= dt;
    this.warnOnce('petrol', d.petrol < TUNE.petrolWarn && d.petrol > 0, { type: 'petrol-low' });
    this.warnOnce('empty', d.petrol <= 0, { type: 'petrol-empty' });
    this.warnOnce('tired', d.energy <= 0, { type: 'energy-empty' });
    this.warnOnce('low', d.energy < TUNE.lowEnergy && d.energy > 0, { type: 'energy-low' });
    // potholes (A7): a jolt at any speed, but only a fast hit wears the tyres, a little, and never all the way
    this.holeCd -= dt;
    if (sp > 3 && this.holeCd <= 0) {
      const n = this.city.nearestRoad(player.pos.x, player.pos.z, 6);
      if (n && n.d < n.e.half) for (const h of n.e.holes) {
        if (Math.abs(h.s - n.along) > h.r + 0.8) continue;
        if (Math.hypot(h.x - player.pos.x, h.z - player.pos.z) < h.r + 0.55) {
          const hit = clamp((sp - TUNE.holeSafe) / 9, 0, 1);
          const wear = hit > 0 ? 0.01 + hit * 0.035 : 0;
          if (wear && dmg0().tyres < TUNE.holeMax) this.hurt({ tyres: Math.min(wear, TUNE.holeMax - dmg0().tyres) });
          this.holeCd = 1.2;
          this.events.push({ type: 'pothole', strength: hit, jolt: Math.min(1, sp / 12), wear });
          break;
        }
      }
    }
  }
  warnOnce(k, cond, ev) {
    if (k === 'rest' && this.restWarned) return;
    if (k === 'rest' && cond) this.restWarned = true;
    if (cond && !this.warned[k]) { this.warned[k] = true; this.events.push(ev); }
    if (!cond) this.warned[k] = false;
  }
  hurt(parts) {
    for (const [k, v] of Object.entries(parts)) {
      const before = this.d.damage[k];
      this.d.damage[k] = clamp(before + v, 0, 1);
      if (before < 0.15 && this.d.damage[k] >= 0.15) this.events.push({ type: 'damaged', part: k });
      if (before < 1 && this.d.damage[k] >= 1) this.events.push({ type: 'broken', part: k });
    }
  }
  // a crash: the harder the hit, the more it costs
  // a crash: the harder the hit, the more it costs. Scrapes are free, no single crash does more than 30% to a
  // part, and a part only goes completely when it was already bad: one bad moment never ends your day
  crash(impact) {
    if (impact < 4) return;
    const k = Math.min(1, (impact - 3.5) / 12), r = Math.random();
    // health goes with every real hit: a scrape costs a few points, a head-on crash a quarter of the bar
    const hit = { body: 0.03 + k * 0.24, engine: k * (0.12 + r * 0.14), brakes: k * (0.08 + (1 - r) * 0.1), wiper: impact > 8 && Math.random() < 0.25 ? 0.35 : 0, tyres: Math.random() < 0.2 ? k * 0.15 : 0 };
    for (const p of Object.keys(hit)) {
      const now = this.d.damage[p];
      hit[p] = Math.min(hit[p], 0.3);
      if (now < 0.6 && p !== 'body') hit[p] = Math.min(hit[p], 0.95 - now);   // health alone can run out in one go
    }
    this.hurt(hit);
  }

  // ---------- services ----------
  pay(amount, money) {
    if (money.value - amount < TUNE.credit) return false;
    money.value -= amount;
    return true;
  }
  chayaOffer() { const room = 100 - this.d.energy; return { price: TUNE.chaya.price, gain: Math.min(TUNE.chaya.gain, Math.ceil(room)), full: room < 2, busy: !!this.sipping }; }
  buyChaya(money) {
    const o = this.chayaOffer();
    if (o.full || o.busy || !this.pay(o.price, money)) return false;
    this.sipping = { left: TUNE.chaya.secs, rate: o.gain / TUNE.chaya.secs, to: Math.min(100, this.d.energy + o.gain) };
    this.d.stats.chaya++;
    return true;
  }
  fuelOffer(money) {
    const room = 100 - this.d.petrol;
    const full = Math.ceil(room * TUNE.litre / 5) * 5;
    const afford = Math.max(0, money.value - TUNE.credit);
    const price = Math.min(full, Math.floor(afford / 5) * 5);
    // empty and broke: the pump still gives enough to get to a fare, on the book whatever it says
    if (price <= 0 && this.d.petrol < TUNE.rescue / 2) {
      const rp = Math.max(5, Math.round((TUNE.rescue - this.d.petrol) * TUNE.litre / 5) * 5), free = money.value - rp < TUNE.floor;
      return { price: free ? 0 : rp, to: TUNE.rescue, full: false, partial: true, rescue: true, free, busy: !!this.filling };
    }
    return { price, to: Math.min(100, this.d.petrol + price / TUNE.litre), full: room < 1, partial: price < full, busy: !!this.filling };
  }
  buyFuel(money) {
    const o = this.fuelOffer(money);
    if (o.rescue && !o.busy) { money.value -= o.price; } else
    if (o.full || o.busy || o.price <= 0 || !this.pay(o.price, money)) return false;
    const secs = 3 + ((o.to - this.d.petrol) / 100) * 4;
    this.filling = { left: secs, rate: (o.to - this.d.petrol) / secs, to: o.to };
    return o;
  }
  // The workshop always has something to offer:
  //   'all'   everything, if you can pay (the book counts, down to the credit line)
  //   'some'  the parts you can pay for, most important first, as long as that gets you moving
  //   'patch' broke and the auto can't go: chettan makes it drivable (not new) and writes it in the book,
  //           whatever the book says. Below the floor it's free: "pay me when you can"
  repairOffer(money) {
    const dmg = this.d.damage, cash = money ? money.value : Infinity;
    const parts = Object.keys(PARTS).filter((k) => dmg[k] > 0.02);
    const base = { parts, busy: !!this.fixing, total: this.repairCost(parts) };
    if (!parts.length) return { ...base, kind: 'none', price: 0, fix: [] };
    const room = cash - TUNE.credit;
    if (base.total <= room) return { ...base, kind: 'all', price: base.total, fix: parts };
    const some = [];
    let price = 0;
    for (const k of PRIORITY) if (parts.includes(k)) { const c = this.repairCost([k]); if (price + c <= room) { some.push(k); price += c; } }
    const stops = (k) => (k === 'engine' || k === 'tyres' || k === 'body') && dmg[k] >= 1;
    const moves = parts.filter(stops).every((k) => some.includes(k));
    if (some.length && moves) return { ...base, kind: 'some', price, fix: some };
    // patch: the parts that are bad come back to drivable, at half the workshop rate
    const bad = parts.filter((k) => dmg[k] >= 0.6 && k !== 'wiper');
    if (!bad.length) return { ...base, kind: 'short', price: base.total, fix: [] };
    let pp = bad.reduce((s, k) => s + Math.round(((dmg[k] - TUNE.patchTo) * TUNE.repair[k] * 0.5) / 5) * 5, 0);
    pp = Math.max(40, pp);
    const free = cash - pp < TUNE.floor;
    return { ...base, kind: 'patch', price: free ? 0 : pp, free, fix: bad };
  }
  fixSecs(o) { return o.kind === 'patch' ? 6 : 4 + o.fix.length * 1.5; }
  buyRepair(money) {
    const o = this.repairOffer(money);
    if (!o.fix.length || o.busy) return false;
    if (o.kind === 'patch') money.value -= o.price;
    else if (!this.pay(o.price, money)) return false;
    this.fixing = { left: this.fixSecs(o), total: this.fixSecs(o), parts: o.fix, to: o.kind === 'patch' ? TUNE.patchTo : 0 };
    return o;
  }
  // a mechanic on a scooter when no one can tow you: the same patch, on the spot
  roadsidePatch(money) {
    const o = this.repairOffer(money);
    if (this.d.petrol <= 0) this.d.petrol = TUNE.rescue, money.value = Math.max(TUNE.floor, money.value - TUNE.rescue * TUNE.litre);
    if (o.kind !== 'patch' && o.kind !== 'some' && o.kind !== 'all') return o;
    money.value -= o.kind === 'patch' ? o.price : 0;
    for (const k of o.fix) this.d.damage[k] = Math.min(this.d.damage[k], TUNE.patchTo);
    return o;
  }
}
