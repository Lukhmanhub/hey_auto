// Open World is one shared Kochi: everyone who opens it drives in the same city and sees everyone else's
// auto, in their own paint, with their name over it and on the maps. Only positions travel (through the
// "city" room on the stand server, stand-server/src/index.js); each player's money, rides and save stay
// their own. No connection (offline, blocked, ?solo): you simply drive alone, and it keeps trying quietly.
import * as THREE from 'three';
import { autoGeometry, vcMat, makePerson, poseSeated, tuktukReady, tukTrafficAuto, autoAd } from '../models.js';
import { viewSize } from '../view.js';
import { COLORS } from './save.js';
import { Multiplayer, HEAR } from '../multiplayer.js';

const Q = new URLSearchParams(location.search);
const SERVER = Q.has('localstand') ? 'ws://localhost:8787' : 'wss://hey-auto-stand.stand-server.workers.dev';
const ROOMS = 4;              // room 1 first; the next only when one is full
const RATE = 5;               // position updates a second
const clean = (s) => String(s || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Driver';
const VOICE_TO = HEAR * 1.5;  // your voice goes to the drivers this close (it fades out by HEAR on their side)

export class CityNet {
  constructor(scene, { onJoin, onLeave } = {}) {
    this.scene = scene; this.onJoin = onJoin; this.onLeave = onLeave;
    this.off = Q.has('solo');
    this.ws = null; this.online = false; this.room = 1; this.tries = 0;
    this.me = { id: '', name: '', paint: 'yellow', color: '#f7c600' };
    this.roster = new Map();     // id → { id, name, color, paint, away }
    this.remotes = new Map();    // id → the auto we draw for them
    this.sendT = 0;
    this._v = new THREE.Vector3();
    // voice (a switch), the same as a Standard stand: see the methods borrowed from Multiplayer below
    this.handlers = {}; this.voices = new Map();
    this.mic = null; this.talkHeld = false; this.talking = false; this.speaking = false;
    this.tags = document.createElement('div'); this.tags.id = 'city-tags';
    Object.assign(this.tags.style, { position: 'fixed', inset: '0', overflow: 'hidden', pointerEvents: 'none', zIndex: '4' });
    document.body.appendChild(this.tags);
    try { this.me.id = localStorage.getItem('heyauto-city-id') || ''; } catch { /* private mode */ }
    if (!this.me.id) { this.me.id = Math.random().toString(36).slice(2, 12); try { localStorage.setItem('heyauto-city-id', this.me.id); } catch { /* private mode */ } }
    window.addEventListener('pagehide', () => { this.raw({ t: 'bye' }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.wanted && this.ws?.readyState !== 1) this.open(); });
  }

  // how many are driving in this city right now, you included (null until connected)
  get count() { return this.online ? 1 + [...this.roster.values()].filter((m) => m.id !== this.me.id && !m.away).length : null; }
  // the others, for the maps: { x, z, h, color, name }
  get others() {
    const out = [];
    for (const r of this.remotes.values()) if (r.seen && performance.now() - r.last < 10000) out.push({ id: r.id, x: r.pos.x, z: r.pos.z, h: r.heading, v: r.vel ?? 0, color: r.m.color, name: r.m.name });
    return out;
  }

  on(type, fn) { (this.handlers[type] ??= []).push(fn); return this; }
  emit(type, ...a) { for (const fn of this.handlers[type] ?? []) fn(...a); }
  get active() { return this.online; }
  send(msg) { this.raw(msg); }
  member(id) { return this.roster.get(id); }
  // what towing between drivers (src/tow.js) asks of a room
  fresh(r) { return !!r && r.seen && performance.now() - r.last < 6000; }
  distTo(id) { const r = this.remotes.get(id); return r && this.player ? Math.hypot(r.pos.x - this.player.pos.x, r.pos.z - this.player.pos.z) : Infinity; }
  // the drivers who can hear you right now
  // a line of text to the drivers around you (the server only passes it to those within 150 m)
  chat(text) {
    text = String(text || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 80);
    if (!text || !this.online) return null;
    this.send({ t: 'chat', text });
    return text;
  }
  hearers(d = VOICE_TO) { const out = []; for (const r of this.remotes.values()) if (r.seen && performance.now() - r.last < 6000 && this.player && Math.hypot(r.pos.x - this.player.pos.x, r.pos.z - this.player.pos.z) < d) out.push(r.id); return out; }
  // voice goes only to the drivers near you, not the whole city
  flush(end) {
    const to = this.hearers();
    if (to.length && (this.fill || end)) this.send({ t: 'v', to, d: toB64(this.buf.subarray(0, this.fill)), n: this.seq++, e: end ? 1 : 0 });
    this.fill = 0;
  }

  start(name, paint) {
    this.me.name = clean(name); this.me.paint = paint;
    if (this.off) return;
    this.wanted = true;
    this.open();
  }
  // the name or paint changed: the room hears it on the next connect
  identity(name, paint) { const changed = clean(name) !== this.me.name || paint !== this.me.paint; this.me.name = clean(name); this.me.paint = paint; if (changed && this.ws) { try { this.ws.close(); } catch { /* gone */ } } }

  open() {
    if (!this.wanted || (this.ws && this.ws.readyState <= 1)) return;
    clearTimeout(this.retryT);
    const q = new URLSearchParams({ id: this.me.id, name: this.me.name, paint: this.me.paint });
    let ws;
    try { ws = new WebSocket(`${SERVER}/city/${this.room}?${q}`); } catch { return this.retry(); }
    this.ws = ws;
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this.onData(m); };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null; this.online = false;
      for (const id of [...this.remotes.keys()]) this.removeRemote(id);
      this.roster.clear();
      this.retry();
    };
    clearInterval(this.pinger);
    this.pinger = setInterval(() => this.raw({ t: 'ping' }), 20000);
  }
  retry() {
    if (!this.wanted) return;
    this.tries++;
    this.retryT = setTimeout(() => this.open(), Math.min(30000, 1000 * 2 ** Math.min(5, this.tries)));
  }
  raw(msg) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg)); }

  onData(m) {
    switch (m.t) {
      case 'err':
        if (m.code === 'full' && this.room < ROOMS) { this.room++; this.tries = 0; }
        return;
      case 'welcome':
        this.online = true; this.tries = 0; this.me.color = m.you.color;
        this.roster = new Map(m.roster.map((r) => [r.id, r]));
        for (const s of m.states ?? []) this.remote(s.from)?.push(s);
        return;
      case 'joined':
        this.roster.set(m.who.id, m.who);
        this.removeRemote(m.who.id);   // a new paint or name: build their auto again
        this.onJoin?.(m.who);
        return;
      case 'left': {
        const who = this.roster.get(m.id);
        this.roster.delete(m.id); this.removeRemote(m.id);
        if (who) this.onLeave?.(who);
        return;
      }
      case 's': this.remote(m.from)?.push(m); return;
      case 'v': this.hear(m); return;
      case 'chat': {
        const r = this.remotes.get(m.from), who = this.roster.get(m.from);
        if (!who) return;
        const text = String(m.text || '').slice(0, 80);
        if (r) { r.say = text; r.sayUntil = performance.now() + 6500; r.tag.querySelector('.say').textContent = text; }
        this.emit('chat', who, text, r && this.player ? Math.hypot(r.pos.x - this.player.pos.x, r.pos.z - this.player.pos.z) : Infinity, !!r?.onScreen);
      }
    }
  }

  // ---------- the other autos ----------
  remote(id) {
    if (id === this.me.id) return null;
    const m = this.roster.get(id);
    if (!m) return null;
    let r = this.remotes.get(id);
    if (r) return r;
    const c = COLORS.find((k) => k.id === m.paint) ?? COLORS[0];
    const root = new THREE.Group();
    const body = tuktukReady() ? tukTrafficAuto(c.body, c.trim) : new THREE.Mesh(autoGeometry(c.body, c.trim), vcMat);
    body.castShadow = true;
    root.add(body);
    // an ad on the back canopy, the same one each time for this driver
    let hid = 0; for (const ch of String(id)) hid = (hid * 31 + ch.charCodeAt(0)) >>> 0;
    const ad = autoAd(hid); if (tuktukReady()) ad.position.z += 0.055;
    root.add(ad);
    // a roof flag in the driver's tag colour, so other players stand out from the town's autos
    const flag = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.06, 0.5), new THREE.MeshStandardMaterial({ color: m.color, emissive: m.color, emissiveIntensity: 0.35, roughness: 0.5 }));
    flag.position.set(0, 2.1, 0.3);
    root.add(flag);
    const pax = makePerson(Math.random);
    poseSeated(pax); pax.group.position.set(0.22, pax.anim ? 0.62 : 0.2, -0.66); pax.group.visible = false;
    root.add(pax.group);
    root.visible = false;
    this.scene.add(root);
    const tag = document.createElement('div');
    tag.className = 'mp-tag';
    tag.innerHTML = '<i></i><b></b><span class="mic"></span><small></small><q class="say"></q>';
    tag.querySelector('i').style.background = m.color;
    tag.querySelector('b').textContent = m.name;
    this.tags.appendChild(tag);
    r = { id, m, root, flag, pax, tag, voiceUntil: 0, pos: new THREE.Vector3(), target: new THREE.Vector3(), vel: 0, heading: 0, targetH: 0, last: 0, seen: false, s: {} };
    r.push = (s) => {
      r.s = s; r.target.set(s.x, 0, s.z); r.targetH = s.h; r.vel = s.v; r.last = performance.now();
      if (!r.seen) { r.pos.copy(r.target); r.heading = s.h; r.seen = true; root.visible = true; }
    };
    this.remotes.set(id, r);
    return r;
  }
  removeRemote(id) {
    const r = this.remotes.get(id);
    if (!r) return;
    this.scene.remove(r.root);
    r.flag.geometry.dispose(); r.flag.material.dispose();
    r.tag.remove();
    this.remotes.delete(id);
    this.voices.delete(id);
  }

  // every frame; returns a bump if you drove into another player
  update(dt, player, camera, { riding = false, live = true, tow = null } = {}) {
    this.player = player;
    if (!this.online) return null;
    if ((this.sendT -= dt) <= 0) {
      this.sendT = 1 / RATE;
      this.raw({ t: 's', x: player.pos.x, z: player.pos.z, h: player.heading, v: player.speed, p: riding ? 1 : 0, k: this.speaking ? 1 : 0, ...tow });
    }
    const now = performance.now(), [W, H] = viewSize();
    let bump = null;
    for (const r of this.remotes.values()) {
      if (!r.seen) continue;
      const stale = now - r.last > 6000;
      r.root.visible = now - r.last < 20000;
      // dead-reckon a little past the last update, then ease towards it
      const ahead = Math.min(0.4, (now - r.last) / 1000);
      const tx = r.target.x + Math.sin(r.targetH) * r.vel * ahead, tz = r.target.z + Math.cos(r.targetH) * r.vel * ahead;
      const k = 1 - Math.exp(-dt * 8);
      if (Math.hypot(tx - r.pos.x, tz - r.pos.z) > 30) r.pos.set(tx, 0, tz); else { r.pos.x += (tx - r.pos.x) * k; r.pos.z += (tz - r.pos.z) * k; }
      r.heading += Math.atan2(Math.sin(r.targetH - r.heading), Math.cos(r.targetH - r.heading)) * k;
      r.root.position.copy(r.pos); r.root.rotation.y = r.heading;
      r.pax.group.visible = !!r.s.p;
      // solid to you: push apart and lose speed
      const dx = player.pos.x - r.pos.x, dz = player.pos.z - r.pos.z, d = Math.hypot(dx, dz);
      if (live && !stale && d < 2.1 && d > 0.001) {
        const push = 2.1 - d;
        player.pos.x += (dx / d) * push; player.pos.z += (dz / d) * push;
        const impact = Math.abs(player.speed - r.vel);
        player.speed *= 0.5;
        if (impact > 2.5 && (!bump || impact > bump.impact)) bump = { impact, who: r.m };
      }
      // the name over their auto
      const v = this._v.set(r.pos.x, 2.75, r.pos.z), dist = v.distanceTo(camera.position);
      v.project(camera);
      const show = r.root.visible && v.z < 1 && dist < 220;
      r.tag.style.opacity = show ? (stale ? 0.5 : 1) : 0;
      r.onScreen = show;
      r.tag.classList.toggle('saying', now < (r.sayUntil ?? 0));
      if (show) {
        const sc = Math.max(0.7, Math.min(1, 18 / dist + 0.55));
        r.tag.style.transform = `translate(${((v.x + 1) / 2) * W}px, ${((1 - v.y) / 2) * H}px) translate(-50%, -100%) scale(${sc})`;
        const sm = r.tag.querySelector('small'), txt = d > 30 ? `${Math.round(d)} m` : '';
        if (sm.textContent !== txt) sm.textContent = txt;
        r.tag.classList.toggle('talk', now < r.voiceUntil || !!r.s.k);
        r.tag.classList.toggle('far', !!r.s.k && d > HEAR);
      }
      // their voice: full up close, fading out towards HEAR, panned to where they are
      const vo = this.voices.get(r.id);
      if (vo) {
        const g = d < HEAR * 0.4 ? 1 : Math.max(0, 1 - (d - HEAR * 0.4) / (HEAR * 0.6));
        const rx = Math.cos(player.heading), rz = -Math.sin(player.heading);
        const pan = d > 0.5 ? Math.max(-1, Math.min(1, (-(dx * rx + dz * rz) / d) * 0.7)) : 0;
        vo.gain.gain.setTargetAtTime(g * 1.3, vo.ctx.currentTime, 0.08);
        vo.pan.pan.setTargetAtTime(pan, vo.ctx.currentTime, 0.08);
      }
    }
    return bump;
  }
}

// the voice switch, the mic, the radio chirps and playing voices back: exactly Standard's (multiplayer.js)
Object.defineProperty(CityNet.prototype, 'voicePref', Object.getOwnPropertyDescriptor(Multiplayer.prototype, 'voicePref'));
for (const k of ['audio', 'chirp', 'talk', 'toggleVoice', 'askMic', 'openMic', 'closeMic', 'capture', 'hear']) CityNet.prototype[k] = Multiplayer.prototype[k];
const toB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); };
